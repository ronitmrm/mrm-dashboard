import { assetHistoryBatchLimit, type AssetHistoryRow } from "@workspace/db"
import { csvDateValue } from "../csv-date"
import { csvValue, type MasterCsvRow } from "../master-data-csv"

const events = ["PURCHASE", "RENEWAL"] as const

export function assetHistoryCsvRows(rows: MasterCsvRow[]): AssetHistoryRow[] {
  if (rows.length > assetHistoryBatchLimit)
    throw new Error(
      `Upload at most ${assetHistoryBatchLimit.toLocaleString("en-IN")} rows at a time.`
    )
  return rows.map((row, index) => {
    const rowNumber = index + 2
    const fail = (message: string): never => {
      throw new Error(`CSV row ${rowNumber}: ${message}`)
    }
    const value = (key: string) => csvValue(row, key)
    const unitId = value("Unit ID") || fail("Unit ID is required.")
    const event =
      events.find((name) => name === value("Event").toUpperCase()) ??
      fail("Event must be PURCHASE or RENEWAL.")
    const date =
      csvDateValue(value("Date"), rowNumber, "Date") ||
      fail("Date is required.")
    const cost = value("Cost").replaceAll(",", "") || null
    if (cost !== null && !/^\d+(?:\.\d{1,2})?$/.test(cost))
      fail("Cost must be a number, with at most two decimal places.")
    if (
      event === "PURCHASE" &&
      (cost || value("Vendor") || value("Bill Number") || value("Remark"))
    )
      fail("Cost, Vendor, Bill Number and Remark are only for RENEWAL rows.")
    return {
      event,
      unitId,
      date,
      cost,
      vendor: value("Vendor") || null,
      billNumber: value("Bill Number") || null,
      remark: value("Remark") || null,
    }
  })
}
