import { expect, test } from "vitest"
import * as XLSX from "xlsx"

import { readDrawingQuantitySheet } from "./drawing-quantity-sheet"

test("a unit's upload changes only that unit, and blank or same quantities stay", () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Master List of Drawings"],
    [],
    ["UID", "Revision No.", "Conventional-01 Laminated Drawing Qty", "CNC-01 Laminated Drawing Qty"],
    ["M1", "03", 9, 3],
    ["M2", 0, 9, 0],
    ["M3", "00", 9, ""],
  ])
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, "List")
  const file = XLSX.write(workbook, { bookType: "xlsx", type: "buffer" }) as Buffer
  const drawings = [
    { drawingId: "d1", uid: "M1", revision: "03", copies: {} },
    { drawingId: "d2", uid: "M2", revision: "00", copies: {} },
    { drawingId: "d3", uid: "M3", revision: "00", copies: { cnc: { quantity: 2 } } },
  ]

  expect(readDrawingQuantitySheet(file, ["cnc"], drawings).changes).toEqual([
    { drawingId: "d1", quantities: [{ unit: "cnc", quantity: 3 }] },
  ])
  expect(() =>
    readDrawingQuantitySheet(file, ["cnc"], [{ ...drawings[0]!, revision: "04" }, ...drawings.slice(1)])
  ).toThrow("now Revision 04")
})
