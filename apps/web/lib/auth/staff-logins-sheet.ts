import * as XLSX from "xlsx"

import { isValidLoginId, normalizeLoginId } from "./login-id"

const headings = [
  "Employee Code",
  "Employee Name",
  "Department",
  "Designation",
  "Login ID",
  "Password",
  "Role",
  "Second Role",
] as const
const optionalHeadings: readonly string[] = ["Employee Name", "Department", "Designation", "Second Role"]

type SheetEmployee = {
  departments: string[]
  designations: string[]
  employeeCode: string
  employeeName: string
  linkedUserId: string | null
  organizationId: string
}
type SheetRole = { key: string; name: string }

export type StaffLogin = {
  email: string
  employeeCode: string
  name: string
  organizationId: string
  password: string
  roleKeys: string[]
}

const text = (value: unknown) => String(value ?? "").trim()
const matchKey = (value: unknown) => text(value).toLowerCase().replace(/\s+/g, " ")

/** Everyone without a login, ready to fill in, plus the role names to copy from. */
export function staffLoginsTemplate(employees: readonly SheetEmployee[], roles: readonly SheetRole[]) {
  const workerRole = roles.find(({ key }) => key === "worker")?.name ?? ""
  const sheet = XLSX.utils.aoa_to_sheet([
    [...headings],
    ...employees
      .filter(({ linkedUserId }) => !linkedUserId)
      .map((employee) => [
        employee.employeeCode,
        employee.employeeName,
        employee.departments.join(", "),
        employee.designations.join(", "),
        "",
        "",
        employee.designations.every((name) => matchKey(name) === "worker") ? workerRole : "",
        "",
      ]),
  ])
  sheet["!cols"] = [14, 30, 34, 24, 22, 18, 44, 44].map((wch) => ({ wch }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, "Logins")
  const roleSheet = XLSX.utils.aoa_to_sheet([["Role names to copy"], ...roles.map(({ name }) => [name])])
  roleSheet["!cols"] = [{ wch: 60 }]
  XLSX.utils.book_append_sheet(workbook, roleSheet, "Roles")
  return workbook
}

/**
 * Reads the filled sheet. Rows without Login ID and Password are left for later and
 * people who already have a login are not touched. Throws one message listing every problem.
 */
export function readStaffLoginsSheet(
  data: Buffer,
  context: { employees: readonly SheetEmployee[]; roles: readonly SheetRole[]; takenLoginIds: readonly string[] }
) {
  const workbook = XLSX.read(data, { type: "buffer" })
  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""]
  if (!sheet) throw new Error("The Excel file is empty.")
  // Shown text, so a password typed as a number or with leading zeros reads as it looks.
  const [header = [], ...rows] = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, blankrows: true })
  const columns = new Map(header.map((value, index) => [matchKey(value), index]))
  const missing = headings.filter((heading) => !optionalHeadings.includes(heading) && !columns.has(matchKey(heading)))
  if (missing.length) throw new Error(`These columns are missing: ${missing.join(", ")}. Use the downloaded Excel.`)

  const employees = new Map(context.employees.map((employee) => [matchKey(employee.employeeCode), employee]))
  const roles = new Map(context.roles.map(({ key, name }) => [matchKey(name), key]))
  const loginIds = new Set(context.takenLoginIds.map((loginId) => loginId.toLowerCase()))
  const codes = new Set<string>()
  const errors: string[] = []
  const logins: StaffLogin[] = []
  let alreadyHaveLogin = 0
  let leftBlank = 0

  rows.forEach((row, index) => {
    const cell = (heading: (typeof headings)[number]) => text(row[columns.get(matchKey(heading)) ?? -1])
    const code = cell("Employee Code")
    const typedLoginId = cell("Login ID")
    const password = cell("Password")
    if (!code && !typedLoginId && !password) return
    if (!typedLoginId && !password) {
      leftBlank += 1
      return
    }
    const problem = (message: string) => errors.push(`Row ${index + 2} (${code || "no code"}): ${message}`)
    const employee = employees.get(matchKey(code))
    if (!employee) return problem("no working employee has this Employee Code.")
    if (codes.has(matchKey(code))) return problem("this Employee Code is in the file twice.")
    codes.add(matchKey(code))
    if (employee.linkedUserId) {
      alreadyHaveLogin += 1
      return
    }

    const before = errors.length
    const email = normalizeLoginId(typedLoginId)
    if (!isValidLoginId(email)) problem("Login ID is missing or has a space or sign that is not allowed.")
    else if (loginIds.has(email)) problem(`Login ID ${typedLoginId} is already used.`)
    loginIds.add(email)
    if (password.length < 6 || password.length > 128) problem("Password must have at least 6 characters.")
    const roleNames = [cell("Role"), cell("Second Role")].filter(Boolean)
    if (!roleNames.length) problem("Role is missing.")
    const roleKeys = roleNames.flatMap((name) => {
      const key = roles.get(matchKey(name))
      if (!key) problem(`there is no role named "${name}".`)
      return key ? [key] : []
    })
    if (errors.length > before) return
    logins.push({
      email,
      employeeCode: employee.employeeCode,
      name: employee.employeeName,
      organizationId: employee.organizationId,
      password,
      roleKeys: [...new Set(roleKeys)],
    })
  })

  if (errors.length) {
    const shown = errors.slice(0, 10).join(" ")
    throw new Error(`No login was made. ${shown}${errors.length > 10 ? ` …and ${errors.length - 10} more.` : ""}`)
  }
  if (!logins.length && !alreadyHaveLogin) throw new Error("No row has a Login ID and Password filled in.")
  return { alreadyHaveLogin, leftBlank, logins }
}
