import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"
import * as XLSX from "xlsx"

import type { MasterDrawingRow } from "./master-list-of-drawings"

type CurrentDrawing = Pick<
  MasterDrawingRow,
  "drawingId" | "uid" | "revision" | "copies"
>

const text = (value: unknown) => String(value ?? "").trim()
const matchKey = (value: unknown) =>
  text(value).toLowerCase().replace(/\s+/g, " ")

export const drawingQuantityHeading = (shortLabel: string) =>
  `${shortLabel} Laminated Drawing Qty`

/**
 * Reads the downloaded list after its quantities are filled. Only the given units'
 * columns count; blank cells and unchanged rows are left alone. Throws one message
 * listing every problem.
 */
export function readDrawingQuantitySheet(
  data: Buffer,
  units: readonly ProductionFloorCode[],
  drawings: readonly CurrentDrawing[]
) {
  const workbook = XLSX.read(data, { type: "buffer" })
  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""]
  const rows = sheet
    ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: true })
    : []
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => matchKey(cell) === "uid")
  )
  if (headerIndex < 0) {
    throw new Error("The UID column is missing. Use the Excel downloaded from this screen.")
  }
  const headings = Array.from(rows[headerIndex]!, matchKey)
  const uidColumn = headings.indexOf("uid")
  const revisionColumn = headings.indexOf("revision no.")
  const unitColumns = productionFloors
    .filter(({ code }) => units.includes(code))
    .map((floor) => ({
      ...floor,
      column: headings.indexOf(matchKey(drawingQuantityHeading(floor.shortLabel))),
    }))
    .filter(({ column }) => column >= 0)
  if (!unitColumns.length) {
    throw new Error("Your unit's quantity column is missing. Use the Excel downloaded from this screen.")
  }

  const byUid = new Map(drawings.map((drawing) => [matchKey(drawing.uid), drawing]))
  const seen = new Set<string>()
  const errors: string[] = []
  const changes: {
    drawingId: string
    quantities: { unit: ProductionFloorCode; quantity: number }[]
  }[] = []
  rows.slice(headerIndex + 1).forEach((row, index) => {
    const entered = unitColumns
      .map((unit) => ({ ...unit, value: text(row[unit.column]) }))
      .filter(({ value }) => value)
    if (!entered.length) return
    const uid = matchKey(row[uidColumn])
    const at = `Row ${headerIndex + index + 2} (${text(row[uidColumn]) || "no UID"})`
    const drawing = byUid.get(uid)
    if (!drawing) return errors.push(`${at}: this UID is not in the list.`)
    if (seen.has(uid)) return errors.push(`${at}: this UID is written twice.`)
    seen.add(uid)
    const revision = revisionColumn < 0 ? "" : text(row[revisionColumn])
    if (revision && Number(revision) !== Number(drawing.revision)) {
      return errors.push(`${at}: the drawing is now Revision ${drawing.revision}. Download the list again.`)
    }
    const quantities = entered.flatMap(({ code, shortLabel, value }) => {
      if (!/^\d{1,6}$/.test(value)) {
        errors.push(`${at}: ${shortLabel} qty "${value}" must be a whole number.`)
        return []
      }
      const quantity = Number(value)
      return quantity === (drawing.copies[code]?.quantity ?? 0)
        ? []
        : [{ unit: code, quantity }]
    })
    if (quantities.length) changes.push({ drawingId: drawing.drawingId, quantities })
  })
  if (errors.length) {
    throw new Error(
      `Nothing was saved. ${errors.slice(0, 10).join(" ")}${errors.length > 10 ? ` And ${errors.length - 10} more.` : ""}`
    )
  }
  return { changes, units: unitColumns.map(({ shortLabel }) => shortLabel) }
}
