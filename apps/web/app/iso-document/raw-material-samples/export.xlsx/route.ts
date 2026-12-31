import * as XLSX from "xlsx"

import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples } from "@/lib/material-samples"
import { xlsxResponse } from "@/lib/xlsx-response"

export const dynamic = "force-dynamic"

export async function GET() {
  const { samples } = await openMaterialSamples()
  const rows = await samples.list()
  const sheet = XLSX.utils.aoa_to_sheet([
    [rawMaterialSampleList.title],
    [`Document No.: ${rawMaterialSampleList.number}`],
    [],
    ["Sr. No.", "Code", "Type", "Description", "Quantity", "Location"],
    ...rows.map((row, index) => [
      index + 1, row.code, row.sampleType, row.description, row.quantity, row.location,
    ]),
  ])
  sheet["!cols"] = [8, 20, 12, 18, 10, 12].map((wch) => ({ wch }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, rawMaterialSampleList.title)
  return xlsxResponse(workbook, `${rawMaterialSampleList.number}-raw-material-sample-list.xlsx`)
}
