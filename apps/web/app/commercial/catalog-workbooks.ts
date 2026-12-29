import type { WebsiteProductRow } from "@workspace/db"
import * as XLSX from "xlsx"

import {
  websiteProductFields,
  websiteProductValue,
} from "./website-products/fields"

export const websiteProductFilename = "website-product-data.xlsx"

export function buildWebsiteProductWorkbook(rows: WebsiteProductRow[]) {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    websiteProductFields.map((field) => field.header),
    ...rows.map((row) =>
      websiteProductFields.map((field) => websiteProductValue(row, field.key))
    ),
  ])
  sheet["!cols"] = websiteProductFields.map((field) => ({
    wch: Math.max(16, field.label.length + 4),
  }))
  XLSX.utils.book_append_sheet(workbook, sheet, "Website Product Data")
  return workbook
}
