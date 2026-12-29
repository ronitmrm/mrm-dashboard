import {
  createPrintedDrawingHoldingsRepository,
  createProductPortfolioRepository,
} from "@workspace/db"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

import { readAuthEnvironment } from "@/lib/auth/auth"

export type DrawingUnitCopies = { quantity: number; location: string }

/** One row per current drawing, with every unit's copies side by side. */
export async function loadMasterListOfDrawings() {
  const connectionString = readAuthEnvironment().connectionString
  const drawings = createProductPortfolioRepository({ connectionString })
  const holdings = createPrintedDrawingHoldingsRepository({ connectionString })
  const [revisions, copies, remarks] = await Promise.all([
    drawings
      .listDrawingRevisionsForOrganization("MRMPL")
      .finally(() => drawings.close()),
    Promise.all([
      holdings.listForOrganization("MRMPL"),
      holdings.listRemarksForOrganization("MRMPL"),
    ]).finally(() => holdings.close()),
  ]).then(([rows, [held, notes]]) => [rows, held, notes] as const)

  const copiesByDrawing = new Map<
    string,
    Partial<Record<ProductionFloorCode, DrawingUnitCopies>>
  >()
  for (const { drawingId, productionFloorCode, quantity, location } of copies) {
    copiesByDrawing.set(drawingId, {
      ...copiesByDrawing.get(drawingId),
      [productionFloorCode]: { quantity, location },
    })
  }

  return revisions
    .filter((row) => row.current || row.pendingUpload)
    .map((row, index) => ({
      srNo: index + 1,
      drawingId: row.drawingId,
      uid: row.uid,
      partName: row.itemDescription,
      drawingNumber: row.drawingNumber,
      revision: row.revision,
      revisionDate: row.effectiveOn,
      pendingUpload: row.pendingUpload,
      fileName: row.fileName,
      mediaType: row.mediaType,
      copies: copiesByDrawing.get(row.drawingId) ?? {},
      remarks: remarks.get(row.drawingId) ?? "",
    }))
}

export type MasterDrawingRow = Awaited<
  ReturnType<typeof loadMasterListOfDrawings>
>[number]
