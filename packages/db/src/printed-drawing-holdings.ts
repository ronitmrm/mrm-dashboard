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
  location: string
  updatedAt: Date
  updatedBy: string | null
}

/** Units and remarks left out stay as saved. */
export type DrawingRegisterChanges = {
  drawingId: string
  holdings: {
    productionFloorCode: ProductionFloorCode
    quantity: number | null
    location: string
  }[]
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
        location: string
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
        location: row.location,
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
    /** Saves the given units and remarks of one current drawing together. */
    async saveForOrganization(
      input: DrawingRegisterChanges & {
        organizationCode: string
        actorUserId: string
      }
    ) {
      for (const holding of input.holdings) {
        if (
          !productionFloors.some(
            (floor) => floor.code === holding.productionFloorCode
          )
        ) {
          throw new PrintedDrawingHoldingError("Choose a valid production unit.")
        }
        if (
          holding.quantity === null ||
          !Number.isInteger(holding.quantity) ||
          holding.quantity < 0 ||
          holding.quantity > 2147483647
        ) {
          throw new PrintedDrawingHoldingError(
            "Enter a whole number of copies, zero or more."
          )
        }
        if (holding.location.trim().length > 200) {
          throw new PrintedDrawingHoldingError(
            "Keep the storage location within 200 characters."
          )
        }
      }
      if ((input.remarks?.trim().length ?? 0) > 500) {
        throw new PrintedDrawingHoldingError(
          "Keep the remarks within 500 characters."
        )
      }
      await withTransaction(pool, async (client) => {
        const drawing = await client.query(
          `
          SELECT revision.id
          FROM catalog.drawing_revisions revision
          JOIN core.organizations organization ON organization.id = revision.organization_id
          WHERE revision.id::text = $2
            AND lower(organization.code) = lower($1)
            AND (revision.is_current OR (
              revision.source_system = 'legacy-drawing-baseline'
              AND revision.status = 'Draft' AND revision.file_id IS NULL
              AND revision.source_payload ->> 'filePending' = 'true'
            ))
        `,
          [input.organizationCode.trim(), input.drawingId]
        )
        if (!drawing.rowCount) {
          throw new PrintedDrawingHoldingError(
            "This drawing is no longer in the current list. Refresh and choose its current revision."
          )
        }
        for (const holding of input.holdings) {
          await client.query(
            `
            INSERT INTO catalog.printed_drawing_holdings (
              drawing_revision_id, production_floor_code, quantity, location, updated_by_user_id
            ) VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (drawing_revision_id, production_floor_code) DO UPDATE
            SET quantity = EXCLUDED.quantity, location = EXCLUDED.location,
              updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
          `,
            [
              input.drawingId,
              holding.productionFloorCode,
              holding.quantity,
              holding.location.trim(),
              input.actorUserId,
            ]
          )
        }
        if (input.remarks !== undefined) {
          await client.query(
            `
            INSERT INTO catalog.drawing_register_remarks (
              drawing_revision_id, remarks, updated_by_user_id
            ) VALUES ($1, $2, $3)
            ON CONFLICT (drawing_revision_id) DO UPDATE
            SET remarks = EXCLUDED.remarks,
              updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
          `,
            [input.drawingId, input.remarks.trim(), input.actorUserId]
          )
        }
      })
    },
  }
}
