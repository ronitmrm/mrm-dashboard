import type { RecruitmentPostRow } from "@workspace/db"
import {
  isShopFloorDepartment,
  productionFloorFromDepartment,
  productionFloors,
  workerFloorCodes,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"

import { istDateValue } from "./date-time"

export type SharedEmployeeMasterRow = {
  department: string
  departmentCode: string | null
  designation: string
  doj: string | null
  empId: string
  employeeName: string
  employeeType: string
  location: string
  postCode: string
  status: "Active" | "Leaving"
  terminatedDate: string | null
}

export function sharedEmployeeMasterRows(
  posts: readonly RecruitmentPostRow[]
): SharedEmployeeMasterRow[] {
  const rows: SharedEmployeeMasterRow[] = []

  for (const post of posts) {
    const employeeName = post.employeeName?.trim() ?? ""
    const empId = post.employeeCode?.trim() || employeeName
    if (!empId || !employeeName) continue
    if (post.status !== "Occupied" && post.status !== "Resigned") continue

    rows.push({
      department: post.department,
      departmentCode: post.departmentCode,
      designation: post.designation,
      doj: post.joiningDate,
      empId,
      employeeName,
      employeeType: post.designation,
      location: post.department,
      postCode: post.postCode,
      status: post.status === "Resigned" ? "Leaving" : "Active",
      terminatedDate: post.lastWorkingDate,
    })
  }

  return rows.sort(
    (left, right) =>
      left.employeeName.localeCompare(right.employeeName, "en-IN", {
        numeric: true,
      }) ||
      left.postCode.localeCompare(right.postCode, "en-IN", { numeric: true })
  )
}

const machinistDepartmentCodes = new Set(["PPC-CVM", "PPC-CV02M", "PPC-FGM"])

const qualityDepartmentCodes = new Set([
  "PPC-CVIQ",
  "PPC-CV02IQ",
  "PPC-CNCIQ",
  "PPC-FGIQ",
])

const plannerDepartmentCodes = new Set([
  "PPC-CV",
  "PPC-CV02",
  "PPC-CNC",
  "PPC-FG",
])

type EmployeeOptionSource = {
  department?: unknown
  departmentCode?: unknown
  designation?: unknown
  employeeCode?: unknown
  empId?: unknown
  employeeName?: unknown
  lastWorkingDate?: string | null
  status?: unknown
  terminatedDate?: string | null
}

export type EmployeeOption = {
  code: string
  name: string
}

function isMachinistEmployee(row: {
  department?: unknown
  departmentCode?: unknown
  designation?: unknown
}) {
  const designation = String(row.designation)
  if (/\bmanagement\b/i.test(designation)) return false
  return (
    /machinist/i.test(designation) ||
    /machinist/i.test(String(row.department)) ||
    (productionFloorFromDepartment(row.department, row.departmentCode) === "cnc" &&
      /\bprogrammer\b/i.test(String(row.department))) ||
    machinistDepartmentCodes.has(
      String(row.departmentCode).trim().toUpperCase()
    )
  )
}

function isLeadershipEmployee(row: EmployeeOptionSource) {
  return /\b(hod|manager|management)\b/i.test(String(row.designation))
}

function employeeOptions(
  rows: readonly EmployeeOptionSource[],
  matches: (row: EmployeeOptionSource) => boolean,
  eligibleStatus: (row: EmployeeOptionSource) => boolean = (row) =>
    String(row.status).trim() === "Active"
): EmployeeOption[] {
  const options = new Map<string, EmployeeOption>()

  for (const row of rows) {
    if (!eligibleStatus(row) || !matches(row)) continue
    const code = String(row.empId ?? row.employeeCode ?? "").trim()
    const name = String(row.employeeName ?? "").trim()
    if (!code || !name) continue
    const key = code.toLocaleLowerCase("en-IN")
    if (!options.has(key)) options.set(key, { code, name })
  }

  return [...options.values()].sort((left, right) =>
    left.name.localeCompare(right.name, "en-IN", { numeric: true })
  )
}

export function activeEmployeeForCode(
  rows: readonly EmployeeOptionSource[],
  employeeCode: string
): EmployeeOption | null {
  const code = employeeCode.trim().toLocaleLowerCase("en-IN")
  if (!code) return null
  return employeeOptions(rows, (row) =>
    String(row.empId ?? row.employeeCode ?? "")
      .trim()
      .toLocaleLowerCase("en-IN") === code
  )[0] ?? null
}

function belongsToProductionDepartment(
  row: EmployeeOptionSource,
  productionFloorCode: ProductionFloorCode,
  departmentCodes: ReadonlySet<string>,
  departmentNamePattern: RegExp
) {
  const departmentCode = String(row.departmentCode).trim().toUpperCase()
  return (
    !/\bmanagement\b/i.test(String(row.designation)) &&
    (departmentCodes.has(departmentCode) ||
      departmentNamePattern.test(String(row.department))) &&
    productionFloorFromDepartment(row.department, row.departmentCode) ===
      productionFloorCode
  )
}

export function productionMachinistOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(
    rows,
    (row) =>
      isMachinistEmployee(row) &&
      productionFloorFromDepartment(row.department, row.departmentCode) ===
        productionFloorCode
  )
}

export function productionQualityOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(rows, (row) =>
    belongsToProductionDepartment(
      row,
      productionFloorCode,
      qualityDepartmentCodes,
      /\b(?:in\s*process\s+)?quality(?:\s+control)?\b/i
    )
  )
}

export function maintenanceEmployeeOptions(rows: readonly EmployeeOptionSource[]) {
  return employeeOptions(rows, (row) =>
    /maintenance/i.test(String(row.department)) ||
    /maintenance/i.test(String(row.designation))
  )
}

export function productionShopFloorOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(rows, (row) =>
    !/\bmanagement\b/i.test(String(row.designation)) &&
    isShopFloorDepartment(row.department, row.departmentCode, productionFloorCode)
  )
}

function isProductionPlanner(
  row: EmployeeOptionSource,
  productionFloorCode: ProductionFloorCode
) {
  return (
    !/\bmanagement\b/i.test(String(row.designation)) &&
    productionFloorFromDepartment(row.department, row.departmentCode) ===
      productionFloorCode &&
    (plannerDepartmentCodes.has(
      String(row.departmentCode).trim().toUpperCase()
    ) ||
      /\bplanner\b/i.test(String(row.designation)) ||
      /\bplanner\b/i.test(String(row.department)))
  )
}

export function productionPlannerOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(rows, (row) =>
    isProductionPlanner(row, productionFloorCode)
  )
}

export function productionDispatchApproverOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(
    rows,
    (row) =>
      isProductionPlanner(row, productionFloorCode) ||
      (!/\bmanagement\b/i.test(String(row.designation)) &&
        isShopFloorDepartment(row.department, row.departmentCode, productionFloorCode))
  )
}

export function recruitmentInterviewerOptions(
  rows: readonly EmployeeOptionSource[]
) {
  const today = istDateValue()
  return employeeOptions(rows, isLeadershipEmployee, (row) => {
    const status = String(row.status).trim()
    if (status === "Active" || status === "Occupied") return true
    if (status === "Resigned" || status === "Leaving") {
      const lastWorkingDate = row.lastWorkingDate ?? row.terminatedDate
      return Boolean(lastWorkingDate && lastWorkingDate >= today)
    }
    return (
      status === "Appointed" && Boolean(String(row.employeeCode ?? "").trim())
    )
  })
}

/** `unit` is set only on a Worker who belongs to another unit. */
export type WorkerOption = EmployeeOption & { unit?: string }

export function workerOptionLabel({ code, name, unit }: WorkerOption) {
  return `${code} · ${name}${unit ? ` (${unit})` : ""}`
}

/** Workers who can run this unit's machines: its own first, then those shared from other units. */
export function productionWorkerOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
): WorkerOption[] {
  const own = unitWorkerOptions(rows, productionFloorCode)
  const ownCodes = new Set(own.map(({ code }) => code.toLowerCase()))
  const shared = workerFloorCodes(productionFloorCode)
    .filter((floor) => floor !== productionFloorCode)
    .flatMap((floor) => {
      const unit = productionFloors.find(({ code }) => code === floor)?.shortLabel
      return unitWorkerOptions(rows, floor)
        .filter(({ code }) => !ownCodes.has(code.toLowerCase()))
        .map((worker) => ({ ...worker, unit }))
    })
  return [...own, ...shared]
}

function unitWorkerOptions(
  rows: readonly EmployeeOptionSource[],
  productionFloorCode: ProductionFloorCode
) {
  return employeeOptions(
    rows,
    (row) =>
      (/\bworker\b/i.test(String(row.designation)) &&
        !/\bmanagement\b/i.test(String(row.designation)) &&
        isShopFloorDepartment(row.department, row.departmentCode, productionFloorCode)) ||
      (productionFloorCode === "forging" &&
        productionFloorFromDepartment(row.department, row.departmentCode) === "forging" &&
        isMachinistEmployee(row))
  )
}
