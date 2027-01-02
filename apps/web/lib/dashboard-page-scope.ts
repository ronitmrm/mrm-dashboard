import { mergeQualityInspectionParameterRows } from "./quality-parameter-set"
import { normalizeShopFloorStage } from "./shop-floor-workflow"

// Shop floor pages run on tablets and read only a few lists, so they ask for
// those instead of the whole planning payload (tens of MB on CNC).

type JsonRecord = Record<string, unknown>

const firstPieceTaskLists = ["machinePlanDetailRows", "machinePlanningRows"]

// A page that starts reading another productionControl list must add it here.
export const dashboardPageLists = {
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

export type DashboardPageScope = keyof typeof dashboardPageLists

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
  return value !== null && Object.hasOwn(dashboardPageLists, value)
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

const machineKey = (row: JsonRecord) => key(row.machine || row.machineNo)

const isFinished = (row: JsonRecord) =>
  String(row.shopFloorStage ?? "").trim() === "item_complete"

// Finished setups are never listed on these pages. A machine with nothing else
// keeps one, because Shop Floor Status also lists machines from their plan rows.
function openPlanRows(planned: JsonRecord[]) {
  const listed = new Set(
    planned.filter((row) => !isFinished(row)).map(machineKey)
  )
  return planned.flatMap((row) => {
    if (isFinished(row)) {
      if (listed.has(machineKey(row))) return []
      listed.add(machineKey(row))
    }
    // The same long planning note on every row; these pages do not show it.
    const shown = { ...row }
    delete shown.planningAssumption
    return [shown]
  })
}

const settingDoneStages: ReadonlySet<string> = new Set([
  "setting",
  "quality_approval",
  "trial_pieces",
  "trial_approval",
  "operator_started",
  "item_complete",
])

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
    dashboardPageLists[scope].flatMap((list) =>
      Object.hasOwn(control, list) ? [[list, control[list]]] : []
    )
  )
  const planned = records(control.machinePlanDetailRows)
  if (Array.isArray(kept.machinePlanDetailRows)) {
    kept.machinePlanDetailRows = openPlanRows(planned)
  }
  if (Array.isArray(kept.setupChecklistSessionRows)) {
    // Only the machinist's Setting done step looks at its checklist.
    const waiting = planned.filter(
      (row) => !settingDoneStages.has(normalizeShopFloorStage(row.shopFloorStage))
    )
    const jobs = new Set(waiting.map(jobKey))
    const sessions = new Set(
      waiting.map((row) => key(row.setupChecklistSessionKey)).filter(Boolean)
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
    // Finished setups count too: one can be reopened without a new plan.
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
