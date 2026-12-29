export const productionFloors = [
  {
    code: "conventional",
    label: "PPAC Conventional-01",
    shortLabel: "Conventional-01",
  },
  {
    code: "conventional-02",
    label: "PPAC Conventional-02",
    shortLabel: "Conventional-02",
  },
  {
    code: "cnc",
    label: "PPAC CNC-01",
    shortLabel: "CNC-01",
  },
  {
    code: "forging",
    label: "PPAC Forging",
    shortLabel: "Forging",
  },
] as const

export type ProductionFloorCode = (typeof productionFloors)[number]["code"]

export class ProductionUnitAccessError extends Error {
  readonly status = 403
}

export const defaultProductionFloorCode: ProductionFloorCode = "conventional"

/** Conventional units make 20 pieces after Quality approval, and Quality approves those too, before the machine starts. */
export function floorHasTrialPieces(floor: unknown) {
  return floor === "conventional" || floor === "conventional-02"
}

/** Setups Quality approved before the 20-piece steps went live (2026-12-29 16:08 IST) go straight to Start machine. */
export function approvedBeforeTrialPieces(approvedAt: unknown) {
  return Date.parse(String(approvedAt ?? "")) < Date.parse("2026-12-29T10:38:00Z")
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function comparableFloorName(value: unknown) {
  return text(value)
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

export function parseProductionFloorCode(
  value: unknown
): ProductionFloorCode | null {
  const name = comparableFloorName(value)
  if (!name) return null

  for (const floor of productionFloors) {
    if (
      [floor.code, floor.label, floor.shortLabel]
        .map(comparableFloorName)
        .includes(name)
    ) {
      return floor.code
    }
  }

  if (name.endsWith("conventional 01")) return "conventional"
  if (name.endsWith("conventional 02")) return "conventional-02"
  if (name.endsWith("cnc 01")) return "cnc"
  if (name.endsWith("forging")) return "forging"
  return null
}

export function normalizeProductionFloorCode(
  value: unknown
): ProductionFloorCode {
  return parseProductionFloorCode(value) ?? defaultProductionFloorCode
}

export function productionFloorFromDepartment(
  department: unknown,
  departmentCode: unknown
): ProductionFloorCode | null {
  const code = String(departmentCode).trim().toUpperCase()
  if (code.startsWith("PPC-CV02")) return "conventional-02"
  if (code.startsWith("PPC-CV")) return "conventional"
  if (code.startsWith("PPC-CNC")) return "cnc"
  if (code.startsWith("PPC-FG")) return "forging"
  const departmentName = String(department).trim().toLowerCase()
  return (
    parseProductionFloorCode(department) ??
    productionFloors.find((floor) =>
      departmentName.startsWith(`${floor.label.toLowerCase()} `)
    )?.code ??
    null
  )
}

const shopFloorDepartmentCodes = new Set([
  "PPC-CVSF", "PPC-CV02SF", "PPC-CNCSF", "PPC-FGSF",
])

export function isShopFloorDepartment(
  department: unknown,
  departmentCode: unknown,
  productionFloorCode: ProductionFloorCode
) {
  return (
    productionFloorFromDepartment(department, departmentCode) === productionFloorCode &&
    (shopFloorDepartmentCodes.has(String(departmentCode).trim().toUpperCase()) ||
      /\bshop\s+floor\b/i.test(String(department)))
  )
}

/** Units whose Workers can run this unit's machines. Workers move between the two Conventional units. */
export function workerFloorCodes(
  productionFloorCode: ProductionFloorCode
): readonly ProductionFloorCode[] {
  if (productionFloorCode === "conventional") return ["conventional", "conventional-02"]
  if (productionFloorCode === "conventional-02") return ["conventional-02", "conventional"]
  return [productionFloorCode]
}

export function productionFloorCodeForRecord(
  value: unknown
): ProductionFloorCode {
  const row = record(value)
  const payload = record(row.payload)
  const sourcePayload = record(row.sourcePayload)
  return normalizeProductionFloorCode(
    row.productionFloorCode ??
      row.productionFloor ??
      payload.productionFloorCode ??
      payload.productionFloor ??
      sourcePayload.productionFloorCode ??
      sourcePayload.productionFloor
  )
}

export function withProductionFloor<T extends Record<string, unknown>>(
  value: T,
  productionFloorCode: ProductionFloorCode
) {
  return {
    ...value,
    productionFloorCode,
  }
}
