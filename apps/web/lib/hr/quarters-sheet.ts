import * as XLSX from "xlsx"

import type { QuartersRoom, QuartersStayInput } from "@workspace/db"

const headingKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
const text = (value: unknown) => String(value ?? "").trim()
const notAvailable = (value: string) => /^(na|n\/a|-)?$/i.test(value)

/** Excel serial dates, Date cells and dd/mm/yyyy text to yyyy-mm-dd. */
function isoDate(value: unknown) {
  if (typeof value === "number") {
    const parts = XLSX.SSF.parse_date_code(value)
    return parts ? `${parts.y}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}` : null
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text(value))
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : null
}

const displayDate = (value: string) => value.split("-").reverse().join("/")

/** The sheet whose header row (within the first rows) has every one of the headings, with a reader by heading. */
function findTable(workbook: XLSX.WorkBook, headings: string[]) {
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name]
    if (!sheet?.["!ref"]) continue
    const range = XLSX.utils.decode_range(sheet["!ref"])
    const value = (row: number, column: number) => sheet[XLSX.utils.encode_cell({ r: row, c: column })]?.v
    for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 10); row += 1) {
      const columnOf = new Map<string, number>()
      for (let column = range.s.c; column <= range.e.c; column += 1) {
        const key = headingKey(value(row, column))
        if (key && !columnOf.has(key)) columnOf.set(key, column)
      }
      if (headings.every((heading) => columnOf.has(headingKey(heading)))) {
        return {
          name,
          firstRow: row + 1,
          lastRow: range.e.r,
          at: (rowIndex: number, ...names: string[]) => {
            const column = names.map((heading) => columnOf.get(headingKey(heading))).find((index) => index !== undefined)
            return column === undefined ? undefined : value(rowIndex, column)
          },
        }
      }
    }
  }
  return null
}

/**
 * Reads HR's Staff Quarters workbook: the in/out register (Emp Code, Emp Name, Room No., Joining Date, Leaving Date …)
 * and the room list (Room No., Floor No., Category, Minimum No. Of People / Room).
 * Returns notes for rows it skipped or corrected so HR can check them.
 */
export function readQuartersWorkbook(data: Buffer) {
  const workbook = XLSX.read(data, { type: "buffer" })
  const register = findTable(workbook, ["Emp Code", "Emp Name", "Room No.", "Joining Date"])
  if (!register) throw new Error("No sheet with Emp Code, Emp Name, Room No. and Joining Date headings was found.")
  const structure = findTable(workbook, ["Room No.", "Category"])

  const rooms = new Map<string, QuartersRoom>()
  if (structure && structure.name !== register.name) {
    for (let row = structure.firstRow; row <= structure.lastRow; row += 1) {
      const roomNo = text(structure.at(row, "Room No."))
      if (!roomNo) continue
      rooms.set(roomNo, {
        roomNo,
        floor: text(structure.at(row, "Floor No.", "Floor")),
        category: text(structure.at(row, "Category")),
        capacity: Math.max(0, Math.round(Number(structure.at(row, "Minimum No. Of People/ Room", "Minimum No. Of People / Room", "Capacity")) || 0)),
      })
    }
  }

  const notes: string[] = []
  const stays: QuartersStayInput[] = []
  const seen = new Set<string>()
  for (let row = register.firstRow; row <= register.lastRow; row += 1) {
    const personName = text(register.at(row, "Emp Name", "Name"))
    if (!personName) continue
    const where = `Row ${row + 1} (${personName})`
    const roomNo = text(register.at(row, "Room No."))
    const inDate = isoDate(register.at(row, "Joining Date"))
    if (!roomNo || !inDate) {
      notes.push(`${where}: skipped (no ${roomNo ? "Joining Date" : "Room No."})`)
      continue
    }
    const code = text(register.at(row, "Emp Code"))
    const outValue = register.at(row, "Leaving Date")
    const outDate = isoDate(outValue)
    if (text(outValue) && !outDate) notes.push(`${where}: Leaving Date "${text(outValue)}" not understood; kept as still inside.`)
    const stay: QuartersStayInput = {
      roomNo,
      employeeCode: notAvailable(code) ? null : code,
      personName,
      gender: notAvailable(text(register.at(row, "Gender"))) ? "" : text(register.at(row, "Gender")),
      age: notAvailable(text(register.at(row, "Age"))) ? "" : text(register.at(row, "Age")),
      workLocation: notAvailable(text(register.at(row, "Location"))) ? "" : text(register.at(row, "Location")),
      mobile: text(register.at(row, "Mobile No.", "Mobile")),
      aadhaar: text(register.at(row, "Aadhaar Card No", "Aadhaar No", "Aadhaar")),
      familyOfCode: null,
      inDate,
      inRemark: text(register.at(row, "Joining Remark")),
      outDate,
      outRemark: text(register.at(row, "Leaving Remark", "Leaving Remark2")),
    }
    const key = [stay.employeeCode ?? "", personName.toLowerCase(), roomNo, inDate, outDate ?? ""].join("|")
    if (seen.has(key)) {
      notes.push(`${where}: skipped (same person, room and dates as an earlier row)`)
      continue
    }
    seen.add(key)
    if (outDate && outDate < inDate) {
      notes.push(`${where}: Leaving Date ${displayDate(outDate)} is before Joining Date ${displayDate(inDate)}; In date set to the Leaving Date.`)
      stay.inRemark = [stay.inRemark, `Sheet Joining Date was ${displayDate(inDate)}`].filter(Boolean).join(". ")
      stay.inDate = outDate
    }
    if (!rooms.has(roomNo)) rooms.set(roomNo, { roomNo, floor: "", category: "", capacity: 0 })
    stays.push(stay)
  }
  if (!stays.length) throw new Error("No people were found in the register.")

  // Family without an Emp Code: link to the one employee in the same room with the same mobile number.
  const codesByRoomMobile = new Map<string, Set<string>>()
  for (const stay of stays) {
    if (!stay.employeeCode || !stay.mobile) continue
    const key = `${stay.roomNo}|${stay.mobile}`
    codesByRoomMobile.set(key, (codesByRoomMobile.get(key) ?? new Set()).add(stay.employeeCode))
  }
  for (const stay of stays) {
    if (stay.employeeCode || !stay.mobile) continue
    const codes = codesByRoomMobile.get(`${stay.roomNo}|${stay.mobile}`)
    if (codes?.size === 1) stay.familyOfCode = [...codes][0]!
  }

  return {
    rooms: [...rooms.values()].sort((left, right) => left.roomNo.localeCompare(right.roomNo, undefined, { numeric: true })),
    stays,
    notes,
  }
}
