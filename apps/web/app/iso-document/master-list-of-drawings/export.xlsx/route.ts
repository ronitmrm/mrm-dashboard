import { productionFloors } from "@workspace/db/production-floors"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import * as XLSX from "xlsx"

import { requireCapability } from "@/lib/auth/require-capability"
import { drawingQuantityHeading } from "@/lib/drawing-quantity-sheet"
import { masterListOfDrawings } from "@/lib/iso-documents"
import { loadMasterListOfDrawings } from "@/lib/master-list-of-drawings"
import { xlsxResponse } from "@/lib/xlsx-response"

export const dynamic = "force-dynamic"

export async function GET() {
  await requireCapability(
    "pricing.drawing_history.read",
    masterListOfDrawings.href
  )
  const rows = await loadMasterListOfDrawings()
  const sheet = XLSX.utils.aoa_to_sheet([
    [masterListOfDrawings.title],
    [`Document No.: ${masterListOfDrawings.number}`],
    [],
    [
      "Sr. No.",
      "Part Name",
      "UID",
      "Drawing No.",
      "Revision No.",
      "Rev Date",
      ...productionFloors.map((floor) =>
        drawingQuantityHeading(floor.shortLabel)
      ),
      "Remarks",
    ],
    ...rows.map((row) => [
      row.srNo,
      row.partName,
      row.uid,
      row.drawingNumber,
      row.revision,
      row.revisionDate ? formatCalendarDate(row.revisionDate) : "",
      ...productionFloors.map((floor) => row.copies[floor.code]?.quantity ?? 0),
      row.remarks,
    ]),
  ])
  sheet["!cols"] = [8, 48, 12, 14, 12, 12, 32, 32, 28, 28, 30].map((wch) => ({
    wch,
  }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, "Master List of Drawings")
  return xlsxResponse(workbook, `${masterListOfDrawings.number}-master-list-of-drawings.xlsx`)
}
