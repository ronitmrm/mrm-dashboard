import { randomUUID } from "node:crypto"
import { Pool } from "pg"
import { afterAll, beforeAll, expect, test, vi } from "vitest"
import { migrateDatabase } from "./migrate"
import { createBrandingRepository } from "./branding"
import {
  parseBrandingContent,
  parseUploadedDocumentContent,
} from "./branding-domain"

const connectionString =
  process.env.TEST_DATABASE_URL ??
  "postgresql://mrmpl:mrmpl@127.0.0.1:5434/mrmpl_test"
const pool = new Pool({ connectionString })
const repository = createBrandingRepository({ pool })
let organizationId: string
let userId: string
beforeAll(async () => {
  await migrateDatabase({ connectionString })
  organizationId = (
    await pool.query<{ id: string }>(
      "INSERT INTO core.organizations(code,name) VALUES ($1,'Document test') RETURNING id",
      [`DOC-${randomUUID()}`]
    )
  ).rows[0]!.id
  await pool.query(
    `INSERT INTO recruitment.departments
       (organization_id, code, name, source_system, source_table, source_id)
     VALUES ($1, 'QUALITY', 'Quality', 'test', 'departments', $2),
            ($1, 'SAFETY', 'Safety', 'test', 'departments', $3)`,
    [organizationId, randomUUID(), randomUUID()]
  )
  userId = (
    await pool.query<{ id: string }>(
      "INSERT INTO identity.users(name,email) VALUES ('Document author',$1) RETURNING id",
      [`${randomUUID()}@example.test`]
    )
  ).rows[0]!.id
})
afterAll(async () => {
  await pool.end()
})

test("a generated PDF failure rolls back the draft and first-issue number", async () => {
  const context = {
    organizationId,
    userId,
    userName: "Author",
    type: "notice" as const,
  }
  const content = parseBrandingContent(
    {
      title: "Safety notice",
      department: "Safety",
      effectiveDate: "2026-09-19",
      inputs: {},
      languages: ["en"],
      translations: [
        {
          language: "en",
          title: "Safety notice",
          sections: [{ heading: "", body: "Check the machine guards." }],
        },
      ],
    },
    context.type
  )
  const documentId = await repository.save({ ...context, content })
  const current = async () =>
    (await repository.get(organizationId, context.type, documentId))!
  const created = await current()
  await repository.saveControlMetadata({
    organizationId,
    documentId,
    userId,
    version: created.metadataVersion,
    metadata: { ...created, responsibleRole: "Safety HOD" },
  })
  await repository.submitForApproval({
    ...context,
    documentId,
    revisionId: created.revisions[0]!.id,
    version: created.revisions[0]!.version,
  })
  const before = await current()
  const draft = before.revisions[0]!
  const render = vi.fn().mockRejectedValue(new Error("PDF generation failed"))
  await expect(
    repository.decideApproval(
      {
        ...context,
        documentId,
        revisionId: draft.id,
        version: draft.version,
        approve: true,
        remarks: "",
      },
      render
    )
  ).rejects.toThrow("PDF generation failed")
  expect(render).toHaveBeenCalledOnce()
  expect(await current()).toEqual(before)
  expect(
    await repository.pdf(organizationId, context.type, documentId, draft.id)
  ).toBeNull()
  expect(
    (
      await pool.query(
        "SELECT value FROM branding.counters WHERE organization_id = $1 AND type = $2",
        [organizationId, context.type]
      )
    ).rows
  ).toEqual([])
})

test("an uploaded document keeps its typed number and is replaced only on release", async () => {
  const context = {
    organizationId,
    userId,
    userName: "Author",
    type: "controlled-document" as const,
  }
  const content = (changeReason = "") =>
    parseUploadedDocumentContent({
      title: "Quality Plan",
      department: "Quality",
      changeReason,
    })
  const original = Buffer.from("%PDF-1.7 original")
  const replacement = Buffer.from("%PDF-1.7 replacement")
  const documentId = await repository.save({
    ...context,
    content: content(),
    number: "MRM-QA-122",
    uploadedPdf: original,
  })
  const current = async () =>
    (await repository.get(organizationId, context.type, documentId))!
  const release = async () => {
    const document = await current()
    let draft = document.revisions[0]!
    await repository.saveControlMetadata({
      organizationId,
      documentId,
      userId,
      version: document.metadataVersion,
      metadata: {
        ...document,
        responsibleRole: "Design & Engineering HOD",
        contentAccess: "all-signed-in",
      },
    })
    await repository.submitForApproval({
      ...context,
      documentId,
      revisionId: draft.id,
      version: draft.version,
    })
    draft = (await current()).revisions[0]!
    await repository.decideApproval(
      {
        ...context,
        documentId,
        revisionId: draft.id,
        version: draft.version,
        approve: true,
        remarks: "",
      },
      vi.fn()
    )
  }
  await release()
  await repository.revise({ ...context, documentId })
  await expect(release()).rejects.toThrow("reason")
  await repository.save({
    ...context,
    documentId,
    version: (await current()).revisions[0]!.version,
    content: content("Inspection limits revised"),
    uploadedPdf: replacement,
  })
  const published = () =>
    repository.publishedPdf(organizationId, context.type, documentId)
  expect(await published()).toMatchObject({ pdf: original, revision: 0 })
  await release()
  expect(await published()).toMatchObject({
    number: "MRM-QA-122",
    pdf: replacement,
    revision: 1,
  })
})
