import { createHash } from "node:crypto"

import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"

export const customerCertificateKinds = ["coc", "pfas"] as const
export type CustomerCertificateKind = (typeof customerCertificateKinds)[number]

export function isCustomerCertificateKind(
  value: unknown
): value is CustomerCertificateKind {
  return customerCertificateKinds.some((kind) => kind === value)
}

/** Typed form answers; the PDF bytes are the issued record. */
export type CustomerCertificateValues = Record<string, string>

export type CustomerCertificateRow = {
  id: string
  kind: CustomerCertificateKind
  referenceNumber: string
  documentDate: string
  partNumber: string
  poNumber: string
  customerName: string
  pdfFileName: string
  createdByName: string | null
  createdAt: string
}

const rowColumns = `certificate.id, certificate.kind,
  certificate.reference_number AS "referenceNumber",
  certificate.document_date::text AS "documentDate",
  certificate.part_number AS "partNumber", certificate.po_number AS "poNumber",
  certificate.customer_name AS "customerName",
  certificate.pdf_file_name AS "pdfFileName",
  creator.name AS "createdByName",
  to_json(certificate.created_at) #>> '{}' AS "createdAt"`

export function customerCertificateReference(
  kind: CustomerCertificateKind,
  serialNumber: number
) {
  return `${kind.toUpperCase()}-${String(serialNumber).padStart(4, "0")}`
}

export function createCustomerCertificateRepository(
  options: RepositoryPoolOptions
) {
  const { close, pool } = repositoryPool(options)

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [code]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async list(organizationId: string) {
      const result = await pool.query<CustomerCertificateRow>(
        `SELECT ${rowColumns}
         FROM quality.customer_certificates certificate
         LEFT JOIN identity.users creator ON creator.id = certificate.created_by_user_id
         WHERE certificate.organization_id = $1
         ORDER BY certificate.created_at DESC, certificate.id DESC`,
        [organizationId]
      )
      return result.rows
    },

    async getValues(id: string, organizationId: string) {
      const result = await pool.query<{
        kind: CustomerCertificateKind
        details: CustomerCertificateValues
      }>(
        `SELECT kind, details FROM quality.customer_certificates
         WHERE id = $1 AND organization_id = $2`,
        [id, organizationId]
      )
      return result.rows[0] ?? null
    },

    async getPdf(id: string, organizationId: string) {
      const result = await pool.query<{ bytes: Buffer; fileName: string }>(
        `SELECT pdf_bytes AS bytes, pdf_file_name AS "fileName"
         FROM quality.customer_certificates
         WHERE id = $1 AND organization_id = $2`,
        [id, organizationId]
      )
      if (!result.rows[0]) throw new Error("Certificate PDF was not found.")
      return result.rows[0]
    },

    /** Allocates the next number for its kind, renders and stores the PDF in one transaction. */
    async create(input: {
      organizationId: string
      kind: CustomerCertificateKind
      documentDate: string
      partNumber: string
      poNumber: string
      customerName: string
      values: CustomerCertificateValues
      userId: string
      renderPdf: (referenceNumber: string) => Promise<Uint8Array>
    }) {
      return withTransaction(pool, async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.customer_certificates:' || $1 || ':' || $2))",
          [input.organizationId, input.kind]
        )
        const next = await client.query<{ serial: number }>(
          `SELECT coalesce(max(serial_number), 0) + 1 AS serial
           FROM quality.customer_certificates
           WHERE organization_id = $1 AND kind = $2`,
          [input.organizationId, input.kind]
        )
        const serialNumber = next.rows[0]!.serial
        const referenceNumber = customerCertificateReference(input.kind, serialNumber)
        const bytes = Buffer.from(await input.renderPdf(referenceNumber))
        if (!bytes.length) throw new Error("The certificate PDF could not be generated.")
        const fileName = `${referenceNumber} ${input.partNumber}${input.poNumber ? `-${input.poNumber}` : ""}.pdf`
          .replace(/[\\/:*?"<>|]+/g, "-")
        const stored = await client.query<{ id: string }>(
          `INSERT INTO quality.customer_certificates (
             organization_id, kind, serial_number, reference_number, document_date,
             part_number, po_number, customer_name, details, pdf_bytes,
             pdf_file_name, pdf_sha256, created_by_user_id
           ) VALUES ($1,$2,$3,$4,$5::date,$6,$7,$8,$9,$10,$11,$12,$13)
           RETURNING id`,
          [
            input.organizationId,
            input.kind,
            serialNumber,
            referenceNumber,
            input.documentDate,
            input.partNumber,
            input.poNumber,
            input.customerName,
            JSON.stringify(input.values),
            bytes,
            fileName,
            createHash("sha256").update(bytes).digest("hex"),
            input.userId,
          ]
        )
        return { id: stored.rows[0]!.id, referenceNumber }
      })
    },
  }
}
