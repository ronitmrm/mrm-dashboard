import { expect, test } from "vitest"

import { parseTemplateUpload } from "./template-upload"

const upload = (rows: string) => parseTemplateUpload(
  "rm_inward", "rm.csv",
  Buffer.from(`jcNo,rmInwardDate,rmInwardKg,Gross Kg incl crates,1.45 kg crates,1.1 kg crates,0.9 kg crates\n${rows}`).toString("base64"),
  new Set(["rm_inward"])
)

test("RM CSV takes crates off the gross weight and names repeated weights", () => {
  const batch = upload("P1,27-12-2026,,300,1,3,2\nP1,27-12-2026,150,,,,\nP1,27-12-2026,,300,1,3,2\n")
  expect(batch.rows.map((row) => row.rmInwardKg)).toEqual([293.45, 150])
  expect(batch.duplicateRmRows).toEqual(["row 4 (Job Card P1, 293.45 kg)"])
  expect(() => upload("P1,27-12-2026,300,300,1,,\n")).toThrow("Row 2: Fill either")
  expect(() => upload("P1,27-12-2026,,300,,,\n")).toThrow("Enter 0 if there were no crates")
})
