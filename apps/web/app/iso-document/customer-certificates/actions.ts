"use server"

import { createCustomerCertificateRepository } from "@workspace/db"
import { revalidatePath } from "next/cache"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { certificateDefinition } from "@/lib/customer-certificates/definitions"
import { assertValuesInMasters } from "@/lib/customer-certificates/master-options"
import { prepareCustomerCertificate } from "@/lib/customer-certificates/render"

type Result<T> = ({ ok: true } & T) | { ok: false; error: string }

async function prepare(kind: string, values: unknown) {
  const session = await requireCapability(
    customerCertificatePageAccess.writePermissionKey,
    customerCertificatePageAccess.href
  )
  const definition = certificateDefinition(kind)
  if (!definition) throw new Error("Unknown certificate type.")
  const prepared = prepareCustomerCertificate(definition.kind, values)
  await assertValuesInMasters(definition.kind, prepared.values)
  return { session, definition, prepared }
}

function failure(error: unknown): { ok: false; error: string } {
  return {
    ok: false,
    error: error instanceof Error ? error.message : "The certificate could not be made.",
  }
}

/** Renders the PDF without saving or using up a certificate number. */
export async function previewCustomerCertificateAction(
  kind: string,
  values: unknown
): Promise<Result<{ pdfBase64: string }>> {
  try {
    const { prepared } = await prepare(kind, values)
    const bytes = await prepared.renderPdf("PREVIEW")
    return { ok: true, pdfBase64: Buffer.from(bytes).toString("base64") }
  } catch (error) {
    return failure(error)
  }
}

export async function createCustomerCertificateAction(
  kind: string,
  values: unknown
): Promise<Result<{ id: string; referenceNumber: string }>> {
  const repository = createCustomerCertificateRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const { session, definition, prepared } = await prepare(kind, values)
    const created = await repository.create({
      organizationId: await repository.organizationIdForCode("MRMPL"),
      kind: prepared.kind,
      formRevision: definition.formRevision,
      ...prepared.summary,
      values: prepared.values,
      userId: session.user.id,
      renderPdf: prepared.renderPdf,
    })
    revalidatePath(definition.href)
    return { ok: true, ...created }
  } catch (error) {
    return failure(error)
  } finally {
    await repository.close()
  }
}
