import type { PastEmploymentInput, PastEmploymentRow } from "@workspace/db"

import { csvDateValue } from "./csv-date"
import { csvValue, type MasterCsvRow } from "./master-data-csv"

export const pastEmploymentCsvColumns = [
  "Assignment ID", "Employee ID", "Employee Name", "Department", "Designation",
  "Joined", "Left", "Exit Type", "Reason",
]

const exitTypes = {
  "": "Unspecified",
  unspecified: "Unspecified",
  resigned: "Resigned",
  "resigned without process": "Left Without Process",
  "probation not confirmed": "Probation Not Confirmed",
  "role changed": "Role Changed",
} as const

export function pastEmploymentCsvRow(row: PastEmploymentRow) {
  return {
    "Assignment ID": row.assignmentId, "Employee ID": row.employeeCode, "Employee Name": row.employeeName,
    Department: row.department, Designation: row.designation, Joined: row.joinedOn, Left: row.endedOn,
    "Exit Type": row.exitType === "Left Without Process" ? "Resigned Without Process" : row.exitType === "Unspecified" ? "" : row.exitType,
    Reason: row.exitNote,
  }
}

export function pastEmploymentInputFromCsvRow(row: MasterCsvRow, rowNumber: number): PastEmploymentInput {
  const problem = (message: string) => new Error(`CSV row ${rowNumber}: ${message} No rows were imported.`)
  const assignmentId = csvValue(row, "Assignment ID")
  const employeeCode = csvValue(row, "Employee ID")
  const employeeName = csvValue(row, "Employee Name")
  const joinedOn = csvDateValue(csvValue(row, "Joined"), rowNumber, "Joined") || null
  const endedOn = csvDateValue(csvValue(row, "Left"), rowNumber, "Left")
  const exitType = csvValue(row, "Exit Type").toLowerCase()
  if (assignmentId && !/^[0-9a-f-]{36}$/i.test(assignmentId)) throw problem("Keep the Assignment ID as downloaded, or leave it blank for a new row.")
  if (!/^\d+$/.test(employeeCode)) throw problem("Employee ID must be a number.")
  if (!employeeName) throw problem("Employee Name is required.")
  if (!endedOn) throw problem("Left date is required. Without it the person would show as working now.")
  if (joinedOn && joinedOn > endedOn) throw problem("Joined date is after the Left date.")
  if (!(exitType in exitTypes)) throw problem("Exit Type must be Resigned, Resigned Without Process, Probation Not Confirmed, Role Changed or blank.")
  return {
    assignmentId: assignmentId.toLowerCase() || null, rowNumber, employeeCode, employeeName, joinedOn, endedOn,
    department: csvValue(row, "Department"), designation: csvValue(row, "Designation"),
    exitType: exitTypes[exitType as keyof typeof exitTypes], exitNote: csvValue(row, "Reason"),
  }
}
