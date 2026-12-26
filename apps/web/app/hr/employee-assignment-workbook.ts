import type {
  RecruitmentCombinedRoleRow,
  RecruitmentPostRow,
} from "@workspace/db"
import * as XLSX from "xlsx"
import { csvDateValue } from "../../lib/csv-date"

export const combinedJobsSheetName = "Combined Jobs"
export const individualPostsSheetName = "Individual Posts"

export type EmployeeAssignmentWorkbookRow = {
  employeeCode: string | null
  employeeEvent: "Appointed" | "Joined" | "Resigned" | "Resigned Without Process" | "Removed"
  employeeName: string | null
  joiningDate: string | null
  lastWorkingDate: string | null
  rowNumber: number
  targetCode: string
  targetType: "combined" | "individual"
}

const validEvents = new Set(["Appointed", "Joined", "Resigned", "Resigned Without Process", "Removed"])

function worksheet(rows: Array<Array<string>>, widths: number[]) {
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet["!cols"] = widths.map((wch) => ({ wch }))
  sheet["!autofilter"] = { ref: sheet["!ref"] ?? "A1:A1" }
  sheet["!freeze"] = { xSplit: 0, ySplit: 1 }
  return sheet
}

export function buildEmployeeAssignmentWorkbook(input: {
  combinedRoles: RecruitmentCombinedRoleRow[]
  posts: RecruitmentPostRow[]
}) {
  const workbook = XLSX.utils.book_new()
  const postByCode = new Map(input.posts.map((post) => [post.postCode, post]))
  const activeCombinedRoles = input.combinedRoles.filter(
    (role) => role.status === "Active" && role.vacancyCode
  )
  const combinedPostCodes = new Set(
    activeCombinedRoles.flatMap((role) => role.postCodes)
  )

  const combinedRows = activeCombinedRoles.map((role) => {
    const primaryPost = postByCode.get(
      role.primaryPostCode ?? role.postCodes[0] ?? ""
    )
    return [
      role.vacancyCode ?? "",
      role.name,
      role.postCodes.join(", "),
      primaryPost?.employeeName ?? "",
      primaryPost?.employeeCode ?? "",
      "",
      "",
      "",
      "",
      "",
    ]
  })
  const individualRows = input.posts
    .filter(
      (post) =>
        post.status !== "Inactive" && !combinedPostCodes.has(post.postCode)
    )
    .map((post) => [
      post.postCode,
      post.department,
      post.designation,
      post.employeeName ?? "",
      post.employeeCode ?? "",
      "",
      "",
      "",
      "",
      "",
    ])

  XLSX.utils.book_append_sheet(
    workbook,
    worksheet(
      [
        [
          "Combined Job Code",
          "Combined Job Name",
          "Post Codes",
          "Current Employee Name",
          "Current Employee Code",
          "Employee Name",
          "Employee Code",
          "Employment Event",
          "Joining Date",
          "Last Working Date",
        ],
        ...combinedRows,
      ],
      [20, 34, 54, 24, 20, 24, 20, 20, 20, 20]
    ),
    combinedJobsSheetName
  )
  XLSX.utils.book_append_sheet(
    workbook,
    worksheet(
      [
        [
          "Post Code",
          "Department",
          "Designation",
          "Current Employee Name",
          "Current Employee Code",
          "Employee Name",
          "Employee Code",
          "Employment Event",
          "Joining Date",
          "Last Working Date",
        ],
        ...individualRows,
      ],
      [20, 24, 28, 24, 20, 24, 20, 20, 20, 20]
    ),
    individualPostsSheetName
  )
  return workbook
}

function cell(row: unknown[], index: number) {
  return String(row[index] ?? "").trim()
}

function parseSheet(
  sheet: XLSX.WorkSheet | undefined,
  sheetName: string,
  targetType: EmployeeAssignmentWorkbookRow["targetType"],
  date1904?: boolean
) {
  if (!sheet) throw new Error(`The ${sheetName} sheet is missing.`)
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    blankrows: true,
    defval: "",
    header: 1,
    raw: false,
  })
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    blankrows: true,
    defval: "",
    header: 1,
    raw: true,
  })
  const headers = (rows[0] ?? []).map((entry) =>
    String(entry ?? "")
      .trim()
      .toLowerCase()
  )
  const targetHeader =
    targetType === "combined" ? "combined job code" : "post code"
  const requiredHeaders = [
    targetHeader,
    "employee name",
    "employee code",
    "employment event",
    "last working date",
  ]
  for (const header of requiredHeaders) {
    if (!headers.includes(header)) {
      throw new Error(`The ${sheetName} sheet is missing the ${header} column.`)
    }
  }
  const targetIndex = headers.indexOf(targetHeader)
  const employeeNameIndex = headers.indexOf("employee name")
  const employeeCodeIndex = headers.indexOf("employee code")
  const employeeEventIndex = headers.indexOf("employment event")
  const lastWorkingDateIndex = headers.indexOf("last working date")
  // Workbooks downloaded before this column existed still upload.
  const joiningDateIndex = headers.indexOf("joining date")
  const parsed: EmployeeAssignmentWorkbookRow[] = []
  const dateCell = (index: number, rowNumber: number, label: string) => {
    if (index < 0) return ""
    let dateText = cell(rows[rowNumber - 1] ?? [], index)
    const rawDate = rawRows[rowNumber - 1]?.[index]
    if (typeof rawDate === "number") {
      const decoded = XLSX.SSF.parse_date_code(rawDate, { date1904 })
      if (!decoded)
        throw new Error(
          `${sheetName} row ${rowNumber}: ${label} must be a valid date.`
        )
      dateText = `${String(decoded.d).padStart(2, "0")}-${String(decoded.m).padStart(2, "0")}-${String(decoded.y).padStart(4, "0")}`
    }
    return csvDateValue(dateText, rowNumber, `${sheetName}: ${label}`)
  }

  rows.slice(1).forEach((row, index) => {
    const rowNumber = index + 2
    const targetCode = cell(row, targetIndex)
    const employeeName = cell(row, employeeNameIndex)
    const employeeCode = cell(row, employeeCodeIndex)
    const employeeEvent = cell(row, employeeEventIndex)
    const joiningDate = dateCell(joiningDateIndex, rowNumber, "Joining Date")
    const lastWorkingDate = dateCell(lastWorkingDateIndex, rowNumber, "Last Working Date")
    if (!employeeName && !employeeCode && !employeeEvent && !joiningDate && !lastWorkingDate)
      return
    if (!targetCode) {
      throw new Error(`${sheetName} row ${rowNumber}: target code is required.`)
    }
    if (!validEvents.has(employeeEvent)) {
      throw new Error(
        `${sheetName} row ${rowNumber}: Employment Event must be Appointed, Joined, Resigned, Resigned Without Process, or Removed (appointments only).`
      )
    }
    if (employeeEvent !== "Removed" && !employeeName && !employeeCode) {
      throw new Error(
        `${sheetName} row ${rowNumber}: Employee Name or Employee Code is required.`
      )
    }
    if ((employeeEvent === "Resigned" || employeeEvent === "Resigned Without Process") && !lastWorkingDate) {
      throw new Error(
        `${sheetName} row ${rowNumber}: Last Working Date is required for ${employeeEvent}.`
      )
    }
    parsed.push({
      employeeCode: employeeCode || null,
      employeeEvent:
        employeeEvent as EmployeeAssignmentWorkbookRow["employeeEvent"],
      employeeName: employeeName || null,
      joiningDate: joiningDate || null,
      lastWorkingDate: lastWorkingDate || null,
      rowNumber,
      targetCode,
      targetType,
    })
  })
  return parsed
}

export function parseEmployeeAssignmentWorkbook(workbook: XLSX.WorkBook) {
  const combined = parseSheet(
    workbook.Sheets[combinedJobsSheetName],
    combinedJobsSheetName,
    "combined",
    workbook.Workbook?.WBProps?.date1904
  )
  const individual = parseSheet(
    workbook.Sheets[individualPostsSheetName],
    individualPostsSheetName,
    "individual",
    workbook.Workbook?.WBProps?.date1904
  )
  const assignments = [...combined, ...individual]
  if (!assignments.length) {
    throw new Error(
      "No assignments were found. Fill Employment Event for each row you want to upload."
    )
  }
  return assignments
}
