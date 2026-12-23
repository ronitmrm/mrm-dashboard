import type { PoolClient } from "pg"

import { uploadedDocumentTypes, type BrandingType } from "./branding-domain"
import { repositoryPool, type RepositoryPoolOptions } from "./postgres-runtime"

export type DocumentRequestStatus =
  | "Requested"
  | "Being Made"
  | "Waiting for Approval"
  | "Released"
  | "Declined"

export type DocumentRequestRow = {
  id: string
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

const requestSelect = `SELECT request.id,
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
        WHERE document_id = request.document_id AND state = 'issued') THEN 'Released'
      WHEN EXISTS (SELECT 1 FROM branding.revisions
        WHERE document_id = request.document_id
          AND workflow_state = 'pending-approval') THEN 'Waiting for Approval'
      ELSE 'Being Made'
    END AS status
  FROM quality.document_requests request
  LEFT JOIN branding.documents document ON document.id = request.document_id`

/** Ties a request to its new document inside the transaction that saves it. */
export async function linkDocumentRequest(
  client: PoolClient,
  input: { organizationId: string; requestId: string; documentId: string }
) {
  const linked = await client.query(
    `UPDATE quality.document_requests SET document_id = $1
     WHERE id = $2 AND organization_id = $3
       AND document_id IS NULL AND declined_at IS NULL`,
    [input.documentId, input.requestId, input.organizationId]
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

  return {
    close,
    hodDepartments,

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
      type: string
      title: string
      department: string
      details: string
      userId: string
      userName: string
    }) {
      const title = input.title.trim()
      const details = input.details.trim()
      if (!uploadedDocumentTypes.some((type) => type === input.type))
        throw new Error("Select the document type.")
      if (!title || title.length > 240)
        throw new Error("Enter a title of up to 240 characters.")
      if (!details || details.length > 2000)
        throw new Error("Write what is needed, in up to 2000 characters.")
      if (!(await hodDepartments(input.userId)).includes(input.department))
        throw new Error(
          "Only the HOD of a department can request its documents."
        )
      await pool.query(
        `INSERT INTO quality.document_requests (organization_id, document_type,
           title, department, details, requested_by_user_id, requested_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          input.organizationId,
          input.type,
          title,
          input.department,
          details,
          input.userId,
          input.userName,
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
