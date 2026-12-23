import type { PoolClient } from "pg"

import { uploadedDocumentTypes, type BrandingType } from "./branding-domain"
import { repositoryPool, type RepositoryPoolOptions } from "./postgres-runtime"

export type DocumentRequestStatus =
  | "Requested"
  | "Being Made"
  | "Waiting for Approval"
  | "Released"
  | "Declined"

export type ExistingDocument = {
  id: string
  type: BrandingType
  number: string | null
  /** Released revision in use now; null before the first release. */
  revision: number | null
  title: string
  department: string
  /** A first draft or a new revision is still being made. */
  openDraft: boolean
}

/** Uploaded documents of organization $1, as offered when choosing one to revise. */
export const existingDocumentSelect = `SELECT document.id, document.type,
    document.number, released.revision,
    coalesce(released.content, latest.content)->>'title' AS title,
    coalesce(released.content, latest.content)->>'department' AS department,
    latest.state = 'draft' AS "openDraft"
  FROM branding.documents document
  JOIN LATERAL (
    SELECT state, content FROM branding.revisions
    WHERE document_id = document.id ORDER BY revision DESC LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT revision, content FROM branding.revisions
    WHERE document_id = document.id AND state = 'issued'
    ORDER BY revision DESC LIMIT 1
  ) released ON true
  WHERE document.organization_id = $1 AND document.type <> 'notice'`

export type DocumentRequestRow = {
  id: string
  /** Set when the request is for a revision of this document. */
  revisesDocumentId: string | null
  type: BrandingType
  title: string
  department: string
  details: string
  requestedByName: string
  requestedAt: string
  documentId: string | null
  documentNumber: string | null
  declineReason: string | null
  status: DocumentRequestStatus
}

const requestSelect = `SELECT request.id, request.revises_document_id AS "revisesDocumentId",
    coalesce(document.type, request.document_type) AS type,
    request.title, request.department, request.details,
    request.requested_by_name AS "requestedByName",
    to_json(request.requested_at) #>> '{}' AS "requestedAt",
    request.document_id AS "documentId", document.number AS "documentNumber",
    request.decline_reason AS "declineReason",
    CASE
      WHEN request.declined_at IS NOT NULL THEN 'Declined'
      WHEN request.document_id IS NULL THEN 'Requested'
      WHEN EXISTS (SELECT 1 FROM branding.revisions
        WHERE document_id = request.document_id AND state = 'issued'
          AND revision = coalesce(request.made_revision, revision)) THEN 'Released'
      WHEN EXISTS (SELECT 1 FROM branding.revisions
        WHERE document_id = request.document_id
          AND workflow_state = 'pending-approval') THEN 'Waiting for Approval'
      ELSE 'Being Made'
    END AS status
  FROM quality.document_requests request
  LEFT JOIN branding.documents document
    ON document.id = coalesce(request.document_id, request.revises_document_id)`

/** Ties a request to its new document or revision inside the transaction that saves it. */
export async function linkDocumentRequest(
  client: PoolClient,
  input: {
    organizationId: string
    requestId: string
    documentId: string
    /** Revision opened for the request; null for a new document. */
    revision: number | null
  }
) {
  const linked = await client.query(
    `UPDATE quality.document_requests SET document_id = $1, made_revision = $4
     WHERE id = $2 AND organization_id = $3
       AND revises_document_id IS NOT DISTINCT FROM
         CASE WHEN $4::integer IS NULL THEN NULL ELSE $1::uuid END
       AND document_id IS NULL AND declined_at IS NULL`,
    [input.documentId, input.requestId, input.organizationId, input.revision]
  )
  if (!linked.rowCount)
    throw new Error("This request was already made or declined.")
}

export function createDocumentRequestRepository(
  options: RepositoryPoolOptions
) {
  const { close, pool } = repositoryPool(options)

  /** Departments where this person currently holds an HOD post. */
  async function hodDepartments(userId: string) {
    return (
      await pool.query<{ name: string }>(
        `SELECT DISTINCT btrim(department.name) AS name
         FROM identity.employee_links link
         JOIN recruitment.posts post
           ON post.organization_id = link.organization_id
          AND lower(btrim(post.employee_code)) = lower(btrim(link.employee_code))
         JOIN recruitment.departments department
           ON department.id = post.department_id AND department.active
         JOIN recruitment.designations designation
           ON designation.id = post.designation_id
          AND designation.name ~* '(^|[^a-z])hod([^a-z]|$)'
         WHERE link.user_id = $1
           AND (post.status = 'Occupied'
             OR (post.status = 'Appointed' AND post.joining_date <= current_date)
             OR (post.status = 'Resigned' AND post.last_working_date >= current_date))
         ORDER BY name`,
        [userId]
      )
    ).rows.map(({ name }) => name)
  }

  /** Released documents these departments may see; null lists every department. */
  async function revisable(
    organizationId: string,
    departments: string[] | null
  ) {
    return (
      await pool.query<ExistingDocument>(
        `${existingDocumentSelect} AND released.revision IS NOT NULL
           AND ($2::text[] IS NULL OR document.content_access = 'all-signed-in'
             OR released.content->>'department' = ANY($2))
         ORDER BY document.number`,
        [organizationId, departments]
      )
    ).rows
  }

  return {
    close,
    hodDepartments,
    revisable,

    /** `departments` null lists every department. */
    async list(organizationId: string, departments: string[] | null) {
      return (
        await pool.query<DocumentRequestRow>(
          `${requestSelect}
           WHERE request.organization_id = $1
             AND ($2::text[] IS NULL OR request.department = ANY($2))
           ORDER BY request.requested_at DESC, request.id`,
          [organizationId, departments]
        )
      ).rows
    },

    async open(organizationId: string, requestId: string) {
      return (
        await pool.query<DocumentRequestRow>(
          `${requestSelect}
           WHERE request.organization_id = $1 AND request.id = $2
             AND request.document_id IS NULL AND request.declined_at IS NULL`,
          [organizationId, requestId]
        )
      ).rows[0]
    },

    async countOpen(organizationId: string) {
      return (
        await pool.query<{ count: number }>(
          `SELECT count(*)::integer AS count FROM quality.document_requests
           WHERE organization_id = $1 AND document_id IS NULL AND declined_at IS NULL`,
          [organizationId]
        )
      ).rows[0]!.count
    },

    async create(input: {
      organizationId: string
      /** For a revision, type and title come from this document instead. */
      revisesDocumentId?: string
      type: string
      title: string
      department: string
      details: string
      userId: string
      userName: string
      /** Document makers and approvers may pick any document. */
      seesAll?: boolean
    }) {
      const departments = await hodDepartments(input.userId)
      if (!departments.includes(input.department))
        throw new Error(
          "Only the HOD of a department can request its documents."
        )
      const revises = input.revisesDocumentId
        ? (
            await revisable(
              input.organizationId,
              input.seesAll ? null : departments
            )
          ).find(({ id }) => id === input.revisesDocumentId)
        : null
      if (revises === undefined)
        throw new Error("Select the document to revise from the list.")
      const type = revises?.type ?? input.type
      const title = (revises?.title ?? input.title).trim()
      const details = input.details.trim()
      if (!uploadedDocumentTypes.some((value) => value === type))
        throw new Error("Select the document type.")
      if (!title || title.length > 240)
        throw new Error("Enter a title of up to 240 characters.")
      if (!details || details.length > 2000)
        throw new Error("Write what is needed, in up to 2000 characters.")
      await pool.query(
        `INSERT INTO quality.document_requests (organization_id, document_type,
           title, department, details, requested_by_user_id, requested_by_name,
           revises_document_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          input.organizationId,
          type,
          title,
          input.department,
          details,
          input.userId,
          input.userName,
          revises?.id ?? null,
        ]
      )
    },

    async decline(input: {
      organizationId: string
      requestId: string
      reason: string
      userName: string
    }) {
      const reason = input.reason.trim()
      if (!reason) throw new Error("Write the reason for declining.")
      const declined = await pool.query(
        `UPDATE quality.document_requests
         SET declined_at = now(), declined_by_name = $1, decline_reason = $2
         WHERE id = $3 AND organization_id = $4
           AND document_id IS NULL AND declined_at IS NULL`,
        [
          input.userName,
          reason.slice(0, 2000),
          input.requestId,
          input.organizationId,
        ]
      )
      if (!declined.rowCount)
        throw new Error("This request was already made or declined.")
    },
  }
}
