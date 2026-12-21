import * as XLSX from "xlsx"

import { companyCalendarDetailsLimit, companyCalendarKinds, type CompanyCalendarDayInput, type CompanyCalendarKind } from "@workspace/db"
import { parseCalendarDateInput } from "@workspace/ui/lib/calendar-date"

export const companyCalendarHeadings = ["Date", "Type", "Name"] as const
/** Optional column, used only for Part Day rows. */
export const companyCalendarPartDayHeading = "Work Stops At"
/** Optional column: longer text people can open and read on the calendar. */
export const companyCalendarDetailsHeading = "Details"

const headingKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
const kindByLabel = new Map<string, CompanyCalendarKind>([
  // Old names, so files filled in before the rename still upload.
  ["partday", "PART_DAY"],
  ["celebration", "CELEBRATION"],
  ["activity", "CELEBRATION"],
  ...Object.entries(companyCalendarKinds).map(([kind, label]) => [headingKey(label), kind as CompanyCalendarKind] as const),
])

function cellDate(value: unknown) {
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value)
    if (!parsed) return null
    return parseCalendarDateInput(`${String(parsed.d).padStart(2, "0")}/${String(parsed.m).padStart(2, "0")}/${parsed.y}`)
  }
  return parseCalendarDateInput(String(value ?? "").trim().replace(/[-.]/g, "/"))
}

/** Excel time (fraction of a day), "21:00" or "9 PM" / "9:00 PM" → "HH:MM"; "" when blank; undefined when unreadable. */
function cellTime(value: unknown) {
  if (typeof value === "number") {
    const minutes = Math.round((value % 1) * 1440) % 1440
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
  }
  const raw = String(value ?? "").trim().toLowerCase()
  if (!raw) return ""
  const match = raw.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/)
  if (!match) return undefined
  let hour = Number(match[1])
  const minute = Number(match[2] ?? 0)
  if (match[3] === "pm" && hour < 12) hour += 12
  if (match[3] === "am" && hour === 12) hour = 0
  if (hour > 23 || minute > 59) return undefined
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

/** Reads the yearly calendar workbook (first sheet). All dates must be in one year. Throws one message listing every problem. */
export function readCompanyCalendarSheet(data: Buffer): { year: number; days: CompanyCalendarDayInput[] } {
  const workbook = XLSX.read(data, { type: "buffer" })
  const sheet = workbook.SheetNames[0] ? workbook.Sheets[workbook.SheetNames[0]] : undefined
  if (!sheet) throw new Error("The calendar sheet is empty.")
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false })
  const headerIndex = grid.findIndex((row) => row.some((value) => headingKey(value) === "date"))
  if (headerIndex < 0) throw new Error("No \"Date\" heading was found. Use the Company Calendar template.")
  const header = grid[headerIndex]!.map(headingKey)
  const columns = companyCalendarHeadings.map((heading) => header.indexOf(headingKey(heading)))
  const missing = companyCalendarHeadings.filter((_, index) => columns[index]! < 0)
  if (missing.length) throw new Error(`These columns are missing: ${missing.join(", ")}.`)
  const [dateColumn, typeColumn, nameColumn] = columns as [number, number, number]
  const stopsColumn = header.indexOf(headingKey(companyCalendarPartDayHeading))
  const detailsColumn = header.indexOf(headingKey(companyCalendarDetailsHeading))

  const errors: string[] = []
  const days = new Map<string, CompanyCalendarDayInput>()
  grid.slice(headerIndex + 1).forEach((row, index) => {
    const rowNumber = headerIndex + index + 2
    if (row.every((value) => String(value ?? "").trim() === "")) return
    const day = cellDate(row[dateColumn])
    const kind = kindByLabel.get(headingKey(row[typeColumn]))
    if (!day) errors.push(`Row ${rowNumber}: Date must be a date like 15-01-2027.`)
    if (!kind) errors.push(`Row ${rowNumber}: Type must be one of ${Object.values(companyCalendarKinds).join(", ")}.`)
    if (day && days.has(day)) errors.push(`Row ${rowNumber}: ${day.split("-").reverse().join("-")} appears more than once.`)
    const workStopsAt = stopsColumn < 0 ? "" : cellTime(row[stopsColumn])
    if (workStopsAt === undefined) errors.push(`Row ${rowNumber}: Work Stops At must be a time like 21:00 or 9 PM.`)
    if (kind === "PART_DAY" && workStopsAt === "") errors.push(`Row ${rowNumber}: a Partial Working Day needs Work Stops At.`)
    if (day && kind && workStopsAt !== undefined)
      days.set(day, {
        day, kind,
        name: String(row[nameColumn] ?? "").trim().slice(0, 200),
        details: detailsColumn < 0 ? "" : String(row[detailsColumn] ?? "").trim().slice(0, companyCalendarDetailsLimit),
        workStopsAt: workStopsAt || null,
      })
  })
  const years = new Set([...days.keys()].map((day) => day.slice(0, 4)))
  if (years.size > 1) errors.push(`All dates must be in one year; this file has ${[...years].sort().join(", ")}.`)
  if (errors.length) {
    const shown = errors.slice(0, 10)
    throw new Error(`${shown.join(" ")}${errors.length > shown.length ? ` …and ${errors.length - shown.length} more.` : ""}`)
  }
  if (!days.size) throw new Error("The calendar sheet has no dates.")
  return { year: Number([...years][0]), days: [...days.values()] }
}

export function companyCalendarTemplate() {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    [...companyCalendarHeadings, companyCalendarPartDayHeading, companyCalendarDetailsHeading],
    ["01-01-2027", companyCalendarKinds.WEEKLY_OFF, "Company Weekly Off"],
    ["14-01-2027", companyCalendarKinds.HOLIDAY, "Makar Sankranti", "", "Factory closed. Canteen open for staff on duty."],
    ["15-01-2027", companyCalendarKinds.WORKING_DAY, "Weekly Off shifted to 14-01-2027"],
    ["11-02-2027", companyCalendarKinds.CELEBRATION, "Pickleball Ground To Be Booked", "", "Matches start at 5 PM. Give your name to HR by 08-02-2027."],
    ["28-10-2027", companyCalendarKinds.PART_DAY, "Diwali evening", "21:00"],
  ])
  sheet["!cols"] = [{ wch: 14 }, { wch: 14 }, { wch: 40 }, { wch: 14 }, { wch: 60 }]
  XLSX.utils.book_append_sheet(workbook, sheet, "Calendar")
  return workbook
}
