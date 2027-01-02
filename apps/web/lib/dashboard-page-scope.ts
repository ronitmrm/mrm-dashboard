import { mergeQualityInspectionParameterRows } from "./quality-parameter-set"

// Shop floor pages run on tablets and read only a few lists, so they ask for
// those instead of the whole planning payload (tens of MB on CNC).

type JsonRecord = Record<string, unknown>

const firstPieceTaskLists = ["machinePlanDetailRows", "machinePlanningRows"]

// A page that starts reading another productionControl list must add it here.
const pageLists = {
  // Shop Floor Status, the three task pages and Production Sessions.
  "shop-floor": [
    ...firstPieceTaskLists,
    "productionCardRows",
    "setupChecklistMasterRows",
    "setupChecklistSessionRows",
    "maintenanceTaskRows",
    "rejectionReasonMasterRows",
    "downtimeReasonMasterRows",
    "rejectionTypeMasterRows",
    "rejectionRemarkMasterRows",
  ],
  "first-piece": [
    ...firstPieceTaskLists,
    "qualityParameterMasterRows",
    "jobReworkInspectionRows",
    "firstPieceInspectionMasterRows",
  ],
  "first-piece-reports": ["firstPieceInspectionReportRows"],
} as const

export type DashboardPageScope = keyof typeof pageLists

const shopFloorTabs: ReadonlySet<string> = new Set([
  "shopFloorStatusTab",
  "shopFloorTasksTab",
  "machinistTasksTab",
  "qualityControlTasksTab",
])

export const isShopFloorTab = (tab: string) => shopFloorTabs.has(tab)

export function dashboardPageScope(
  value: string | null
): DashboardPageScope | undefined {
  return value !== null && Object.hasOwn(pageLists, value)
    ? (value as DashboardPageScope)
    : undefined
}

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const records = (value: unknown) =>
  Array.isArray(value) ? value.filter(isRecord) : []

const key = (value: unknown) => String(value ?? "").trim().toLowerCase()

const jobKey = (row: JsonRecord) => key(row.jcNo || row.jobCard)
const partKey = (row: JsonRecord) =>
  key(
    row.partNo || row.partCode || row.uid || row["PART NO"] || row["PART CODE"]
  )

// The published lists are shared by every reader of a version, so count once.
const parameterCounts = new WeakMap<object, number>()

function inspectionParameterCount(control: JsonRecord, parameters: object) {
  const counted = parameterCounts.get(parameters)
  if (counted !== undefined) return counted
  const count = mergeQualityInspectionParameterRows(
    [
      ...records(control.qualityParameterMasterRows),
      ...records(control.jobReworkInspectionRows),
    ],
    records(control.firstPieceInspectionMasterRows)
  ).length
  parameterCounts.set(parameters, count)
  return count
}

// Lists cut down to the planned setups; they differ from the published ones.
export const dashboardPageFilteredLists = [
  "qualityParameterMasterRows",
  "setupChecklistSessionRows",
] as const

export function dashboardPageControl(
  control: JsonRecord,
  scope: DashboardPageScope
): JsonRecord {
  const kept: JsonRecord = Object.fromEntries(
    pageLists[scope].flatMap((list) =>
      Object.hasOwn(control, list) ? [[list, control[list]]] : []
    )
  )
  const planned = records(control.machinePlanDetailRows)
  if (Array.isArray(kept.setupChecklistSessionRows)) {
    const jobs = new Set(planned.map(jobKey))
    const sessions = new Set(
      planned.map((row) => key(row.setupChecklistSessionKey))
    )
    kept.setupChecklistSessionRows = records(
      kept.setupChecklistSessionRows
    ).filter(
      (row) =>
        jobs.has(jobKey(row)) ||
        sessions.has(key(row.sessionId))
    )
  }
  if (Array.isArray(kept.qualityParameterMasterRows)) {
    const parts = new Set(
      planned.map((row) => key(row.partCode || row.itemCode))
    )
    // The page shows how many parameters the whole unit has.
    kept.inspectionParameterCount = inspectionParameterCount(
      control,
      kept.qualityParameterMasterRows
    )
    kept.qualityParameterMasterRows = records(
      kept.qualityParameterMasterRows
    ).filter((row) => parts.has(partKey(row)))
  }
  return kept
}

// Top-level lists belong to other pages; the header needs only the small facts.
export function dashboardPagePayload(
  payload: JsonRecord,
  scope: DashboardPageScope
): JsonRecord {
  return {
    ...Object.fromEntries(
      Object.entries(payload).filter(([, value]) => typeof value !== "object")
    ),
    sourceCoverage: payload.sourceCoverage,
    productionControl: isRecord(payload.productionControl)
      ? dashboardPageControl(payload.productionControl, scope)
      : {},
  }
}
