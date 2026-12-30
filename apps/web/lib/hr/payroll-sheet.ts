import * as XLSX from "xlsx"

import { salarySheetColumns, salaryUserTypes, type SalaryFigures, type SalarySlipDetails, type SalaryUserType } from "@workspace/db"

export const salarySheetHeadings = ["Emp Code", "Emp Name", "User Type", ...salarySheetColumns.map(({ label }) => label)]

/** Used on the slip and for the bonus when present; the upload works without them. */
const slipDetailHeadings = {
  totalWorkingHours: "Total Working Hours", lateEntryHours: "Late Entry Hours", earlyLeaveHours: "Early Leave Hours",
  otherDeductionHours: "Other Deduction Hours", perHourRate: "Per Hour Rate", perDaySalary: "Per Day Salary", bankName: "Bank Name", accountNumber: "Account Number",
} as const
/** A bonus HR has already paid with this month's salary. Optional column, included in the sheet's Gross Earning and Net Pay. */
const paidBonusHeading = "Yrly Bonus"

export type SalarySheetRow = {
  rowNumber: number
  employeeCode: string
  employeeName: string
  userType: SalaryUserType
  /** From the sheet's optional columns; for months before the joining date in Employee Master. */
  department?: string
  designation?: string
  /** Without the bonus: Gross Earning and Net Pay have it taken out. */
  figures: SalaryFigures
  paidBonus: number
}

type SalarySheetColumn = (typeof salarySheetColumns)[number]
type AmountColumn = Exclude<SalarySheetColumn, { kind: "hours" }>
export const amountColumns = salarySheetColumns.filter((column): column is AmountColumn => column.kind !== "hours")
const keysOfKind = (kind: AmountColumn["kind"]) => amountColumns.filter((column) => column.kind === kind).map(({ key }) => key)
const deductionKeys = keysOfKind("deduction")
const earningKeys = keysOfKind("earning")
const headingKey = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
const round2 = (value: number) => Math.round(value * 100) / 100

function hoursText(cell: XLSX.CellObject | undefined) {
  if (!cell || cell.v === undefined || cell.v === "") return "0:00"
  if (typeof cell.v !== "number") return String(cell.v).trim() || "0:00"
  // Time-formatted cells hold a fraction of a day; plain numbers are hours.
  if (!/h/i.test(cell.z?.toString() ?? "")) return String(round2(cell.v))
  const minutes = Math.round(cell.v * 24 * 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`
}

function amount(cell: XLSX.CellObject | undefined) {
  const value = cell?.v
  if (value === undefined || value === "") return 0
  if (typeof value === "number") return round2(value)
  const text = String(value).replace(/[,\s₹]/g, "")
  if (text === "" || text === "-") return 0
  const parsed = Number(text)
  return Number.isFinite(parsed) ? round2(parsed) : null
}

/** Reads the first sheet of HR's monthly salary workbook. Throws one message listing every problem found. */
export function readSalarySheet(data: Buffer): SalarySheetRow[] {
  const workbook = XLSX.read(data, { type: "buffer", cellNF: true })
  const sheet = workbook.SheetNames[0] ? workbook.Sheets[workbook.SheetNames[0]] : undefined
  if (!sheet?.["!ref"]) throw new Error("The salary sheet is empty.")
  const range = XLSX.utils.decode_range(sheet["!ref"])
  const cell = (row: number, column: number): XLSX.CellObject | undefined => sheet[XLSX.utils.encode_cell({ r: row, c: column })]

  let headerRow = -1
  for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 10) && headerRow < 0; row += 1) {
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      if (headingKey(cell(row, column)?.v) === "empcode") headerRow = row
    }
  }
  if (headerRow < 0) throw new Error("No \"Emp Code\" heading was found. Use the Salary Sheet template.")
  const columnOf = new Map<string, number>()
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const key = headingKey(cell(headerRow, column)?.v)
    if (key && !columnOf.has(key)) columnOf.set(key, column)
  }
  const missing = salarySheetHeadings.filter((heading) => !columnOf.has(headingKey(heading)))
  if (missing.length) throw new Error(`These columns are missing: ${missing.join(", ")}.`)
  const at = (row: number, heading: string) => cell(row, columnOf.get(headingKey(heading))!)

  const detailsAt = (row: number): SalarySlipDetails => {
    const optional = (heading: string) => columnOf.has(headingKey(heading)) ? at(row, heading) : undefined
    const hours = (heading: string) => columnOf.has(headingKey(heading)) ? hoursText(at(row, heading)) : undefined
    const account = String(optional(slipDetailHeadings.accountNumber)?.v ?? "").replace(/[^a-z0-9]/gi, "")
    return {
      totalWorkingHours: hours(slipDetailHeadings.totalWorkingHours), lateEntryHours: hours(slipDetailHeadings.lateEntryHours),
      earlyLeaveHours: hours(slipDetailHeadings.earlyLeaveHours), otherDeductionHours: hours(slipDetailHeadings.otherDeductionHours),
      perHourRate: amount(optional(slipDetailHeadings.perHourRate)) || undefined,
      perDaySalary: amount(optional(slipDetailHeadings.perDaySalary)) || undefined,
      bankName: String(optional(slipDetailHeadings.bankName)?.v ?? "").trim() || undefined,
      accountLast4: account.length > 4 ? account.slice(-4) : undefined,
    }
  }

  const textAt = (row: number, heading: string) =>
    columnOf.has(headingKey(heading)) ? String(at(row, heading)?.v ?? "").trim() || undefined : undefined

  const errors: string[] = []
  const rows: SalarySheetRow[] = []
  const seen = new Set<string>()
  for (let row = headerRow + 1; row <= range.e.r; row += 1) {
    const employeeCode = String(at(row, "Emp Code")?.v ?? "").trim()
    if (!employeeCode) continue
    const rowNumber = row + 1
    const where = `Row ${rowNumber} (Emp Code ${employeeCode})`
    if (seen.has(employeeCode)) errors.push(`${where}: this Emp Code appears more than once.`)
    seen.add(employeeCode)
    const userTypeText = String(at(row, "User Type")?.v ?? "").trim().toLowerCase()
    const userType = salaryUserTypes.find((type) => type.toLowerCase() === userTypeText)
    if (!userType) errors.push(`${where}: User Type must be Employee or Worker.`)
    const figures: Record<string, number | string> = {}
    for (const column of salarySheetColumns) {
      if (column.kind === "hours") {
        figures[column.key] = hoursText(at(row, column.label))
        continue
      }
      const value = amount(at(row, column.label))
      if (value === null) errors.push(`${where}: ${column.label} is not a number.`)
      figures[column.key] = value ?? 0
    }
    const typed = figures as unknown as SalaryFigures
    const paidBonus = columnOf.has(headingKey(paidBonusHeading)) ? amount(at(row, paidBonusHeading)) : 0
    if (paidBonus === null) errors.push(`${where}: ${paidBonusHeading} is not a number.`)
    const deductions = deductionKeys.reduce((total, key) => total + typed[key], 0)
    if (Math.abs(deductions - typed.totalDeduction) > 1) {
      errors.push(`${where}: deductions add up to ${round2(deductions)} but Total Ded. is ${typed.totalDeduction}.`)
    }
    if (Math.abs(typed.grossEarning - typed.totalDeduction - typed.netPay) > 1) {
      errors.push(`${where}: Gross Earning minus Total Ded. is ${round2(typed.grossEarning - typed.totalDeduction)} but Net Pay is ${typed.netPay}.`)
    }
    if (earningKeys.reduce((total, key) => total + typed[key], paidBonus ?? 0) > typed.grossEarning + 1) {
      errors.push(`${where}: Overtime, Extra Hours, Leave Encashment, Travel and Yrly Bonus add up to more than Gross Earning.`)
    }
    if (userType) {
      typed.details = detailsAt(row)
      typed.grossEarning = round2(typed.grossEarning - (paidBonus ?? 0))
      typed.netPay = round2(typed.netPay - (paidBonus ?? 0))
      rows.push({ rowNumber, employeeCode, employeeName: String(at(row, "Emp Name")?.v ?? "").trim(), userType,
        department: textAt(row, "Department"), designation: textAt(row, "Designation"), figures: typed, paidBonus: paidBonus ?? 0 })
    }
  }
  if (errors.length) {
    const shown = errors.slice(0, 10)
    throw new Error(`${shown.join(" ")}${errors.length > shown.length ? ` …and ${errors.length - shown.length} more.` : ""}`)
  }
  if (!rows.length) throw new Error("The salary sheet has no employee rows.")
  return rows
}

/** Earned salary for the days worked: Gross Earning without the separately listed earnings. */
export const earnedSalary = (figures: SalaryFigures) =>
  round2(figures.grossEarning - earningKeys.reduce((total, key) => total + figures[key], 0))

export function salarySheetTemplate() {
  const workbook = XLSX.utils.book_new()
  const headings = [...salarySheetHeadings, ...Object.values(slipDetailHeadings)]
  const sheet = XLSX.utils.aoa_to_sheet([headings])
  sheet["!cols"] = headings.map((heading) => ({ wch: Math.max(10, heading.length + 2) }))
  XLSX.utils.book_append_sheet(workbook, sheet, "Salary")
  return workbook
}
