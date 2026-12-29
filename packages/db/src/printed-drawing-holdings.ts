import { productionFloors, type ProductionFloorCode } from "./production-floors"
import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"

export type PrintedDrawingHolding = {
  drawingId: string
  productionFloorCode: ProductionFloorCode
  quantity: number
  updatedAt: Date
  updatedBy: string | null
}

/** Units and remarks left out stay as saved. */
export type DrawingRegisterChanges = {
  drawingId: string
  quantities: { unit: ProductionFloorCode; quantity: number }[]
  remarks?: string
}

export class PrintedDrawingHoldingError extends Error {}

export function createPrintedDrawingHoldingsRepository(
  options: RepositoryPoolOptions
) {
  const { close, pool } = repositoryPool(options)
  return {
    close,
    async listForOrganization(
      organizationCode: string,
      options: { floor?: ProductionFloorCode; uid?: string } = {}
    ): Promise<PrintedDrawingHolding[]> {
      const result = await pool.query<{
        drawing_revision_id: string
        production_floor_code: ProductionFloorCode
        quantity: number
        updated_at: Date
        updated_by: string | null
      }>(
        `
        SELECT holding.*, COALESCE(actor.name, actor.email) AS updated_by
        FROM catalog.printed_drawing_holdings holding
        JOIN catalog.drawing_revisions revision ON revision.id = holding.drawing_revision_id
        JOIN catalog.items item ON item.id = revision.item_id
        JOIN core.organizations organization ON organization.id = revision.organization_id
        LEFT JOIN identity.users actor ON actor.id = holding.updated_by_user_id
        WHERE lower(organization.code) = lower($1)
          AND ($2::text = '' OR holding.production_floor_code = $2)
          AND ($3::text = '' OR lower(item.uid) = lower($3))
        ORDER BY revision.revision_number DESC, holding.production_floor_code
      `,
        [
          organizationCode.trim(),
          options.floor ?? "",
          options.uid?.trim() ?? "",
        ]
      )
      return result.rows.map((row) => ({
        drawingId: row.drawing_revision_id,
        productionFloorCode: row.production_floor_code,
        quantity: row.quantity,
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      }))
    },
    async listRemarksForOrganization(
      organizationCode: string
    ): Promise<Map<string, string>> {
      const result = await pool.query<{
        drawing_revision_id: string
        remarks: string
      }>(
        `
        SELECT note.drawing_revision_id, note.remarks
        FROM catalog.drawing_register_remarks note
        JOIN catalog.drawing_revisions revision ON revision.id = note.drawing_revision_id
        JOIN core.organizations organization ON organization.id = revision.organization_id
        WHERE lower(organization.code) = lower($1) AND note.remarks <> ''
      `,
        [organizationCode.trim()]
      )
      return new Map(
        result.rows.map((row) => [row.drawing_revision_id, row.remarks])
      )
    },
    /** Saves every given drawing together, or none. */
    async saveForOrganization(input: {
      organizationCode: string
      actorUserId: string
      drawings: readonly DrawingRegisterChanges[]
    }) {
      const quantities = input.drawings.flatMap(({ drawingId, quantities }) =>
        quantities.map((entry) => ({ drawingId, ...entry }))
      )
      const remarks = input.drawings.flatMap(({ drawingId, remarks }) =>
        remarks === undefined ? [] : [{ drawingId, remarks: remarks.trim() }]
      )
      if (
        quantities.some(
          ({ unit }) => !productionFloors.some(({ code }) => code === unit)
        )
      ) {
        throw new PrintedDrawingHoldingError("Choose a valid production unit.")
      }
      if (
        quantities.some(
          ({ quantity }) =>
            !Number.isInteger(quantity) || quantity < 0 || quantity > 2147483647
        )
      ) {
        throw new PrintedDrawingHoldingError(
          "Enter a whole number of copies, zero or more."
        )
      }
      if (remarks.some(({ remarks }) => remarks.length > 500)) {
        throw new PrintedDrawingHoldingError(
          "Keep the remarks within 500 characters."
        )
      }
      const drawingIds = [
        ...new Set(input.drawings.map(({ drawingId }) => drawingId)),
      ]
      await withTransaction(pool, async (client) => {
        const current = await client.query(
          `
          SELECT revision.id
          FROM catalog.drawing_revisions revision
          JOIN core.organizations organization ON organization.id = revision.organization_id
          WHERE revision.id::text = ANY($2::text[])
            AND lower(organization.code) = lower($1)
            AND (revision.is_current OR (
              revision.source_system = 'legacy-drawing-baseline'
              AND revision.status = 'Draft' AND revision.file_id IS NULL
              AND revision.source_payload ->> 'filePending' = 'true'
            ))
        `,
          [input.organizationCode.trim(), drawingIds]
        )
        if (current.rowCount !== drawingIds.length) {
          throw new PrintedDrawingHoldingError(
            "This drawing is no longer in the current list. Refresh and choose its current revision."
          )
        }
        if (quantities.length) {
          await client.query(
            `
            INSERT INTO catalog.printed_drawing_holdings (
              drawing_revision_id, production_floor_code, quantity, updated_by_user_id
            )
            SELECT entry.drawing_id, entry.unit, entry.quantity, $4
            FROM unnest($1::uuid[], $2::text[], $3::int[]) AS entry(drawing_id, unit, quantity)
            ON CONFLICT (drawing_revision_id, production_floor_code) DO UPDATE
            SET quantity = EXCLUDED.quantity,
              updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
          `,
            [
              quantities.map(({ drawingId }) => drawingId),
              quantities.map(({ unit }) => unit),
              quantities.map(({ quantity }) => quantity),
              input.actorUserId,
            ]
          )
        }
        if (remarks.length) {
          await client.query(
            `
            INSERT INTO catalog.drawing_register_remarks (
              drawing_revision_id, remarks, updated_by_user_id
            )
            SELECT entry.drawing_id, entry.remarks, $3
            FROM unnest($1::uuid[], $2::text[]) AS entry(drawing_id, remarks)
            ON CONFLICT (drawing_revision_id) DO UPDATE
            SET remarks = EXCLUDED.remarks,
              updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
          `,
            [
              remarks.map(({ drawingId }) => drawingId),
              remarks.map(({ remarks }) => remarks),
              input.actorUserId,
            ]
          )
        }
      })
    },
  }
}
