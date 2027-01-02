import { createHash } from "node:crypto";
import { materialWaitPending, rmReceiptSufficient } from "./production-material";
import { readRequiredRawMaterialKg } from "./job-card-workspace";
import { serialize, deserialize } from "node:v8";
import { brotliCompressSync, brotliDecompressSync, constants as compression } from "node:zlib";
import { createBoundedMemo, createPlanningComputationCache } from "./planning-computation-cache";
import { ownPieceCode, requiredToolingCodes, type ToolingPiece } from "./tooling-availability";
import { hasToolingToMake } from "./tooling-requirement";
export { requiredToolingCodes } from "./tooling-availability";
import { qualityParameterCode } from "./quality-parameter-code";
import { buildDashboardSnapshot, type AttendanceRecord, type DashboardFilters, type ProductionEntry, type TrainingRecord } from "./dashboard-domain";
import { isActivePlannerDecision, isPlanningWorkday, isShortShift, isWorkingFriday, machineFamilyMatches, machineMasterFamily, planningCalendarExceptions, planningProductionDate, priorityLabel, priorityScore, sourcePlannerDecisions } from "./planning-rules";
import { isBlastingMachine } from "./production-cycle";
import type { ProductionFloorCode } from "./production-floors";

let numericCollation: Intl.Collator | undefined;
function compareNumericText(a: string, b: string) {
  // Keep first-use setup inside the cold calculation boundary.
  return (numericCollation ??= new Intl.Collator(undefined, { numeric: true })).compare(a, b);
}

type DataEntry = {
  _id?: unknown;
  entryType: string;
  key?: string;
  payload: unknown;
  createdAt: string;
  ownerId?: unknown;
};

type ActionRow = Record<string, unknown> & { createdAt?: string };

type DispatchSummary = {
  dispatchedPieces: number;
  dispatchedDate: string;
  legacyTerminal: boolean;
};

type FinalSetupRoute = { optionNumber: string; setupNo: string };

export type LegacyDashboardInput = {
  includeToolFixtureNumbers?: boolean;
  productionFloorCode?: ProductionFloorCode;
  workbookName: string;
  productionEntries: ProductionEntry[];
  attendanceRecords?: AttendanceRecord[];
  trainingRecords?: TrainingRecord[];
  dataEntries?: DataEntry[];
  currentShopFloorStatusRows?: Array<Record<string, unknown>>;
  routeSelections?: ActionRow[];
  plannerPriorities?: ActionRow[];
  machineConstraints?: ActionRow[];
  planOverrides?: ActionRow[];
  routeChanges?: ActionRow[];
  dispatchApprovals?: ActionRow[];
  setupCompletions?: ActionRow[];
  rawMaterialRejections?: ActionRow[];
  previousMachinePlanDetailRows?: Array<Record<string, unknown>>;
  productionFinishBaselineRows?: Array<Record<string, unknown>>;
  filters?: DashboardFilters;
  updatedAt?: string;
};

type Totals = {
  output: number;
  target: number;
  reject: number;
  runs: number;
};

type RichTotals = Totals & {
  downtime: number;
  runtimeHours: number;
  loggedHours: number;
};

type ProductionRow = Record<string, unknown>;
type MonthlyMachineTypeTotal = Totals & {
  monthKey: string;
  month: string;
  operatorId: string;
  machineType: string;
};
type PriorityTuple = [number, number, number, number];
type ReadinessSetupGap = {
  missingSetupNo: string;
  missingSetupName: string;
  setupNo: string;
  setupName: string;
  machineFamily: string;
  machineUsed: string;
  machineType: string;
  stageWeight: number;
  operationWeight: number;
  cycleTimeMissing: boolean;
  toolingPlanMissing: boolean;
  currentTooling?: ReturnType<typeof toolingMasterTableRow>;
  machineMasterMissing: boolean;
};
type PlanningCalendar = {
  holidayDates: Set<string>;
  workingDates?: Set<string>;
  productiveHoursPerDay: number;
  currentProductionDate?: string;
  capacityFractions?: Record<string, number>;
};
const planningComputations = new WeakMap<PlanningCalendar, ReturnType<typeof createPlanningComputationCache>>();
function planningComputation(calendar: PlanningCalendar) {
  let computation = planningComputations.get(calendar);
  if (!computation) {
    computation = createPlanningComputationCache();
    planningComputations.set(calendar, computation);
  }
  return computation;
}

type WipProductionStream = {
  machine: string;
  startDate: string;
  endDate: string;
  quantity: number;
  dailyQty: number;
  recorded?: boolean;
  startWorkingHours?: number;
};

type PlanningProductionActual = {
  machine?: string;
  startDate: string;
  latestDate: string;
  outputQty: number;
  actualQty: number;
  rows: number;
  dates: Set<string>;
};

type ProductionFinish = { date: string; workingHours: number | null };

type MachineUnavailableInterruption = {
  jcNo: string;
  setupNo: string;
  machine: string;
  finishedQty: number;
};

type MachineUnavailableQueueBeforeSetup = {
  jcNo: string;
  setupNo: string;
  machine: string;
};

type MachineUnavailableQueuePlacement = {
  decisionAt: number;
  targetJcNo: string;
  targetPartCode: string;
  targetSetupNo: string;
  targetSourceMachine: string;
  targetMachine: string;
  queueBeforeSetups: MachineUnavailableQueueBeforeSetup[];
};

type MachineUnavailableWindow = {
  machine: string;
  fromDate: string;
  toDate: string;
  action: string;
  reason: string;
  interruptedSetups: MachineUnavailableInterruption[];
  queuePlacements: MachineUnavailableQueuePlacement[];
};

type MachineUnavailableSetupInterruption = MachineUnavailableInterruption & {
  window: MachineUnavailableWindow;
};

type MachineUnavailableSplitRole = "produced_on_unavailable_machine" | "remaining_moved_to_alternate_machine" | "remaining_delayed_on_same_machine";

type MachineUnavailableSplitAssignment = {
  machine: string;
  role: MachineUnavailableSplitRole;
  orderPcs: number;
};

type MachineUnavailableSplitPlan = {
  producedMachineKey: string;
  remainingMachineKeys: Set<string>;
  orderPcsByMachine: Map<string, number>;
  producedActualByMachine: Map<string, PlanningProductionActual>;
  assignments: MachineUnavailableSplitAssignment[];
  producedQty: number;
  remainingQty: number;
};

const rejectionEntryCount = 5;
const unassignedDowntimeReason = "Reason Not Entered";
const monthNames: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const monthShortLegacy = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const defaultProductiveHoursPerDay = 8;
const cncProductiveHoursPerDay = 22.5;
export function productionPlanningDailyHours(floor: string) {
  return floor === "cnc" ? cncProductiveHoursPerDay : defaultProductiveHoursPerDay;
}
const planningSetupBufferDays = 1;
const planningDispatchTargetDays = 25;
const minimumParallelMachineWorkDays = 15;
const plantDateFormatter = new Intl.DateTimeFormat("en-CA", {
  calendar: "gregory",
  day: "2-digit",
  month: "2-digit",
  numberingSystem: "latn",
  timeZone: "Asia/Kolkata",
  year: "numeric",
});
const defaultPlanningCalendar: PlanningCalendar = {
  holidayDates: new Set<string>(),
  productiveHoursPerDay: defaultProductiveHoursPerDay,
};
const downtimeReasonFields: Array<[string, string[]]> = [
  ["QC Approval", ["QC APPROVAL DOWNTIME (MIN)", "QC APPROVAL", "QCDown"]],
  ["Machine Setting", ["MACHINE SETTING DOWNTIME (MIN)", "MACHINE SETTING", "SettingDown"]],
  ["No Raw Material", ["NO RAW MATERIAL DOWNTIME (MIN)", "NO RM", "NoRMDown"]],
  ["No Operator", ["NO OPERATOR DOWNTIME (MIN)", "NO OPERATOR", "NoOpDown"]],
  ["No Electricity", ["NO ELECTRICITY DOWNTIME (MIN)", "NO ELECTRICITY", "NoElecDown"]],
  ["Other", ["OTHER DOWNTIME (MIN)", "OTHER", "OtherDown"]],
];
const toolFixtureCategories: Array<[string, string]> = [
  ["DRILL LAG", "D"],
  ["MODHIYA", "M"],
  ["RIMMER", "R"],
  ["GARIYA", "G"],
  ["THREADING LAG", "T"],
  ["FOAM TOOL", "F"],
  ["CHAPLA", "C"],
  ["TAPERIYA TOOLING", "TT"],
  ["PIN STOPER", "PS"],
  ["WARM", "W"],
  ["SPECIAL CAM", "SC"],
  ["GEAR SHAFTING", "GS"],
  ["CARBON DRILL TOOL", "CD"],
  ["CUTTING CHAPLA", "CC"],
];

function mergeSourceActionRows(sourceRows: ActionRow[], liveRows: ActionRow[], keyFn: (row: ActionRow) => string) {
  const merged = new Map<string, ActionRow>();
  for (const row of [...sourceRows, ...liveRows]) {
    const key = keyFn(row);
    merged.set(key || JSON.stringify(row), row);
  }
  return [...merged.values()];
}

function routeSelectionDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "jcNo", "jobCardNumber", "JC NO.", "JC NO")),
    canonicalKey(rowText(row, "partCode", "PART CODE", "PART NO")),
    canonicalKey(rowText(row, "optionNumber", "routeCode", "SELECTED ROUTE OPTION", "OPTION NUMBER")),
  ].join("|");
}

function priorityDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "target", "TARGET")),
    canonicalKey(rowText(row, "jcNo", "jobCardNumber", "JC NO.", "JC NO")),
    canonicalKey(rowText(row, "partCode", "PART CODE", "PART NO")),
    canonicalKey(rowText(row, "priority", "PRIORITY")),
  ].join("|");
}

function machineConstraintDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "machineNumber", "machineNo", "machine", "MACHINE NO.", "MACHINE NO", "M/C NO")),
    rowText(row, "unavailableFrom", "UNAVAILABLE FROM"),
    rowText(row, "unavailableTo", "UNAVAILABLE TO"),
  ].join("|");
}

function planOverrideDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "target", "jobCardNumber", "jcNo", "JC NO.", "JC NO", "PART CODE", "PART NO")),
    canonicalKey(rowText(row, "setupNumber", "setupNo", "SETUP NO.", "SETUP NO")),
    canonicalKey(rowText(row, "fromMachineNumber", "fromMachine", "FROM MACHINE")),
    canonicalKey(rowText(row, "toMachineNumber", "toMachine", "TO MACHINE")),
  ].join("|");
}

function normalizePlanOverrideDecision(row: ActionRow): ActionRow {
  return {
    ...row,
    target: rowText(row, "target", "jobCardNumber", "jcNo", "JC NO.", "JC NO", "PART CODE", "PART NO"),
    setupNo: rowText(row, "setupNumber", "setupNo", "SETUP NO.", "SETUP NO"),
    fromMachine: rowText(row, "fromMachineNumber", "fromMachine", "FROM MACHINE"),
    toMachine: rowText(row, "toMachineNumber", "toMachine", "TO MACHINE"),
  };
}

type PlannerActionSources = Pick<
  LegacyDashboardInput,
  "plannerPriorities" | "machineConstraints" | "planOverrides" | "routeChanges" | "rawMaterialRejections"
>;

function plannerActionSources(input: PlannerActionSources) {
  return {
    plannerPriorities: mergeSourceActionRows(sourcePlannerDecisions.plannerPriorities, input.plannerPriorities ?? [], priorityDecisionKey),
    machineConstraints: mergeSourceActionRows(sourcePlannerDecisions.machineConstraints, input.machineConstraints ?? [], machineConstraintDecisionKey).map(row => ({
      ...row,
      machineNo: rowText(row, "machineNumber", "machineNo", "machine", "MACHINE NO.", "MACHINE NO", "M/C NO"),
    })),
    planOverrides: mergeSourceActionRows(sourcePlannerDecisions.planOverrides, input.planOverrides ?? [], planOverrideDecisionKey)
      .map(normalizePlanOverrideDecision),
    routeChanges: mergeSourceActionRows(sourcePlannerDecisions.routeChanges, input.routeChanges ?? [], routeChangeDecisionKey),
  };
}

function plannerActionLogRows({
  plannerSetupActionRows,
  plannerPriorities,
  machineConstraints,
  planOverrides,
  routeChanges,
  rawMaterialRejections,
}: {
  plannerSetupActionRows: ActionRow[];
  plannerPriorities: ActionRow[];
  machineConstraints: ActionRow[];
  planOverrides: ActionRow[];
  routeChanges: ActionRow[];
  rawMaterialRejections: ActionRow[];
}) {
  return [
    ...plannerSetupActionRows.map(row => ({ ...row, createdAt: row.reopenedAt ?? row.releasedAt })),
    ...plannerPriorities.map(row => ({ ...row, actionType: "Priority" })),
    ...machineConstraints.map(row => ({ ...row, actionType: "Machine Unavailable" })),
    ...planOverrides.map(row => ({ ...row,
      actionType: isEarlyDownstreamOverride(row) ? "Early Downstream Setup" : isParallelMachineOverride(row)
        ? row.allowEarlyWipStart === true ? "Parallel Machine Added — Early WIP Start" : "Parallel Machine Added" : "Machine Switch",
    })),
    ...routeChanges.map(row => ({ ...row, actionType: "Route Change" })),
    ...rawMaterialRejections.map(row => ({ ...row, actionType: "Raw Material Rejection" })),
  ].sort((a, b) => rowText(b, "createdAt", "loggedOn").localeCompare(rowText(a, "createdAt", "loggedOn")));
}

const plannerSetupActionTypes = new Set(["Reopen Setup", "Release machine"]);
// Session closes used to share the "Release machine" label; only planner releases belong in history.
const isPlannerSetupAction = (row: ActionRow) => plannerSetupActionTypes.has(rowText(row, "actionType")) &&
  rowText(row, "reason") !== "Production session ended awaiting material";

export function directDashboardPlannerActionLog(dataEntries: DataEntry[], input: PlannerActionSources) {
  const plannerSetupActionRows = entryRows(bucketDataEntries(dataEntries), "shop_floor_status").filter(isPlannerSetupAction);
  return plannerActionLogRows({
    ...plannerActionSources(input),
    plannerSetupActionRows,
    rawMaterialRejections: input.rawMaterialRejections ?? [],
  });
}

function routeChangeDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "target", "jobCardNumber", "jcNo", "JC NO.", "JC NO", "PART CODE", "PART NO")),
    canonicalKey(rowText(row, "newRouteCode", "newOption", "NEW ROUTE OPTION", "NEW OPTION")),
    canonicalKey(rowText(row, "applyFromSetup", "APPLY FROM SETUP")),
  ].join("|");
}

function setupCompletionDecisionKey(row: ActionRow) {
  return [
    canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO")),
    canonicalKey(rowText(row, "setupNo", "SETUP NO.", "SETUP NO")),
    canonicalKey(rowText(row, "machine", "MACHINE NO.", "MACHINE NO")),
  ].join("|");
}

export type PublishedPlanningBaseline = {
  factsFingerprint: string;
  machinePlanDetailRows: Array<Record<string, unknown>>;
};
type PlanningBuildOptions = {
  transientPlanning?: boolean;
  forceFullCalculation?: boolean;
  calculationTime?: number;
  builderVersion?: string;
  publishedPlanningBaseline?: PublishedPlanningBaseline;
};
type PlanningBuildFrame = { options: PlanningBuildOptions; factsFingerprint: string; retained: boolean };
let planningBuildFrame: PlanningBuildFrame | undefined;

export function buildLegacyDashboardSnapshot(input: LegacyDashboardInput, options: PlanningBuildOptions = {}) {
  return buildLegacyDashboardSnapshotWithPlanning(input, options).snapshot;
}

/** Planning identity travels separately from the public dashboard payload. */
export function buildLegacyDashboardSnapshotWithPlanning(input: LegacyDashboardInput, options: PlanningBuildOptions = {}) {
  return withPlanningBuild(options, () => calculateLegacyDashboardSnapshot(input));
}

// Use the exact published-plan preparation and scheduler without rebuilding
// unrelated HR, rejection and operator analytics for every what-if candidate.
export function buildProductionPlanningControl(input: LegacyDashboardInput, calculationTime = Date.now()) {
  return withPlanningBuild({ calculationTime, forceFullCalculation: true, transientPlanning: true },
    () => buildProductionControl(prepareLegacyProductionInput(input))).snapshot;
}

function withPlanningBuild<T>(options: PlanningBuildOptions, calculate: () => T) {
  const previous = allowFinalizedPlanReuse;
  const previousClock = planningCalculationTime;
  const previousFrame = planningBuildFrame;
  const frame: PlanningBuildFrame = { options, factsFingerprint: "", retained: false };
  allowFinalizedPlanReuse = !options.forceFullCalculation;
  planningCalculationTime = options.calculationTime;
  planningBuildFrame = frame;
  try {
    const snapshot = calculate();
    return { snapshot, planningFactsFingerprint: frame.factsFingerprint, retainedPlanning: frame.retained };
  } finally {
    allowFinalizedPlanReuse = previous;
    planningCalculationTime = previousClock;
    planningBuildFrame = previousFrame;
  }
}

function prepareLegacyProductionInput(input: LegacyDashboardInput) {
  const dataEntries = input.dataEntries ?? [];
  const byType = bucketDataEntries(dataEntries);
  const employeeRows = entryRows(byType, "employee");
  const employees = new Map<string, string>();
  const departments = new Map<string, string>();
  for (const row of employeeRows) {
    const empId = rowText(row, "Emp ID", "EMP ID", "empId");
    if (!empId) continue;
    employees.set(empId, rowText(row, "Employee Name", "EMPLOYEE NAME", "employeeName") || empId);
    departments.set(empId, rowText(row, "Department", "DEPARTMENT", "department"));
  }

  const routeRows = entryRows(byType, "route");
  const setupNameMasterRows = entryRows(byType, "setup_name_master");
  const cycleRows = entryRows(byType, "cycle");
  const toolingRows = entryRows(byType, "tooling");
  const toolingAvailability = entryRows(byType, "tooling_availability");
  const workOrderRows = entryRows(byType, "work_order");
  const rmInwardRows = entryRows(byType, "rm_inward");
  const planningHolidayRows = latestEntryRowsByKey(entryRows(byType, "planning_holiday"), planningHolidayEntryKey);
  const setupChecklistRows = entryRows(byType, "setup_checklist");
  const setupChecklistMasterRows = entryRows(byType, "setup_checklist_master");
  const downtimeReasonMasterRows = latestEntryRowsByKey(entryRows(byType, "downtime_reason_master"), downtimeReasonMasterEntryKey);
  const rejectionTypeMasterRows = latestEntryRowsByKey(entryRows(byType, "rejection_type_master"), rejectionMasterEntryKey);
  const rejectionReasonMasterRows = latestEntryRowsByKey(entryRows(byType, "rejection_reason_master"), rejectionMasterEntryKey);
  const rejectionRemarkMasterRows = latestEntryRowsByKey(entryRows(byType, "rejection_remark_master"), rejectionMasterEntryKey);
  const setupChecklistSessionRows = latestEntryRowsByKey(entryRows(byType, "setup_checklist_session"), setupChecklistSessionEntryKey);
  const productionCardRows = latestEntryRowsByKey(entryRows(byType, "production_card"), productionCardEntryKey);
  const qualityParameterMasterRows = latestEntryRowsByKey(
    entryRows(byType, "quality_parameter_master").map(row => ({ ...row, code: qualityParameterCode(row) })),
    qualityParameterMasterEntryKey,
  );
  const hourlyQualityCheckRows = latestEntryRowsByKey(entryRows(byType, "hourly_quality_check"), hourlyQualityCheckEntryKey);
  const maintenanceMasterRows = latestEntryRowsByKey(entryRows(byType, "maintenance_master"), maintenanceMasterEntryKey);
  const maintenanceChecklistMasterRows = latestEntryRowsByKey(entryRows(byType, "maintenance_checklist_master"), maintenanceChecklistMasterEntryKey);
  const maintenanceScheduleRows = latestEntryRowsByKey(entryRows(byType, "maintenance_schedule"), maintenanceScheduleEntryKey);
  const maintenanceTaskRows = latestEntryRowsByKey(entryRows(byType, "maintenance_task"), maintenanceTaskEntryKey);
  const shopFloorStatusRows = singleActiveShopFloorStatusRows(
    input.currentShopFloorStatusRows ?? latestEntryRowsByKey(entryRows(byType, "shop_floor_status"), shopFloorStatusEntryKey),
  );
  const firstPieceInspectionMasterRows = entryRows(byType, "first_piece_inspection_master");
  const plannerSetupActionRows = entryRows(byType, "shop_floor_status").filter(isPlannerSetupAction);
  const firstPieceInspectionReportRows = latestEntryRowsByKey(entryRows(byType, "first_piece_inspection_report"), firstPieceReportEntryKey);
  const rawSoftwareRows = entryRows(byType, "software_raw");
  const meetingRows = entryRows(byType, "meeting_action");
  const routeLookup = loadRouteLookup(routeRows);
  const productionRows = rawSoftwareRows.length
    ? normalizedRawSoftwareRows(rawSoftwareRows, routeLookup)
    : normalizedProductionEntries(input.productionEntries);

  return {
    productionFloorCode: input.productionFloorCode ?? "conventional",
    includeToolFixtureNumbers: input.includeToolFixtureNumbers ?? true,
    currentProductionDate: planningProductionDate(input.productionFloorCode, planningNow()),
    productiveHoursPerDay: productionPlanningDailyHours(input.productionFloorCode ?? "conventional"),
    setupNameMasterRows,
    productionRows,
    sourceProductionEntries: input.productionEntries,
    employees,
    departments,
    attendanceRecords: input.attendanceRecords ?? [],
    trainingRecords: input.trainingRecords ?? [],
    employeeRows,
    meetingRows,
    setupChecklistRows,
    setupChecklistMasterRows,
    downtimeReasonMasterRows,
    rejectionTypeMasterRows,
    rejectionReasonMasterRows,
    rejectionRemarkMasterRows,
    setupChecklistSessionRows,
    productionCardRows,
    qualityParameterMasterRows,
    hourlyQualityCheckRows,
    maintenanceMasterRows,
    maintenanceChecklistMasterRows,
    maintenanceScheduleRows,
    maintenanceTaskRows,
    shopFloorStatusRows,
    plannerSetupActionRows,
    firstPieceInspectionMasterRows,
    firstPieceInspectionReportRows,
    routeRows,
    cycleRows,
    toolingRows,
    toolingAvailability,
    workOrderRows,
    rmInwardRows,
    planningHolidayRows,
    machineRows: entryRows(byType, "machine_master"),
    dispatchRows: entryRows(byType, "dispatch"),
    routeSelections: mergeSourceActionRows(sourcePlannerDecisions.routeSelections, input.routeSelections ?? [], routeSelectionDecisionKey),
    ...plannerActionSources(input),
    dispatchApprovals: input.dispatchApprovals ?? [],
    setupCompletions: mergeSourceActionRows(sourcePlannerDecisions.setupCompletions, input.setupCompletions ?? [], setupCompletionDecisionKey),
    rawMaterialRejections: input.rawMaterialRejections ?? [],
    previousMachinePlanDetailRows: input.previousMachinePlanDetailRows ?? [],
    productionFinishBaselineRows: input.productionFinishBaselineRows ?? [],
    filters: input.filters ?? {},
    workbookName: input.workbookName,
    updatedAt: input.updatedAt ?? "",
  };
}

function calculateLegacyDashboardSnapshot(input: LegacyDashboardInput) {
  const prepared = prepareLegacyProductionInput(input);
  const snapshot = buildProductionAnalysis(prepared);
  const { setupNameMasterRows, planningHolidayRows, maintenanceMasterRows,
    qualityParameterMasterRows, rejectionTypeMasterRows, rejectionReasonMasterRows,
    rejectionRemarkMasterRows, productionRows, routeRows, cycleRows, toolingRows,
    workOrderRows, rmInwardRows, setupChecklistRows, setupChecklistMasterRows,
    setupChecklistSessionRows, productionCardRows, maintenanceChecklistMasterRows,
    maintenanceScheduleRows, maintenanceTaskRows, employeeRows, machineRows } = prepared;
  if (
    setupNameMasterRows.length ||
    planningHolidayRows.length ||
    maintenanceMasterRows.length ||
    qualityParameterMasterRows.length ||
    rejectionTypeMasterRows.length ||
    rejectionReasonMasterRows.length ||
    rejectionRemarkMasterRows.length ||
    productionRows.length ||
    routeRows.length ||
    cycleRows.length ||
    toolingRows.length ||
    workOrderRows.length ||
    rmInwardRows.length ||
    setupChecklistRows.length ||
    setupChecklistMasterRows.length ||
    setupChecklistSessionRows.length ||
    productionCardRows.length ||
    maintenanceChecklistMasterRows.length ||
    maintenanceScheduleRows.length ||
    maintenanceTaskRows.length ||
    employeeRows.length ||
    machineRows.length
  ) return snapshot;

  const fallback = buildDashboardSnapshot(input);
  return { ...fallback, toolFixtureNumbers: input.includeToolFixtureNumbers === false ? undefined : fallback.toolFixtureNumbers };
}

function buildProductionAnalysis({
  productionFloorCode,
  includeToolFixtureNumbers,
  currentProductionDate,
  productiveHoursPerDay,
  setupNameMasterRows,
  productionRows,
  sourceProductionEntries,
  employees,
  departments,
  attendanceRecords,
  trainingRecords,
  employeeRows,
  meetingRows,
  setupChecklistRows,
  setupChecklistMasterRows,
  downtimeReasonMasterRows,
  rejectionTypeMasterRows,
  rejectionReasonMasterRows,
  rejectionRemarkMasterRows,
  setupChecklistSessionRows,
  productionCardRows,
  qualityParameterMasterRows,
  hourlyQualityCheckRows,
  maintenanceMasterRows,
  maintenanceChecklistMasterRows,
  maintenanceScheduleRows,
  maintenanceTaskRows,
  shopFloorStatusRows,
  plannerSetupActionRows,
  firstPieceInspectionMasterRows,
  firstPieceInspectionReportRows,
  routeRows,
  cycleRows,
  toolingRows,
  toolingAvailability,
  workOrderRows,
  rmInwardRows,
  planningHolidayRows,
  machineRows,
  dispatchRows,
  routeSelections,
  plannerPriorities,
  machineConstraints,
  planOverrides,
  routeChanges,
  dispatchApprovals,
  setupCompletions,
  rawMaterialRejections,
  previousMachinePlanDetailRows,
  productionFinishBaselineRows,
  filters,
  workbookName,
  updatedAt,
}: {
  includeToolFixtureNumbers: boolean;
  productionFloorCode: string;
  currentProductionDate: string;
  productiveHoursPerDay: number;
  productionRows: ProductionRow[];
  sourceProductionEntries: ProductionEntry[];
  employees: Map<string, string>;
  setupNameMasterRows: Record<string, unknown>[];
  departments: Map<string, string>;
  attendanceRecords: AttendanceRecord[];
  trainingRecords: TrainingRecord[];
  employeeRows: Record<string, unknown>[];
  meetingRows: Record<string, unknown>[];
  setupChecklistRows: Record<string, unknown>[];
  setupChecklistMasterRows: Record<string, unknown>[];
  downtimeReasonMasterRows: Record<string, unknown>[];
  rejectionTypeMasterRows: Record<string, unknown>[];
  rejectionReasonMasterRows: Record<string, unknown>[];
  rejectionRemarkMasterRows: Record<string, unknown>[];
  setupChecklistSessionRows: Record<string, unknown>[];
  productionCardRows: Record<string, unknown>[];
  qualityParameterMasterRows: Record<string, unknown>[];
  hourlyQualityCheckRows: Record<string, unknown>[];
  maintenanceMasterRows: Record<string, unknown>[];
  maintenanceChecklistMasterRows: Record<string, unknown>[];
  maintenanceScheduleRows: Record<string, unknown>[];
  maintenanceTaskRows: Record<string, unknown>[];
  shopFloorStatusRows: Record<string, unknown>[];
  plannerSetupActionRows: Record<string, unknown>[];
  firstPieceInspectionMasterRows: Record<string, unknown>[];
  firstPieceInspectionReportRows: Record<string, unknown>[];
  routeRows: Record<string, unknown>[];
  cycleRows: Record<string, unknown>[];
  toolingRows: Record<string, unknown>[];
  toolingAvailability: Record<string, unknown>[];
  workOrderRows: Record<string, unknown>[];
  rmInwardRows: Record<string, unknown>[];
  planningHolidayRows: Record<string, unknown>[];
  machineRows: Record<string, unknown>[];
  dispatchRows: Record<string, unknown>[];
  routeSelections: ActionRow[];
  plannerPriorities: ActionRow[];
  machineConstraints: ActionRow[];
  planOverrides: ActionRow[];
  routeChanges: ActionRow[];
  dispatchApprovals: ActionRow[];
  setupCompletions: ActionRow[];
  rawMaterialRejections: ActionRow[];
  previousMachinePlanDetailRows: Array<Record<string, unknown>>;
  productionFinishBaselineRows: Array<Record<string, unknown>>;
  filters: DashboardFilters;
  workbookName: string;
  updatedAt: string;
}) {
  const operatorMachineMonth = new Map<string, Totals & { operatorId: string; monthKey: string; month: string; machine: string; machineType: string }>();
  const operatorTotals = new Map<string, Totals & { machines: Set<string> }>();
  const machineTypeTotals = new Map<string, Totals & { operatorId: string; machineType: string }>();
  const monthlyMachineTypeTotals = new Map<string, MonthlyMachineTypeTotal>();
  const machineTotals = new Map<string, RichTotals & { machine: string; machineType: string; reasons: Map<string, number> }>();
  const downtimeByType = new Map<string, RichTotals & { machineType: string; reasons: Map<string, number> }>();
  const downtimeReasons = new Map<string, { reason: string; downtime: number; runs: number; machines: Set<string>; machineTypes: Set<string> }>();
  const downtimeReasonDetails = new Map<string, { machineType: string; machine: string; reason: string; downtime: number; runs: number; remarks: Set<string>; categories: Set<string> }>();
  const monthTotals = new Map<string, Totals & { monthKey: string; month: string }>();
  const dayTotals = new Map<string, Totals & { dateKey: string; date: string }>();
  const operatorDayTotals = new Map<string, Totals & { operatorId: string; dateKey: string; date: string }>();
  const rejectHotspots = new Map<string, Totals & { operatorId: string; partNo: string; setup: string; machine: string; machineType: string }>();
  const rejectionTypeTotals = new Map<string, { code: string; name: string; reject: number; entries: number; operators: Set<string>; machines: Set<string>; parts: Set<string>; setups: Set<string> }>();
  const rejectionRemarkTotals = new Map<string, { code: string; name: string; reject: number; entries: number; operators: Set<string>; machines: Set<string>; parts: Set<string>; setups: Set<string> }>();
  const defectTotals = new Map<string, { code: string; name: string; reject: number; entries: number; operators: Set<string>; machines: Set<string>; machineTypes: Set<string>; parts: Set<string>; setups: Set<string>; typeCode: string; typeName: string; remarkCode: string; remarkName: string }>();
  const defectHotspots = new Map<string, { code: string; name: string; typeCode: string; typeName: string; remarkCode: string; remarkName: string; partNo: string; setup: string; machineType: string; reject: number; entries: number; operators: Set<string>; machines: Set<string> }>();
  const monthlyMachineUsage = new Map<string, { monthKey: string; month: string; machines: Set<string>; runtimeHours: number; loggedHours: number; cardEntries: number; downtime: number }>();
  const productionEntriesForGuidance: Array<Record<string, unknown>> = [];
  const allMonths = new Map<string, string>();
  const activeMonths = new Map<string, string>();
  const allMachines = new Set<string>();
  const activeMachines = new Set<string>();
  const allMachineTypes = new Set<string>();

  for (const row of productionRows) {
    const rawOperator = rowText(row, "OPERATOR ID", "OPERATOR NAME");
    const machine = rowText(row, "MACHINE NO", "M/C NO");
    const prodDate = parseDate(rowValue(row, "PRODUCTION DATE", "PROD DATE"));
    if (!rawOperator || !machine || !prodDate) continue;

    const [monthKeyValue, monthLabelValue] = monthKey(prodDate);
    const [dateKeyValue, dateLabelValue] = dateKey(prodDate);
    const output = safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS"));
    const target = safeNumber(rowValue(row, "TARGET QTY (PCS)", "TARGE PCS", "Target Pcs"));
    const reject = rejectionTotalFromRow(row);
    const machineType = rowText(row, "MACHINE TYPE", "MC TYPE") || "Unspecified";
    const partNo = rowText(row, "PART CODE", "PART NO") || "Unspecified";
    const setup = rowText(row, "SETUP CODE", "SETUP", "SET UP") || "Unspecified";
    const remark = rowText(row, "REMARKS", "REMARK");
    const category = rowText(row, "DOWNTIME CATEGORY", "CATEGORY");
    const [reasonValues, effectiveDowntime] = downtimeValuesFromRow(row);
    const loggedHours = elapsedMinutesFromRow(row) / 60;
    const runtimeHours = runtimeHoursFromRow(row, effectiveDowntime);

    allMonths.set(monthKeyValue, monthLabelValue);
    allMachineTypes.add(machineType);
    if (!filters.machineType || machineType === filters.machineType) allMachines.add(machine);

    if (filters.operatorId && rawOperator !== filters.operatorId) continue;
    if (filters.machineType && machineType !== filters.machineType) continue;
    if (filters.machine && machine !== filters.machine) continue;
    if (filters.month && monthKeyValue !== filters.month) continue;
    if (filters.startDate && prodDate < filters.startDate) continue;
    if (filters.endDate && prodDate > filters.endDate) continue;

    activeMonths.set(monthKeyValue, monthLabelValue);
    activeMachines.add(machine);

    const omm = getOrCreate(operatorMachineMonth, [rawOperator, monthKeyValue, machine].join("|"), () => ({
      ...emptyTotals(),
      operatorId: rawOperator,
      monthKey: monthKeyValue,
      month: monthLabelValue,
      machine,
      machineType,
    }));
    addTotals(omm, output, target, reject);

    const operator = getOrCreate(operatorTotals, rawOperator, () => ({ ...emptyTotals(), machines: new Set<string>() }));
    addTotals(operator, output, target, reject);
    operator.machines.add(machine);

    const typeTotal = getOrCreate(machineTypeTotals, [rawOperator, machineType].join("|"), () => ({
      ...emptyTotals(),
      operatorId: rawOperator,
      machineType,
    }));
    addTotals(typeTotal, output, target, reject);

    const monthlyTypeTotal = getOrCreate(monthlyMachineTypeTotals, [monthKeyValue, rawOperator, machineType].join("|"), () => ({
      ...emptyTotals(),
      monthKey: monthKeyValue,
      month: monthLabelValue,
      operatorId: rawOperator,
      machineType,
    }));
    addTotals(monthlyTypeTotal, output, target, reject);

    const machineTotal = getOrCreate(machineTotals, machine, () => ({ ...emptyRichTotals(), machine, machineType, reasons: new Map<string, number>() }));
    addRichTotals(machineTotal, output, target, reject, effectiveDowntime, runtimeHours, loggedHours);

    const typeDowntime = getOrCreate(downtimeByType, machineType, () => ({ ...emptyRichTotals(), machineType, reasons: new Map<string, number>() }));
    addRichTotals(typeDowntime, output, target, reject, effectiveDowntime, runtimeHours, loggedHours);

    const usage = getOrCreate(monthlyMachineUsage, monthKeyValue, () => ({
      monthKey: monthKeyValue,
      month: monthLabelValue,
      machines: new Set<string>(),
      runtimeHours: 0,
      loggedHours: 0,
      cardEntries: 0,
      downtime: 0,
    }));
    usage.machines.add(machine);
    usage.runtimeHours += runtimeHours;
    usage.loggedHours += loggedHours;
    usage.cardEntries += 1;
    usage.downtime += effectiveDowntime;

    for (const [reason, minutes] of reasonValues) {
      machineTotal.reasons.set(reason, (machineTotal.reasons.get(reason) ?? 0) + minutes);
      typeDowntime.reasons.set(reason, (typeDowntime.reasons.get(reason) ?? 0) + minutes);
      const reasonRow = getOrCreate(downtimeReasons, reason, () => ({ reason, downtime: 0, runs: 0, machines: new Set<string>(), machineTypes: new Set<string>() }));
      reasonRow.downtime += minutes;
      reasonRow.runs += 1;
      reasonRow.machines.add(machine);
      reasonRow.machineTypes.add(machineType);
      const detail = getOrCreate(downtimeReasonDetails, [machineType, machine, reason].join("|"), () => ({
        machineType,
        machine,
        reason,
        downtime: 0,
        runs: 0,
        remarks: new Set<string>(),
        categories: new Set<string>(),
      }));
      detail.downtime += minutes;
      detail.runs += 1;
      if (remark && remark !== "-") detail.remarks.add(remark);
      if (category && category !== "-") detail.categories.add(category);
    }

    addTotals(getOrCreate(monthTotals, monthKeyValue, () => ({ ...emptyTotals(), monthKey: monthKeyValue, month: monthLabelValue })), output, target, reject);
    addTotals(getOrCreate(dayTotals, dateKeyValue, () => ({ ...emptyTotals(), dateKey: dateKeyValue, date: dateLabelValue })), output, target, reject);
    addTotals(getOrCreate(operatorDayTotals, [rawOperator, dateKeyValue].join("|"), () => ({ ...emptyTotals(), operatorId: rawOperator, dateKey: dateKeyValue, date: dateLabelValue })), output, target, reject);
    addTotals(getOrCreate(rejectHotspots, [rawOperator, partNo, setup, machine, machineType].join("|"), () => ({
      ...emptyTotals(),
      operatorId: rawOperator,
      partNo,
      setup,
      machine,
      machineType,
    })), output, target, reject);

    for (const rejection of rejectionEntriesFromRow(row)) {
      const typeCode = rowText(rejection, "type").toUpperCase() || "UNSPECIFIED";
      const remarkCode = rowText(rejection, "remark").toUpperCase() || "UNSPECIFIED";
      const defectCode = rowText(rejection, "reason").toUpperCase() || "UNSPECIFIED";
      const rejectQty = safeNumber(rowValue(rejection, "qty"));
      const typeRow = getOrCreate(rejectionTypeTotals, typeCode, () => emptyAnalysisRow(typeCode, typeCode));
      addAnalysisRow(typeRow, rejectQty, rawOperator, machine, partNo, setup);
      const remarkRow = getOrCreate(rejectionRemarkTotals, remarkCode, () => emptyAnalysisRow(remarkCode, remarkCode));
      addAnalysisRow(remarkRow, rejectQty, rawOperator, machine, partNo, setup);
      const defectRow = getOrCreate(defectTotals, defectCode, () => ({
        ...emptyAnalysisRow(defectCode, defectCode),
        machineTypes: new Set<string>(),
        typeCode,
        typeName: typeCode,
        remarkCode,
        remarkName: remarkCode,
      }));
      addAnalysisRow(defectRow, rejectQty, rawOperator, machine, partNo, setup);
      defectRow.machineTypes.add(machineType);
      const hotspot = getOrCreate(defectHotspots, [defectCode, typeCode, remarkCode, partNo, setup, machineType].join("|"), () => ({
        code: defectCode,
        name: defectCode,
        typeCode,
        typeName: typeCode,
        remarkCode,
        remarkName: remarkCode,
        partNo,
        setup,
        machineType,
        reject: 0,
        entries: 0,
        operators: new Set<string>(),
        machines: new Set<string>(),
      }));
      hotspot.reject += rejectQty;
      hotspot.entries += 1;
      hotspot.operators.add(rawOperator);
      hotspot.machines.add(machine);
    }

    productionEntriesForGuidance.push({
      operatorId: rawOperator,
      prodDate,
      machine,
      machineType,
      partNo,
      setup,
      output,
      target,
      reject,
      downtime: effectiveDowntime,
      runtimeHours,
      loggedHours,
    });
  }

  const operatorPerformance = [...operatorTotals.entries()]
    .map(([operatorId, total]) => ({
      operatorId,
      name: employees.get(operatorId) ?? operatorId,
      department: departments.get(operatorId) ?? "",
      output: round(total.output),
      target: round(total.target),
      reject: round(total.reject),
      efficiency: ratio(total.output, total.target),
      rejectRate: ratio(total.reject, total.output),
      runs: total.runs,
      machines: total.machines.size,
    }))
    .sort((a, b) => b.efficiency - a.efficiency);

  const machineOutputRows = [...operatorMachineMonth.values()]
    .map((row) => ({
      operatorId: row.operatorId,
      operatorName: employees.get(row.operatorId) ?? row.operatorId,
      monthKey: row.monthKey,
      month: row.month,
      machine: row.machine,
      machineType: row.machineType,
      output: round(row.output),
      target: round(row.target),
      reject: round(row.reject),
      efficiency: ratio(row.output, row.target),
      rejectRate: ratio(row.reject, row.output),
      runs: row.runs,
    }))
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey) || a.machine.localeCompare(b.machine));

  const machineTypeRows = [...machineTypeTotals.values()]
    .map((row) => ({
      operatorId: row.operatorId,
      operatorName: employees.get(row.operatorId) ?? row.operatorId,
      machineType: row.machineType,
      output: round(row.output),
      target: round(row.target),
      reject: round(row.reject),
      efficiency: ratio(row.output, row.target),
      rejectRate: ratio(row.reject, row.output),
      runs: row.runs,
    }))
    .sort((a, b) => b.output - a.output);

  const rejectHotspotRows = [...rejectHotspots.values()]
    .map((row) => ({
      operatorId: row.operatorId,
      operatorName: employees.get(row.operatorId) ?? row.operatorId,
      partNo: row.partNo,
      setup: row.setup,
      machine: row.machine,
      machineType: row.machineType,
      output: round(row.output),
      target: round(row.target),
      reject: round(row.reject),
      efficiency: ratio(row.output, row.target),
      rejectRate: ratio(row.reject, row.output),
      runs: row.runs,
    }))
    .sort((a, b) => b.reject - a.reject || b.rejectRate - a.rejectRate);

  const attendanceRows = buildAttendanceRows(attendanceRecords, employees, filters);
  const pendingTraining = buildPendingTraining(trainingRecords, employees, departments);
  const trainingRecordsByOperator = buildTrainingRecordsByOperator(trainingRecords, employees, departments);
  const totalOutput = sum(operatorPerformance.map((row) => row.output));
  const totalTarget = sum(operatorPerformance.map((row) => row.target));
  const totalReject = sum(operatorPerformance.map((row) => row.reject));
  const trainingByType = countBy(pendingTraining, (row) => text(row.trainingType) || "Unspecified")
    .map(([trainingType, count]) => ({ trainingType, count }))
    .sort((a, b) => b.count - a.count || a.trainingType.localeCompare(b.trainingType));
  const setupAnalytics = buildSetupAnalytics(setupChecklistRows, filters);
  for (const [key, label] of Object.entries(setupAnalytics.monthsForFilter as Record<string, string>)) {
    allMonths.set(key, label);
  }
  const productionControl = buildProductionControl({
    currentProductionDate,
    productionFloorCode,
    productiveHoursPerDay,
    setupNameMasterRows,
    productionRows,
    sourceProductionEntries,
    routeRows,
    cycleRows,
    toolingRows,
    toolingAvailability,
    workOrderRows,
    rmInwardRows,
    planningHolidayRows,
    machineRows,
    employeeRows,
    dispatchRows,
    setupChecklistRows,
    setupChecklistMasterRows,
    downtimeReasonMasterRows,
    rejectionTypeMasterRows,
    rejectionReasonMasterRows,
    rejectionRemarkMasterRows,
    setupChecklistSessionRows,
    productionCardRows,
    qualityParameterMasterRows,
    hourlyQualityCheckRows,
    maintenanceMasterRows,
    maintenanceChecklistMasterRows,
    maintenanceScheduleRows,
    maintenanceTaskRows,
    shopFloorStatusRows,
    plannerSetupActionRows,
    firstPieceInspectionMasterRows,
    firstPieceInspectionReportRows,
    routeSelections,
    plannerPriorities,
    machineConstraints,
    planOverrides,
    routeChanges,
    dispatchApprovals,
    setupCompletions,
    rawMaterialRejections,
    previousMachinePlanDetailRows,
    productionFinishBaselineRows,
  });
  const routingStatus = buildRoutingStatus(routeRows.filter(row => !row.reworkJobCardNumber), productionRows);
  const toolFixtureNumbers = includeToolFixtureNumbers ? buildToolFixtureNumbers(toolingRows.filter(row => !row.reworkJobCardNumber)) : undefined;
  const dataEntry = buildDataEntryContext({ routeRows: routeRows.filter(row => !row.reworkJobCardNumber), cycleRows: cycleRows.filter(row => !row.reworkJobCardNumber), toolingRows: toolingRows.filter(row => !row.reworkJobCardNumber), workOrderRows, setupChecklistRows, maintenanceMasterRows, maintenanceChecklistMasterRows, planningHolidayRows, employeeRows, machineRows });

  return {
    updatedAt,
    workbook: workbookName,
    version: { workbook: workbookName, source: "convex" },
    filters: {
      selectedMachineType: filters.machineType ?? "",
      selectedMachine: filters.machine ?? "",
      selectedOperatorId: filters.operatorId ?? "",
      selectedMonth: filters.month ?? "",
      selectedStartDate: filters.startDate ?? "",
      selectedEndDate: filters.endDate ?? "",
      operators: [...employees.entries()]
        .map(([operatorId, name]) => ({ operatorId, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      months: [...allMonths.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, label]) => ({ key, label })),
      activeMonths: [...activeMonths.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, label]) => ({ key, label })),
      machines: [...allMachines].sort(),
      activeMachines: [...activeMachines].sort(),
      machineTypes: [...allMachineTypes].sort(),
    },
    summary: {
      totalOutput: round(totalOutput),
      totalTarget: round(totalTarget),
      avgEfficiency: ratio(totalOutput, totalTarget),
      rejectRate: ratio(totalReject, totalOutput),
      activeOperators: operatorPerformance.length,
      pendingTraining: pendingTraining.length,
      attendanceScope: attendanceRows.scope,
    },
    operatorPerformance,
    machineRows: machineOutputRows,
    machineTypeRows,
    rejectHotspots: rejectHotspotRows,
    rejectionTypeAnalysis: analysisRows(rejectionTypeTotals),
    rejectionRemarkAnalysis: analysisRows(rejectionRemarkTotals),
    defectAnalysis: [...defectTotals.values()]
      .map((row) => ({
        code: row.code,
        name: row.name,
        typeCode: row.typeCode,
        typeName: row.typeName,
        remarkCode: row.remarkCode,
        remarkName: row.remarkName,
        reject: round(row.reject),
        entries: row.entries,
        operators: row.operators.size,
        machines: row.machines.size,
        machineTypes: row.machineTypes.size,
        parts: row.parts.size,
        setups: row.setups.size,
        inspectionMethod: "",
        classification: "",
      }))
      .sort((a, b) => b.reject - a.reject || b.entries - a.entries),
    defectHotspots: [...defectHotspots.values()]
      .map((row) => ({
        code: row.code,
        name: row.name,
        typeCode: row.typeCode,
        typeName: row.typeName,
        remarkCode: row.remarkCode,
        remarkName: row.remarkName,
        partNo: row.partNo,
        setup: row.setup,
        machineType: row.machineType,
        reject: round(row.reject),
        entries: row.entries,
        operators: row.operators.size,
        machines: row.machines.size,
        inspectionMethod: "",
      }))
      .sort((a, b) => b.reject - a.reject || b.entries - a.entries),
    downtimeByType: [...downtimeByType.values()]
      .map((row) => richDowntimeRow({ machineType: row.machineType }, row))
      .sort((a, b) => b.downtime - a.downtime),
    downtimeByMachine: [...machineTotals.values()]
      .map((row) => richDowntimeRow({ machine: row.machine, machineType: row.machineType }, row))
      .sort((a, b) => b.downtime - a.downtime),
    monthlyMachineUsage: [...monthlyMachineUsage.values()]
      .map((row) => ({
        monthKey: row.monthKey,
        month: row.month,
        machinesUsed: row.machines.size,
        runtimeHours: round(row.runtimeHours),
        loggedHours: round(row.loggedHours),
        cardEntries: row.cardEntries,
        downtime: round(row.downtime),
      }))
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    downtimeReasons: [...downtimeReasons.values()]
      .map((row) => ({
        reason: row.reason,
        downtime: round(row.downtime),
        runs: row.runs,
        machines: row.machines.size,
        machineTypes: row.machineTypes.size,
      }))
      .sort((a, b) => b.downtime - a.downtime),
    downtimeReasonDetails: [...downtimeReasonDetails.values()]
      .map((row) => ({
        machineType: row.machineType,
        machine: row.machine,
        reason: row.reason,
        downtime: round(row.downtime),
        runs: row.runs,
        remarks: compactJoin([...row.remarks].sort(), 8) || "-",
        categories: compactJoin([...row.categories].sort(), 8) || "-",
      }))
      .sort((a, b) => b.downtime - a.downtime),
    attendance: attendanceRows.rows,
    pendingTraining,
    trainingByType,
    trainingGuidance: buildTrainingGuidance(
      operatorPerformance,
      attendanceRows.rows,
      machineTypeRows,
      rejectHotspotRows,
      productionEntriesForGuidance,
      trainingRecordsByOperator,
      ratio(totalReject, totalOutput),
    ),
    monthlyTrainingPlan: buildMonthlyTrainingPlan(
      [...monthlyMachineTypeTotals.values()],
      employees,
      trainingRecordsByOperator,
      ratio(totalReject, totalOutput),
    ),
    meetingTracker: buildMeetingTracker(meetingRows, operatorPerformance, employees, filters.month ? allMonths.get(filters.month) || filters.month : ""),
    routingStatus,
    toolFixtureNumbers,
    productionControl,
    setupAnalytics,
    dataEntry,
    monthSeries: [...monthTotals.values()]
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((row) => ({ monthKey: row.monthKey, month: row.month, output: round(row.output), target: round(row.target), reject: round(row.reject), efficiency: ratio(row.output, row.target), runs: row.runs })),
    daySeries: [...dayTotals.values()]
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .map((row) => ({ dateKey: row.dateKey, date: row.date, output: round(row.output), target: round(row.target), reject: round(row.reject), efficiency: ratio(row.output, row.target), rejectRate: ratio(row.reject, row.output), runs: row.runs })),
    operatorDayRows: [...operatorDayTotals.values()]
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.operatorId.localeCompare(b.operatorId))
      .map((row) => ({ operatorId: row.operatorId, operatorName: employees.get(row.operatorId) ?? row.operatorId, dateKey: row.dateKey, date: row.date, output: round(row.output), target: round(row.target), reject: round(row.reject), efficiency: ratio(row.output, row.target), rejectRate: ratio(row.reject, row.output), runs: row.runs })),
  };
}

function buildProductionControl({
  productionFloorCode,
  currentProductionDate,
  productiveHoursPerDay,
  setupNameMasterRows,
  productionRows,
  sourceProductionEntries,
  routeRows,
  cycleRows,
  toolingRows,
  toolingAvailability,
  workOrderRows,
  rmInwardRows,
  planningHolidayRows,
  machineRows,
  employeeRows,
  dispatchRows,
  setupChecklistRows,
  setupChecklistMasterRows,
  downtimeReasonMasterRows,
  rejectionTypeMasterRows,
  rejectionReasonMasterRows,
  rejectionRemarkMasterRows,
  setupChecklistSessionRows,
  productionCardRows,
  qualityParameterMasterRows,
  hourlyQualityCheckRows,
  maintenanceMasterRows,
  maintenanceChecklistMasterRows,
  maintenanceScheduleRows,
  maintenanceTaskRows,
  shopFloorStatusRows,
  plannerSetupActionRows,
  firstPieceInspectionMasterRows,
  firstPieceInspectionReportRows,
  routeSelections,
  plannerPriorities,
  machineConstraints,
  planOverrides,
  routeChanges,
  dispatchApprovals,
  setupCompletions,
  rawMaterialRejections,
  previousMachinePlanDetailRows,
  productionFinishBaselineRows,
}: {
  currentProductionDate: string;
  productionFloorCode: string;
  productiveHoursPerDay: number;
  productionRows: ProductionRow[];
  sourceProductionEntries: ProductionEntry[];
  setupNameMasterRows: Record<string, unknown>[];
  routeRows: Record<string, unknown>[];
  cycleRows: Record<string, unknown>[];
  toolingRows: Record<string, unknown>[];
  toolingAvailability: Record<string, unknown>[];
  workOrderRows: Record<string, unknown>[];
  rmInwardRows: Record<string, unknown>[];
  planningHolidayRows: Record<string, unknown>[];
  machineRows: Record<string, unknown>[];
  employeeRows: Record<string, unknown>[];
  dispatchRows: Record<string, unknown>[];
  setupChecklistRows: Record<string, unknown>[];
  setupChecklistMasterRows: Record<string, unknown>[];
  downtimeReasonMasterRows: Record<string, unknown>[];
  rejectionTypeMasterRows: Record<string, unknown>[];
  rejectionReasonMasterRows: Record<string, unknown>[];
  rejectionRemarkMasterRows: Record<string, unknown>[];
  setupChecklistSessionRows: Record<string, unknown>[];
  productionCardRows: Record<string, unknown>[];
  qualityParameterMasterRows: Record<string, unknown>[];
  hourlyQualityCheckRows: Record<string, unknown>[];
  maintenanceMasterRows: Record<string, unknown>[];
  maintenanceChecklistMasterRows: Record<string, unknown>[];
  maintenanceScheduleRows: Record<string, unknown>[];
  maintenanceTaskRows: Record<string, unknown>[];
  shopFloorStatusRows: Record<string, unknown>[];
  plannerSetupActionRows: Record<string, unknown>[];
  firstPieceInspectionMasterRows: Record<string, unknown>[];
  firstPieceInspectionReportRows: Record<string, unknown>[];
  routeSelections: ActionRow[];
  plannerPriorities: ActionRow[];
  machineConstraints: ActionRow[];
  planOverrides: ActionRow[];
  routeChanges: ActionRow[];
  dispatchApprovals: ActionRow[];
  setupCompletions: ActionRow[];
  rawMaterialRejections: ActionRow[];
  previousMachinePlanDetailRows: Array<Record<string, unknown>>;
  productionFinishBaselineRows: Array<Record<string, unknown>>;
}) {
  const routeGroups = groupRouteRows(routeRows);
  const dedupedRouteRows = [...routeGroups.values()].flat();
  const planningCalendar = planningCalendarFromRows(
    planningHolidayRows,
    productiveHoursPerDay,
    currentProductionDate,
    productionFloorCode,
  );
  const routeOptionsByPart = routeOptionSummariesByPart(dedupedRouteRows);
  const cycleKeys = new Set(latestMasterRows(cycleRows).keys());
  const toolingByKey = latestMasterRows(toolingRows);
  const toolingKeys = readyToolingKeys(toolingByKey);
  const makeModelByCode = new Map(toolingAvailability.map((row) => [canonicalKey(row.assetCode), rowText(row, "makeModel")]));
  const rmInwardByJc = accumulatedRmInwardByJobCard(rmInwardRows);
  const rawMaterialRejectionByJc = accumulatedRawMaterialRejectionByJobCard(rawMaterialRejections);
  const selectedRouteByJc = latestRouteSelectionByJobCard(routeSelections);
  const routeChangesByTarget = routeChangeHistoryByTarget(routeChanges);
  const priorityByTarget = latestPlannerPriorityByTarget(plannerPriorities);
  const goodByRouteSetup = new Map<string, number>();
  const canonicalProductionJobCards = new Set<string>();
  for (const entry of sourceProductionEntries) {
    const jcNo = entry.jobCard ?? "";
    if (!jcNo) continue;
    canonicalProductionJobCards.add(canonicalKey(jcNo));
    const options = (routeOptionsByPart.get(canonicalKey(entry.partCode)) ?? []).filter(option => !option.reworkJobCardNumber || canonicalKey(String(option.reworkJobCardNumber)) === canonicalKey(jcNo));
    const optionNumber = entry.optionNumber || (options.length === 1 ? rowText(options[0]!, "optionNumber") : "");
    const key = setupKeyWithoutMachine({ jcNo, partCode: entry.partCode, optionNumber, setupNo: entry.setupNo ?? "" });
    if (!key) continue;
    const good = entry.quantityGood !== undefined
      ? entry.quantityGood
      : entry.actualQty ?? Math.max(entry.outputQty - entry.rejectQty, 0);
    goodByRouteSetup.set(key, (goodByRouteSetup.get(key) ?? 0) + good);
  }
  const rawByJc = new Map<string, { outputQty: number; actualQty: number; rejectQty: number; rows: number; machines: Set<string>; operators: Set<string> }>();
  const rawBySetup = new Map<string, PlanningProductionActual>();
  const rawBySetupAnyMachine = new Map<string, PlanningProductionActual & { machines: Set<string> }>();
  const historicalBySetup = new Map<string, PlanningProductionActual & { machines: Set<string> }>();
  const finalSetupChainsByJobCard = new Map<string, FinalSetupRoute[]>();
  let latestRawDate = "";
  for (const row of productionRows) {
    const jcNo = rowText(row, "JobCardNo", "JOB CARD NO.", "JC NO.");
    const prodDate = parseDate(rowValue(row, "PROD DATE", "PRODUCTION DATE"));
    if (prodDate && (!latestRawDate || prodDate > latestRawDate)) latestRawDate = prodDate;
    if (!jcNo) continue;
    const rec = getOrCreate(rawByJc, canonicalKey(jcNo), () => ({ outputQty: 0, actualQty: 0, rejectQty: 0, rows: 0, machines: new Set<string>(), operators: new Set<string>() }));
    rec.outputQty += safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS"));
    rec.actualQty += safeNumber(rowValue(row, "ACTUAL QTY IN PCS", "ACTUAL QTY")) || Math.max(safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS")) - rejectionTotalFromRow(row), 0);
    rec.rejectQty += rejectionTotalFromRow(row);
    rec.rows += 1;
    rec.machines.add(rowText(row, "MACHINE NO", "M/C NO"));
    rec.operators.add(rowText(row, "OPERATOR ID", "OPERATOR NAME"));
    const partCode = rowText(row, "PART CODE", "PART NO", "partCode");
    const setupNo = rowText(row, "SETUP CODE", "SETUP NO.", "setupNo");
    const machine = rowText(row, "MACHINE NO", "M/C NO", "machine");
    const setupKey = productionSetupKey({ jcNo, partCode, setupNo, machine });
    const setupAnyMachineKey = productionSetupBaseKey({ jcNo, partCode, setupNo });
    const routeChange = routeChangesForWorkOrder(routeChangesByTarget, jcNo, partCode)[0];
    const currentExecution = !routeChange || (
      canonicalKey(rowText(row, "OPTION NUMBER")) === canonicalKey(rowText(routeChange, "newRouteCode", "newOption", "NEW ROUTE OPTION", "NEW OPTION"))
      && rowCreatedAtMs(row) > rowCreatedAtMs(routeChange)
    );
    if (setupKey && currentExecution) {
      const setupRec = getOrCreate(rawBySetup, setupKey, (): PlanningProductionActual => ({ startDate: "", latestDate: "", outputQty: 0, actualQty: 0, rows: 0, dates: new Set<string>() }));
      if (prodDate && (!setupRec.startDate || prodDate < setupRec.startDate)) setupRec.startDate = prodDate;
      if (prodDate && (!setupRec.latestDate || prodDate > setupRec.latestDate)) setupRec.latestDate = prodDate;
      if (prodDate) setupRec.dates.add(prodDate);
      setupRec.outputQty += safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS"));
      setupRec.actualQty += safeNumber(rowValue(row, "ACTUAL QTY IN PCS", "ACTUAL QTY")) || Math.max(safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS")) - rejectionTotalFromRow(row), 0);
      setupRec.rows += 1;
    }
    if (setupAnyMachineKey) {
      // Historical stock still feeds downstream work; only current execution owns machines.
      const maps = currentExecution ? [historicalBySetup, rawBySetupAnyMachine] : [historicalBySetup];
      for (const map of maps) {
        const setupRec = getOrCreate(map, setupAnyMachineKey, (): PlanningProductionActual & { machines: Set<string> } => ({ startDate: "", latestDate: "", outputQty: 0, actualQty: 0, rows: 0, dates: new Set<string>(), machines: new Set<string>() }));
        if (prodDate && (!setupRec.startDate || prodDate < setupRec.startDate)) setupRec.startDate = prodDate;
        if (prodDate && (!setupRec.latestDate || prodDate > setupRec.latestDate)) setupRec.latestDate = prodDate;
        if (prodDate) setupRec.dates.add(prodDate);
        setupRec.outputQty += Math.max(
          safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS")),
          safeNumber(rowValue(row, "quantityGood", "ACTUAL QTY IN PCS", "ACTUAL QTY")) + rejectionTotalFromRow(row),
        );
        setupRec.actualQty += safeNumber(rowValue(row, "ACTUAL QTY IN PCS", "ACTUAL QTY")) || Math.max(safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "PROD QTY IN PCS")) - rejectionTotalFromRow(row), 0);
        setupRec.rows += 1;
        if (machine) setupRec.machines.add(machine);
      }
    }
  }
  const dispatchByJobCard = new Map<string, DispatchSummary>();
  const recordDispatch = (row: Record<string, unknown>, quantity: unknown) => {
    const key = canonicalKey(rowText(row, "jobCardNumber", "JC NO.", "JC NO", "jcNo"));
    if (!key) return;
    const summary = dispatchByJobCard.get(key) ?? {
      dispatchedPieces: 0,
      dispatchedDate: "",
      legacyTerminal: false,
    };
    if (quantity === undefined || quantity === null) summary.legacyTerminal = true;
    else summary.dispatchedPieces += safeNumber(quantity);
    const date = parseDate(rowValue(row, "dispatchedDate", "dispatchDate", "date", "createdAt"));
    if (date > summary.dispatchedDate) summary.dispatchedDate = date;
    dispatchByJobCard.set(key, summary);
  };
  for (const row of dispatchRows) recordDispatch(row, null);
  for (const row of dispatchApprovals) {
    if (rowText(row, "decision").toLowerCase() !== "approved") continue;
    recordDispatch(row, rowValue(row, "quantity"));
  }
  const readinessSetupGapsByWorkOrder = new WeakMap<object, ReadinessSetupGap[]>();
  const workOrderOutputRows = workOrderRows.map((row) => {
    const jcNo = rowText(row, "JC NO.", "JC NO", "jcNo");
    const partCode = rowText(row, "PART CODE", "PART NO", "partCode");
    const plannerPriority = plannerPriorityForWorkOrder(priorityByTarget, jcNo, partCode);
    const plannerPriorityValue = plannerPriority ? rowText(plannerPriority, "priority", "PRIORITY") : "";
    const optionNumber = rowText(row, "OPTION NUMBER", "optionNumber");
    const selectedOptionNumber = rowText(selectedRouteByJc.get(canonicalKey(jcNo)) ?? {}, "optionNumber", "routeCode", "SELECTED ROUTE OPTION", "OPTION NUMBER");
    const routeChangeHistory = routeChangesForWorkOrder(routeChangesByTarget, jcNo, partCode);
    const routeChange = routeChangeHistory[0];
    const routeChangeOption = rowText(routeChange ?? {}, "newRouteCode", "newOption", "NEW ROUTE OPTION", "NEW OPTION");
    const routeChangeFromOption = rowText(routeChange ?? {}, "fromRouteCode");
    const routeChangeRemainingSetups = routeChangeRemainingPlan(routeChange);
    const partKey = canonicalKey(partCode);
    const availableOptions = (routeOptionsByPart.get(partKey) ?? []).filter(option => !option.reworkJobCardNumber || canonicalKey(String(option.reworkJobCardNumber)) === canonicalKey(jcNo));
    const optionNumbers = availableOptions.map((option) => rowText(option, "optionNumber"));
    const isRework = rowValue(row, "isRework") === true;
    const isRevision = rowValue(row, "isRevision") === true;
    const effectiveOption = routeChangeOption || (isRevision ? "" : optionNumber) || selectedOptionNumber || (!isRevision && optionNumbers.length === 1 ? optionNumbers[0]! : "");
    const allSelectedRoutes = routeGroups.get([partKey, effectiveOption].join("|")) ?? [];
    const selectedRoutes = routeChangeRemainingSetups.length
      ? allSelectedRoutes.filter((route) => {
        const setupNo = setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption);
        return routeChangeRemainingSetups.some((setup) => setup.plan && safeNumber(setup.quantity) > 0 && canonicalKey(setup.setupNo) === canonicalKey(setupNo));
      })
      : allSelectedRoutes;
    const rmInward = rmInwardByJc.get(canonicalKey(jcNo));
    const rawMaterialRejection = rawMaterialRejectionByJc.get(canonicalKey(jcNo));
    const routeStatus = !effectiveOption && (optionNumbers.length > 1 || isRevision && optionNumbers.length > 0)
      ? (isRevision ? "Revision — Route Selection Required" : "Select option")
      : allSelectedRoutes.length
        ? (routeChange ? "Route change plan" : (optionNumber || selectedOptionNumber ? "Ready" : "Auto single option"))
        : "Route master missing";
    const routeReadiness = selectedRoutes.map((route) => {
      const machineFamily = machineMasterFamily(route)
        || rowText(route, "MACHINE USED", "machineUsed", "machine", "M/C NO", "MACHINE NO");
      const machineType = rowText(route, "MACHINE TYPE", "machineType");
      return {
        route,
        cycleTimeMissing: !cycleKeys.has(masterKey(route)),
        toolingPlanMissing: !toolingKeys.has(masterKey(route)),
        machineMasterMissing: !activePhysicalMachineRows(machineFamily, machineType, machineRows).length,
        machineFamily,
        machineType,
      };
    });
    const missingCycleRoutes = routeReadiness.filter((row) => row.cycleTimeMissing).map((row) => row.route);
    const missingToolingRoutes = routeReadiness.filter((row) => row.toolingPlanMissing).map((row) => row.route);
    const missingMachineRoutes = routeReadiness.filter((row) => row.machineMasterMissing).map((row) => row.route);
    const missingCycle = missingCycleRoutes.map((route) => setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption));
    const missingTooling = missingToolingRoutes.map((route) => setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption));
    const missingMachine = missingMachineRoutes.map((route) => setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption));
    const firstMissingRoute = missingCycleRoutes[0] ?? missingToolingRoutes[0] ?? missingMachineRoutes[0] ?? selectedRoutes[0] ?? {};
    const setupTwoRoute = allSelectedRoutes.find((route) =>
      setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption) === "2");
    const setupTwoTooling = setupTwoRoute ? toolingByKey.get(masterKey(setupTwoRoute)) : undefined;
    const setupTwoMakeModels = (setupTwoTooling ? requiredToolingCodes(setupTwoTooling) : []).map((code) => {
      const makeModel = makeModelByCode.get(canonicalKey(code));
      return makeModel ? `${makeModel} (${code})` : code;
    }).join(", ");
    const finalRoute = allSelectedRoutes.at(-1);
    const finalRouteSetupNo = finalRoute ? rowText(finalRoute, "SETUP NO.", "SETUP CODE", "setupNo") : "";
    const finalSetupNumber = setupStepKey(finalRouteSetupNo, effectiveOption) || finalRouteSetupNo;
    const finalSetupActual = finalRoute
      ? rawBySetupAnyMachine.get(productionSetupBaseKey({ jcNo, partCode, setupNo: finalSetupNumber }))
        ?? rawBySetupAnyMachine.get(productionSetupBaseKey({ jcNo, partCode, setupNo: finalRouteSetupNo }))
      : undefined;
    const recordedRouteGood = (routeOption: string, setupNo: string) =>
      goodByRouteSetup.get(setupKeyWithoutMachine({ jcNo, partCode, optionNumber: routeOption, setupNo })) ?? 0;
    const finalSetupChain = equivalentFinalSetupChain({
      routeChangeHistory, routeGroups, partKey, effectiveOption, finalRoute, finalSetupNumber,
    });
    finalSetupChainsByJobCard.set(canonicalKey(jcNo), finalSetupChain);
    const dispatchRecordedGoodPieces = round(sum(finalSetupChain.map((setup) =>
      recordedRouteGood(setup.optionNumber, setup.setupNo))));
    const finalSetupGoodPieces = canonicalProductionJobCards.has(canonicalKey(jcNo))
      ? dispatchRecordedGoodPieces : round(finalSetupActual?.actualQty ?? 0);
    const actual = rawByJc.get(canonicalKey(jcNo));
    const orderPcs = safeNumber(rowValue(row, "ORD. PCS.", "orderPcs"));
    const orderKg = safeNumber(rowValue(row, "ORD. KG.", "orderKg"));
    const requiredRmKg = readRequiredRawMaterialKg(rowValue(row, "requiredRmKg"));
    const rmReceived = isRework || isRmReceived(row, rmInward);
    const rmInwardKg = safeNumber(rowValue(rmInward ?? {}, "RM INWARD KG.", "rmInwardKg"))
      || safeNumber(rowValue(row, "RM INWARD KG.", "rmInwardKg"));
    const rmRejectedKg = rawMaterialRejection?.rejectedKg ?? 0;
    const rmUsableKg = Math.max(rmInwardKg - rmRejectedKg, 0);
    const rmPlanningAction = rawMaterialRejection?.planningAction ?? "";
    const rejectionBalanceRestored = Boolean(rawMaterialRejection && requiredRmKg !== null && rmUsableKg >= requiredRmKg);
    const originalRmInwardDate = (isRework ? rowText(row, "receivedOn") : "") || rowText(rmInward ?? {}, "RM I/W DATE", "rmInwardDate")
      || rowText(row, "RM I/W DATE", "rmInwardDate");
    const rmInwardDate = rejectionBalanceRestored && requiredRmKg !== null
      ? rawMaterialBalanceDate(rmInward, requiredRmKg + rmRejectedKg) || originalRmInwardDate
      : originalRmInwardDate;
    const materialPlanPcs = rawMaterialRejection
      ? rejectionBalanceRestored
        ? orderPcs
        : rmPlanningAction === "continue_accepted_quantity" && requiredRmKg !== null
          ? Math.min(orderPcs, Math.floor(orderPcs * rmUsableKg / requiredRmKg))
          : 0
      : orderPcs;
    const materialPlanningReady = rawMaterialRejection
      ? rejectionBalanceRestored || (rmPlanningAction === "continue_accepted_quantity" && materialPlanPcs > 0)
      : rmReceived;
    const rmReplanFromSetupOne = Boolean(
      rawMaterialRejection
      && rmPlanningAction === "wait_for_replacement"
      && rejectionBalanceRestored
    );
    const dispatch = dispatchByJobCard.get(canonicalKey(jcNo));
    const dispatchedPieces = dispatch?.legacyTerminal ? null : round(dispatch?.dispatchedPieces ?? 0);
    const dispatchAvailablePieces = dispatchedPieces === null
      ? 0 : round(Math.max(dispatchRecordedGoodPieces - dispatchedPieces, 0));
    const dispatchStatus = dispatch?.legacyTerminal ? "Shifted to dispatch"
      : dispatchedPieces !== null && dispatchedPieces > 0 ? "Partially dispatched" : "In production";
    const planningItemPending = rowValue(row, "planningItemPending") === true
      || rowText(row, "planningItemPending").toLowerCase() === "true";
    const routeReadyForPlanning = ["Ready", "Auto single option", "Route change plan"].includes(routeStatus);
    const machineFamily = machineMasterFamily(firstMissingRoute) || rowText(firstMissingRoute, "MACHINE USED", "machineUsed", "machine", "M/C NO", "MACHINE NO");
    const readinessSetupGaps = routeReadiness
      .filter((setup) => setup.cycleTimeMissing || setup.toolingPlanMissing || setup.machineMasterMissing)
      .map((setup) => {
        const currentTooling = toolingByKey.get(masterKey(setup.route));
        return {
        missingSetupNo: setupStepKey(rowText(setup.route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption),
        missingSetupName: rowText(setup.route, "SETUP NAME", "setupName"),
        setupNo: setupStepKey(rowText(setup.route, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption),
        setupName: rowText(setup.route, "SETUP NAME", "setupName"),
        machineFamily: setup.machineFamily,
        machineUsed: rowText(setup.route, "MACHINE USED", "machineUsed"),
        machineType: setup.machineType,
        stageWeight: safeNumber(rowValue(setup.route, "STAGE WEIGHT (GRAM)", "stageWeight")),
        operationWeight: safeNumber(rowValue(setup.route, "OPERATION WISE WEIGHT (GRAM)", "operationWeight"))
          || safeNumber(rowValue(setup.route, "STAGE WEIGHT (GRAM)", "stageWeight")),
        cycleTimeMissing: setup.cycleTimeMissing,
        toolingPlanMissing: setup.toolingPlanMissing,
        ...(setup.toolingPlanMissing && currentTooling ? { currentTooling: toolingMasterTableRow(currentTooling) } : {}),
        machineMasterMissing: setup.machineMasterMissing,
        };
      });
    const outputRow = {
      jcNo,
      isRework,
      isRevision,
      rootJobCardNumber: rowText(row, "rootJobCardNumber") || jcNo,
      revisionNumber: safeNumber(rowValue(row, "revisionNumber")),
      disposition: rowText(row, "disposition") || "original",
      originalJobCardNumber: rowText(row, "originalJobCardNumber"),
      receivedOn: rowText(row, "receivedOn"),
      receiptReference: rowText(row, "receiptReference"),
      receiptType: rowText(row, "receiptType"),
      createdFromReworkRejection: rowValue(row, "createdFromReworkRejection") === true,
      reworkRejectedOn: rowText(row, "reworkRejectedOn"),
      reworkRejectedQuantity: safeNumber(rowValue(row, "reworkRejectedQuantity")),
      reworkRejectionReason: rowText(row, "reworkRejectionReason"),
      replacementJobCardNumber: rowText(row, "replacementJobCardNumber"),
      reason: rowText(row, "reason"),
      quantity: isRework ? orderPcs : 0,
      returnQuantity: safeNumber(rowValue(row, "returnQuantity")),
      fgPoNo: rowText(row, "FG PO NO.", "fgPoNo"),
      rmPoNo: rowText(row, "RM PO NO.", "rmPoNo"),
      poDate: rowText(row, "PO DATE", "poDate"),
      partCode,
      status: rowText(row, "status", "workOrderStatus") || "Open",
      cancellationReason: rowText(row, "cancellationReason"),
      cancelledAt: rowText(row, "cancelledAt"),
      planningItemPending,
      description: rowText(row, "DESCRIPTION", "description"),
      optionNumber: effectiveOption || "Not selected",
      optionSource: routeChange ? "Route change" : (optionNumber ? "Excel" : (selectedOptionNumber ? "Planner selected" : (effectiveOption ? "Auto single route" : "Planner required"))),
      routeChangeFromOption,
      routeChangeCreatedAt: rowText(routeChange ?? {}, "createdAt"),
      routeChangeRemainingSetups,
      candidateOption: !optionNumber && effectiveOption ? effectiveOption : "-",
      availableOptions,
      orderPcs: round(orderPcs),
      orderKg: round(orderKg),
      requiredRmKg,
      deliveryDate: rowText(row, "DELIVERY DATE", "deliveryDate"),
      committedDispatchDate: rowText(row, "committedDispatchDate"),
      machiningLocation: rowText(row, "machiningLocation"),
      setupTwoMakeModels,
      materialGrade: rowText(row, "materialGrade"),
      missingSetupNo: setupStepKey(rowText(firstMissingRoute, "SETUP NO.", "SETUP CODE", "setupNo"), effectiveOption),
      missingSetupName: rowText(firstMissingRoute, "SETUP NAME", "setupName"),
      machineUsed: rowText(firstMissingRoute, "MACHINE USED", "machineUsed"),
      machineType: rowText(firstMissingRoute, "MACHINE TYPE", "machineType"),
      stageWeight: safeNumber(rowValue(firstMissingRoute, "STAGE WEIGHT (GRAM)", "stageWeight")),
      operationWeight: safeNumber(rowValue(firstMissingRoute, "OPERATION WISE WEIGHT (GRAM)", "operationWeight")) || safeNumber(rowValue(firstMissingRoute, "STAGE WEIGHT (GRAM)", "stageWeight")),
      rmStatus: rawMaterialRejection && !rejectionBalanceRestored
        ? materialPlanningReady ? "Partial RM available" : "Rejected - wait for replacement"
        : rmReceived ? "Received" : "Waiting",
      rmInwardDate,
      rmInwardKg,
      rmLocation: rmInward?.rmLocations.join(" · ") ?? "",
      rmRejectedKg: round(rmRejectedKg),
      rmUsableKg: round(rmUsableKg),
      rmSettled: rmReceiptSufficient(rmUsableKg, requiredRmKg) || Boolean(rowValue(row, "rmShortAcceptance")),
      rmPlanningAction,
      rmReplanFromSetupOne,
      materialPlanningReady,
      materialPlanPcs,
      plannerPriority: priorityLabel(plannerPriorityValue),
      plannerPriorityScore: plannerPriority ? priorityScore(plannerPriorityValue) : 0,
      priorityApprovalMode: plannerPriority ? priorityApprovalMode(plannerPriority) : "idle_queue_only",
      priorityDecisionAt: plannerPriority ? rowText(plannerPriority, "createdAt") : "",
      priorityInterruptedJcNo: plannerPriority ? rowText(plannerPriority, "interruptedJcNo", "INTERRUPTED JC NO", "STOPPED JC NO") : "",
      priorityInterruptedSetupNo: plannerPriority ? rowText(plannerPriority, "interruptedSetupNo", "INTERRUPTED SETUP NO", "STOPPED SETUP NO") : "",
      priorityInterruptedMachine: plannerPriority ? rowText(plannerPriority, "interruptedMachine", "INTERRUPTED MACHINE", "STOPPED MACHINE") : "",
      priorityInterruptedFinishedQty: plannerPriority ? safeNumber(rowValue(plannerPriority, "interruptedFinishedQty", "INTERRUPTED FINISHED QTY", "FINISHED QTY")) : 0,
      priorityInterruptedSetups: Array.isArray(plannerPriority?.interruptedSetups) ? plannerPriority.interruptedSetups : [],
      priorityQueueBeforeSetups: Array.isArray(plannerPriority?.queueBeforeSetups) ? plannerPriority.queueBeforeSetups : [],
      priorityRemark: plannerPriority ? rowText(plannerPriority, "remark", "REMARK") : "",
      routeStatus,
      cycleStatus: missingCycle.length ? `Missing setup ${compactJoin(missingCycle)}` : "Ready",
      toolingStatus: missingTooling.length ? `Missing setup ${compactJoin(missingTooling)}` : "Ready",
      machineMasterStatus: missingMachine.length ? `Missing setup ${compactJoin(missingMachine)}` : "Ready",
      finalSetupGoodPieces,
      dispatchRecordedGoodPieces,
      finalSetupNumber,
      rawOutputQty: round(actual?.outputQty ?? 0),
      rawActualQty: round(actual?.actualQty ?? 0),
      rawRejectQty: round(actual?.rejectQty ?? 0),
      rawRows: actual?.rows ?? 0,
      dispatchStatus,
      dispatchedPieces,
      dispatchAvailablePieces,
      dispatchedDate: dateLabel(dispatch?.dispatchedDate ?? ""),
      planningBlocker: planningItemPending
        ? "Create the Product Route in Part Readiness"
        : routeReadyForPlanning
        ? (missingCycle.length
            ? `Add cycle time for setup ${compactJoin(missingCycle)}`
            : (missingTooling.length
                ? `Add tooling plan for setup ${compactJoin(missingTooling)}`
                : (missingMachine.length ? `Add active machine for family ${machineFamily || "route machine"}` : "All checks ready")))
        : routeStatus,
    };
    readinessSetupGapsByWorkOrder.set(outputRow, readinessSetupGaps);
    return outputRow;
  });
  const activeWorkOrderRows = workOrderOutputRows.filter(
    (row) => !isCancelledWorkOrder(row)
  );
  const allWorkOrderGaps = activeWorkOrderRows.flatMap((row) => {
    const readinessSetupGaps = readinessSetupGapsByWorkOrder.get(row) ?? [];
    const workOrderRow = row;
    const planningItemMissing = row.planningItemPending;
    const routeSelectionMissing = row.optionSource === "Planner required" && (row.availableOptions.length > 1 || row.isRevision && row.availableOptions.length > 0);
    const routeMasterMissing = row.routeStatus === "Route master missing";
    const workOrderGapRows = planningItemMissing || routeSelectionMissing || routeMasterMissing
      ? [{
          ...workOrderRow,
          missingSetupNo: "",
          missingSetupName: "",
          machineUsed: "",
          machineType: "",
          stageWeight: 0,
          operationWeight: 0,
          planningItemMissing,
          routeSelectionMissing,
          routeMasterMissing,
          cycleTimeMissing: false,
          toolingPlanMissing: false,
          machineMasterMissing: false,
          missingAreas: [
            planningItemMissing ? "Planning item" : "",
            routeSelectionMissing ? "Route option" : "",
            routeMasterMissing ? "Route master" : "",
          ].filter(Boolean).join(", "),
          nextAction: row.planningBlocker,
        }]
      : [];
    const setupGapRows = readinessSetupGaps.map((setup) => ({
      ...workOrderRow,
      ...setup,
      planningItemMissing: false,
      routeSelectionMissing: false,
      routeMasterMissing: false,
      missingAreas: [
        setup.cycleTimeMissing ? "Cycle time" : "",
        setup.toolingPlanMissing ? "Tooling plan" : "",
        setup.machineMasterMissing ? "Machine master" : "",
      ].filter(Boolean).join(", "),
      nextAction: setup.cycleTimeMissing
        ? `Add cycle time for setup ${setup.missingSetupNo}`
        : setup.toolingPlanMissing
          ? `Add tooling plan for setup ${setup.missingSetupNo}`
          : `Add active machine for family ${setup.machineFamily || "route machine"}`,
    }));
    return [...workOrderGapRows, ...setupGapRows];
  });
  const prioritizedWorkOrderRows = [...activeWorkOrderRows].sort(workOrderPlanningSort);
  const workOrderRegisterRows = [...workOrderOutputRows].sort(workOrderPlanningSort);
  const masterGaps = allWorkOrderGaps.filter(isMaterialPlanningReady);
  const combinedBatches = combinedRows(prioritizedWorkOrderRows, rawByJc, routeGroups, cycleKeys, toolingKeys);
  const machinePlanDetailRows = machinePlanDetails(prioritizedWorkOrderRows, rawBySetup, rawBySetupAnyMachine, routeGroups, cycleRows, toolingRows, toolingAvailability, machineRows, machineConstraints, planOverrides, shopFloorStatusRows, previousMachineAssignmentsBySetup(previousMachinePlanDetailRows, true), planningCalendar, undefined, historicalBySetup, previousMachineAssignmentsBySetup(previousMachinePlanDetailRows));
  // Forging cuts first: the Setup 1 card names the Setup 2 tools, for identification and planning only.
  if (productionFloorCode === "forging") for (const row of machinePlanDetailRows) {
    if (row.setupNo !== "1") continue;
    const optionNumber = rowText(row, "optionNumber");
    const setupTwo = routeGroups.get([canonicalKey(row.partCode), optionNumber].join("|"))?.find((route) =>
      setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), optionNumber) === "2");
    if (!setupTwo) continue;
    const tooling = toolingByKey.get(masterKey(setupTwo)) ?? {};
    row.setupTwoTooling = [
      ...requiredToolingCodes(tooling).map((code) => [code, makeModelByCode.get(canonicalKey(code))].filter(Boolean).join(" · ")),
      ...(hasToolingToMake(tooling) ? ["To be made"] : []),
    ];
  }
  const productionDashboardRows = buildProductionDashboardRows({
    rawBySetup,
    cycleRows,
    machinePlanDetailRows,
    machineRows,
    shopFloorStatusRows,
    planningCalendar,
    baselineRows: productionFinishBaselineRows,
    routeGroups,
    finalSetupChainsByJobCard,
    workOrderRows: prioritizedWorkOrderRows,
  });
  const dashboardStatusByJobCard = new Map(
    productionDashboardRows.map((row) => [canonicalKey(row.jcNo), row.status]),
  );
  for (const row of workOrderOutputRows) {
    const status = dashboardStatusByJobCard.get(canonicalKey(row.jcNo));
    row.dispatchStatus = status === "Dispatched" ? "Shifted to dispatch"
      : status === "Partially dispatched" ? "Partially dispatched" : "In production";
  }
  const workflowExceptionRows = machinePlanDetailRows.filter((row) => row.rawProductionWithoutWorkflow);
  const plannerActionConflicts = plannerActionConflictRows(machinePlanDetailRows);
  const setupChecklistHistoryRows: Record<string, unknown>[] = [];
  const setupChecklistMismatchRows: Record<string, unknown>[] = [];
  const machinePlanReady = activeWorkOrderRows.filter((row) => isMaterialPlanningReady(row) && !row.routeStatus.includes("missing") && row.cycleStatus === "Ready" && row.toolingStatus === "Ready" && row.machineMasterStatus === "Ready").length;
  const latestSetupDate = maxDate(setupChecklistRows.map((row) => parseDate(rowValue(row, "SETUP DATE", "setupDate"))));
  const totalOutputQty = sum([...rawByJc.values()].map((row) => row.outputQty));
  const totalActualQty = sum([...rawByJc.values()].map((row) => row.actualQty));
  const totalRejectQty = sum([...rawByJc.values()].map((row) => row.rejectQty));
  const productionOutputRows = productionOutputTableRows(productionRows);
  const activeMachineConstraints = machineConstraints.filter((row) => isActivePlannerDecision(rowText(row, "status"))).length;
  const activePlanOverrides = planOverrides.length;
  const activeRouteChanges = routeChanges.length;
  const plannerActionLog = plannerActionLogRows({
    plannerSetupActionRows, plannerPriorities, machineConstraints, planOverrides, routeChanges, rawMaterialRejections,
  });

  return {
    sourceMap: productionSourceMap(),
    summary: {
      workOrders: new Set(activeWorkOrderRows.map(row => canonicalKey(row.rootJobCardNumber))).size,
      cancelledWorkOrders: workOrderOutputRows.length - activeWorkOrderRows.length,
      totalOrderQty: round(sum(activeWorkOrderRows.filter(row => !row.isRevision).map((row) => safeNumber(rowValue(row, "orderPcs"))))),
      rawRows: productionRows.length,
      rawJobCards: rawByJc.size,
      matchedJobCards: activeWorkOrderRows.filter((row) => rawByJc.has(canonicalKey(row.jcNo))).length,
      workOrdersWithoutRawActual: activeWorkOrderRows.filter((row) => !rawByJc.has(canonicalKey(row.jcNo))).length,
      routeReady: activeWorkOrderRows.filter((row) => row.routeStatus === "Ready" || row.routeStatus === "Auto single option").length,
      cycleReady: activeWorkOrderRows.filter((row) => row.cycleStatus === "Ready").length,
      toolingReady: activeWorkOrderRows.filter((row) => row.toolingStatus === "Ready").length,
      rmReady: activeWorkOrderRows.filter(isMaterialPlanningReady).length,
      optionMissing: activeWorkOrderRows.filter((row) => row.optionSource === "Planner required").length,
      routeSelectionRequired: activeWorkOrderRows.filter((row) => row.optionSource === "Planner required" && isMaterialPlanningReady(row)).length,
      routeSelectionWaitingRm: activeWorkOrderRows.filter((row) => row.optionSource === "Planner required" && !isMaterialPlanningReady(row)).length,
      masterGapCount: masterGaps.length,
      awaitingShopFloorApproval: activeWorkOrderRows.filter((row) => row.dispatchStatus === "Waiting shop floor approval").length,
      shiftedToDispatch: activeWorkOrderRows.filter((row) => row.dispatchStatus === "Shifted to dispatch").length,
      totalActualQty: round(totalActualQty),
      totalOutputQty: round(totalOutputQty),
      totalRejectQty: round(totalRejectQty),
      dispatchShortQty: round(sum(dispatchRows.map((row) => safeNumber(rowValue(row, "DISPATCH SHORT QTY", "dispatchShortQty"))))),
      machinePlanReady,
      machinePlanReadyGroups: new Set(activeWorkOrderRows.filter(isMaterialPlanningReady).map((row) => [canonicalKey(row.partCode), row.optionNumber].join("|"))).size,
      parallelSetupNeeded: combinedBatches.filter((row) => Number(row.orders) > 1).length,
      deliveryRiskSetups: 0,
      activeMachineConstraints,
      activePlanOverrides,
      activeRouteChanges,
      plannerActionLog: plannerActionLog.length,
      workflowExceptions: workflowExceptionRows.length,
      plannerActionConflicts: plannerActionConflicts.length,
      setupChecklistMismatches: 0,
      compulsoryMachineShifts: planOverrides.length,
      latestRawDate: dateLabel(latestRawDate),
      latestSetupDate: dateLabel(latestSetupDate),
    },
    validation: {
      summary: {
        issues: masterGaps.length,
        missingRouteOption: masterGaps.filter((row) => row.routeSelectionMissing).length,
        routeSelectionWaitingRm: 0,
        missingRouteMaster: masterGaps.filter((row) => row.routeMasterMissing).length,
        missingCycleTime: masterGaps.filter((row) => row.cycleTimeMissing).length,
        missingTooling: masterGaps.filter((row) => row.toolingPlanMissing).length,
        rawJobCardsNotInWorkOrders: 0,
        rawJobCardsNotInWorkOrdersOrDispatch: 0,
        rawRoutesNotInMaster: 0,
        activeMachineConstraints,
        activeRouteChanges,
      },
      issues: masterGaps.map((row) => ({ severity: "warning", sourceSheet: "Work_Order_Import", key: row.jcNo || row.partCode, message: row.nextAction })),
    },
    workOrders: prioritizedWorkOrderRows,
    workOrderRegisterRows,
    rmInwardRows,
    productionOutputRows,
    productionDashboardRows,
    jobCardStatusTiles: activeWorkOrderRows,
    routeSelectionRequired: activeWorkOrderRows.filter((row) => row.optionSource === "Planner required" && isMaterialPlanningReady(row)),
    routeSelectionWaitingRm: activeWorkOrderRows.filter((row) => row.optionSource === "Planner required" && !isMaterialPlanningReady(row)),
    masterGaps,
    allWorkOrderGaps,
    runningParts: [],
    dispatchHandoff: [],
    jobCardSetupProgress: setupCompletions,
    combinedBatches,
    groupedJobCards: { summary: {}, planningGroups: combinedBatches, productionGroups: [] },
    machinePlanRows: combinedBatches,
    machinePlanningRows: machineRows,
    machinePlanDetailRows,
    planningHolidayRows: planningHolidayViewRows(planningHolidayRows),
    planningCalendar: {
      weeklyHoliday: "Friday",
      holidayDates: [...planningCalendar.holidayDates].sort(),
      workingDates: [...(planningCalendar.workingDates ?? [])].sort(),
      capacityFractions: planningCalendar.capacityFractions ?? {},
    },
    workflowExceptionRows,
    machineConstraints,
    machineConstraintRows: machineConstraints,
    machineConstraintImpacts: [],
    planOverrides,
    planOverrideRows: planOverrides,
    planOverrideImpacts: [],
    routeChanges,
    routeChangeRows: routeChanges,
    routeChangeImpacts: [],
    routeMasterRows: dedupedRouteRows.filter(row => !row.reworkJobCardNumber).map(routeMasterTableRow),
    jobReworkRouteRows: dedupedRouteRows.filter(row => row.reworkJobCardNumber).map(row => ({ ...routeMasterTableRow(row), reworkJobCardNumber: row.reworkJobCardNumber })),
    setupNameMasterRows,
    cycleMasterRows: [...latestMasterRows(cycleRows.filter(row => !row.reworkJobCardNumber)).values()].map(cycleMasterTableRow),
    toolingMasterRows: [...latestMasterRows(toolingRows.filter(row => !row.reworkJobCardNumber)).values()].map(toolingMasterTableRow),
    toolingAvailabilityRows: toolingAvailability,
    employeeMasterRows: employeeRows.map(employeeMasterTableRow),
    routeOptions: routeSelections,
    plannerActionLog,
    plannerActionConflicts,
    setupFlow: [],
    dispatchRows: dispatchApprovals,
    dispatchLoss: dispatchRows,
    jobCardSetupProgressRows: setupCompletions,
    setupChecklistHistoryRows,
    setupChecklistMismatchRows,
    setupChecklistMasterRows,
    downtimeReasonMasterRows,
    rejectionTypeMasterRows,
    rejectionReasonMasterRows,
    rejectionRemarkMasterRows,
    setupChecklistSessionRows,
    productionCardRows,
    productionRunRows: productionRows.map((row) => ({ machine: row.machine, prodDate: row.prodDate })).filter((row) => row.machine && row.prodDate),
    qualityParameterMasterRows: qualityParameterMasterRows.filter(row => !row.reworkJobCardNumber),
    jobReworkInspectionRows: qualityParameterMasterRows.filter(row => row.reworkJobCardNumber),
    hourlyQualityCheckRows,
    maintenanceMasterRows,
    maintenanceChecklistMasterRows,
    maintenanceScheduleRows,
    maintenanceTaskRows,
    firstPieceInspectionMasterRows,
    firstPieceInspectionReportRows,
  };
}

function sameRouteSetupOperation(
  selected: Record<string, unknown> | undefined,
  prior: Record<string, unknown> | undefined,
) {
  if (!selected || !prior) return false;
  const selectedName = canonicalKey(rowText(selected, "SETUP NAME", "setupName"));
  const selectedFamily = canonicalKey(machineMasterFamily(selected) || rowText(selected, "MACHINE USED", "machineUsed"));
  const selectedWeight = safeNumber(rowValue(selected, "STAGE WEIGHT", "STAGE WEIGHT GRAM", "STAGE WEIGHT (GRAM)", "stageWeight"));
  const priorWeight = safeNumber(rowValue(prior, "STAGE WEIGHT", "STAGE WEIGHT GRAM", "STAGE WEIGHT (GRAM)", "stageWeight"));
  return Boolean(selectedName && selectedFamily
    && selectedWeight > 0 && priorWeight > 0
    && selectedName === canonicalKey(rowText(prior, "SETUP NAME", "setupName"))
    && selectedFamily === canonicalKey(machineMasterFamily(prior) || rowText(prior, "MACHINE USED", "machineUsed"))
    && selectedWeight === priorWeight);
}

function equivalentFinalSetupChain({
  routeChangeHistory, routeGroups, partKey, effectiveOption, finalRoute, finalSetupNumber,
}: {
  routeChangeHistory: Array<Record<string, unknown>>;
  routeGroups: Map<string, Record<string, unknown>[]>;
  partKey: string;
  effectiveOption: string;
  finalRoute: Record<string, unknown> | undefined;
  finalSetupNumber: string;
}): FinalSetupRoute[] {
  const chain = [{ optionNumber: effectiveOption, setupNo: finalSetupNumber }];
  const seen = new Set([`${canonicalKey(effectiveOption)}|${canonicalKey(finalSetupNumber)}`]);
  let carriedOption = effectiveOption;
  let carriedSetupNo = finalSetupNumber;
  let carriedRoute = finalRoute;
  for (const change of routeChangeHistory) {
    if (canonicalKey(rowText(change, "newRouteCode", "newOption", "NEW ROUTE OPTION", "NEW OPTION")) !== canonicalKey(carriedOption)) break;
    const fromOption = rowText(change, "fromRouteCode");
    const remaining = change.remainingSetups ?? change.routeChangeRemainingSetups;
    if (!fromOption || !Array.isArray(remaining) || !remaining.length
      || !remaining.every((row) => {
        const setup = asRecord(row);
        return Number(setup.quantity ?? setup.qty ?? setup.remainingQty) === 0;
      })
      || !remaining.some((row) => {
        const setup = asRecord(row);
        return Number(setup.setupNumber ?? setup.setupNo) === Number(carriedSetupNo);
      })) break;
    const matching = (routeGroups.get([partKey, fromOption].join("|")) ?? [])
      .filter((route) => sameRouteSetupOperation(carriedRoute, route));
    if (matching.length !== 1) break;
    const priorRoute = matching[0]!;
    const priorSetupNo = setupStepKey(rowText(priorRoute, "SETUP NO.", "SETUP CODE", "setupNo"), fromOption);
    const key = `${canonicalKey(fromOption)}|${canonicalKey(priorSetupNo)}`;
    if (!priorSetupNo || seen.has(key)) break;
    chain.push({ optionNumber: fromOption, setupNo: priorSetupNo });
    seen.add(key);
    carriedOption = fromOption;
    carriedSetupNo = priorSetupNo;
    carriedRoute = priorRoute;
  }
  return chain;
}

function buildProductionDashboardRows({
  rawBySetup,
  baselineRows,
  cycleRows,
  machinePlanDetailRows,
  machineRows,
  shopFloorStatusRows,
  planningCalendar,
  routeGroups,
  finalSetupChainsByJobCard,
  workOrderRows,
}: {
  rawBySetup: Map<string, PlanningProductionActual>;
  baselineRows: Record<string, unknown>[];
  cycleRows: Record<string, unknown>[];
  machinePlanDetailRows: Record<string, unknown>[];
  machineRows: Record<string, unknown>[];
  shopFloorStatusRows: Record<string, unknown>[];
  planningCalendar: PlanningCalendar;
  routeGroups: Map<string, Record<string, unknown>[]>;
  finalSetupChainsByJobCard: Map<string, FinalSetupRoute[]>;
  workOrderRows: Record<string, unknown>[];
}) {
  const cycleByKey = latestMasterRows(cycleRows);
  const plansByWorkOrder = groupByRecord(machinePlanDetailRows, productionDashboardRowKey);
  const savedSetupStatuses = [...latestShopFloorStatusBySetup(shopFloorStatusRows).values()];
  const baselineByWorkOrder = new Map(
    baselineRows.map((row) => [productionDashboardRowKey(row), row]),
  );

  return workOrderRows.map((workOrder) => {
    const key = productionDashboardRowKey(workOrder);
    const plans = plansByWorkOrder.get(key) ?? [];
    const finalSetupNumber = rowText(workOrder, "finalSetupNumber");
    const selectedOption = rowText(workOrder, "optionNumber");
    const finalSetupPlans = finalSetupNumber ? plans.filter((plan) =>
      canonicalKey(rowText(plan, "optionNumber")) === canonicalKey(selectedOption)
      && canonicalKey(rowText(plan, "setupNo")) === canonicalKey(finalSetupNumber)) : [];
    const workOrderStatuses = savedSetupStatuses.filter((status) =>
      productionDashboardRowKey(status) === key && rowText(status, "machine"));
    const selectedFinalSetupStatuses = workOrderStatuses.filter((status) =>
      canonicalKey(rowText(status, "optionNumber")) === canonicalKey(selectedOption)
      && canonicalKey(setupStepKey(rowText(status, "setupNo"), selectedOption)) === canonicalKey(finalSetupNumber));
    const finalSetupChain = finalSetupChainsByJobCard.get(canonicalKey(rowText(workOrder, "jcNo"))) ?? [];
    const finalSetupStatuses = selectedFinalSetupStatuses.length
      ? selectedFinalSetupStatuses
      : finalSetupChain.slice(1).map((setup) => workOrderStatuses.filter((status) =>
        canonicalKey(rowText(status, "optionNumber")) === canonicalKey(setup.optionNumber)
        && canonicalKey(setupStepKey(rowText(status, "setupNo"), setup.optionNumber)) === canonicalKey(setup.setupNo)))
        .find((statuses) => statuses.length) ?? [];
    const stageByMachine = new Map(finalSetupStatuses.map((status) =>
      [canonicalKey(rowText(status, "machine")), rowText(status, "stage")]));
    // A machine the setup was moved off stays "planned"; it is not unfinished work.
    const finalCompletionDates = finalSetupStatuses
      .filter((status) => rowText(status, "stage") !== "planned")
      .map((status) => rowText(status, "stage") === "item_complete"
        ? recordedCompletionDate(rowValue(status, "completedAt"))
        : "");
    const planMachineFinished = (plan: Record<string, unknown>) => {
      const stage = stageByMachine.get(canonicalKey(rowText(plan, "machine")));
      return stage === "item_complete" || shopFloorRowIsComplete(plan)
        || (stage === "planned" && rowText(plan, "runningStatus") === "Planner stopped");
    };
    const actualFinishDate = finalCompletionDates.length
      && finalCompletionDates.every(Boolean)
      && finalSetupPlans.every(planMachineFinished)
      ? dateLabel(maxDateValue(...finalCompletionDates))
      : "";
    const physicalPlanEndDate = latestProductionFinish(plans.map(productionFinishFromPlan));
    const currentProbableDate = projectedRouteDispatchDate({
      rawBySetup,
      cycleByKey,
      machineRows,
      physicalPlanEndDate,
      planningCalendar,
      plans,
      routeGroups,
      workOrder,
    });
    const rmReceivedDate = parseDate(rowValue(workOrder, "rmInwardDate"));
    const baseline = baselineByWorkOrder.get(key);
    const initialDate = baseline
      ? dateLabel(rowValue(baseline, "plannedDispatchDateAtRmReceipt"))
      : "";
    const legacyDispatched = rowText(workOrder, "dispatchStatus") === "Shifted to dispatch";
    const dispatchedValue = rowValue(workOrder, "dispatchedPieces");
    const dispatchedPieces = legacyDispatched ? null
      : typeof dispatchedValue === "number" ? dispatchedValue : 0;
    const availablePieces = safeNumber(rowValue(workOrder, "dispatchAvailablePieces"));
    const hasQuantifiedDispatch = dispatchedPieces !== null && dispatchedPieces > 0;
    const recordedGoodPieces = safeNumber(rowValue(workOrder, "dispatchRecordedGoodPieces"));
    const orderPcs = safeNumber(rowValue(workOrder, "orderPcs"));
    // Fully dispatched once the final setup is Item Complete and its last lot has
    // shipped, even when more was dispatched than production recorded.
    const lastLotShipped = Boolean(actualFinishDate) && recordedGoodPieces > 0 && availablePieces === 0;
    const dispatchStatus = legacyDispatched || (hasQuantifiedDispatch && lastLotShipped)
      ? "Dispatched" : hasQuantifiedDispatch ? "Partially dispatched" : "Pending";
    const orderKg = safeNumber(rowValue(workOrder, "orderKg"));

    return {
      jcNo: rowText(workOrder, "jcNo"),
      fgPoNo: rowText(workOrder, "fgPoNo"),
      committedDispatchDate: rowText(workOrder, "committedDispatchDate"),
      partCode: rowText(workOrder, "partCode"),
      orderedQty: orderPcs > 0 ? orderPcs : orderKg,
      unit: orderPcs > 0 ? "PCS" : orderKg > 0 ? "KG" : "-",
      rmReceivedDate: dateLabel(rmReceivedDate),
      plannedDispatchDateAtRmReceipt: initialDate,
      currentProbableDispatchDate: dateLabel(currentProbableDate.date),
      actualFinishDate,
      currentProbableDispatchWorkingHours: currentProbableDate.workingHours,
      status: dispatchStatus,
      dispatchedPieces,
      dispatchAvailablePieces: availablePieces,
      dispatchedDate: rowText(workOrder, "dispatchedDate"),
    };
  }).sort((left, right) =>
    Number(left.status === "Dispatched") - Number(right.status === "Dispatched") ||
    compareDateValues(left.currentProbableDispatchDate, right.currentProbableDispatchDate) ||
    compareNumericText(left.jcNo, right.jcNo),
  );
}

function projectedRouteDispatchDate({
  rawBySetup,
  cycleByKey,
  machineRows,
  physicalPlanEndDate,
  planningCalendar,
  plans,
  routeGroups,
  workOrder,
}: {
  rawBySetup: Map<string, PlanningProductionActual>;
  cycleByKey: Map<string, Record<string, unknown>>;
  machineRows: Record<string, unknown>[];
  physicalPlanEndDate: ProductionFinish;
  planningCalendar: PlanningCalendar;
  plans: Record<string, unknown>[];
  routeGroups: Map<string, Record<string, unknown>[]>;
  workOrder: Record<string, unknown>;
}) {
  const partCode = rowText(workOrder, "partCode");
  const optionNumber = rowText(workOrder, "optionNumber");
  if (!partCode || !optionNumber || optionNumber === "Not selected") return physicalPlanEndDate;

  const allRoutes = routeGroups.get([canonicalKey(partCode), optionNumber].join("|")) ?? [];
  const routeChangeRemainingSetups = routeChangeRemainingPlan(workOrder);
  const remainingSetups = routeChangeRemainingSetups.filter((setup) => setup.plan && safeNumber(setup.quantity) > 0);
  const remainingQtyBySetup = new Map(remainingSetups.map((setup) => [canonicalKey(setup.setupNo), setup.quantity]));
  const routes = routeChangeRemainingSetups.length
    ? allRoutes.filter((route) => remainingQtyBySetup.has(canonicalKey(setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), optionNumber))))
    : allRoutes;
  if (!routes.length) return physicalPlanEndDate;

  const customerOrderPcs = safeNumber(rowValue(workOrder, "orderPcs"));
  const materialPlanPcsValue = rowValue(workOrder, "materialPlanPcs");
  const materialPlanPcs = materialPlanPcsValue === undefined || materialPlanPcsValue === null || materialPlanPcsValue === ""
    ? customerOrderPcs
    : safeNumber(materialPlanPcsValue);
  const rmInwardDate = rowText(workOrder, "rmInwardDate");
  const deadlineDate = dispatchTargetDate(rmInwardDate, planningCalendar);
  let previousCycle: Record<string, unknown> | undefined;
  let previousStreams: WipProductionStream[] = [];
  let projectedFinish: ProductionFinish = { date: "", workingHours: null };
  let previousActuals: PlanningProductionActual[] = [];

  for (const [routeIndex, route] of routes.entries()) {
    const routeSetupNo = rowText(route, "SETUP NO.", "SETUP CODE", "setupNo");
    const displaySetupNo = setupStepKey(routeSetupNo, optionNumber) || routeSetupNo;
    const cycle = cycleByKey.get(masterKey(route));
    if (!cycle) return physicalPlanEndDate;

    const routePlans = plans.filter((plan) => {
      const plannedSetupNo = rowText(plan, "setupNo", "routeSetupNo");
      return canonicalKey(plannedSetupNo) === canonicalKey(displaySetupNo)
        || canonicalKey(plannedSetupNo) === canonicalKey(routeSetupNo);
    });
    if (routePlans.length) {
      const streams = routePlans.map((plan, index) => ({
        machine: rowText(plan, "machine") || `planned-${routeIndex}-${index}`,
        startDate: parseDate(rowValue(plan, "plannedProductionStartDate")) || rowText(plan, "plannedProductionStartDate"),
        endDate: parseDate(rowValue(plan, "plannedProductionEndDate")) || rowText(plan, "plannedProductionEndDate"),
        quantity: safeNumber(rowValue(plan, "orderPcs")),
        dailyQty: cycleDailyQty(cycle, planningCalendar),
      })).filter((stream) => stream.startDate && stream.endDate && stream.quantity > 0 && stream.dailyQty > 0);
      if (!streams.length) return physicalPlanEndDate;
      previousStreams = streams;
      previousCycle = cycle;
      previousActuals = routePlans.flatMap(plan => {
        const actual = rawBySetup.get(productionSetupKey({ jcNo: rowText(plan, "jcNo"), partCode, setupNo: rowText(plan, "setupNo"), machine: rowText(plan, "machine") }));
        return actual ? [{ ...actual, machine: rowText(plan, "machine") }] : [];
      });
      projectedFinish = latestProductionFinish(routePlans.map(productionFinishFromPlan));
      continue;
    }

    if (!routeIndex || !previousCycle || !previousStreams.length) return physicalPlanEndDate;
    const routeMachine = machineMasterFamily(route)
      || rowText(route, "MACHINE USED", "machineUsed", "machine", "M/C NO", "MACHINE NO");
    const machineType = rowText(route, "MACHINE TYPE", "machineType");
    const candidates = activePhysicalMachineRows(routeMachine, machineType, machineRows);
    if (!candidates.length) return physicalPlanEndDate;

    const routeChangeQty = remainingQtyBySetup.get(canonicalKey(displaySetupNo));
    const requestedGoodQty = routeChangeQty === undefined
      ? materialPlanPcs
      : safeNumber(rowValue(workOrder, "rmRejectedKg")) > 0
        ? Math.min(routeChangeQty, materialPlanPcs)
        : routeChangeQty;
    // RM pieces are provisional; downstream forecasts follow the larger
    // cumulative quantity already established by upstream plan or actuals.
    const upstreamPlannedPcs = sum(previousStreams.map((stream) => stream.quantity));
    const setupOrderPcs = Math.max(requestedGoodQty, upstreamPlannedPcs);
    const readyDate = maxDateValue(...previousStreams.map((stream) => stream.endDate));
    const machineCount = requiredMachineCountForTarget({
      orderPcs: setupOrderPcs,
      cycle,
      candidates,
      readyDate,
      deadlineDate,
      machineNextSetupDate: new Map<string, string>(),
      planningCalendar,
    });
    const projectedStartDate = plannedWipBufferReadyDate({
      actuals: previousActuals,
      productionStreams: previousStreams,
      orderPcs: setupOrderPcs,
      previousCycle,
      nextCycle: cycle,
      nextMachineCount: machineCount,
      planningCalendar,
    });
    if (!projectedStartDate) return physicalPlanEndDate;

    const machineOrderPcs = assignedMachineOrderPcs(setupOrderPcs, machineCount);
    projectedFinish = latestProductionFinish([
      plannedProductionFinish(projectedStartDate, machineOrderPcs, cycle, undefined, planningCalendar),
      projectedFinish,
    ]);
    if (!projectedFinish.date) return physicalPlanEndDate;
    previousStreams = Array.from({ length: machineCount }, (_, index) => ({
      machine: `forecast-${routeIndex}-${index}`,
      startDate: projectedStartDate,
      endDate: projectedFinish.date,
      quantity: machineOrderPcs,
      dailyQty: cycleDailyQty(cycle, planningCalendar),
    }));
    previousCycle = cycle;
    previousActuals = [];
  }

  return latestProductionFinish([projectedFinish, physicalPlanEndDate]);
}

function productionFinishFromPlan(row: Record<string, unknown>): ProductionFinish {
  return {
    date: parseDate(rowValue(row, "plannedProductionEndDate")),
    workingHours: typeof row.plannedProductionEndWorkingHours === "number" ? row.plannedProductionEndWorkingHours : null,
  };
}

function latestProductionFinish(finishes: ProductionFinish[]): ProductionFinish {
  return finishes.filter(finish => finish.date).sort((a, b) => b.date.localeCompare(a.date)
    || (b.workingHours ?? Infinity) - (a.workingHours ?? Infinity))[0] ?? { date: "", workingHours: null };
}

function productionDashboardRowKey(row: Record<string, unknown>) {
  return [rowText(row, "jcNo", "jobCardNumber", "JC NO.", "JC NO"), rowText(row, "partCode", "PART CODE")]
    .map(canonicalKey)
    .join("|");
}

function plannerActionConflictRows(machinePlanDetailRows: Record<string, unknown>[]) {
  const conflicts = new Map<string, Record<string, unknown>>();
  for (const row of machinePlanDetailRows) {
    const message = rowText(row, "plannerActionConflict");
    const choices = Array.isArray(row.plannerActionConflictChoices) ? row.plannerActionConflictChoices : [];
    if (!message || !choices.length) continue;
    const key = [rowText(row, "jcNo"), canonicalKey(rowText(row, "partCode")), rowText(row, "optionNumber"), rowText(row, "setupNo"), message].join("|");
    if (conflicts.has(key)) continue;
    conflicts.set(key, {
      target: rowText(row, "jcNo") || rowText(row, "partCode"),
      partCode: rowText(row, "partCode"),
      jcNo: rowText(row, "jcNo"),
      optionNumber: rowText(row, "optionNumber"),
      setupNo: rowText(row, "setupNo"),
      machine: rowText(row, "machine"),
      message,
      choices,
    });
  }
  return [...conflicts.values()];
}
function buildSetupAnalytics(rows: Record<string, unknown>[], filters: DashboardFilters) {
  const daily = new Map<string, { dateKey: string; date: string; setter: string; settings: number; totalMinutes: number; machines: Set<string>; itemSetups: Set<string> }>();
  const monthly = new Map<string, { monthKey: string; month: string; setter: string; settings: number; totalMinutes: number; machines: Set<string>; itemSetups: Set<string> }>();
  const setters = new Map<string, { setter: string; settings: number; totalMinutes: number; machines: Set<string>; itemSetups: Set<string> }>();
  const setupCodes = new Map<string, { itemCode: string; setupNo: string; settings: number; totalMinutes: number; setters: Set<string>; machines: Set<string>; rows: Array<{ setter: string; machine: string; minutes: number }> }>();
  const monthsForFilter: Record<string, string> = {};
  const setupRows: Array<Record<string, unknown>> = [];
  let filteredRows = 0;
  for (const row of rows) {
    const settingDate = parseDate(rowValue(row, "DATE", "SETUP DATE", "SETTING DATE", "setupDate"));
    if (!settingDate) continue;
    const [monthKeyValue, monthLabelValue] = monthKey(settingDate);
    monthsForFilter[monthKeyValue] = monthLabelValue;
    if (filters.month && monthKeyValue !== filters.month) continue;
    if (filters.startDate && settingDate < filters.startDate) continue;
    if (filters.endDate && settingDate > filters.endDate) continue;
    const machine = rowText(row, "MACHINE NO.", "M/C NO", "MACHINE NO", "machineNo");
    if (filters.machine && machine !== filters.machine) continue;
    const setter = rowText(row, "SETTER Code", "SETTER CODE", "SETTING PERSON CODE", "SETTING PERSON", "SETTER NAME", "setterCode") || "Unspecified";
    const itemCode = rowText(row, "ITEM CODE", "PART NO", "PART CODE", "partNo") || "Unspecified";
    const setupNo = rowText(row, "SETUP NO.", "SETUP NO", "SET UP", "setupNo") || "Unspecified";
    const itemSetupKey = `${itemCode} | ${setupNo}`;
    const minutes = settingMinutesFromRow(row);
    const [dateKeyValue, dateLabelValue] = dateKey(settingDate);
    filteredRows += 1;
    setupRows.push({
      dateKey: dateKeyValue,
      date: dateLabelValue,
      monthKey: monthKeyValue,
      month: monthLabelValue,
      setter,
      machine,
      itemCode,
      setupNo,
      minutes,
      shift: rowText(row, "SHIFT", "Shift", "shift"),
      location: rowText(row, "LOCATION", "Location", "location"),
      jcNo: rowText(row, "JC NO.", "JC NO", "JobCardNo", "jcNo"),
    });

    addSetupTotal(getOrCreate(daily, [dateKeyValue, setter].join("|"), () => ({ dateKey: dateKeyValue, date: dateLabelValue, setter, settings: 0, totalMinutes: 0, machines: new Set<string>(), itemSetups: new Set<string>() })), minutes, machine, itemSetupKey);
    addSetupTotal(getOrCreate(monthly, [monthKeyValue, setter].join("|"), () => ({ monthKey: monthKeyValue, month: monthLabelValue, setter, settings: 0, totalMinutes: 0, machines: new Set<string>(), itemSetups: new Set<string>() })), minutes, machine, itemSetupKey);
    addSetupTotal(getOrCreate(setters, setter, () => ({ setter, settings: 0, totalMinutes: 0, machines: new Set<string>(), itemSetups: new Set<string>() })), minutes, machine, itemSetupKey);
    const setupCode = getOrCreate(setupCodes, [itemCode, setupNo].join("|"), () => ({ itemCode, setupNo, settings: 0, totalMinutes: 0, setters: new Set<string>(), machines: new Set<string>(), rows: [] }));
    setupCode.settings += 1;
    setupCode.totalMinutes += minutes;
    setupCode.setters.add(setter);
    setupCode.machines.add(machine);
    setupCode.rows.push({ setter, machine, minutes });
  }
  const setterPerformance = [...setters.values()].map(setupAggregateRow).sort((a, b) => b.settings - a.settings);
  const totalMinutes = sum(setterPerformance.map((row) => row.totalMinutes));
  const totalSettings = sum(setterPerformance.map((row) => row.settings));
  return {
    summary: {
      totalSettings,
      avgMinutes: ratio(totalMinutes, totalSettings),
      totalMinutes: round(totalMinutes),
      activeSetters: setterPerformance.length,
      uniqueItemSetups: setupCodes.size,
      filteredRows,
    },
    dailyBySetter: [...daily.values()].map(setupAggregateRow).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.settings - a.settings),
    monthlyBySetter: [...monthly.values()].map(setupAggregateRow).sort((a, b) => b.monthKey.localeCompare(a.monthKey) || b.settings - a.settings),
    setterPerformance,
    rows: setupRows,
    setupRows,
    sameSetupComparison: [...setupCodes.values()]
      .filter((row) => row.settings >= 2 && row.rows.some((item) => item.minutes > 0))
      .map((row) => {
        const valid = row.rows.filter((item) => item.minutes > 0).sort((a, b) => a.minutes - b.minutes);
        const fastest = valid[0]!;
        const slowest = valid[valid.length - 1]!;
        const minutes = valid.map((item) => item.minutes);
        return {
          itemCode: row.itemCode,
          setupNo: row.setupNo,
          settings: row.settings,
          setters: row.setters.size,
          machines: row.machines.size,
          avgMinutes: ratio(sum(minutes), minutes.length),
          minMinutes: Math.min(...minutes),
          maxMinutes: Math.max(...minutes),
          spreadMinutes: Math.max(...minutes) - Math.min(...minutes),
          fastestSetter: fastest.setter,
          fastestMachine: fastest.machine,
          slowestSetter: slowest.setter,
          slowestMachine: slowest.machine,
        };
      })
      .sort((a, b) => b.spreadMinutes - a.spreadMinutes || b.settings - a.settings),
    monthsForFilter,
  };
}

function normalizedRawSoftwareRows(rows: Record<string, unknown>[], routeLookup: Map<string, Record<string, string>>) {
  return rows
    .filter((row) => Number.isFinite(Number(rowValue(row, "Sr"))))
    .map((row) => {
      const partNo = rowValue(row, "PART NO");
      const setup = rowValue(row, "SET UP");
      const route = routeLookup.get(`${canonicalKey(rowText(row, "JobCardNo"))}|${routeKey(partNo, setup)}`)
        ?? routeLookup.get(routeKey(partNo, setup)) ?? {};
      const mapped: Record<string, unknown> = {
        "PRODUCTION DATE": rowValue(row, "PROD DATE"),
        SHIFT: rowValue(row, "Shift"),
        LOCATION: rowValue(row, "Location"),
        "MACHINE NO": rowValue(row, "M/C NO"),
        "OPERATOR ID": rowValue(row, "OPERATOR NAME"),
        "PART CODE": partNo,
        "SETUP CODE": setup,
        "MACHINE TYPE": route.machineType || "Unspecified",
        "MACHINE START TIME": rowValue(row, "M/C START TIME"),
        "MACHINE END TIME": rowValue(row, "M/C END TIME"),
        "TOTAL DOWNTIME MINUTES": rowValue(row, "M/C DOWN TIME", "DownTime"),
        "PRODUCTION QTY (PCS)": rowValue(row, "PROD QTY IN PCS"),
        "TARGET QTY (PCS)": rowValue(row, "Target Pcs"),
        "EFFICIENCY %": rowValue(row, "Efficiency"),
        REMARKS: rowValue(row, "REMARKS"),
        "QC APPROVAL DOWNTIME (MIN)": rowValue(row, "QCDown"),
        "MACHINE SETTING DOWNTIME (MIN)": rowValue(row, "SettingDown"),
        "NO RAW MATERIAL DOWNTIME (MIN)": rowValue(row, "NoRMDown"),
        "NO OPERATOR DOWNTIME (MIN)": rowValue(row, "NoOpDown"),
        "NO ELECTRICITY DOWNTIME (MIN)": rowValue(row, "NoElecDown"),
        "OTHER DOWNTIME (MIN)": rowValue(row, "OtherDown"),
        "SCHEDULED BREAK TIME (MINUTES)": rowValue(row, "Breaks"),
        JobCardNo: rowValue(row, "JobCardNo"),
        "ACTUAL QTY IN PCS": rowValue(row, "ACTUAL QTY IN PCS"),
      };
      for (let index = 1; index <= rejectionEntryCount; index += 1) {
        mapped[`REJECTION ${index} TYPE OF REJECTION`] = rowValue(row, `RejType${index}`);
        mapped[`REJECTION ${index} REASON FOR REJECTION`] = rowValue(row, `RejReason${index}`);
        mapped[`REJECTION ${index} REMARK`] = rowValue(row, `RejRemarks${index}`);
        mapped[`REJECTION ${index} QUANTITY (PCS)`] = rowValue(row, `RejQty${index}`);
      }
      return mapped;
    });
}

function normalizedProductionEntries(entries: Array<Partial<ProductionEntry> | Record<string, unknown>>) {
  return entries.map((entry) => ({
    createdAt: entry.createdAt,
    "PRODUCTION DATE": entry.prodDate,
    "MACHINE NO": entry.machine,
    "OPERATOR ID": entry.operatorId,
    "PART CODE": entry.partCode,
    "SETUP CODE": entry.setupNo,
    "OPTION NUMBER": entry.optionNumber,
    quantityGood: entry.quantityGood,
    "MACHINE TYPE": entry.machineType,
    "PRODUCTION QTY (PCS)": entry.outputQty,
    "TARGET QTY (PCS)": entry.targetQty,
    "REJECTION 1 TYPE OF REJECTION": entry.rejectionType,
    "REJECTION 1 REMARK": entry.rejectionRemark,
    "REJECTION 1 REASON FOR REJECTION": entry.rejectionRemark,
    "REJECTION 1 QUANTITY (PCS)": entry.rejectQty,
    "TOTAL DOWNTIME MINUTES": entry.downtimeMinutes,
    JobCardNo: entry.jobCard,
    "ACTUAL QTY IN PCS": entry.actualQty,
  }));
}

export function bucketDataEntries(entries: DataEntry[]) {
  const buckets = new Map<string, Array<Record<string, unknown>>>();
  for (const entry of entries) {
    const payload = asRecord(entry.payload);
    const row = { ...payload, _id: entry._id, ownerId: entry.ownerId, key: entry.key, entryType: entry.entryType, createdAt: entry.createdAt };
    const bucket = buckets.get(entry.entryType) ?? [];
    bucket.push(row);
    buckets.set(entry.entryType, bucket);
  }
  return buckets;
}

export function entryRows(buckets: Map<string, Array<Record<string, unknown>>>, entryType: string) {
  return buckets.get(entryType) ?? [];
}

// Direct saved facts reuse the planner's row aliases and deduplication without
// invoking analysis or scheduling. Callers supply only authorized dependencies.
export function directDashboardControlRows(
  dataEntries: DataEntry[],
  productionEntries: Array<Partial<ProductionEntry> | Record<string, unknown>> = [],
) {
  const buckets = bucketDataEntries(dataEntries);
  const rows = (type: string) => entryRows(buckets, type).filter(row => !row.reworkJobCardNumber);
  const latest = (type: string, key: (row: Record<string, unknown>) => string) =>
    latestEntryRowsByKey(rows(type), key);
  const softwareRows = rows("software_raw");
  return {
    setupNameMasterRows: rows("setup_name_master"),
    routeMasterRows: [...groupRouteRows(rows("route")).values()].flat().map(routeMasterTableRow),
    cycleMasterRows: [...latestMasterRows(rows("cycle")).values()].map(row => ({ ...cycleMasterTableRow(row), _id: row._id })),
    toolingMasterRows: [...latestMasterRows(rows("tooling")).values()].map(row => ({ ...toolingMasterTableRow(row), _id: row._id })),
    machinePlanningRows: rows("machine_master"),
    employeeMasterRows: rows("employee").map(employeeMasterTableRow),
    planningHolidayRows: latest("planning_holiday", planningHolidayEntryKey)
      .flatMap(row => planningHolidayViewRows([row]).map(value => ({ ...value, _id: row._id })))
      .sort((a, b) => rowText(a, "dateValue").localeCompare(rowText(b, "dateValue"))),
    setupChecklistMasterRows: rows("setup_checklist_master"),
    setupChecklistSessionRows: latest("setup_checklist_session", setupChecklistSessionEntryKey),
    jobReworkInspectionRows: latestEntryRowsByKey(entryRows(buckets, "quality_parameter_master").filter(row => row.reworkJobCardNumber), qualityParameterMasterEntryKey),
    qualityParameterMasterRows: latestEntryRowsByKey(
      rows("quality_parameter_master").map(row => ({ ...row, code: qualityParameterCode(row) })), qualityParameterMasterEntryKey),
    firstPieceInspectionMasterRows: rows("first_piece_inspection_master"),
    firstPieceInspectionReportRows: latest("first_piece_inspection_report", firstPieceReportEntryKey),
    hourlyQualityCheckRows: latest("hourly_quality_check", hourlyQualityCheckEntryKey),
    maintenanceMasterRows: latest("maintenance_master", maintenanceMasterEntryKey),
    maintenanceChecklistMasterRows: latest("maintenance_checklist_master", maintenanceChecklistMasterEntryKey),
    rejectionTypeMasterRows: latest("rejection_type_master", rejectionMasterEntryKey),
    rejectionReasonMasterRows: latest("rejection_reason_master", rejectionMasterEntryKey),
    rejectionRemarkMasterRows: latest("rejection_remark_master", rejectionMasterEntryKey),
    parameterMasterRows: rows("parameter_master"),
    measuringInstrumentMasterRows: rows("measuring_instrument_master"),
    workOrders: rows("work_order").map(row => ({ ...row,
      jcNo: rowText(row, "JC NO.", "JC NO", "jcNo"),
      partCode: rowText(row, "PART CODE", "PART NO", "partCode", "partNo"),
      fgPoNo: rowText(row, "FG PO NO.", "fgPoNo"),
      rmPoNo: rowText(row, "RM PO NO.", "rmPoNo"),
      poDate: rowText(row, "PO DATE", "poDate"),
      description: rowText(row, "DESCRIPTION", "description"),
      orderPcs: round(safeNumber(rowValue(row, "ORD. PCS.", "orderPcs"))),
      orderKg: round(safeNumber(rowValue(row, "ORD. KG.", "orderKg"))),
      requiredRmKg: readRequiredRawMaterialKg(rowValue(row, "requiredRmKg")),
      deliveryDate: rowText(row, "DELIVERY DATE", "deliveryDate"),
      status: rowText(row, "status", "workOrderStatus") || "Open",
    })),
    rmInwardRows: rows("rm_inward"),
    productionOutputRows: productionOutputTableRows(softwareRows.length
      ? normalizedRawSoftwareRows(softwareRows, loadRouteLookup(entryRows(buckets, "route")))
      : normalizedProductionEntries(productionEntries)),
  };
}

function latestEntryRowsByKey(
  rows: Array<Record<string, unknown>>,
  keyForRow: (row: Record<string, unknown>) => string,
) {
  const latest = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = keyForRow(row) || rowText(row, "key") || rowText(row, "_id");
    if (!key) continue;
    const current = latest.get(key);
    if (!current || latestEntryTimestamp(row) >= latestEntryTimestamp(current)) latest.set(key, row);
  }
  return [...latest.values()];
}

function latestEntryTimestamp(row: Record<string, unknown>) {
  return rowText(row, "taskCompletedAt", "completedAt", "createdAt");
}
function singleActiveShopFloorStatusRows(rows: Array<Record<string, unknown>>) {
  const activeMachines = new Set<string>();
  const blockedStatusKeys = new Set<string>();
  const activeRows = rows
    .filter((row) => shopFloorStatusBlocksMachine(row))
    .sort((a, b) =>
      shopFloorStatusOwnerRank(a) - shopFloorStatusOwnerRank(b) ||
      latestEntryTimestamp(a).localeCompare(latestEntryTimestamp(b)) ||
      shopFloorStatusEntryKey(a).localeCompare(shopFloorStatusEntryKey(b)),
    );

  for (const row of activeRows) {
    const machine = canonicalKey(rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."));
    if (!machine) continue;
    if (activeMachines.has(machine)) {
      blockedStatusKeys.add(shopFloorStatusEntryKey(row));
      continue;
    }
    activeMachines.add(machine);
  }

  return rows.filter((row) => !blockedStatusKeys.has(shopFloorStatusEntryKey(row)));
}

function shopFloorStatusBlocksMachine(row: Record<string, unknown>) {
  const stage = rowText(row, "stage", "shopFloorStage");
  const normalizedStage = normalizeSetupLifecycleStage(stage);
  return Boolean(normalizedStage && normalizedStage !== "planned" && normalizedStage !== "item_complete");
}

function shopFloorStatusOwnerRank(row: Record<string, unknown>) {
  return rowText(row, "ownerId") ? 1 : 0;
}

function shopFloorStatusEntryKey(row: Record<string, unknown>) {
  return setupChecklistKey({
    jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
    partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
    optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
    setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    machine: rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."),
  });
}

function firstPieceReportEntryKey(row: Record<string, unknown>) {
  return setupChecklistKey({
    jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
    partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
    optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
    setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    machine: rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."),
  });
}

function downtimeReasonMasterEntryKey(row: Record<string, unknown>) {
  return rowText(row, "code", "downtimeCode", "DOWNTIME CODE").toLowerCase();
}

function rejectionMasterEntryKey(row: Record<string, unknown>) {
  return rowText(row, "code", "CODE").toLowerCase();
}

function productionCardEntryKey(row: Record<string, unknown>) {
  return rowText(row, "cardId") || [
    rowText(row, "prodDate", "PROD DATE", "PRODUCTION DATE"),
    rowText(row, "jobCard", "jcNo", "JC NO.", "JC NO"),
    rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
    rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."),
    rowText(row, "startTime"),
    rowText(row, "endTime"),
  ].map(canonicalKey).join("|");
}

function qualityParameterMasterEntryKey(row: Record<string, unknown>) {
  return [
    rowText(row, "partNo", "partCode", "PART NO", "PART CODE"),
    rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
    rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    rowText(row, "code", "parameterCode", "CODE"),
  ].map(canonicalKey).join("|");
}

function hourlyQualityCheckEntryKey(row: Record<string, unknown>) {
  return rowText(row, "checkId") || [
    rowText(row, "prodDate", "date"),
    rowText(row, "shift"),
    rowText(row, "hourSlot"),
    rowText(row, "machine", "machineNo"),
    rowText(row, "partCode", "partNo"),
    rowText(row, "optionNumber"),
    rowText(row, "setupNo"),
  ].map(canonicalKey).join("|");
}

function maintenanceMasterEntryKey(row: Record<string, unknown>) {
  return rowText(row, "maintenanceCode", "code", "CODE") || rowText(row, "maintenanceTitle", "title", "TITLE");
}
function maintenanceChecklistMasterEntryKey(row: Record<string, unknown>) {
  return [
    rowText(row, "checklistCode", "CHECKLIST CODE"),
    rowText(row, "sequence", "SEQUENCE", "STEP NO"),
  ].map(canonicalKey).join("|");
}

function maintenanceScheduleEntryKey(row: Record<string, unknown>) {
  return [
    rowText(row, "machineNo", "machine", "MACHINE NO", "M/C NO"),
    rowText(row, "maintenanceCode", "code", "CODE"),
  ].map(canonicalKey).join("|");
}

function maintenanceTaskEntryKey(row: Record<string, unknown>) {
  return rowText(row, "taskId") || [
    rowText(row, "machineNo", "machine", "MACHINE NO", "M/C NO"),
    rowText(row, "maintenanceCode", "code", "CODE"),
    parseDate(rowValue(row, "completedDate", "date")) || rowText(row, "completedDate", "date"),
  ].map(canonicalKey).join("|");
}
function setupChecklistSessionEntryKey(row: Record<string, unknown>) {
  return rowText(row, "sessionId") || setupChecklistKey({
    jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
    partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
    optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
    setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    machine: rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."),
  });
}

function planningHolidayEntryKey(row: Record<string, unknown>) {
  return [parseDate(rowValue(row, "date", "holidayDate", "fromDate", "startDate")) || rowText(row, "date", "holidayDate", "fromDate", "startDate"), row.calendarScope || "factory", row.shift || "All"].join("|");
}

function loadRouteLookup(rows: Record<string, unknown>[]) {
  const lookup = new Map<string, Record<string, string>>();
  for (const row of rows) {
    const partNo = rowValue(row, "PART CODE", "PART NO", "partNo");
    const setupNo = rowValue(row, "SETUP CODE", "SETUP NO.", "SET UP", "setupNo");
    const baseKey = routeKey(partNo, setupNo);
    const key = row.reworkJobCardNumber ? `${canonicalKey(String(row.reworkJobCardNumber))}|${baseKey}` : baseKey;
    if (!key || lookup.has(key)) continue;
    lookup.set(key, {
      machineType: rowText(row, "MACHINE TYPE", "machineType"),
      machineUsed: rowText(row, "MACHINE USED", "machineUsed"),
      setupName: rowText(row, "SETUP NAME", "setupName"),
    });
  }
  return lookup;
}

function buildAttendanceRows(records: AttendanceRecord[], employees: Map<string, string>, filters: DashboardFilters) {
  const totals = new Map<string, { workingDays: number; presentDays: number; records: number; score: number }>();
  const monthsInScope = new Map<string, string>();
  for (const row of records) {
    if (filters.month && row.monthKey !== filters.month) continue;
    if (filters.startDate || filters.endDate) {
      const [start, end] = attendanceMonthBounds(row.monthKey);
      if (filters.startDate && end && end <= filters.startDate) continue;
      if (filters.endDate && start && start > filters.endDate) continue;
    }
    monthsInScope.set(row.monthKey, monthLabelFromKey(row.monthKey));
    const rec = getOrCreate(totals, row.operatorId, () => ({ workingDays: 0, presentDays: 0, records: 0, score: 0 }));
    rec.workingDays += safeNumber(row.workingDays);
    rec.presentDays += safeNumber(row.presentDays);
    rec.score += safeNumber(row.score);
    rec.records += 1;
  }
  return {
    rows: [...totals.entries()]
      .map(([operatorId, row]) => ({
        operatorId,
        name: employees.get(operatorId) ?? operatorId,
        attendancePct: ratio(row.presentDays, row.workingDays),
        workingDays: row.workingDays,
        presentDays: row.presentDays,
        avgScore: ratio(row.score, row.records),
      }))
      .sort((a, b) => b.attendancePct - a.attendancePct),
    scope: [...monthsInScope.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, label]) => label).join(", ") || "No attendance records for selected filter",
  };
}

function buildPendingTraining(records: TrainingRecord[], employees: Map<string, string>, departments: Map<string, string>) {
  return records
    .filter((row) => !["complete", "completed", "done", "closed"].includes(row.status.trim().toLowerCase()))
    .map((row) => ({
      operatorId: row.operatorId,
      name: row.operatorName || employees.get(row.operatorId) || row.operatorId,
      department: row.department || departments.get(row.operatorId) || "",
      date: row.date || "",
      trainingType: row.trainingType,
      reason: row.reason || "",
      trainer: row.trainer || "",
      status: row.status || "Pending",
    }));
}

function buildTrainingRecordsByOperator(records: TrainingRecord[], employees: Map<string, string>, departments: Map<string, string>) {
  const grouped = new Map<string, Array<Record<string, unknown>>>();
  for (const record of records) {
    const row = record as Record<string, unknown>;
    const operatorId = record.operatorId;
    const completionDate = parseDate(rowValue(row, "completionDate", "Completion Date", "date"));
    const trainingRecord = {
      operatorId,
      name: record.operatorName || employees.get(operatorId) || operatorId,
      department: record.department || departments.get(operatorId) || "",
      trainingType: record.trainingType || "Unspecified",
      status: record.status || "Pending",
      completionDate,
      effectiveness: rowText(row, "effectiveness", "Effectiveness"),
    };
    const list = grouped.get(operatorId) ?? [];
    list.push(trainingRecord);
    grouped.set(operatorId, list);
  }
  return grouped;
}

function buildTrainingGuidance(
  operatorPerformance: Array<Record<string, unknown>>,
  attendanceRows: Array<Record<string, unknown>>,
  machineTypeRows: Array<Record<string, unknown>>,
  rejectHotspots: Array<Record<string, unknown>>,
  productionEntries: Array<Record<string, unknown>>,
  trainingRecordsByOperator: Map<string, Array<Record<string, unknown>>>,
  overallRejectRate: number,
) {
  const efficiencyThreshold = 0.9;
  const attendanceThreshold = 0.9;
  const rejectThreshold = Math.max(0.01, overallRejectRate * 2);
  const minPostTrainingRuns = 5;
  const attendanceById = new Map(attendanceRows.map((row) => [rowText(row, "operatorId"), row]));
  const hotspotsById = groupByRecord(rejectHotspots, (row) => rowText(row, "operatorId"));
  const machineTypesById = groupByRecord(machineTypeRows, (row) => rowText(row, "operatorId"));
  const productionById = groupByRecord(productionEntries, (row) => rowText(row, "operatorId"));

  const guidanceRows = [];
  for (const operator of operatorPerformance) {
    const operatorId = rowText(operator, "operatorId");
    const reasons: string[] = [];
    const recommended: string[] = [];
    const efficiency = safeNumber(rowValue(operator, "efficiency"));
    const rejectRate = safeNumber(rowValue(operator, "rejectRate"));
    const reject = safeNumber(rowValue(operator, "reject"));
    const runs = safeNumber(rowValue(operator, "runs"));

    if (efficiency < efficiencyThreshold && runs >= 5) {
      reasons.push(`Efficiency ${percentText(efficiency)} below 90%`);
      recommended.push("Target achievement and work-method training");
    }

    if (rejectRate > rejectThreshold && reject >= 50) {
      const topReject = (hotspotsById.get(operatorId) ?? [])[0];
      if (topReject) {
        reasons.push(`High rejection: ${round(safeNumber(rowValue(topReject, "reject")), 0)} pcs on part ${rowText(topReject, "partNo")} setup ${rowText(topReject, "setup")}`);
        recommended.push(`Quality training for part ${rowText(topReject, "partNo")} / setup ${rowText(topReject, "setup")}`);
      } else {
        reasons.push(`Reject rate ${percentText(rejectRate)} above threshold`);
        recommended.push("Quality and rejection-control training");
      }
    }

    const attendance = attendanceById.get(operatorId);
    const attendancePct = attendance ? safeNumber(rowValue(attendance, "attendancePct")) : 0;
    if (attendance && attendancePct < attendanceThreshold) {
      reasons.push(`Attendance ${percentText(attendancePct)} below 90%`);
      recommended.push("Attendance counselling and support discussion");
    }

    const weakMachineType = (machineTypesById.get(operatorId) ?? [])
      .sort((a, b) => safeNumber(rowValue(a, "efficiency")) - safeNumber(rowValue(b, "efficiency")))
      .find((row) => safeNumber(rowValue(row, "runs")) >= 3 && safeNumber(rowValue(row, "efficiency")) < efficiencyThreshold);
    if (weakMachineType) {
      reasons.push(`Weak on ${rowText(weakMachineType, "machineType")}: ${percentText(safeNumber(rowValue(weakMachineType, "efficiency")))} efficiency`);
      recommended.push(`${rowText(weakMachineType, "machineType")} machine SOP and setup training`);
    }

    if (!reasons.length) continue;

    const records = trainingRecordsByOperator.get(operatorId) ?? [];
    const completed = records.filter((record) => isCompletedTraining(record) && rowText(record, "completionDate"));
    const pending = records.filter((record) => !isCompletedTraining(record));
    const latestCompleted = completed.sort((a, b) => rowText(b, "completionDate").localeCompare(rowText(a, "completionDate")))[0];
    let postTraining: ReturnType<typeof summarizeEntries> | null = null;
    let action = "Training Required First";
    if (pending.length) action = "Training Pending";
    if (latestCompleted) {
      const completionDate = rowText(latestCompleted, "completionDate");
      postTraining = summarizeEntries((productionById.get(operatorId) ?? []).filter((entry) => rowText(entry, "prodDate") > completionDate));
      if (postTraining.runs < minPostTrainingRuns) {
        action = "Monitor After Training";
      } else if (postTraining.efficiency < efficiencyThreshold || postTraining.rejectRate > rejectThreshold) {
        action = "Management Review After Training";
      } else {
        action = "Improved / Continue Monitoring";
      }
    }

    guidanceRows.push({
      operatorId,
      name: rowText(operator, "name"),
      output: safeNumber(rowValue(operator, "output")),
      efficiency,
      reject,
      rejectRate,
      attendancePct,
      recommendedTraining: [...new Set(recommended)].sort(),
      reasons,
      trainingRecords: records.length,
      pendingTraining: pending.length,
      completedTraining: completed.length,
      latestCompletedTraining: latestCompleted ? rowText(latestCompleted, "trainingType") : "",
      latestCompletionDate: latestCompleted ? dateLabel(rowText(latestCompleted, "completionDate")) : "",
      postTraining,
      action,
    });
  }

  const actionOrder: Record<string, number> = {
    "Management Review After Training": 0,
    "Training Required First": 1,
    "Training Pending": 2,
    "Monitor After Training": 3,
    "Improved / Continue Monitoring": 4,
  };
  guidanceRows.sort((a, b) => (actionOrder[a.action] ?? 9) - (actionOrder[b.action] ?? 9) || a.efficiency - b.efficiency || b.rejectRate - a.rejectRate);

  return {
    summary: {
      trainingRequired: guidanceRows.filter((row) => row.action === "Training Required First").length,
      trainingPending: guidanceRows.filter((row) => row.action === "Training Pending").length,
      monitorAfterTraining: guidanceRows.filter((row) => row.action === "Monitor After Training").length,
      managementReviewAfterTraining: guidanceRows.filter((row) => row.action === "Management Review After Training").length,
      improvedAfterTraining: guidanceRows.filter((row) => row.action === "Improved / Continue Monitoring").length,
      rejectThreshold,
      efficiencyThreshold,
    },
    rows: guidanceRows,
    note: "This is a decision-support view. It flags training and post-training management review; it is not an automatic termination recommendation.",
  };
}

function buildMonthlyTrainingPlan(
  monthlyMachineTypeTotals: MonthlyMachineTypeTotal[],
  employees: Map<string, string>,
  trainingRecordsByOperator: Map<string, Array<Record<string, unknown>>>,
  overallRejectRate: number,
) {
  const efficiencyThreshold = 0.9;
  const rejectThreshold = Math.max(0.01, overallRejectRate * 2);
  const monthKeys = [...new Set(monthlyMachineTypeTotals.map((row) => row.monthKey).filter(Boolean))].sort();
  if (!monthKeys.length) return [];
  const currentMonth = monthKeys[monthKeys.length - 1]!;
  const previousMonth = previousMonthKey(currentMonth);
  const allowedMonths = new Set([previousMonth, currentMonth]);
  const byOperator = new Map<string, Record<string, unknown> & { priority: PriorityTuple }>();

  for (const row of monthlyMachineTypeTotals) {
    if (!allowedMonths.has(row.monthKey)) continue;
    const efficiency = ratio(row.output, row.target);
    const rejectRate = ratio(row.reject, row.output);
    if (row.runs < 3) continue;
    if (efficiency >= efficiencyThreshold && rejectRate <= rejectThreshold) continue;

    const reasons: string[] = [];
    const training: string[] = [];
    if (efficiency < efficiencyThreshold) {
      reasons.push(`Efficiency ${percentText(efficiency)} below 90%`);
      training.push(`${row.machineType} machine SOP and target achievement`);
    }
    if (rejectRate > rejectThreshold && row.reject >= 10) {
      reasons.push(`Reject rate ${percentText(rejectRate)} above threshold`);
      training.push(`${row.machineType} quality and rejection-control training`);
    }
    if (!reasons.length) continue;

    const records = trainingRecordsByOperator.get(row.operatorId) ?? [];
    const pending = records.filter((record) => !isCompletedTraining(record));
    const completed = records.filter(isCompletedTraining);
    const candidate = {
      monthKey: row.monthKey,
      month: row.month,
      operatorId: row.operatorId,
      name: employees.get(row.operatorId) ?? row.operatorId,
      machineType: row.machineType,
      output: round(row.output),
      target: round(row.target),
      reject: round(row.reject),
      efficiency,
      rejectRate,
      runs: row.runs,
      recommendedTraining: [...new Set(training)].sort(),
      reason: reasons,
      trainingStatus: pending.length ? "Pending in tracker" : completed.length ? "Completed in tracker" : "Not recorded",
      priority: [row.monthKey === currentMonth ? 1 : 0, efficiency < efficiencyThreshold ? 1 : 0, rejectRate, -efficiency] as PriorityTuple,
    };
    const existing = byOperator.get(row.operatorId);
    if (!existing || comparePriority(candidate.priority, existing.priority) > 0) {
      byOperator.set(row.operatorId, candidate);
    }
  }

  return [...byOperator.values()]
    .map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "priority")))
    .sort((a, b) => (rowText(a, "monthKey") === currentMonth ? 0 : 1) - (rowText(b, "monthKey") === currentMonth ? 0 : 1) || safeNumber(rowValue(a, "efficiency")) - safeNumber(rowValue(b, "efficiency")) || safeNumber(rowValue(b, "rejectRate")) - safeNumber(rowValue(a, "rejectRate")));
}

function isCompletedTraining(record: Record<string, unknown>) {
  return ["complete", "completed", "done", "closed"].includes(rowText(record, "status").toLowerCase());
}

function summarizeEntries(entries: Array<Record<string, unknown>>) {
  const output = sum(entries.map((entry) => safeNumber(rowValue(entry, "output"))));
  const target = sum(entries.map((entry) => safeNumber(rowValue(entry, "target"))));
  const reject = sum(entries.map((entry) => safeNumber(rowValue(entry, "reject"))));
  return {
    output: round(output),
    target: round(target),
    reject: round(reject),
    efficiency: ratio(output, target),
    rejectRate: ratio(reject, output),
    runs: entries.length,
  };
}

function groupByRecord(rows: Array<Record<string, unknown>>, key: (row: Record<string, unknown>) => string) {
  const grouped = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const groupKey = key(row);
    const list = grouped.get(groupKey) ?? [];
    list.push(row);
    grouped.set(groupKey, list);
  }
  return grouped;
}

function comparePriority(left: PriorityTuple, right: PriorityTuple) {
  for (let index = 0; index < left.length; index += 1) {
    const diff = left[index]! - right[index]!;
    if (diff !== 0) return diff;
  }
  return 0;
}

function previousMonthKey(month: string) {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  return monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`;
}

function percentText(value: number) {
  return `${round(value * 100, 1)}%`;
}

function buildToolFixtureNumbers(rows: Record<string, unknown>[]) {
  const usedByPrefix = new Map<string, Set<number>>();
  const rowCountByPrefix = new Map<string, number>();
  for (const row of rows) {
    const seen = new Set<string>();
    for (const field of ["FIXTURE", "TOOLING", "FOAM TOOL", "fixture", "tooling", "foamTool"]) {
      for (const [prefix, number] of toolCodesFromText(rowValue(row, field))) {
        const used = getOrCreate(usedByPrefix, prefix, () => new Set<number>());
        used.add(number);
        seen.add(prefix);
      }
    }
    for (const prefix of seen) rowCountByPrefix.set(prefix, (rowCountByPrefix.get(prefix) ?? 0) + 1);
  }
  const known = new Map(toolFixtureCategories.map(([category, prefix]) => [prefix, category]));
  const categories = [...toolFixtureCategories];
  for (const prefix of [...usedByPrefix.keys()].sort()) {
    if (!known.has(prefix)) categories.push([`UNMAPPED PREFIX ${prefix}`, prefix]);
  }
  const toolRows = categories.map(([category, prefix]) => {
    const usedNumberSet = usedByPrefix.get(prefix) ?? new Set<number>();
    const usedNumbers = [...usedNumberSet].sort((a, b) => a - b);
    const highest = usedNumbers.length ? Math.max(...usedNumbers) : 0;
    let firstFree = "";
    for (let number = 1; number <= highest; number += 1) {
      if (!usedNumberSet.has(number)) {
        firstFree = `${prefix}${number}`;
        break;
      }
    }
    const nextNew = `${prefix}${highest ? highest + 1 : 1}`;
    return {
      category,
      prefix,
      usedCount: usedNumbers.length,
      usedRows: rowCountByPrefix.get(prefix) ?? 0,
      highestUsed: highest ? `${prefix}${highest}` : "",
      firstFree: firstFree || "No gap found",
      nextNew,
      recommendedNumber: firstFree || nextNew,
      recommendationType: firstFree ? "Missing gap" : "Next new",
    };
  });
  return {
    summary: {
      categories: toolRows.length,
      activePrefixes: toolRows.filter((row) => row.usedCount > 0).length,
    },
    rows: toolRows,
  };
}

function buildRoutingStatus(routeRows: Record<string, unknown>[], productionRows: ProductionRow[]) {
  const routeByPart = new Map<string, Array<Record<string, unknown>>>();
  const productionParts = new Map<string, { entries: number; latestDate: string }>();
  for (const row of routeRows) {
    const partCode = rowText(row, "PART CODE", "PART NO", "partNo");
    if (!partCode) continue;
    const list = routeByPart.get(partCode) ?? [];
    list.push({
      option: rowText(row, "OPTION NUMBER", "optionNumber"),
      setupCode: rowText(row, "SETUP CODE", "SETUP NO.", "setupNo"),
      setupName: rowText(row, "SETUP NAME", "setupName"),
      machineUsed: rowText(row, "MACHINE USED", "machineUsed"),
      machineType: rowText(row, "MACHINE TYPE", "machineType"),
      stageWeight: safeNumber(rowValue(row, "STAGE WEIGHT (GRAM)", "stageWeight")),
      rodSize: rowText(row, "ROD SIZE", "rodSize"),
      cuttingLength: rowText(row, "CUTTING LENGTH", "cuttingLength"),
    });
    routeByPart.set(partCode, list);
  }
  for (const row of productionRows) {
    const partCode = rowText(row, "PART NO", "PART CODE");
    if (!partCode) continue;
    const rec = getOrCreate(productionParts, partCode, () => ({ entries: 0, latestDate: "" }));
    rec.entries += 1;
    const prodDate = parseDate(rowValue(row, "PROD DATE", "PRODUCTION DATE"));
    if (prodDate && (!rec.latestDate || prodDate > rec.latestDate)) rec.latestDate = prodDate;
  }
  const pendingFromProduction = [...productionParts.entries()]
    .filter(([partCode]) => !routeByPart.has(partCode))
    .map(([partCode, row]) => ({ partCode, entries: row.entries, latestDate: dateLabel(row.latestDate) }))
    .sort((a, b) => b.entries - a.entries || b.partCode.localeCompare(a.partCode));
  const routeParts = [...routeByPart.entries()]
    .map(([partCode, rows]) => ({
      partCode,
      routeRows: rows.length,
      options: [...new Set(rows.map((row) => rowText(row, "option")).filter(Boolean))].sort(numericSort),
      setups: rows,
    }))
    .sort((a, b) => a.partCode.localeCompare(b.partCode));
  return {
    partCodes: [...new Set([...routeByPart.keys(), ...productionParts.keys()])].sort(),
    routeParts,
    pendingFromProduction,
    rows: routeParts,
  };
}

function buildDataEntryContext({
  routeRows,
  cycleRows,
  toolingRows,
  workOrderRows,
  setupChecklistRows,
  maintenanceMasterRows,
  maintenanceChecklistMasterRows,
  planningHolidayRows,
  employeeRows,
  machineRows,
}: {
  routeRows: Record<string, unknown>[];
  cycleRows: Record<string, unknown>[];
  toolingRows: Record<string, unknown>[];
  workOrderRows: Record<string, unknown>[];
  setupChecklistRows: Record<string, unknown>[];
  maintenanceMasterRows: Record<string, unknown>[];
  maintenanceChecklistMasterRows: Record<string, unknown>[];
  planningHolidayRows: Record<string, unknown>[];
  employeeRows: Record<string, unknown>[];
  machineRows: Record<string, unknown>[];
}) {
  const partCodes = new Set<string>();
  const jobCards = new Set<string>();
  const setupNumbers = new Set<string>();
  const machineNumbers = new Set<string>();
  const machineTypes = new Set<string>();
  const employeeIds = new Set<string>();
  const setupSourceRows = routeRows.length ? routeRows : [...cycleRows, ...toolingRows];
  for (const row of [...setupSourceRows, ...workOrderRows, ...setupChecklistRows]) {
    const part = rowText(row, "PART NO", "PART CODE", "partNo", "partCode");
    const jcNo = rowText(row, "JC NO.", "JC NO", "jcNo");
    const setup = rowText(row, "SETUP NO.", "SETUP NO", "SETUP CODE", "SET UP", "setupNo");
    const machine = rowText(row, "MACHINE USED", "M/C NO", "MACHINE NO", "machineNo");
    const machineType = rowText(row, "MACHINE TYPE", "machineType");
    if (part) partCodes.add(part);
    if (jcNo) jobCards.add(jcNo);
    if (setup) setupNumbers.add(setup);
    if (machine) machineNumbers.add(machine);
    if (machineType) machineTypes.add(machineType);
  }
  for (const row of machineRows) {
    const machine = rowText(row, "M/C NO", "MACHINE NO", "machine", "machineNo");
    const machineType = rowText(row, "MACHINE TYPE", "machineType");
    if (machine) machineNumbers.add(machine);
    if (machineType) machineTypes.add(machineType);
  }
  for (const row of employeeRows) {
    const empId = rowText(row, "Emp ID", "EMP ID", "empId");
    if (empId) employeeIds.add(empId);
  }
  return {
    templates: [],
    keySummary: [],
    entryTypes: [],
    partCodes: [...partCodes].sort(),
    jobCards: [...jobCards].sort(),
    routeOptions: {},
    setupNumbers: [...setupNumbers].sort(numericSort),
    machineNumbers: [...machineNumbers].sort(),
    machineTypes: [...machineTypes].sort(),
    employeeIds: [...employeeIds].sort(),
    maintenanceMasterRows,
    maintenanceChecklistMasterRows,
    planningHolidayCount: planningHolidayRows.length,
  };
}

function buildMeetingTracker(rows: Record<string, unknown>[], operatorPerformance: Array<Record<string, unknown>>, employees: Map<string, string>, selectedMonthLabel: string) {
  const monthLabel = selectedMonthLabel || latestMeetingMonthLabel(rows);
  const answerFields = [
    "How is work going?",
    "What slows your work down most?",
    "Any machine/tool/material issues?",
    "Are the targets realistic?",
    "Where is time getting wasted?",
    "What can improve efficiency?",
    "Do you need any training/support?",
    "What do you like about working here?",
    "What frustrates you most?",
    "What would make you more motivated?",
  ];
  const completed = rows.filter((row) => meetingMonthMatches(row, monthLabel) && (rowText(row, "Emp ID") || rowText(row, "Employee Name")));
  const completedIds = new Set<string>();
  const completedNames = new Set<string>();
  const themes = new Map<string, number>();
  const slowdownThemes = new Map<string, number>();
  const machineIssueThemes = new Map<string, number>();
  const trainingNeedThemes = new Map<string, number>();
  const frustrationThemes = new Map<string, number>();
  let machineIssueCount = 0;
  let trainingNeedCount = 0;
  let targetConcernCount = 0;
  let frustrationCount = 0;
  let motivationCount = 0;

  for (const row of completed) {
    const employeeId = rowText(row, "Emp ID");
    const name = rowText(row, "Employee Name");
    for (const candidate of employeeIdCandidates(employeeId)) completedIds.add(candidate);
    if (name) completedNames.add(name.toLowerCase());

    for (const field of answerFields) {
      incrementTheme(themes, meetingThemeFor(field, rowValue(row, field)));
    }
    incrementTheme(slowdownThemes, meetingThemeFor("What slows your work down most?", rowValue(row, "What slows your work down most?")));
    const machineTheme = meetingThemeFor("Any machine/tool/material issues?", rowValue(row, "Any machine/tool/material issues?"));
    if (machineTheme) {
      incrementTheme(machineIssueThemes, machineTheme);
      machineIssueCount += 1;
    }
    const trainingTheme = meetingThemeFor("Do you need any training/support?", rowValue(row, "Do you need any training/support?"));
    if (trainingTheme) {
      incrementTheme(trainingNeedThemes, trainingTheme);
      trainingNeedCount += 1;
    }
    if (meetingThemeFor("Are the targets realistic?", rowValue(row, "Are the targets realistic?")) === "Target concern") {
      targetConcernCount += 1;
    }
    if (!isBlankish(rowValue(row, "What frustrates you most?"))) {
      frustrationCount += 1;
      incrementTheme(frustrationThemes, meetingThemeFor("What frustrates you most?", rowValue(row, "What frustrates you most?")));
    }
    if (!isBlankish(rowValue(row, "What would make you more motivated?"))) {
      motivationCount += 1;
    }
  }

  const pendingOperators = operatorPerformance
    .filter((row) => {
      const id = rowText(row, "operatorId");
      const name = rowText(row, "name");
      return ![...employeeIdCandidates(id)].some((candidate) => completedIds.has(candidate)) && !completedNames.has(name.toLowerCase());
    })
    .map((row) => ({
      operatorId: rowText(row, "operatorId"),
      name: rowText(row, "name") || employees.get(rowText(row, "operatorId")) || rowText(row, "operatorId"),
      efficiency: safeNumber(rowValue(row, "efficiency")),
      rejectRate: safeNumber(rowValue(row, "rejectRate")),
      output: safeNumber(rowValue(row, "output")),
    }))
    .sort((a, b) => a.efficiency - b.efficiency || b.rejectRate - a.rejectRate);

  const completedMeetings = completed.map((row) => {
    const flags = [];
    if (!isBlankish(rowValue(row, "Any machine/tool/material issues?"))) flags.push("Machine/tool issue");
    if (!isBlankish(rowValue(row, "Do you need any training/support?"))) flags.push("Training/support");
    if (meetingThemeFor("Are the targets realistic?", rowValue(row, "Are the targets realistic?")) === "Target concern") flags.push("Target concern");
    const keyIssue = [
      "What slows your work down most?",
      "Any machine/tool/material issues?",
      "Where is time getting wasted?",
      "What frustrates you most?",
      "Do you need any training/support?",
    ].map((field) => rowText(row, field)).find((value) => !isBlankish(value)) ?? "";
    return {
      date: dateLabel(parseDate(rowValue(row, "Meeting Date"))),
      operatorId: rowText(row, "Emp ID"),
      name: rowText(row, "Employee Name"),
      manager: rowText(row, "Manager"),
      flags,
      keyIssue,
      slowdown: rowText(row, "What slows your work down most?"),
      machineIssue: rowText(row, "Any machine/tool/material issues?"),
      targetRealistic: rowText(row, "Are the targets realistic?"),
      wastedTime: rowText(row, "Where is time getting wasted?"),
      efficiencyIdea: rowText(row, "What can improve efficiency?"),
      trainingNeed: rowText(row, "Do you need any training/support?"),
      frustration: rowText(row, "What frustrates you most?"),
      motivation: rowText(row, "What would make you more motivated?"),
    };
  });

  return {
    month: monthLabel,
    completedCount: completed.length,
    pendingCount: pendingOperators.length,
    pendingOperators,
    summary: {
      machineIssueCount,
      trainingNeedCount,
      targetConcernCount,
      frustrationCount,
      motivationCount,
    },
    themes: themeRows(themes),
    slowdownThemes: themeRows(slowdownThemes),
    machineIssueThemes: themeRows(machineIssueThemes),
    trainingNeedThemes: themeRows(trainingNeedThemes),
    frustrationThemes: themeRows(frustrationThemes),
    completedMeetings,
  };
}

function productionSourceMap() {
  return [
    { sheet: "Work_Order_Import", purpose: "Purchase orders and production job cards", usedFor: "Order qty, JC traceability, selected route option, RM dates, setup completion snapshots" },
    { sheet: "Planning_Route_Master", purpose: "Approved route options", usedFor: "Setup sequence, setup name, machine type, machine used, stage weight" },
    { sheet: "Planning_Cycle_Time_Master", purpose: "Cycle-time standard", usedFor: "Per-hour production, per-hour target, planning capacity checks" },
    { sheet: "Planning_Tooling_Master", purpose: "Tools and fixtures by part/setup", usedFor: "Tooling readiness and next tool/fixture number" },
    { sheet: "Machine_Master", purpose: "Active physical machine list", usedFor: "Parallel-machine recommendations for 25-day dispatch target" },
    { sheet: "Software_Raw_Import", purpose: "Actual production export", usedFor: "Production qty, target, operator, machine, rejection, downtime, job-card actuals" },
    { sheet: "Setup_Checklist", purpose: "Daily setting entry", usedFor: "JC-linked setup completion, machinist load, setting time, repeat setup comparison" },
    { sheet: "Main_Floor_Dispatch", purpose: "Finished quantity dispatch", usedFor: "Short quantity and dispatch loss analysis" },
  ];
}

function combinedRows(workOrderRows: Array<Record<string, unknown>>, rawByJc: Map<string, { outputQty: number }>, routeGroups: Map<string, Record<string, unknown>[]>, cycleKeys: Set<string>, toolingKeys: Set<string>) {
  const groups = new Map<string, { partCode: string; optionNumber: string; jobCards: string[]; fgPos: Set<string>; orderPcs: number; orders: number; rmReady: number; plannerPriority: string; plannerPriorityScore: number; priorityRemark: string }>();
  for (const row of workOrderRows) {
    const partCode = rowText(row, "partCode");
    const optionNumber = rowText(row, "optionNumber") || "Not selected";
    const group = getOrCreate(groups, [canonicalKey(partCode), optionNumber].join("|"), () => ({ partCode, optionNumber, jobCards: [], fgPos: new Set<string>(), orderPcs: 0, orders: 0, rmReady: 0, plannerPriority: "Normal", plannerPriorityScore: 0, priorityRemark: "" }));
    group.jobCards.push(rowText(row, "jcNo"));
    group.fgPos.add(rowText(row, "fgPoNo"));
    group.orderPcs += safeNumber(rowValue(row, "orderPcs"));
    group.orders += 1;
    if (isMaterialPlanningReady(row)) group.rmReady += 1;
    const rowPriorityScore = safeNumber(rowValue(row, "plannerPriorityScore"));
    if (rowPriorityScore > group.plannerPriorityScore) {
      group.plannerPriority = rowText(row, "plannerPriority") || "Normal";
      group.plannerPriorityScore = rowPriorityScore;
      group.priorityRemark = rowText(row, "priorityRemark");
    }
  }
  return [...groups.values()].map((group) => {
    const routeKeyValue = [canonicalKey(group.partCode), group.optionNumber === "Not selected" ? "" : group.optionNumber].join("|");
    const routes = routeGroups.get(routeKeyValue) ?? [];
    const missingCycle = routes.filter((row) => !cycleKeys.has(masterKey(row)));
    const missingTooling = routes.filter((row) => !toolingKeys.has(masterKey(row)));
    const rawOutputAllSetups = sum(group.jobCards.map((jcNo) => rawByJc.get(canonicalKey(jcNo))?.outputQty ?? 0));
    const action = group.optionNumber === "Not selected"
      ? "Select route option"
      : !routes.length
        ? "Create route master"
        : missingCycle.length
          ? `Add cycle time: setup ${compactJoin(missingCycle.map((row) => rowText(row, "SETUP NO.", "setupNo")))}`
          : missingTooling.length
            ? `Add tooling plan: setup ${compactJoin(missingTooling.map((row) => rowText(row, "SETUP NO.", "setupNo")))}`
            : group.rmReady < group.orders
              ? "Wait for RM inward"
              : "Can combine planning";
    return {
      partCode: group.partCode,
      optionNumber: group.optionNumber,
      jobCards: compactJoin(group.jobCards, 5),
      fgPoNos: compactJoin([...group.fgPos].filter(Boolean), 4) || "-",
      orders: group.orders,
      orderPcs: round(group.orderPcs),
      routeSetups: routes.length,
      candidateOption: "",
      rmReady: `${group.rmReady}/${group.orders}`,
      rawOutputAllSetups: round(rawOutputAllSetups),
      plannerPriority: group.plannerPriority,
      plannerPriorityScore: group.plannerPriorityScore,
      priorityRemark: group.priorityRemark,
      action,
    };
  }).sort((a, b) => b.plannerPriorityScore - a.plannerPriorityScore || (a.action === "Can combine planning" ? 0 : 1) - (b.action === "Can combine planning" ? 0 : 1) || b.orderPcs - a.orderPcs);
}

function accumulatedRmInwardByJobCard(rows: Array<Record<string, unknown>>) {
  const byJc = new Map<string, Record<string, unknown> & { rmLocations: string[] }>();
  for (const row of rows) {
    const key = canonicalKey(rowText(row, "JC NO.", "JC NO", "jcNo"));
    if (!key) continue;
    const receivedDate = parseDate(rowValue(row, "RM I/W DATE", "rmInwardDate"));
    const receivedKg = safeNumber(rowValue(row, "RM INWARD KG.", "rmInwardKg"));
    const rmLocation = rowText(row, "rmLocation");
    const current = byJc.get(key);
    if (!current) {
      byJc.set(key, {
        ...row,
        rmInwardDate: receivedDate,
        rmInwardKg: receivedKg,
        rmLocations: rmLocation ? [rmLocation] : [],
        rmReceipts: [{ receivedDate, receivedKg }],
      });
      continue;
    }
    current.rmInwardDate = minDateValue(rowText(current, "rmInwardDate"), receivedDate);
    current.rmInwardKg = safeNumber(rowValue(current, "rmInwardKg")) + receivedKg;
    if (rmLocation && !current.rmLocations.includes(rmLocation)) current.rmLocations.push(rmLocation);
    const receipts = Array.isArray(current.rmReceipts) ? current.rmReceipts : [];
    current.rmReceipts = [...receipts, { receivedDate, receivedKg }];
  }
  return byJc;
}

function rawMaterialBalanceDate(
  rmInward: Record<string, unknown> | undefined,
  requiredReceivedKg: number,
) {
  if (!rmInward || requiredReceivedKg <= 0 || !Array.isArray(rmInward.rmReceipts)) return "";
  let receivedKg = 0;
  for (const receipt of [...rmInward.rmReceipts]
    .map(asRecord)
    .sort((a, b) => rowText(a, "receivedDate").localeCompare(rowText(b, "receivedDate")))) {
    receivedKg += safeNumber(rowValue(receipt, "receivedKg"));
    if (receivedKg + 0.00000001 >= requiredReceivedKg) return rowText(receipt, "receivedDate");
  }
  return "";
}

function accumulatedRawMaterialRejectionByJobCard(rows: ActionRow[]) {
  const byJc = new Map<string, { rejectedKg: number; planningAction: string; latestCreatedAt: string }>();
  for (const row of rows) {
    if (!isActivePlannerDecision(rowText(row, "status", "STATUS"))) continue;
    const key = canonicalKey(rowText(row, "jcNo", "jobCardNumber", "JC NO.", "JC NO"));
    if (!key) continue;
    const rejectedKg = safeNumber(rowValue(row, "rejectedKg", "REJECTED KG"));
    if (rejectedKg <= 0) continue;
    const createdAt = rowText(row, "createdAt", "occurredAt");
    const planningAction = rowText(row, "planningAction", "PLANNING ACTION");
    const current = byJc.get(key) ?? { rejectedKg: 0, planningAction: "", latestCreatedAt: "" };
    current.rejectedKg += rejectedKg;
    if (!current.latestCreatedAt || createdAt >= current.latestCreatedAt) {
      current.planningAction = planningAction;
      current.latestCreatedAt = createdAt;
    }
    byJc.set(key, current);
  }
  return byJc;
}

function isMaterialPlanningReady(row: Record<string, unknown>) {
  const explicit = rowValue(row, "materialPlanningReady");
  return typeof explicit === "boolean" ? explicit : rowText(row, "rmStatus") === "Received";
}

function isCancelledWorkOrder(row: Record<string, unknown>) {
  return ["cancelled", "rejected"].includes(rowText(row, "status", "workOrderStatus").toLowerCase());
}

function latestRouteSelectionByJobCard(rows: Array<Record<string, unknown>>) {
  const byJc = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = canonicalKey(rowText(row, "JC NO.", "JC NO", "jcNo", "jobCardNumber"));
    if (!key) continue;
    const current = byJc.get(key);
    if (!current || rowText(row, "createdAt") >= rowText(current, "createdAt")) {
      byJc.set(key, row);
    }
  }
  return byJc;
}

function routeChangeHistoryByTarget(rows: Array<Record<string, unknown>>) {
  const byTarget = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    if (!isActivePlannerDecision(rowText(row, "status", "STATUS"))) continue;
    const target = rowText(row, "target", "jobCardNumber", "jcNo", "JC NO.", "JC NO", "partCode", "PART CODE", "PART NO");
    const key = canonicalKey(target);
    if (!key) continue;
    const history = byTarget.get(key) ?? [];
    history.push(row);
    byTarget.set(key, history);
  }
  for (const history of byTarget.values()) history.sort((a, b) =>
    rowText(b, "createdAt").localeCompare(rowText(a, "createdAt"))
    || rowText(b, "_id", "id").localeCompare(rowText(a, "_id", "id")));
  return byTarget;
}

function latestPlannerPriorityByTarget(rows: Array<Record<string, unknown>>) {
  const byTarget = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!isActivePlannerDecision(rowText(row, "status", "STATUS"))) continue;
    const jcNo = canonicalKey(rowText(row, "jcNo", "jobCardNumber", "JC NO.", "JC NO"));
    const partCode = canonicalKey(rowText(row, "partCode", "PART CODE", "PART NO"));
    const target = canonicalKey(rowText(row, "target", "TARGET"));
    const keys = [
      jcNo ? `jc:${jcNo}` : "",
      partCode && !jcNo ? `part:${partCode}` : "",
      target ? `target:${target}` : "",
    ].filter(Boolean);
    for (const key of keys) {
      const current = byTarget.get(key);
      if (!current || rowText(row, "createdAt") >= rowText(current, "createdAt")) {
        byTarget.set(key, row);
      }
    }
  }
  return byTarget;
}

function plannerPriorityForWorkOrder(byTarget: Map<string, Record<string, unknown>>, jcNo: string, partCode: string) {
  const jcKey = canonicalKey(jcNo);
  const partKey = canonicalKey(partCode);
  return byTarget.get(`jc:${jcKey}`)
    ?? byTarget.get(`part:${partKey}`)
    ?? byTarget.get(`target:${jcKey}`)
    ?? byTarget.get(`target:${partKey}`);
}

function calculatePriorityApprovalMode(row: Record<string, unknown>) {
  const value = rowText(row, "approvalMode", "priorityApprovalMode", "PRIORITY APPROVAL MODE").toLowerCase();
  if (value === "allow_started_not_running" || value === "allow_stop_running") return value;
  return "idle_queue_only";
}

export function workOrderPlanningSort(a: Record<string, unknown>, b: Record<string, unknown>) {
  return safeNumber(rowValue(b, "plannerPriorityScore")) - safeNumber(rowValue(a, "plannerPriorityScore"))
    || compareDateValues(rowText(a, "deliveryDate"), rowText(b, "deliveryDate"))
    || compareDateValues(rowText(a, "poDate"), rowText(b, "poDate"))
    || compareDateValues(rowText(a, "rmInwardDate"), rowText(b, "rmInwardDate"))
    || compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo"));
}

function compareDateValues(a: unknown, b: unknown) {
  const aDate = parseDate(a);
  const bDate = parseDate(b);
  if (!aDate && !bDate) return 0;
  if (!aDate) return 1;
  if (!bDate) return -1;
  return aDate.localeCompare(bDate);
}

function routeChangesForWorkOrder(byTarget: Map<string, Array<Record<string, unknown>>>, jcNo: string, partCode: string) {
  return byTarget.get(canonicalKey(jcNo)) ?? byTarget.get(canonicalKey(partCode)) ?? [];
}

function routeChangeRemainingPlan(routeChange: Record<string, unknown> | undefined) {
  const rows = routeChange?.remainingSetups ?? routeChange?.routeChangeRemainingSetups;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const setup = asRecord(row);
    return {
      setupNo: rowText(setup, "setupNumber", "setupNo", "SETUP NO.", "SETUP NO"),
      plan: rowValue(setup, "plan") !== false && rowText(setup, "plan").toLowerCase() !== "no",
      quantity: safeNumber(rowValue(setup, "quantity", "qty", "remainingQty")),
      remark: rowText(setup, "remark", "REMARK"),
    };
  }).filter((row) => row.setupNo);
}

function isRmReceived(workOrder: Record<string, unknown>, rmInward?: Record<string, unknown>) {
  const status = rowText(rmInward ?? {}, "status", "STATUS").toLowerCase();
  if (status && !["waiting", "pending", "not received", "not_received"].includes(status)) return true;
  return Boolean(
    rowText(workOrder, "RM I/W DATE", "rmInwardDate") ||
    rowText(rmInward ?? {}, "RM I/W DATE", "rmInwardDate") ||
    safeNumber(rowValue(workOrder, "RM INWARD KG.", "rmInwardKg")) ||
    safeNumber(rowValue(rmInward ?? {}, "RM INWARD KG.", "rmInwardKg")),
  );
}

// Pure forecast adapter: no job cards, production facts or planner decisions are written.
type ProductionPlanningSimulationInput = {
  workOrders: Record<string, unknown>[];
  routes: Record<string, unknown>[];
  cycles: Record<string, unknown>[];
  tooling: Record<string, unknown>[];
  toolingAvailability: Record<string, unknown>[];
  machines: Record<string, unknown>[];
  reservations: { machine: string; start: string; end: string }[];
  reservedPlans: Record<string, unknown>[];
  calendar: PlanningCalendar;
  deadline: string;
};

// The caller keeps fixed facts and existing commitment snapshots immutable for
// one synchronous forecast. New commitments use new rows/arrays. The session
// owns preparation only, never solved plans, and is discarded after the request.
export function createProductionPlanningSimulation(
  fixed: Pick<ProductionPlanningSimulationInput, "machines" | "toolingAvailability" | "calendar">,
) {
  const resources = createSimulationResources();
  return (input: Omit<ProductionPlanningSimulationInput, keyof typeof fixed>) => {
    const previous = activeSimulationResources;
    activeSimulationResources = resources;
    try {
      return simulateProductionPlanning({ ...input, ...fixed });
    } finally {
      activeSimulationResources = previous;
    }
  };
}

function createSimulationResources() {
  return {
    machines: new Map<string, ReturnType<typeof calculateActivePhysicalMachineRows>>(),
    constraints: new WeakMap<ProductionPlanningSimulationInput["reservations"], ActionRow[]>(),
    reservationConstraints: new WeakMap<ProductionPlanningSimulationInput["reservations"][number], ActionRow>(),
    generatedConstraints: new PlanningStateMap<string, ActionRow>(),
    windows: new WeakMap<ActionRow[], MachineUnavailableWindow[]>(),
    windowFacts: new WeakMap<ActionRow, MachineUnavailableWindow[]>(),
    windowsByMachine: new WeakMap<MachineUnavailableWindow[], Map<string, MachineUnavailableWindow[]>>(),
    protectedRows: new WeakMap<Record<string, unknown>, PreparedProtectedPlanningRow>(),
    protectedMutations: new WeakMap<Record<string, unknown>, ProtectedPlanningMutations>(),
    protectedQueueSorts: new PlanningStateMap<string, ProtectedQueueSort>(),
    protectedSortMaps: new WeakMap<Map<string, unknown>, number>(),
    protectedTransitions: new PlanningStateMap<number, Map<string, Map<unknown, ProtectedPlanningState>>>(),
    coldProtectedVersions: new PlanningStateMap<string, number>(),
    protectedLeases: new Set<Record<string, unknown>>(),
    solve: 0,
    toolingUses: new WeakMap<Record<string, unknown>, { codes: Set<string>; start: string; end: string; fixed: boolean }>(),
    protectedTooling: new WeakMap<Record<string, unknown>[], Map<string, Array<{ start: string; end: string; fixed: boolean }>>>(),
    queues: createPlanningQueueCache(),
  };
}

let activeSimulationResources: ReturnType<typeof createSimulationResources> | undefined;

export function simulateProductionPlanning(input: ProductionPlanningSimulationInput) {
  let constraints = activeSimulationResources?.constraints.get(input.reservations);
  if (!constraints) {
    constraints = input.reservations.map((row) => {
      let constraint = activeSimulationResources?.reservationConstraints.get(row);
      if (!constraint) {
        // Only these internally generated rows have this fixed shape. Reuse
        // identical raw facts across trials without changing the generic parser.
        const key = JSON.stringify([row.machine, row.start, row.end, currentPlanningProductionDate(input.calendar)]);
        constraint = activeSimulationResources?.generatedConstraints.get(key);
        if (!constraint) {
          constraint = { machine: row.machine, unavailableFrom: row.start, unavailableTo: row.end,
            action: "delay", status: "Unavailable", reason: "Protected existing commitment" };
          activeSimulationResources?.generatedConstraints.set(key, constraint);
        }
        activeSimulationResources?.reservationConstraints.set(row, constraint);
      }
      return constraint;
    });
    activeSimulationResources?.constraints.set(input.reservations, constraints);
  }
  const simulatedJobs = new Set(input.workOrders.map(row => rowText(row, "jcNo")));
  let readyNotBefore = "";
  let protectedTooling = activeSimulationResources?.protectedTooling.get(input.reservedPlans);
  if (!protectedTooling) {
    protectedTooling = new Map();
    for (const row of input.reservedPlans) {
      let use = activeSimulationResources?.toolingUses.get(row);
      if (!use) {
        use = { codes: new Set(requiredToolingCodesFromPlan(row).map(canonicalKey)),
          start: parseDate(row.plannedProductionStartDate), end: parseDate(row.plannedProductionEndDate), fixed: true };
        activeSimulationResources?.toolingUses.set(row, use);
      }
      if (!use.start || !use.end) continue;
      for (const code of use.codes) {
        const uses = protectedTooling.get(code) ?? [];
        uses.push(use);
        protectedTooling.set(code, uses);
      }
    }
    activeSimulationResources?.protectedTooling.set(input.reservedPlans, protectedTooling);
  }
  for (let pass = 0; pass <= input.reservedPlans.length; pass += 1) {
    if (activeSimulationResources) {
      releaseProtectedPlanningRows(activeSimulationResources.protectedLeases);
      activeSimulationResources.solve += 1;
      activeSimulationResources.coldProtectedVersions.clear();
    }
    const plans = machinePlanDetails(input.workOrders, new Map(), new Map(),
      groupRouteRows(input.routes), input.cycles, input.tooling, input.toolingAvailability,
      input.machines, constraints, [], [], new Map(), input.calendar,
      { reservedPlans: input.reservedPlans, deadlineDate: input.deadline, readyNotBefore })
      .filter(row => simulatedJobs.has(rowText(row, "jcNo")));
    // Fixed future commitments cannot be displaced to make room for a proposal's tooling.
    let release = "";
    const proposedTooling = new Map<string, Array<{ start: string; end: string; fixed: boolean }>>();
    for (const row of plans) {
      const use = { start: parseDate(row.plannedProductionStartDate), end: parseDate(row.plannedProductionEndDate), fixed: false };
      if (!use.start || !use.end) continue;
      for (const code of new Set(requiredToolingCodesFromPlan(row).map(canonicalKey))) {
        const uses = proposedTooling.get(code) ?? [];
        uses.push(use);
        proposedTooling.set(code, uses);
      }
    }
    for (const stock of input.toolingAvailability) {
      const code = canonicalKey(stock.assetCode), capacity = safeNumber(stock.allocatedQuantity);
      if (!capacity) continue;
      const uses = [...protectedTooling.get(code) ?? [], ...proposedTooling.get(code) ?? []];
      for (const date of [...new Set(uses.map(use => use.start))]) {
        const active = uses.filter(use => use.start <= date && use.end >= date);
        if (active.length > capacity && active.some(use => !use.fixed)) {
          release = maxDateValue(release, ...active.filter(use => use.fixed).map(use => nextMachineAvailableDate(use.end)));
        }
      }
    }
    if (!release || release <= readyNotBefore) return plans;
    readyNotBefore = release;
  }
  throw new Error("Production simulation could not settle protected tooling commitments.");
}

function initializeMachinePlanDetails(
  workOrderRows: Array<Record<string, unknown>>,
  rawBySetup: Map<string, PlanningProductionActual>,
  rawBySetupAnyMachine: Map<string, PlanningProductionActual & { machines: Set<string> }>,
  routeGroups: Map<string, Record<string, unknown>[]>,
  cycleRows: Array<Record<string, unknown>>,
  toolingRows: Array<Record<string, unknown>>,
  toolingAvailability: Array<Record<string, unknown>>,
  machineRows: Array<Record<string, unknown>>,
  machineConstraints: ActionRow[],
  planOverrides: ActionRow[],
  shopFloorStatusRows: Record<string, unknown>[],
  previousMachineAssignments: Map<string, Set<string>>,
  planningCalendar: PlanningCalendar,
  simulation?: { reservedPlans: Record<string, unknown>[]; deadlineDate: string; readyNotBefore?: string },
  historicalBySetup = rawBySetupAnyMachine,
  lastPlannedMachines: Map<string, Set<string>> = new Map(),
) {
  const details: Array<Record<string, unknown>> = [];
  const cycleByKey = latestMasterRows(cycleRows);
  const toolingByKey = latestMasterRows(toolingRows);
  const toolingKeys = readyToolingKeys(toolingByKey);
  const ownPieces = new Set(toolingAvailability.filter(row => row.forJobCard).map(row => rowText(row, "assetCode")));
  const allocatedTooling = new Map(toolingAvailability.map(row => [canonicalKey(row.assetCode), safeNumber(row.allocatedQuantity)]));
  const machineTypes = new Map(machineRows.map(row => [
    canonicalKey(rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO", "MACHINE NO.")),
    rowText(row, "machineType", "MACHINE TYPE", "type", "TYPE"),
  ]));
  const shopFloorStatusBySetup = latestShopFloorStatusBySetup(shopFloorStatusRows);
  // A machine holding started work is not idle, even before that work is planned.
  const machinesWithStartedWork = new Set([...shopFloorStatusBySetup.values()]
    .filter((status) => {
      const rank = setupLifecycleStageRank(rowText(status, "stage"));
      return rank >= setupLifecycleStageRank("raw_material_at_machine") && rank < setupLifecycleStageRank("item_complete");
    })
    .map((status) => canonicalKey(rowText(status, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."))));
  const machineUnavailableWindows = activeMachineUnavailableWindows(machineConstraints, planningCalendar);
  const machineLoad = new Map<string, number>();
  const machineNextSetupDate = new Map<string, string>();
  const machinePlannedDays = new Map<string, number>();
  const machinePlannedQty = new Map<string, number>();
  for (const row of workOrderRows) {
    const partCode = rowText(row, "partCode");
    const optionNumber = rowText(row, "optionNumber");
    if (!partCode || !optionNumber || optionNumber === "Not selected") continue;
    if (!isMaterialPlanningReady(row)) continue;
    if (rowText(row, "optionSource") === "Route change" && rowText(row, "planningBlocker") !== "All checks ready") continue;
    const routeKeyValue = [canonicalKey(partCode), optionNumber].join("|");
    const routeChangeRemainingSetups = routeChangeRemainingPlan(row);
    const remainingSetups = routeChangeRemainingSetups.filter((setup) => setup.plan && safeNumber(setup.quantity) > 0);
    const remainingQtyBySetup = new Map(remainingSetups.map((setup) => [canonicalKey(setup.setupNo), setup.quantity]));
    const allRoutes = routeGroups.get(routeKeyValue) ?? [];
    const routes = routeChangeRemainingSetups.length
      ? allRoutes.filter((route) => remainingQtyBySetup.has(canonicalKey(setupStepKey(rowText(route, "SETUP NO.", "SETUP CODE", "setupNo"), optionNumber))))
      : allRoutes;
    const rmInwardDate = simulation?.readyNotBefore
      ? maxDateValue(rowText(row, "rmInwardDate"), simulation.readyNotBefore)
      : rowText(row, "rmInwardDate");
    const dispatchDeadlineDate = simulation?.deadlineDate || dispatchTargetDate(rmInwardDate, planningCalendar);
    // Offs reduce forecast capacity, never material or setup-start readiness.
    let operationReadyDate = parseDate(rmInwardDate) || rmInwardDate;
    let operationReadyCanPullForward = true;
    let routePlanningBlocked = false;
    // Once the customer order is fully dispatched, leftover stopped or planned
    // rows are not unfinished work.
    const orderFullyDispatched = safeNumber(rowValue(row, "orderPcs")) > 0
      && safeNumber(rowValue(row, "dispatchedPieces")) >= safeNumber(rowValue(row, "orderPcs"));
    for (const [routeIndex, route] of routes.entries()) {
      const routeMachine = machineMasterFamily(route) || rowText(route, "MACHINE USED", "machineUsed", "machine", "M/C NO", "MACHINE NO");
      if (!routeMachine) continue;
      const setupNo = rowText(route, "SETUP NO.", "SETUP CODE", "setupNo");
      const displaySetupNo = setupStepKey(setupNo, optionNumber) || setupNo;
      const customerOrderPcs = safeNumber(rowValue(row, "orderPcs"));
      const materialPlanPcsValue = rowValue(row, "materialPlanPcs");
      const materialPlanPcs = materialPlanPcsValue === undefined || materialPlanPcsValue === null || materialPlanPcsValue === ""
        ? customerOrderPcs
        : safeNumber(materialPlanPcsValue);
      const routeChangeQty = remainingQtyBySetup.get(canonicalKey(displaySetupNo));
      const requestedGoodQty = routeChangeQty === undefined
        ? materialPlanPcs
        : safeNumber(rowValue(row, "rmRejectedKg")) > 0
          ? Math.min(routeChangeQty, materialPlanPcs)
          : routeChangeQty;
      const requiredTools = requiredToolingCodes(toolingByKey.get(masterKey(route)) ?? {}).map(code => {
        const own = ownPieceCode(code, rowText(row, "jcNo"));
        return ownPieces.has(own) ? own : code;
      });
      const machineType = rowText(route, "MACHINE TYPE", "machineType");
      const overrideDecision = planOverrideDecisionForSetup(planOverrides, row, setupNo, displaySetupNo);
      const override = overrideDecision.override;
      const parallelOverrides = overrideDecision.parallelOverrides;
      const earlyOverride = override && isEarlyDownstreamOverride(override) ? override
        : [...new Map(parallelOverrides.map(decision => [canonicalKey(rowText(decision, "toMachine", "TO MACHINE")), decision])).values()]
          .find(decision => decision.allowEarlyWipStart === true);
      const earlyDownstream = Boolean(earlyOverride && routeIndex > 0);
      const planOverrideConflict = overrideDecision.conflict;
      const cycle = cycleByKey.get(masterKey(route));
      const productionActualAnyMachine = rawBySetupAnyMachine.get(productionSetupBaseKey({
        jcNo: rowText(row, "jcNo"),
        partCode,
        setupNo: displaySetupNo,
      })) ?? rawBySetupAnyMachine.get(productionSetupBaseKey({
        jcNo: rowText(row, "jcNo"),
        partCode,
        setupNo,
      }));
      const previousRoute = allRoutes[allRoutes.indexOf(route) - 1];
      const previousSetupNo = previousRoute ? rowText(previousRoute, "SETUP NO.", "SETUP CODE", "setupNo") : "";
      const upstreamActual = previousRoute
        ? historicalBySetup.get(productionSetupBaseKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo: setupStepKey(previousSetupNo, optionNumber) || previousSetupNo }))
          ?? historicalBySetup.get(productionSetupBaseKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo: previousSetupNo }))
        : undefined;
      const setupGoodQty = productionActualAnyMachine?.actualQty ?? 0;
      const setupStock = historicalBySetup.get(productionSetupBaseKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo: displaySetupNo }))
        ?? historicalBySetup.get(productionSetupBaseKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo }));
      const setupProcessedQty = setupStock?.outputQty ?? 0;
      const carriedGoodQty = routeChangeRemainingSetups.length
        ? Math.max((setupStock?.actualQty ?? 0) - setupGoodQty, 0) : 0;
      const upstreamConsumedQty = routeChangeRemainingSetups.length ? setupProcessedQty : 0;
      const physicalWipQty = Math.max((upstreamActual?.actualQty ?? 0) - setupProcessedQty, 0);
      const upstreamPlans = previousRoute ? details.filter((plan) =>
        rowText(plan, "jcNo") === rowText(row, "jcNo")
        && canonicalKey(plan.partCode) === canonicalKey(partCode)
        && rowText(plan, "optionNumber") === optionNumber
        && canonicalKey(plan.setupNo) === canonicalKey(setupStepKey(previousSetupNo, optionNumber) || previousSetupNo)) : [];
      // A machine the upstream setup was moved off, with nothing left to make, is finished.
      const upstreamComplete = upstreamPlans.length > 0
        && upstreamPlans.every((plan) => shopFloorRowIsComplete(plan) || shopFloorRowIsProducedHistory(plan));
      // Forecast demand and actual stock are different obligations. Output already
      // processed (including rejects) must never be scheduled as input again.
      // Completed upstream work cannot supply the remaining customer shortfall.
      const setupOrderPcs = upstreamComplete
        ? setupGoodQty + physicalWipQty
        : Math.max(requestedGoodQty, setupGoodQty + physicalWipQty);
      const setupRemainingQty = Math.max(setupOrderPcs - setupGoodQty, 0);
      const productionActualMachines = productionActualAnyMachine?.machines ?? new Set<string>();
      const lockedShopFloorMachines = shopFloorLockedMachinesForSetup(shopFloorStatusRows, {
        jcNo: rowText(row, "jcNo"),
        partCode,
        optionNumber,
        setupNo: displaySetupNo,
      });
      const setupStatuses = [...shopFloorStatusBySetup.values()].filter(status =>
        canonicalKey(rowText(status, "jcNo")) === canonicalKey(rowText(row, "jcNo"))
        && rowText(status, "optionNumber") === optionNumber
        && canonicalKey(rowText(status, "setupNo")) === canonicalKey(displaySetupNo));
      const releasedStatuses = setupStatuses.filter(status => rowText(status, "stage") === "planned" && status.awaitingMaterial);
      const releasedSetup = releasedStatuses.length > 0;
      const waitingReleasedStatuses = releasedStatuses.filter(status => materialWaitPending(status,
        safeNumber(rowValue(row, "rmUsableKg")), upstreamActual?.actualQty ?? 0, rowValue(row, "rmSettled") === true));
      const awaitingMaterialMachines = new Set(waitingReleasedStatuses.map(status => canonicalKey(rowText(status, "machine", "machineNo"))));
      if (releasedSetup && !lockedShopFloorMachines.size && waitingReleasedStatuses.length === releasedStatuses.length) {
        routePlanningBlocked = true;
        operationReadyCanPullForward = false;
        continue;
      }
      const setupHasExecution = productionActualMachines.size > 0 || lockedShopFloorMachines.size > 0;
      const rmReplanRequired = routeIndex === 0 && rowValue(row, "rmReplanFromSetupOne") === true;
      const setupMastersReady =
        (!cycleRows.length || Boolean(cycle)) &&
        (!toolingRows.length || toolingKeys.has(masterKey(route)));
      if (!setupMastersReady && !setupHasExecution) {
        routePlanningBlocked = true;
        operationReadyCanPullForward = false;
        continue;
      }
      const planSetupKey = machinePlanSetupKey({
        jcNo: rowText(row, "jcNo"),
        partCode,
        optionNumber,
        setupNo: displaySetupNo,
        routeMachine,
      });
      const previousMachines = previousMachineAssignments.get(planSetupKey);
      if (routePlanningBlocked && !(earlyDownstream && upstreamPlans.length) && physicalWipQty <= 0 && !productionActualMachines.size && !lockedShopFloorMachines.size) continue;
      const interruptedLockedMachines = new Set([...lockedShopFloorMachines, ...productionActualMachines]);
      const earlyReadyDate = earlyDownstream ? earlyDownstreamWipDate(upstreamPlans, physicalWipQty, planningCalendar) : "";
      const moveDecisionDate = override && canonicalKey(rowText(override, "assignmentMode")) === "move"
        ? parseDate(rowText(override, "createdAt"))
        : "";
      const readyDateForAssignment = earlyDownstream
        ? currentPlanningProductionDate(planningCalendar)
        : maxDateValue(
            operationReadyDate || parseDate(rmInwardDate) || rmInwardDate,
            moveDecisionDate,
          );
      const breakdownInterruption = machineUnavailableInterruptionForSetup(machineUnavailableWindows, {
        jcNo: rowText(row, "jcNo"),
        setupNo: displaySetupNo,
        lockedMachines: interruptedLockedMachines,
      });
      const planOverrideInterruption = override ? planOverrideInterruptionForSetup(override, {
        jcNo: rowText(row, "jcNo"),
        setupNo: displaySetupNo,
        lockedMachines: interruptedLockedMachines,
      }) : undefined;
      const recordedSetupInterruption = planOverrideInterruption ?? breakdownInterruption;
      const interruptedShopFloorStatus = recordedSetupInterruption ? findShopFloorStatus(shopFloorStatusBySetup, {
        jcNo: rowText(row, "jcNo"),
        partCode,
        optionNumber,
        setupNo: displaySetupNo,
        machine: recordedSetupInterruption.machine,
      }) : undefined;
      const interruptedSetupComplete = normalizeSetupLifecycleStage(rowText(interruptedShopFloorStatus ?? {}, "stage")) === "item_complete";
      const interruptionActual = recordedSetupInterruption
        ? rawBySetup.get(productionSetupKey({
            jcNo: rowText(row, "jcNo"),
            partCode,
            setupNo: displaySetupNo,
            machine: recordedSetupInterruption.machine,
          })) ?? rawBySetup.get(productionSetupKey({
            jcNo: rowText(row, "jcNo"),
            partCode,
            setupNo,
            machine: recordedSetupInterruption.machine,
          }))
        : undefined;
      const setupInterruption = recordedSetupInterruption && !interruptedSetupComplete
        ? {
            ...recordedSetupInterruption,
            finishedQty: Math.max(
              0,
              interruptionActual?.actualQty
                ?? recordedSetupInterruption.finishedQty
            ),
          }
        : undefined;
      const machineUnavailablePlacement = machineUnavailableQueuePlacementForSetup(machineUnavailableWindows, {
        jcNo: rowText(row, "jcNo"),
        partCode,
        setupNo: displaySetupNo,
      });
      const planOverridePlacement = override ? planOverrideQueuePlacementForSetup(override, {
        jcNo: rowText(row, "jcNo"),
        partCode,
        setupNo: displaySetupNo,
      }) : undefined;
      // A planner-added parallel machine is only a request to share remaining
      // work. Once the setup is done (incl. marked Item Complete short of the order),
      // drop it unless that machine actually ran it.
      const setupStages = setupStatuses.map(status => normalizeSetupLifecycleStage(rowText(status, "stage")));
      const setupFinished = setupRemainingQty <= 0 || (!releasedSetup
        && setupStages.includes("item_complete")
        && setupStages.every(stage => stage === "item_complete" || stage === "planned"));
      const executedMachineKeys = new Set([...productionActualMachines, ...lockedShopFloorMachines].map(canonicalKey));
      const liveParallelOverrides = !setupFinished ? parallelOverrides : parallelOverrides.filter((parallelOverride) =>
        executedMachineKeys.has(canonicalKey(rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE"))));
      const parallelPlanOverridePlacements = liveParallelOverrides
        .map((parallelOverride) => planOverrideQueuePlacementForSetup(parallelOverride, {
          jcNo: rowText(row, "jcNo"),
          partCode,
          setupNo: displaySetupNo,
        }))
        .filter((placement): placement is MachineUnavailableQueuePlacement => Boolean(placement))
        .sort((left, right) => right.decisionAt - left.decisionAt);
      const queuePlacement = [planOverridePlacement, machineUnavailablePlacement]
        .filter((placement) => placement !== undefined)
        .sort((left, right) => right.decisionAt - left.decisionAt)[0];
      const queuePlacementOverride = queuePlacement?.targetMachine
        ? { toMachine: queuePlacement.targetMachine } as ActionRow
        : undefined;
      let assignedMachines = assignedPhysicalMachines({
        routeMachine,
        machineType,
        orderPcs: releasedSetup ? setupRemainingQty : setupOrderPcs,
        cycle,
        machineRows,
        machineUnavailableWindows,
        machineLoad,
        machineNextSetupDate,
        machinePlannedDays,
        machinePlannedQty,
        machinesWithStartedWork,
        readyDate: readyDateForAssignment,
        deadlineDate: dispatchDeadlineDate,
        override: interruptedLockedMachines.size ? override : queuePlacementOverride ?? override,
        additionalMachines: liveParallelOverrides.map((parallelOverride) => rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE")),
        productionActualMachines: releasedSetup
          ? lockedShopFloorMachines.size ? lockedShopFloorMachines : undefined
          : productionActualMachines.size ? productionActualMachines : undefined,
        lockedMachines: lockedShopFloorMachines.size ? lockedShopFloorMachines : undefined,
        awaitingMaterialMachines,
        previousMachines: !releasedSetup && previousMachines?.size ? previousMachines : undefined,
        planningCalendar,
      });
      if (earlyDownstream && !assignedMachines.some((machine) =>
        canonicalKey(machine) === canonicalKey(rowText(earlyOverride ?? {}, "toMachine", "TO MACHINE")))) {
        routePlanningBlocked = true;
        continue;
      }
      if (setupInterruption && machineUnavailableWindowWantsAlternate(setupInterruption.window) && setupOrderPcs > setupInterruption.finishedQty) {
        const remainingQty = Math.max(setupOrderPcs - Math.max(setupInterruption.finishedQty, 0), 0);
        const remainingMachines = assignedPhysicalMachines({
          routeMachine,
          machineType,
          orderPcs: remainingQty,
          cycle,
          machineRows,
          machineUnavailableWindows,
          machineLoad,
          machineNextSetupDate,
          machinePlannedDays,
          machinePlannedQty,
          machinesWithStartedWork,
          readyDate: maxDateValue(readyDateForAssignment, setupInterruption.window.fromDate),
          deadlineDate: dispatchDeadlineDate,
          override: queuePlacementOverride ?? override,
          additionalMachines: liveParallelOverrides.map((parallelOverride) => rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE")),
          previousMachines: previousMachines?.size ? previousMachines : undefined,
          awaitingMaterialMachines,
          planningCalendar,
        }).filter((machine) => canonicalKey(machine) !== canonicalKey(setupInterruption.machine));
        if (remainingMachines.length) assignedMachines = [setupInterruption.machine, ...remainingMachines];
      }
      assignedMachines = assignedMachines.filter(machine => !awaitingMaterialMachines.has(canonicalKey(machine)));
      if (requiredTools.length && !override && !setupInterruption && !productionActualMachines.size && !lockedShopFloorMachines.size) {
        const capacity = Math.max(1, Math.min(...requiredTools.map(code => allocatedTooling.get(canonicalKey(code)) ?? 0)));
        assignedMachines = assignedMachines.slice(0, capacity);
      }
      if (!assignedMachines.length) {
        routePlanningBlocked = true;
        operationReadyCanPullForward = false;
        continue;
      }
      const appliedParallelOverrides = liveParallelOverrides.filter((parallelOverride) => {
        const targetMachine = canonicalKey(rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE"));
        return assignedMachines.some((machine) => canonicalKey(machine) === targetMachine);
      });
      const wipReadiness = previousRoute ? actualWipBufferReadiness({
          orderPcs: routeChangeRemainingSetups.length ? Math.max(setupOrderPcs - setupGoodQty, 0) : setupOrderPcs,
          previousCycle: cycleByKey.get(masterKey(previousRoute)),
          nextCycle: cycle,
          nextMachineCount: assignedMachines.length,
          actuals: upstreamActual ? [upstreamActual] : [],
          consumedQty: upstreamConsumedQty,
          planningCalendar,
        }) : undefined;
      if (wipReadiness) {
        const actualWipReady = wipReadiness.ready;
        operationReadyCanPullForward = actualWipReady || (earlyDownstream && physicalWipQty > 0);
        if (!actualWipReady && !earlyDownstream && !setupHasExecution && !simulation) {
          routePlanningBlocked = true;
          continue;
        }
      }
      routePlanningBlocked = false;
      const unavailableSplitPlan = machineUnavailableSplitPlan({
        setupOrderPcs,
        assignedMachines,
        interruption: setupInterruption,
      });
      const fallbackMachineOrderPcs = assignedMachineOrderPcs(setupOrderPcs, assignedMachines.length);
      const plannerParallelRemainingPcs = Math.max(setupOrderPcs - setupGoodQty, 0);
      const plannerParallelRemainingPerMachine = assignedMachineOrderPcs(plannerParallelRemainingPcs, assignedMachines.length);
      const routeProductionEndDates: string[] = [];
      const routeProductionStreams: WipProductionStream[] = [];
      const routeProductionActuals: PlanningProductionActual[] = [];
      // Keep recorded WIP from released machines without reserving their capacity.
      for (const status of waitingReleasedStatuses) {
        const machine = rowText(status, "machine", "machineNo");
        const actual = rawBySetup.get(productionSetupKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo: displaySetupNo, machine }))
          ?? rawBySetup.get(productionSetupKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo, machine }));
        if (actual?.rows) routeProductionActuals.push({ ...actual, machine });
      }
      // A machine the setup was moved off keeps only its recorded output.
      const resumeMachines = setupInterruption && assignedMachines.length > 1
        ? assignedMachines.filter(machine => canonicalKey(machine) !== canonicalKey(setupInterruption.machine))
        : assignedMachines;
      const resumedRemainingPerMachine = assignedMachineOrderPcs(setupRemainingQty, resumeMachines.length);
      const releasedAssignments = releasedSetup ? [...new Set([...productionActualMachines, ...assignedMachines])]
        .filter(machine => !awaitingMaterialMachines.has(canonicalKey(machine))).map(machine => {
        const actual = rawBySetup.get(productionSetupKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo: displaySetupNo, machine }))
          ?? rawBySetup.get(productionSetupKey({ jcNo: rowText(row, "jcNo"), partCode, setupNo, machine }));
        const index = resumeMachines.indexOf(machine);
        const remaining = index < 0 ? 0 : Math.min(resumedRemainingPerMachine, Math.max(setupRemainingQty - index * resumedRemainingPerMachine, 0));
        return { machine, role: "" as MachineUnavailableSplitRole | "",
          orderPcs: (actual?.actualQty ?? 0) + remaining };
      }) : undefined;
      const machineAssignments = releasedAssignments ?? (unavailableSplitPlan?.assignments.length
        ? unavailableSplitPlan.assignments
        : assignedMachines.map((machine) => {
            const actual = rawBySetup.get(productionSetupKey({
              jcNo: rowText(row, "jcNo"),
              partCode,
              setupNo: displaySetupNo,
              machine,
            })) ?? rawBySetup.get(productionSetupKey({
              jcNo: rowText(row, "jcNo"),
              partCode,
              setupNo,
              machine,
            }));
            return {
              machine,
              role: "" as MachineUnavailableSplitRole | "",
              orderPcs: appliedParallelOverrides.length
                ? (actual?.actualQty ?? 0) + plannerParallelRemainingPerMachine
                : fallbackMachineOrderPcs,
            };
          }));
      for (const assignment of machineAssignments) {
        const machine = assignment.machine;
        const machineKeyValue = canonicalKey(machine);
        const assignedMachineType = machineType || machineTypes.get(machineKeyValue) || "";
        const parallelAssignmentOverride = appliedParallelOverrides.find((parallelOverride) =>
          canonicalKey(rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE")) === machineKeyValue);
        const effectivePlanOverride = parallelAssignmentOverride ?? override ?? appliedParallelOverrides[0];
        const assignmentQueuePlacement = [queuePlacement, ...parallelPlanOverridePlacements]
          .filter((placement) => placement !== undefined)
          .filter((placement) => placement.targetMachine === machineKeyValue)
          .sort((left, right) => right.decisionAt - left.decisionAt)[0];
        const machineOrderPcs = assignment.orderPcs;
        const splitRole = assignment.role;
        const shopFloorStatus = splitRole === "remaining_delayed_on_same_machine" ? undefined : findShopFloorStatus(shopFloorStatusBySetup, {
          jcNo: rowText(row, "jcNo"),
          partCode,
          optionNumber,
          setupNo,
          machine,
        });
        let productionActual = rawBySetup.get(productionSetupKey({
          jcNo: rowText(row, "jcNo"),
          partCode,
          setupNo: displaySetupNo,
          machine,
        })) ?? rawBySetup.get(productionSetupKey({
          jcNo: rowText(row, "jcNo"),
          partCode,
          setupNo,
          machine,
        })) ?? (productionActualAnyMachine?.machines.has(machine) ? productionActualAnyMachine : undefined);
        productionActual = splitRole === "remaining_delayed_on_same_machine"
          ? undefined
          : mergedProductionActual(productionActual, unavailableSplitPlan?.producedActualByMachine.get(machineKeyValue));
        productionActual = productionActual ? { ...productionActual, machine } : undefined;
        const taskWorkflowStage = normalizeSetupLifecycleStage(shopFloorStatus ? rowText(shopFloorStatus, "stage") : "");
        const taskWorkflowStarted = setupLifecycleStageRank(taskWorkflowStage) >= setupLifecycleStageRank("operator_started")
          || shopFloorStatus?.hasRecordedStart === true;
        const hasCanonicalWorkflow = Boolean(taskWorkflowStage && typeof shopFloorStatus?.hasRecordedStart === "boolean");
        const rawProductionWithoutWorkflow = Boolean(productionActual?.rows && !taskWorkflowStarted && taskWorkflowStage !== "planned" && !hasCanonicalWorkflow);
        const savedStage = effectiveShopFloorStage(shopFloorStatus, productionActual);
        const effectiveStage = orderFullyDispatched && (!savedStage || savedStage === "planned") ? "item_complete" : savedStage;
        const effectiveStageLabel = setupLifecycleStageLabel(effectiveStage);
        const settingDone = setupLifecycleStageRank(effectiveStage) >= setupLifecycleStageRank("setting");
        const machineStarted = setupLifecycleStageRank(effectiveStage) >= setupLifecycleStageRank("operator_started");
        const itemComplete = effectiveStage === "item_complete";
        const shopFloorCompletedAt = shopFloorStatus ? rowText(shopFloorStatus, "completedAt", "createdAt") : "";
        const shopFloorDoneBy = shopFloorStatus ? rowText(shopFloorStatus, "doneBy") : "";
        const staticBaseReadyDate = parseDate(rmInwardDate) || rmInwardDate;
        const baseSetupDate = splitRole === "remaining_moved_to_alternate_machine"
          ? maxDateValue(operationReadyDate || staticBaseReadyDate, setupInterruption?.window.fromDate ?? "")
          : splitRole === "remaining_delayed_on_same_machine"
            ? maxDateValue(operationReadyDate || staticBaseReadyDate, setupInterruption ? machineUnavailableResumeDate(setupInterruption.window) : "")
            : readyDateForAssignment;
        const producedHistory = splitRole === "produced_on_unavailable_machine" && machineOrderPcs <= (productionActual?.actualQty ?? 0);
        const plannedStartDate = producedHistory
          ? productionActual?.startDate || productionActual?.latestDate || baseSetupDate
          : maxDateValue(baseSetupDate, machineNextSetupDate.get(machineKeyValue) ?? "");
        const plannedCompletionDate = plannedStartDate;
        const setupCompletionDate = settingDone ? parseDate(shopFloorCompletedAt) || shopFloorCompletedAt : "";
        const actualStartDate = productionActual?.startDate ?? "";
        const actualCompletionDate = itemComplete ? parseDate(shopFloorCompletedAt) || shopFloorCompletedAt : "";
        const plannedProductionStartDate = rmReplanRequired
          ? maxDateValue(plannedCompletionDate, setupCompletionDate)
          : (machineStarted ? actualStartDate : "") || maxDateValue(plannedCompletionDate, setupCompletionDate, earlyReadyDate);
        const plannedProductionEndDate = producedHistory
          ? productionActual?.latestDate || plannedStartDate
          : itemComplete && actualCompletionDate
          ? actualCompletionDate
          : plannedProductionEnd(plannedProductionStartDate, machineOrderPcs, cycle, productionActual, planningCalendar);
        if (plannedProductionEndDate) routeProductionEndDates.push(parseDate(plannedProductionEndDate) || plannedProductionEndDate);
        if (plannedProductionStartDate && plannedProductionEndDate) {
          routeProductionStreams.push({
            machine,
            startDate: parseDate(plannedProductionStartDate) || plannedProductionStartDate,
            endDate: parseDate(plannedProductionEndDate) || plannedProductionEndDate,
            quantity: machineOrderPcs,
            dailyQty: cycleDailyQty(cycle, planningCalendar),
          });
        }
        if (productionActual && productionActual.rows) routeProductionActuals.push(productionActual);
        const remainingMachineQty = itemComplete ? 0 : Math.max(machineOrderPcs - (productionActual?.actualQty ?? 0), 0);
        if (machineKeyValue && remainingMachineQty > 0) {
          machineLoad.set(machineKeyValue, (machineLoad.get(machineKeyValue) ?? 0) + 1);
          machinePlannedDays.set(machineKeyValue, (machinePlannedDays.get(machineKeyValue) ?? 0) + plannedProductionDays(maxDateValue(plannedProductionStartDate, currentPlanningProductionDate(planningCalendar)), plannedProductionEndDate, planningCalendar));
          machinePlannedQty.set(machineKeyValue, (machinePlannedQty.get(machineKeyValue) ?? 0) + remainingMachineQty);
        }
        const machineReleaseDate = itemComplete ? actualCompletionDate || plannedProductionEndDate : plannedProductionEndDate;
        if (!producedHistory && machineKeyValue && machineReleaseDate) machineNextSetupDate.set(machineKeyValue, maxDateValue(machineNextSetupDate.get(machineKeyValue) ?? "", nextMachineAvailableDate(machineReleaseDate)));
        const taskReadiness = shopFloorTaskReadiness(operationReadyCanPullForward || earlyDownstream, plannedStartDate, planningCalendar);
        if (earlyDownstream && physicalWipQty <= 0 && (["quality_approval", "trial_approval"].includes(effectiveStage)
          || (["raw_material_at_machine", "presetting", "setting"].includes(effectiveStage)
            && isBlastingMachine(assignedMachineType)))) {
          taskReadiness.ready = false;
          taskReadiness.blocker = [taskReadiness.blocker, "No recorded Setup 1 WIP is available to start production"].filter(Boolean).join("; ");
        }
        const machineUnavailableQueueBeforeSetups = machineUnavailableQueueBeforeSetupsForMachine(assignmentQueuePlacement, machine);
        const runningStatus = orderFullyDispatched && itemComplete
          ? "Complete"
          : splitRole === "produced_on_unavailable_machine"
          ? "Breakdown stopped"
          : splitRole === "remaining_moved_to_alternate_machine"
            ? "Plan shifted"
            : splitRole === "remaining_delayed_on_same_machine"
              ? "Plan delayed"
              : itemComplete
              ? "Complete"
              : machineStarted
                ? "Running"
                : settingDone
                  ? "Setup complete"
                  : "Planned";
        const detail = {
        machine,
        routeMachine,
        machineType: assignedMachineType,
        setupNo: displaySetupNo,
        routeSetupNo: setupNo,
        setupName: rowText(route, "SETUP NAME", "setupName"),
        partCode,
        description: rowText(row, "description"),
        jcNo: rowText(row, "jcNo"),
        fgPoNo: rowText(row, "fgPoNo"),
        rmPoNo: rowText(row, "rmPoNo"),
        optionNumber,
        orderPcs: machineOrderPcs,
        totalOrderPcs: setupOrderPcs,
        customerOrderPcs,
        requiredToolingCodes: requiredTools,
        toolingAllocatedQuantities: Object.fromEntries(requiredTools.map(code => [code, allocatedTooling.get(canonicalKey(code)) ?? 0])),
        toolingOccupiedQuantities: Object.fromEntries(requiredTools.map(code => [code, safeNumber(toolingAvailability.find(stock => canonicalKey(stock.assetCode) === canonicalKey(code))?.occupiedQuantity)])),
        customerOrderRemainingQty: Math.max(customerOrderPcs - safeNumber(row.finalSetupGoodPieces), 0),
        physicalWipQty,
        earlyDownstreamWipException: earlyDownstream,
        setupRemainingQty,
        cycleTime: safeNumber(rowValue(cycle ?? {}, "cycleTime", "CYCLE TIME")),
        cycleBasis: rowText(cycle ?? {}, "cycleBasis"),
        batchWeightKg: rowValue(cycle ?? {}, "batchWeightKg"),
        batchTimeMinutes: rowValue(cycle ?? {}, "batchTimeMinutes"),
        // Ideal first-piece approval time (blank = standard 45 min), for the late-approval note on the task.
        qualityApprovalMinutes: safeNumber(rowValue(cycle ?? {}, "qualityApprovalMinutes")) || null,
        loadingUnloading: safeNumber(rowValue(cycle ?? {}, "loadingUnloading", "LOADING AND UNLOADING")),
        operationWeight: safeNumber(rowValue(cycle ?? {}, "operationWeight", "OPERATION WT.", "OPERATION WEIGHT")),
        stageWeight: safeNumber(rowValue(route ?? {}, "stageWeight", "STAGE WT.", "STAGE WEIGHT")),
        rmStatus: rowText(row, "rmStatus"),
        rmLocation: rowText(row, "rmLocation"),
        rmInwardKg: safeNumber(rowValue(row, "rmInwardKg")),
        rmRejectedKg: safeNumber(rowValue(row, "rmRejectedKg")),
        rmUsableKg: safeNumber(rowValue(row, "rmUsableKg")),
        rmPlanningAction: rowText(row, "rmPlanningAction"),
        rmReplanRequired,
        rmReplanDate: rmReplanRequired ? dateLabel(plannedStartDate) : "",
        routeStatus: rowText(row, "routeStatus"),
        cycleStatus: rowText(row, "cycleStatus"),
        toolingStatus: rowText(row, "toolingStatus"),
        plannerPriority: rowText(row, "plannerPriority"),
        plannerPriorityScore: safeNumber(rowValue(row, "plannerPriorityScore")),
        priorityApprovalMode: rowText(row, "priorityApprovalMode"),
        priorityDecisionAt: rowText(row, "priorityDecisionAt"),
        priorityInterruptedJcNo: rowText(row, "priorityInterruptedJcNo"),
        priorityInterruptedSetupNo: rowText(row, "priorityInterruptedSetupNo"),
        priorityInterruptedMachine: rowText(row, "priorityInterruptedMachine"),
        priorityInterruptedFinishedQty: safeNumber(rowValue(row, "priorityInterruptedFinishedQty")),
        priorityInterruptedSetups: Array.isArray(row.priorityInterruptedSetups) ? row.priorityInterruptedSetups : [],
        priorityQueueBeforeSetups: Array.isArray(row.priorityQueueBeforeSetups) ? row.priorityQueueBeforeSetups : [],
        priorityRemark: rowText(row, "priorityRemark"),
        rawOutputQty: round(productionActual?.outputQty ?? 0),
        rawActualQty: round(productionActual?.actualQty ?? 0),
        pendingGoodQty: Math.max(machineOrderPcs - (productionActual?.actualQty ?? 0), 0),
        rawRejectQty: Math.max((productionActual?.outputQty ?? 0) - (productionActual?.actualQty ?? 0), 0),
        rawRows: productionActual?.rows ?? 0,
        runningStatus,
        plannedDate: dateLabel(plannedStartDate),
        completionDate: dateLabel(setupCompletionDate),
        setupPlannedDate: dateLabel(plannedStartDate),
        setupCompletionDate: dateLabel(setupCompletionDate),
        plannedProductionStartDate: dateLabel(plannedProductionStartDate),
        plannedProductionEndDate: dateLabel(plannedProductionEndDate),
        actualProductionStartDate: dateLabel(actualStartDate),
        actualProductionEndDate: dateLabel(actualCompletionDate),
        plannedStartDate: dateLabel(plannedStartDate),
        plannedCompletionDate: dateLabel(plannedCompletionDate),
        actualStartDate: dateLabel(actualStartDate),
        actualCompletionDate: dateLabel(actualCompletionDate),
        setupCompletedOn: dateLabel(setupCompletionDate),
        setupCompletedBy: settingDone ? shopFloorDoneBy : "",
        setupChecklistRemark: "",
        shopFloorStage: effectiveStage,
        setupChecklistSessionKey: shopFloorStatus ? rowText(shopFloorStatus, "setupChecklistSessionKey") : "",
        setupChecklistCode: shopFloorStatus ? rowText(shopFloorStatus, "setupChecklistCode") : "",
        shopFloorStageLabel: effectiveStageLabel,
        shopFloorDoneBy,
        shopFloorWorker: shopFloorStatus ? rowText(shopFloorStatus, "worker") : "",
        shopFloorToolPieces: asRecord(shopFloorStatus?.toolPieces),
        shopFloorRemark: shopFloorStatus ? rowText(shopFloorStatus, "remark") : "",
        shopFloorUpdatedAt: shopFloorStatus ? rowText(shopFloorStatus, "completedAt", "createdAt") : "",
        rawProductionWithoutWorkflow,
        plannerActionRequired: uniqueTextValues([
          rawProductionWithoutWorkflow ? "Raw production exists but machinist start task is missing" : "",
          planOverrideConflict ? planOverrideConflict.message : "",
        ]).join("; "),
        shopFloorTaskReady: taskReadiness.ready,
        shopFloorTaskBlocker: taskReadiness.blocker,
        planVsActual: setupPlanVsActual(plannedCompletionDate, setupCompletionDate),
        planOverrideReason: effectivePlanOverride ? rowText(effectivePlanOverride, "reason", "REASON") : "",
        planOverrideDecisionAt: effectivePlanOverride ? rowText(effectivePlanOverride, "createdAt") : "",
        plannerActionConflict: planOverrideConflict ? planOverrideConflict.message : "",
        plannerActionConflictChoices: planOverrideConflict ? planOverrideConflict.choices : [],
        planOverrideInterruptedSetups: override && Array.isArray(override.interruptedSetups) ? override.interruptedSetups : [],
        machineUnavailableSplitRole: splitRole,
        machineUnavailableProducedQty: splitRole ? unavailableSplitPlan?.producedQty ?? 0 : 0,
        machineUnavailableRemainingQty: splitRole ? unavailableSplitPlan?.remainingQty ?? 0 : 0,
        machineUnavailableQueueBeforeSetups,
        machineUnavailableQueuePlacementAt: assignmentQueuePlacement?.decisionAt ?? 0,
        machineUnavailableQueuePlacementTarget: Boolean(assignmentQueuePlacement && assignmentQueuePlacement.targetMachine === canonicalKey(machine)),
        plannerParallelMachineAdded: Boolean(parallelAssignmentOverride),
        plannerParallelMachineTargets: appliedParallelOverrides.map((parallelOverride) => rowText(parallelOverride, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE")),
        machineAssignment: splitRole === "produced_on_unavailable_machine" ? "Breakdown produced quantity locked on stopped machine" : splitRole === "remaining_moved_to_alternate_machine" ? "Breakdown remaining quantity replanned by system rules" : splitRole === "remaining_delayed_on_same_machine" ? "Breakdown remaining quantity delayed on same machine" : earlyDownstream ? "Planner-approved early downstream setup" : parallelAssignmentOverride ? "Planner-added parallel machine" : appliedParallelOverrides.length ? "Planner-retained parallel machine" : machine === routeMachine ? "Route family fallback" : assignedMachines.length > 1 ? "Parallel 25-day plan" : "Assigned physical machine",
        parallelMachineCount: assignedMachines.length,
        wipReadiness,
        planningAssumption: `${planningCalendar.productiveHoursPerDay} hrs/day; Universal Planning Calendar holidays and closed Fridays affect finish forecasts only; setup starts may use off dates; parallel setup WIP is pooled after each machine stream produces it; forecast WIP does not reserve a downstream physical machine unless the Planner approves early Setup 2; normally an unstarted downstream setup is assigned only after recorded WIP satisfies its pooled buffer; the early exception still requires recorded WIP before machine start and limits output to that supply; recorded WIP can feed the next setup on the same calendar date once its pooled buffer is ready; stopped-machine WIP starts downstream only when it can feed ${minimumParallelMachineWorkDays} days or complete the order; downstream setup finish cannot precede previous setup finish; RM-at-machine, started shop-floor, or production-actual machines stay locked during recalculation; the same setup keeps its previously planned physical machine unless a material load/date gain justifies moving it; compatible sequential setups and matching Job Cards prefer the preceding machine when separate capacity does not finish earlier; automatic parallel machines require at least ${minimumParallelMachineWorkDays} production days each; a planner-added compatible machine overrides only that minimum-run split rule`,
        };
        Object.defineProperty(detail, "__planningMeta", {
          enumerable: false,
          value: {
            readyDate: baseSetupDate,
            // A move only sets a not-before date; recorded upstream WIP still
            // pulls the moved setup forward in the dependency refresh.
            baseReadyDate: earlyDownstream ? readyDateForAssignment : maxDateValue(staticBaseReadyDate, moveDecisionDate),
            earlyProductionReadyDate: earlyDownstream ? earlyReadyDate : "",
            canPullForward: operationReadyCanPullForward,
            queueDeadline: dispatchDeadlineDate,
            queuePoDate: parseDate(rowText(row, "poDate")) || parseDate(rmInwardDate),
            lastPlannedMachine: [...lastPlannedMachines.get(planSetupKey) ?? []][0],
            orderPcs: machineOrderPcs,
            totalOrderPcs: setupOrderPcs,
            carriedGoodQty,
            upstreamConsumedQty,
            cycle,
            productionActual: !machineStarted && productionActual ? { ...productionActual, startDate: "" } : productionActual,
            previousSetupNo: setupStepKey(previousSetupNo, optionNumber) || previousSetupNo,
            assignmentLocked: Boolean(effectivePlanOverride || assignmentQueuePlacement || setupInterruption || appliedParallelOverrides.length || machineHasDelayUnavailableWindow(machine, machineUnavailableWindows)),
            machineUnavailableWindows: machineUnavailableWindowsFor(machineUnavailableWindows, machine),
          },
        });
        details.push(detail);
      }
      const nextRoute = routes[routeIndex + 1];
      const nextCycle = nextRoute ? cycleByKey.get(masterKey(nextRoute)) : undefined;
      const bufferArgs = {
        productionStreams: routeProductionStreams,
        orderPcs: setupOrderPcs,
        carriedGoodQty,
        previousCycle: cycle,
        nextCycle,
        nextMachineCount: 1,
        actuals: routeProductionActuals,
        planningCalendar,
      };
      const bufferReadyDate = plannedWipBufferReadyDate(bufferArgs);
      const recordedWipReady = actualWipBufferAvailable(bufferArgs);
      operationReadyDate = recordedWipReady
        ? currentPlanningProductionDate(planningCalendar)
        : maxDateValue(operationReadyDate, bufferReadyDate || maxDateValue(...routeProductionEndDates));
      operationReadyCanPullForward = recordedWipReady;
    }
  }
  for (const original of simulation?.reservedPlans ?? []) {
    if (activeSimulationResources) {
      details.push(prepareProtectedPlanningRow(original));
      continue;
    }
    const reserved = { ...original };
    Object.defineProperty(reserved, "__planningMeta", { enumerable: false, value: {
      simulationReservation: true, assignmentLocked: true,
      readyDate: parseDate(rowText(reserved, "plannedProductionStartDate")),
    } });
    details.push(reserved);
  }
  return { details, machineUnavailableWindows };
}

function machinePlanDetails(...args: Parameters<typeof initializeMachinePlanDetails>) {
  const [workOrders, , , routeGroups, , , toolingAvailability, machineRows, , , , previousAssignments, planningCalendar, simulation] = args;
  if (!simulation && planningBuildFrame?.options.transientPlanning) {
    const prepared = initializeMachinePlanDetails(...args);
    return finalizeMachinePlanDetails(prepared.details, planningCalendar, machineRows,
      prepared.machineUnavailableWindows, toolingAvailability);
  }
  if (simulation) {
    // Forecasts have no publication baseline and continually add protected plans.
    // Use the same solve without fingerprinting or caching the complete state.
    const prepared = initializeMachinePlanDetails(...args);
    return finalizeMachinePlanDetails(prepared.details, planningCalendar, machineRows, prepared.machineUnavailableWindows, toolingAvailability, false,
      new Set(workOrders.map(row => rowText(row, "jcNo"))));
  }
  // Automatic output is deliberately absent from the identity of source facts.
  // It still participates in every actual solve, including manual recovery.
  const sourceArgs: Parameters<typeof initializeMachinePlanDetails> = [...args];
  sourceArgs[11] = new Map();
  sourceArgs[15] = new Map();
  const source = initializeMachinePlanDetails(...sourceArgs);
  const relevantMachines = new Map<string, ReturnType<typeof activePhysicalMachineRows>[number]>();
  for (const workOrder of workOrders) {
    const routes = routeGroups.get([canonicalKey(workOrder.partCode), rowText(workOrder, "optionNumber")].join("|")) ?? [];
    for (const route of routes) {
      const family = machineMasterFamily(route) || rowText(route, "MACHINE USED", "machineUsed", "machine", "M/C NO", "MACHINE NO");
      for (const machine of activePhysicalMachineRows(family, rowText(route, "MACHINE TYPE", "machineType"), machineRows)) {
        relevantMachines.set(canonicalKey(machine.machine), machine);
      }
    }
  }
  const factsFingerprint = createHash("sha256").update(JSON.stringify({
    schema: "planning-facts-3",
    builder: planningBuildFrame?.options.builderVersion ?? "floor-planning-6-exact",
    calendar: planningCalendar,
    machines: [...relevantMachines.values()],
    windows: source.machineUnavailableWindows.filter(window => relevantMachines.has(canonicalKey(window.machine))),
    rows: source.details.map(row => {
      const facts = { ...row };
      for (const field of planningPresentationFields) delete facts[field];
      const meta = planningMeta(row);
      const cycle = meta.cycle;
      return { row: facts, meta: { ...meta, cycle: cycle ? {
        seconds: safeNumber(rowValue(cycle, "cycleTime", "CYCLE TIME"))
          + safeNumber(rowValue(cycle, "loadingUnloading", "LOADING AND UNLOADING")),
        effectiveAt: rowText(cycle, "cycleRevisionEffectiveAt"),
      } : undefined } };
    }),
  }, (_key, value: unknown) => {
    if (value instanceof Set) return [...value].sort();
    if (value instanceof Map) return [...value.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)));
    if (!value || typeof value !== "object" || Array.isArray(value) || value instanceof Date) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  })).digest("hex");
  const frame = planningBuildFrame;
  if (frame) frame.factsFingerprint = factsFingerprint;
  const baseline = frame?.options.publishedPlanningBaseline;
  if (!frame?.options.forceFullCalculation && baseline?.factsFingerprint === factsFingerprint) {
    if (frame) frame.retained = true;
    const presentation = new Map(source.details.map(row => [planningPresentationKey(row), row]));
    return baseline.machinePlanDetailRows.map(row => {
      const refreshed = { ...row };
      const current = presentation.get(planningPresentationKey(row));
      if (current) for (const field of planningPresentationFields) refreshed[field] = current[field];
      return refreshed;
    });
  }
  const prepared = previousAssignments.size ? initializeMachinePlanDetails(...args) : source;
  return finalizeMachinePlanDetails(prepared.details, planningCalendar, machineRows, prepared.machineUnavailableWindows, toolingAvailability);
}

const planningPresentationFields = ["setupName", "description", "fgPoNo", "rmPoNo", "rmLocation", "cycleTime", "cycleBasis", "batchWeightKg", "batchTimeMinutes", "loadingUnloading", "operationWeight", "planningAssumption"] as const;
function planningPresentationKey(row: Record<string, unknown>) {
  return [rowText(row, "jcNo"), canonicalKey(row.partCode), rowText(row, "optionNumber"), rowText(row, "setupNo")].join("|");
}

function finalizeMachinePlanDetails(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
  toolingAvailability: Array<Record<string, unknown>>,
  reuseFinalizedPlan = true,
  simulationJobs?: ReadonlySet<string>,
) {
  const finalizedDetails = reuseFinalizedPlan
    ? finalizeMachineAndSetupSchedule(details, planningCalendar, machineRows, machineUnavailableWindows)
    : calculateFinalizedMachineAndSetupSchedule(details, planningCalendar, machineRows, machineUnavailableWindows, simulationJobs);
  applyToolingTaskReadiness(finalizedDetails, toolingAvailability);
  applyMachineActiveTaskReadiness(finalizedDetails, simulationJobs);
  for (const row of finalizedDetails) {
    const meta = planningMeta(row);
    if (meta.simulationReservation) continue;
    const finish = plannedProductionFinish(rowText(row, "plannedProductionStartDate"), meta.orderPcs ?? 0, meta.cycle, meta.productionActual, planningCalendar);
    const finalDate = parseDate(rowText(row, "plannedProductionEndDate"));
    row.plannedProductionEndWorkingHours = !finalDate || shopFloorRowIsComplete(row) ? null
      : finish.date === finalDate ? finish.workingHours : planningCalendar.productiveHoursPerDay;
  }
  // Presentation clones have no consumer for protected jobs. Their machine,
  // tooling and readiness effects above still participate in the full solve.
  return applyPlannedDateTaskReadiness(finalizedDetails, planningCalendar, simulationJobs).sort((a, b) =>
    compareNumericText(rowText(a, "machine"), rowText(b, "machine")) ||
    compareNumericText(rowText(a, "partCode"), rowText(b, "partCode")) ||
    numericSort(rowText(a, "setupNo"), rowText(b, "setupNo")),
  );
}

function requiredToolingCodesFromPlan(row: Record<string, unknown>): string[] {
  return Array.isArray(row.requiredToolingCodes) ? row.requiredToolingCodes as string[] : [];
}

function toolingCapacity(row: Record<string, unknown>, code: string) {
  return Math.max(0, Math.floor(safeNumber(asRecord(row.toolingAllocatedQuantities)[code])));
}

function calculateToolingHeld(row: Record<string, unknown>) {
  return !shopFloorRowIsComplete(row) && !row.priorityStoppedByJcNo && !row.planOverrideStoppedByJcNo &&
    ["presetting", "setting", "quality_approval", "trial_pieces", "trial_approval", "operator_started"].includes(rowText(row, "shopFloorStage"));
}

function toolingReadyDate(row: Record<string, unknown>, slots: Map<string, string[]>) {
  if (shopFloorRowIsComplete(row) || (!toolingHeld(row) && safeNumber(row.pendingGoodQty) <= 0)) return "";
  return maxDateValue(...requiredToolingCodesFromPlan(row).map(code => slots.get(code)?.[0] ?? ""));
}

// The one piece each task should pick up. Running setups take theirs first, starting with
// the piece the machinist named at Setting done; every other task prefers a free piece
// made for its own item. No piece left means all are in use.
function toolingPieceByTask(rows: Array<Record<string, unknown>>, code: string, pieces: ToolingPiece[]) {
  const made = (piece: ToolingPiece, row: Record<string, unknown>) =>
    piece.itemCodes.split(",").some(item => canonicalKey(item) === canonicalKey(row.partCode));
  const named = (row: Record<string, unknown>) => ["raw_material_at_machine", "setting", "quality_approval", "trial_pieces", "trial_approval", "operator_started"]
    .includes(rowText(row, "shopFloorStage")) ? pieces.find(piece => piece.unitId === asRecord(row.shopFloorToolPieces)[code]) : undefined;
  const rank = (row: Record<string, unknown>) => !toolingHeld(row) ? 3 : named(row) ? 0 : pieces.some(piece => made(piece, row)) ? 1 : 2;
  const free = new Set(pieces);
  const chosen = new Map<Record<string, unknown>, ToolingPiece>();
  const tasks = rows.filter(row => !shopFloorRowIsComplete(row) && requiredToolingCodesFromPlan(row).includes(code));
  for (const row of tasks.sort((a, b) => rank(a) - rank(b))) {
    const piece = named(row) ?? [...free].find(item => made(item, row)) ?? [...free][0];
    if (!piece) continue;
    chosen.set(row, piece);
    if (toolingHeld(row)) free.delete(piece);
  }
  return chosen;
}

function toolingPieceLabel({ unitId, oldCode, rack }: ToolingPiece) {
  return { unitId, oldCode, rack };
}

// Only one job makes a tool ordered in-house: the one whose setting has started, else the first
// planned. Once a setting is finished with it, the tool exists and no job makes it again.
function inHouseToolMaker(rows: Array<Record<string, unknown>>, code: string, stock: Record<string, unknown>) {
  const madeInJobCard = rowText(stock, "madeInJobCard");
  const ownPieceJobs = new Set((Array.isArray(stock.ownPieceJobCards) ? stock.ownPieceJobCards : []).map(job => canonicalKey(job)));
  if (madeInJobCard) return { jobCard: madeInJobCard, made: true };
  const day = (row: Record<string, unknown>, field: string) => parseDate(rowText(row, field)) || "9999";
  const maker = rows.filter(row => !shopFloorRowIsComplete(row) && requiredToolingCodesFromPlan(row).includes(code)
      && !ownPieceJobs.has(canonicalKey(row.jcNo)) && (toolingHeld(row) || safeNumber(row.pendingGoodQty) > 0))
    .sort((a, b) => Number(toolingHeld(b)) - Number(toolingHeld(a))
      || day(a, "plannedStartDate").localeCompare(day(b, "plannedStartDate"))
      || day(a, "plannedProductionEndDate").localeCompare(day(b, "plannedProductionEndDate")))[0];
  return maker ? { jobCard: rowText(maker, "jcNo"), made: false, row: maker } : undefined;
}

function applyToolingTaskReadiness(rows: Array<Record<string, unknown>>, availability: Record<string, unknown>[]) {
  const busy = new Map<string, number>();
  for (const row of rows) if (toolingHeld(row)) {
    for (const code of requiredToolingCodesFromPlan(row)) busy.set(code, (busy.get(code) ?? 0) + 1);
  }
  for (const stock of availability) {
    const code = rowText(stock,"assetCode").toUpperCase();
    busy.set(code, Math.max(busy.get(code) ?? 0, safeNumber(stock.occupiedQuantity)));
  }
  const makerByCode = new Map(availability.filter(stock => stock.beingMade).map(stock => {
    const code = rowText(stock, "assetCode").toUpperCase();
    return [code, inHouseToolMaker(rows, code, stock)];
  }));
  const pieceByCode = new Map([...new Set(rows.flatMap(requiredToolingCodesFromPlan))].map(code => {
    const pieces = availability.find(item => canonicalKey(item.assetCode) === canonicalKey(code))?.pieces;
    // The job making the tool uses that one, never a finished piece from stock.
    const maker = makerByCode.get(code)?.jobCard;
    return [code, toolingPieceByTask(maker ? rows.filter(row => rowText(row, "jcNo") !== maker) : rows, code, Array.isArray(pieces) ? pieces : [])];
  }));
  const blockedSetups = new Set<string>();
  for (const row of [...rows].sort((a,b) => numericSort(rowText(a,"setupNo"), rowText(b,"setupNo")))) {
    if (planningMeta(row).simulationReservation) continue;
    const codes = requiredToolingCodesFromPlan(row);
    const shortages = codes.filter(code => toolingCapacity(row, code) === 0);
    const unavailable = codes.filter(code => (busy.get(code) ?? 0) - (toolingHeld(row) ? 1 : 0) >= toolingCapacity(row, code));
    const job = [row.jcNo, row.partCode, row.optionNumber].join("|");
    const blocked = !toolingHeld(row) && !shopFloorRowIsComplete(row) && safeNumber(row.pendingGoodQty) > 0 && (row.toolingPlanBlocked || shortages.length > 0 || blockedSetups.has(job));
    row.toolingAvailability = codes.map(code => {
      const stock = availability.find(item => canonicalKey(item.assetCode) === canonicalKey(code));
      const allocated = toolingCapacity(row, code), occupied = busy.get(code) ?? 0;
      if (stock?.beingMade && !(Array.isArray(stock.pieces) && stock.pieces.length)) return `${code}: being made in-house, no piece in stock yet${occupied ? " / in use on a machine" : ""}`;
      return `${code}: ${safeNumber(stock?.totalQuantity)} usable total / ${safeNumber(stock?.storeQuantity)} in Store / ${allocated} allocated / ${occupied} occupied / ${Math.max(0, allocated-occupied)} free`;
    }).join("; ");
    row.toolingItems = codes.map(assetCode => {
      const stock = availability.find(item => canonicalKey(item.assetCode) === canonicalKey(assetCode)) ?? {};
      const piece = pieceByCode.get(assetCode)?.get(row);
      const maker = makerByCode.get(assetCode);
      const all: ToolingPiece[] = Array.isArray(stock.pieces) ? stock.pieces : [];
      const beingMade = stock.beingMade && !piece;
      return { assetCode: rowText(stock, "toolCode") || assetCode, makeModel: rowText(stock, "makeModel"),
        pieces: piece ? [toolingPieceLabel(piece)] : [],
        // Old-marked tools with several pieces: the machinist can name another one at Setting done.
        ...(!toolingHeld(row) && !shopFloorRowIsComplete(row) && all.length > 1 && all.some(item => item.oldCode)
          ? { options: all.map(toolingPieceLabel) } : {}),
        // Ordered in-house: one job makes it during its setting; the others are told which job that is.
        ...(beingMade && !shopFloorRowIsComplete(row) ? { beingMade: true, makeHere: maker?.row === row,
          madeInJobCard: maker?.jobCard ?? "", made: maker?.made ?? false } : {}),
        allInUse: !beingMade && !piece && !shopFloorRowIsComplete(row) && safeNumber(stock.allocatedQuantity) > 0 };
    });
    row.toolingPlanStatus = blocked ? (shortages.length ? `Awaiting Store allocation: ${shortages.join(", ")}` : unavailable.length ? `Waiting for active tooling release: ${unavailable.join(", ")}` : "Previous setup awaiting tooling allocation")
      : unavailable.length && !shopFloorRowIsComplete(row) ? `Waiting for tooling release: ${unavailable.join(", ")}`
      : "Ready";
    row.toolingWait = "";
    if (blocked) {
      // Shown instead of "Planned": the job has no dates until the tool can be used.
      const waiting = shortages.length ? shortages : unavailable;
      row.toolingWait = `Waiting for tooling: ${waiting.map(code => {
        const stock = availability.find(item => canonicalKey(item.assetCode) === canonicalKey(code)) ?? {};
        const place = shortages.length ? rowText(stock, "whereabouts") || "no piece in this unit" : "in use on another job";
        return `${rowText(stock, "toolName") || code}, ${place}`;
      }).join("; ") || "previous setup has no tool"}`;
      blockedSetups.add(job);
      for (const field of ["plannedDate", "setupPlannedDate", "plannedStartDate", "plannedCompletionDate", "plannedProductionStartDate", "plannedProductionEndDate"]) row[field] = "";
    }
    if (blocked) row.shopFloorTaskBlocker = row.toolingWait;
    else if (!shopFloorRowIsComplete(row) && unavailable.length) {
      row.shopFloorTaskBlocker = uniqueTextValues([rowText(row, "shopFloorTaskBlocker"), rowText(row, "toolingPlanStatus")]).join("; ");
    }
  }
}

function shopFloorTaskReadiness(previousOperationReady: boolean, plannedStartDate: string, planningCalendar: PlanningCalendar) {
  const dateReady = setupPlannedDateIsDue(plannedStartDate, planningCalendar);
  return {
    ready: previousOperationReady && dateReady,
    blocker: [
      previousOperationReady ? "" : "Previous setup WIP buffer is not ready",
      dateReady ? "" : `Planned date not due until ${dateLabel(plannedStartDate)}`,
    ].filter(Boolean).join("; "),
  };
}

const machineActiveTaskBlockerPrefix = "Machine has active setup";

function applyMachineActiveTaskReadiness(rows: Array<Record<string, unknown>>, simulationJobs?: ReadonlySet<string>) {
  const byMachine = new Map<string, Array<Record<string, unknown>>>();
  for (const row of rows) {
    const machine = rowText(row, "machine");
    if (!machine) continue;
    const machineRows = byMachine.get(machine) ?? [];
    machineRows.push(row);
    byMachine.set(machine, machineRows);
  }

  for (const machineRows of byMachine.values()) {
    // Only unreturned protected groups can omit this final blocker decoration.
    // Keep cold/nested fallback lookups on their original execution path.
    if (simulationJobs?.size && machineRows.every(row =>
      planningMeta(row).simulationReservation && normalizedRowCache.has(row) &&
      !simulationJobs.has(rowText(row, "jcNo")) && ![
        row.queueBeforeSetups || row.priorityQueueBeforeSetups,
        row.interruptedSetups || row.priorityInterruptedSetups,
        row.planOverrideInterruptedSetups || row.interruptedSetups,
        row.machineUnavailableQueueBeforeSetups,
      ].some(raw => Array.isArray(raw) && raw.length))) continue;
    let activeRow: Record<string, unknown> | undefined;
    const sortedRows = [...machineRows].sort(machineQueueSort);
    for (const row of sortedRows) {
      const blockers = taskBlockersWithoutMachineActive(rowText(row, "shopFloorTaskBlocker"));
      if (activeRow && scheduleRowKey(row) !== scheduleRowKey(activeRow) && !shopFloorRowIsComplete(row)) {
        blockers.push(machineActiveTaskBlocker(activeRow));
      }
      setPlanningRowField(row, "shopFloorTaskBlocker", uniqueTextValues(blockers).join("; "));
      if (!activeRow && shopFloorRowBlocksMachine(row)) activeRow = row;
    }
  }
  return rows;
}

function shopFloorRowBlocksMachine(row: Record<string, unknown>) {
  if (shopFloorRowIsComplete(row)) return false;
  if (rowText(row, "priorityStoppedByJcNo")) return false;
  const runningStatus = rowText(row, "runningStatus").toLowerCase();
  if (runningStatus === "running" || runningStatus === "setup complete") return true;
  return setupLifecycleStageRank(rowText(row, "shopFloorStage")) >= setupLifecycleStageRank("raw_material_at_machine");
}

function calculateShopFloorRowIsComplete(row: Record<string, unknown>) {
  return rowText(row, "runningStatus").toLowerCase() === "complete"
    || rowText(row, "shopFloorStage").toLowerCase() === "item_complete";
}

function shopFloorRowIsProducedHistory(row: Record<string, unknown>) {
  return rowText(row, "machineUnavailableSplitRole") === "produced_on_unavailable_machine"
    && safeNumber(row.pendingGoodQty) <= 0;
}

function machineActiveTaskBlocker(activeRow: Record<string, unknown>) {
  return `${machineActiveTaskBlockerPrefix} ${rowText(activeRow, "partCode") || "item"} ${rowText(activeRow, "jcNo") || "job"} setup ${rowText(activeRow, "setupNo") || "-"}; mark it complete before starting the next setup`;
}

function taskBlockersWithoutMachineActive(value: string) {
  return uniqueTextValues([value]).filter((blocker) => !blocker.toLowerCase().startsWith(machineActiveTaskBlockerPrefix.toLowerCase()));
}
function applyPlannedDateTaskReadiness(rows: Array<Record<string, unknown>>, planningCalendar: PlanningCalendar, simulationJobs?: ReadonlySet<string>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    // Keep the full original sort sequence, including nonnumeric setup labels.
    // Unreturned protected rows need no presentation copy.
    if (simulationJobs && !simulationJobs.has(rowText(row, "jcNo"))) return row;
    const plannedDate = parseDate(rowText(row, "plannedStartDate", "setupPlannedDate", "plannedDate"));
    const dateReady = setupPlannedDateIsDue(plannedDate, planningCalendar);
    const blockers = taskBlockersWithoutPlannedDate(rowText(row, "shopFloorTaskBlocker"));
    if (!dateReady) blockers.push(`Planned date not due until ${dateLabel(plannedDate)}`);
    return {
      ...row,
      shopFloorTaskReady: blockers.length === 0,
      shopFloorTaskBlocker: uniqueTextValues(blockers).join("; "),
    };
  });
}

function setupPlannedDateIsDue(plannedDate: string, planningCalendar: PlanningCalendar) {
  return !plannedDate || plannedDate <= currentPlanningProductionDate(planningCalendar);
}

function uniqueTextValues(values: string[]) {
  return [...new Set(values.flatMap((value) => cleanText(value).split(";").map((part) => part.trim())).filter(Boolean))];
}

function taskBlockersWithoutPlannedDate(value: string) {
  return uniqueTextValues([value]).filter((blocker) => !blocker.toLowerCase().startsWith("planned date not due until"));
}

function calculateFinalizedMachineAndSetupSchedule(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
  simulationJobs?: ReadonlySet<string>,
) {
  const previousKernel = activePlanningKernel;
  activePlanningKernel = createIncrementalPlanningKernel();
  activePlanningKernel.simulationJobs = simulationJobs;
  try {
    return calculateIncrementalFinalizedMachineAndSetupSchedule(
      details,
      planningCalendar,
      machineRows,
      machineUnavailableWindows,
    );
  } finally {
    activePlanningKernel = previousKernel;
  }
}

function calculateIncrementalFinalizedMachineAndSetupSchedule(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
) {
  let scheduled = settleMachineAndSetupSchedule(details, planningCalendar, machineRows, machineUnavailableWindows);
  // What-if runs keep the published machines; only a real plan moves jobs.
  const simulation = Boolean(activePlanningKernel?.simulationJobs);
  let continued = false;
  if (!simulation) moveOlderPosToEarlierMachines(scheduled, planningCalendar, machineRows, machineUnavailableWindows);
  // Compare complete schedules: a machine preference must not bypass WIP,
  // tooling, reviewed placements, or a useful earlier parallel finish.
  const candidates = scheduled
    .map((_, index) => index)
    .sort(
      (a, b) =>
        safeNumber(scheduled[b]?.plannerPriorityScore) - safeNumber(scheduled[a]?.plannerPriorityScore) ||
        numericSort(rowText(scheduled[a]!, "setupNo"), rowText(scheduled[b]!, "setupNo")),
    );
  for (const index of candidates) {
    const row = scheduled[index]!;
    if (!isAutomaticUnstartedPlan(row) || safeNumber(row.parallelMachineCount) !== 1 || row.toolingPlanBlocked)
      continue;
    const compatible = activePhysicalMachineRows(
      rowText(row, "routeMachine"),
      rowText(row, "machineType"),
      machineRows,
    );
    const predecessors: Array<{ previous: Record<string, unknown>; previousIndex: number }> = [];
    for (const [previousIndex, previous] of scheduled.entries()) {
      if (previous === row || safeNumber(previous.parallelMachineCount) !== 1 || previous.toolingPlanBlocked) continue;
      if (
        canonicalKey(previous.partCode) !== canonicalKey(row.partCode) ||
        rowText(previous, "optionNumber") !== rowText(row, "optionNumber")
      )
        continue;
      if (!compatible.some((machine) => canonicalKey(machine.machine) === canonicalKey(previous.machine))) continue;
      if (rowText(previous, "jcNo") === rowText(row, "jcNo")) {
        if (rowText(previous, "setupNo") === planningMeta(row).previousSetupNo)
          predecessors.push({ previous, previousIndex });
        continue;
      }
      if (priorityQueueState(previous) === "idle" && !shopFloorRowIsComplete(previous)) continue;
      if (
        rowText(previous, "setupNo") === rowText(row, "setupNo") ||
        (rowText(previous, "setupNo") === planningMeta(row).previousSetupNo &&
          requiredToolingCodesFromPlan(previous).some((code) =>
            requiredToolingCodesFromPlan(row).some((nextCode) => canonicalKey(nextCode) === canonicalKey(code)),
          ))
      )
        predecessors.push({ previous, previousIndex });
    }
    predecessors.sort(
      (a, b) =>
        Number(rowText(b.previous, "jcNo") === rowText(row, "jcNo")) -
          Number(rowText(a.previous, "jcNo") === rowText(row, "jcNo")) ||
        parseDate(rowText(b.previous, "plannedProductionEndDate")).localeCompare(
          parseDate(rowText(a.previous, "plannedProductionEndDate")),
        ),
    );
    let discardedTrial: Array<Record<string, unknown>> | undefined;
    for (const { previous, previousIndex } of predecessors) {
      if (discardedTrial) releaseProtectedPlanningRows(discardedTrial);
      discardedTrial = undefined;
      const previousEnd = parseDate(rowText(previous, "plannedProductionEndDate"));
      const currentEnd = parseDate(rowText(row, "plannedProductionEndDate"));
      if (!previousEnd || !currentEnd) continue;
      // A later actual setup has already replaced the settings on this machine.
      if (
        scheduled.some(
          (other) =>
            other !== previous &&
            canonicalKey(other.machine) === canonicalKey(previous.machine) &&
            (priorityQueueState(other) !== "idle" || shopFloorRowIsComplete(other)) &&
            parseDate(rowText(other, "plannedProductionEndDate")) > previousEnd,
        )
      )
        continue;
      const trial = scheduled.map(forkPlanningRow);
      discardedTrial = trial;
      const proposed = trial[index]!;
      const anchor = trial[previousIndex]!;
      setPlanningRowField(proposed, "machine", previous.machine);
      setPlanningRowField(proposed, "machineAssignment", "Same-part machine continuity");
      setPlanningRowField(proposed, "machineContinuityFromMachine", row.machine);
      setPlanningRowField(
        proposed,
        "machineContinuityReason",
        `Follow ${rowText(previous, "jcNo")} setup ${rowText(previous, "setupNo")} on ${rowText(previous, "machine")} to retain compatible settings`,
      );
      // A prior idle-gap proposal must not force this new placement back.
      for (const field of [
        "familyIdleGapFromMachine",
        "familyIdleGapTargetStart",
        "familyIdleGapTargetEnd",
        "familyIdleGapOriginalEnd",
        "familyIdleGapReason",
      ])
        setPlanningRowField(proposed, field, "");
      setPlanningMetaField(proposed, "continuityAfter", scheduleRowKey(anchor));
      setPlanningMetaField(proposed, "continuityProtected", true);
      setPlanningMetaField(anchor, "continuityProtected", true);
      setPlanningMetaField(
        proposed,
        "machineUnavailableWindows",
        machineUnavailableWindowsFor(machineUnavailableWindows, rowText(proposed, "machine")),
      );
      // Filling idle gaps again in every trial doubles the build time: a real
      // plan fills them once, after the last trial.
      if (simulation) settleMachineAndSetupSchedule(trial, planningCalendar, machineRows, machineUnavailableWindows);
      else settleMachineQueueDates(trial, planningCalendar, machineRows);
      const proposedStart = parseDate(rowText(proposed, "plannedProductionStartDate"));
      const proposedEnd = parseDate(rowText(proposed, "plannedProductionEndDate"));
      const anchorEnd = parseDate(rowText(anchor, "plannedProductionEndDate"));
      if (
        !proposedStart ||
        !proposedEnd ||
        proposed.toolingPlanBlocked ||
        proposedEnd > currentEnd ||
        proposedStart < anchorEnd ||
        (proposedStart === anchorEnd && !shopFloorRowIsComplete(anchor)) ||
        firstOverlappingMachineUnavailableWindow(
          planningMeta(proposed).machineUnavailableWindows ?? [],
          proposedStart,
          proposedEnd,
        )
      )
        continue;
      // Staying on the machine only retains settings if unrelated work does
      // not run between the preceding setup and this one.
      if (
        trial.some(
          (other) =>
            other !== anchor &&
            other !== proposed &&
            other.machine === proposed.machine &&
            (canonicalKey(other.partCode) !== canonicalKey(proposed.partCode) ||
              other.optionNumber !== proposed.optionNumber) &&
            parseDate(rowText(other, "plannedProductionEndDate")) > anchorEnd &&
            parseDate(rowText(other, "plannedProductionStartDate")) < proposedStart,
        )
      )
        continue;
      const delaysProtectedWork = scheduled.some((original, position) => {
        const protectedWork =
          planningMeta(original).assignmentLocked ||
          planningMeta(original).continuityProtected ||
          priorityQueueState(original) !== "idle" ||
          safeNumber(original.plannerPriorityScore) > safeNumber(row.plannerPriorityScore);
        return (
          protectedWork &&
          (trial[position]!.machine !== original.machine ||
            parseDate(rowText(trial[position]!, "plannedProductionEndDate")) >
              parseDate(rowText(original, "plannedProductionEndDate")))
        );
      });
      if (delaysProtectedWork) continue;
      releaseProtectedPlanningRows(scheduled);
      scheduled = trial;
      continued = true;
      discardedTrial = undefined;
      break;
    }
    if (discardedTrial) releaseProtectedPlanningRows(discardedTrial);
  }
  return continued && !simulation
    ? settleMachineAndSetupSchedule(scheduled, planningCalendar, machineRows, machineUnavailableWindows)
    : scheduled;
}

function settleMachineAndSetupSchedule(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
) {
  const settle = () => settleMachineQueueDates(details, planningCalendar, machineRows);
  // A plan that never settles cannot show whether a move helps.
  if (!settle()) return details;
  // A re-settled trial can carry moves that no longer finish earlier.
  if (revertInvalidFamilyIdleGapMoves(details, machineUnavailableWindows) && !settle()) return details;
  // Each pass tries one move on the settled plan and keeps it only when the
  // moved setup finishes earlier and no other setup finishes later. A rejected
  // machine is never retried for that setup, so the passes run out.
  let lastBalancedMachine = "";
  const maximumGapBalancePasses = Math.max(50, details.length);
  for (let pass = 0; pass < maximumGapBalancePasses; pass += 1) {
    const plannedEnds = details.map(plannedFinishDate);
    const move = balanceMachineFamilyIdleGaps(details, planningCalendar, machineRows, lastBalancedMachine, machineUnavailableWindows);
    if (!move) break;
    lastBalancedMachine = move.machine;
    const delaysOtherWork = () =>
      details.some((row, index) => {
        const before = plannedEnds[index];
        if (row === move.row || !before) return false;
        const end = plannedFinishDate(row);
        return !end || end > before;
      });
    if (settle() && familyIdleGapMoveFinishesEarlier(move.row, machineUnavailableWindows) && !delaysOtherWork()) continue;
    undoFamilyIdleGapMove(move.row, machineUnavailableWindows);
    if (!settle()) break;
  }
  return details;
}

// Work that could start but has not, so the planner may still reorder it.
function isWaitingWork(row: Record<string, unknown>) {
  return isAutomaticUnstartedPlan(row) && safeNumber(row.pendingGoodQty) > 0
    && (!planningMeta(row).previousSetupNo || wipReadyDownstreamSetup(row));
}

// The one "who goes first" order for waiting work, on one machine and across
// compatible ones: priority (latest decision first), then half-processed
// material, then the older customer PO.
function compareWaitingWork(a: Record<string, unknown>, b: Record<string, unknown>) {
  const score = safeNumber(a.plannerPriorityScore);
  return safeNumber(b.plannerPriorityScore) - score ||
    (score > 0 ? (Date.parse(rowText(b, "priorityDecisionAt")) || 0) - (Date.parse(rowText(a, "priorityDecisionAt")) || 0) : 0) ||
    compareSetupThenPo(a, b);
}

function compareSetupThenPo(a: Record<string, unknown>, b: Record<string, unknown>) {
  return Number(wipReadyDownstreamSetup(b)) - Number(wipReadyDownstreamSetup(a)) ||
    (planningMeta(a).queuePoDate ?? "").localeCompare(planningMeta(b).queuePoDate ?? "");
}

const familyIdleGapFields = ["familyIdleGapFromMachine", "familyIdleGapTargetStart", "familyIdleGapTargetEnd", "familyIdleGapOriginalEnd", "familyIdleGapReason"] as const;

// Waiting work takes the place of work behind it in that order which would start
// sooner on a compatible machine. Kept only when it starts earlier and nothing
// but work behind it finishes later.
function moveOlderPosToEarlierMachines(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
) {
  const startDate = (row: Record<string, unknown>) => parseDate(rowText(row, "plannedStartDate"));
  const setupKeys = setupMachineKeys(details);
  const waiting = details
    .filter((row) => isWaitingWork(row) && !planningMeta(row).continuityProtected && !row.toolingPlanBlocked && safeNumber(row.parallelMachineCount) === 1)
    .sort((a, b) => compareWaitingWork(a, b) || startDate(a).localeCompare(startDate(b)) || compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")));
  for (const row of waiting) {
    const lastMachine = canonicalKey(planningMeta(row).lastPlannedMachine);
    const fromMachine = rowText(row, "machine");
    const homeMachine = rowText(row, "familyIdleGapFromMachine") || fromMachine;
    const start = startDate(row);
    // An idle-gap date holds the job behind the gap, so it may also move up on its own machine.
    const ready = maxDateValue(planningMeta(row).readyDate ?? "", rowText(row, "toolingNextAvailableDate"));
    const compatible = new Set(activePhysicalMachineRows(rowText(row, "routeMachine", "machine"), rowText(row, "machineType"), machineRows)
      .map((machine) => canonicalKey(machine.machine)));
    // Two jobs of the same Urgent or High level never displace each other across machines.
    const behind = (other: Record<string, unknown>) => other !== row && isWaitingWork(other) && compareWaitingWork(row, other) < 0
      && !(safeNumber(row.plannerPriorityScore) > 0 && safeNumber(row.plannerPriorityScore) === safeNumber(other.plannerPriorityScore));
    const machines = [...new Set(details
      .filter((other) => startDate(other) < start && startDate(other) >= ready && behind(other)
        && (rowText(other, "machine") !== fromMachine || homeMachine !== fromMachine) && compatible.has(canonicalKey(other.machine)))
      .sort((a, b) => startDate(a).localeCompare(startDate(b)))
      .map((other) => rowText(other, "machine")))]
      .filter((machine) => machine === fromMachine || !setupAlreadyOnMachine(setupKeys, row, machine))
      // Keep last plan's machine while it still helps.
      .sort((a, b) => Number(canonicalKey(b) === lastMachine) - Number(canonicalKey(a) === lastMachine));
    const before = { machineAssignment: row.machineAssignment, ...Object.fromEntries(familyIdleGapFields.map((field) => [field, row[field] ?? ""])) };
    const place = (machine: string, fields: Record<string, unknown>) => {
      setPlanningRowField(row, "machine", machine);
      for (const [field, value] of Object.entries(fields)) setPlanningRowField(row, field, value);
      setPlanningMetaField(row, "machineUnavailableWindows", machineUnavailableWindowsFor(machineUnavailableWindows, machine));
      return settleMachineQueueDates(details, planningCalendar, machineRows);
    };
    for (const machine of machines) {
      const ends = details.map(plannedFinishDate);
      if (place(machine, { machineAssignment: "Older PO first", ...Object.fromEntries(familyIdleGapFields.map((field) => [field, ""])) })
        && startDate(row) < start && !details.some((other, index) => plannedFinishDate(other) > ends[index]! && !behind(other))) {
        setPlanningRowField(row, "planningHomeMachine", homeMachine);
        break;
      }
      if (!place(fromMachine, before)) return;
    }
  }
}

function plannedFinishDate(row: Record<string, unknown>) {
  return parseDate(rowText(row, "plannedProductionEndDate", "setupPlannedDate", "plannedDate"));
}

// Dependency ready dates and machine queues feed each other: repeat until a
// refresh changes nothing the queues read. False when it never settles.
function settleMachineQueueDates(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineRows: Array<Record<string, unknown>>,
) {
  let settled = "";
  for (let pass = 0; pass < 50; pass += 1) {
    refreshSetupDependencyReadyDates(details, planningCalendar);
    const signature = planningScheduleSignature(details);
    if (signature === settled) return true;
    rescheduleMachineQueues(details, planningCalendar, machineRows);
    settled = planningScheduleSignature(details);
  }
  return false;
}

function calculateBalanceMachineFamilyIdleGaps(
  details: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  masterRows: Array<Record<string, unknown>>,
  afterMachine: string,
  machineUnavailableWindows: MachineUnavailableWindow[],
) {
  // A finished setup no longer holds a queue place.
  const placementTargets = details.filter((row) => machineUnavailableHasQueuePlacement(row) && !shopFloorRowIsComplete(row));
  const byMachine = new Map<string, Array<Record<string, unknown>>>();
  for (const master of masterRows) {
    const machine = rowText(master, "machine", "machineNo", "MACHINE NO", "M/C NO", "MACHINE NO.");
    if (machine) byMachine.set(machine, []);
  }
  for (const row of details) {
    const machine = rowText(row, "machine");
    if (!machine || shopFloorRowIsProducedHistory(row)) continue;
    const rows = byMachine.get(machine) ?? [];
    rows.push(row);
    byMachine.set(machine, rows);
  }

  const machineOrderKey = JSON.stringify([...byMachine.keys()]);
  let machineOrder = activePlanningKernel?.gapMachineOrders.get(machineOrderKey);
  if (!machineOrder) {
    machineOrder = [...byMachine.keys()].sort(compareNumericText);
    activePlanningKernel?.gapMachineOrders.set(machineOrderKey, machineOrder);
  }
  const sortedMachines = machineOrder.map((machine) => [machine, byMachine.get(machine)!] as const);
  const afterIndex = sortedMachines.findIndex(([machine]) => canonicalKey(machine) === canonicalKey(afterMachine));
  const machines =
    afterIndex < 0
      ? sortedMachines
      : [...sortedMachines.slice(afterIndex + 1), ...sortedMachines.slice(0, afterIndex + 1)];
  const tailMoves: Array<{ row: Record<string, unknown>; machine: string; start: string; end: string }> = [];
  const movableRows = details.filter((row) => isMovablePlannedRow(row) && !row.toolingPlanBlocked);
  const setupKeys = setupMachineKeys(details);
  const compatibleMachineKeys = activePlanningKernel?.compatibleMachines ?? new Map<string, Set<string>>();
  const compatibleKeys = (row: Record<string, unknown>) => {
    const family = rowText(row, "routeMachine", "machine");
    const type = rowText(row, "machineType");
    const key = JSON.stringify([family, type]);
    let compatible = compatibleMachineKeys.get(key);
    if (!compatible) {
      compatible = new Set(
        activePhysicalMachineRows(family, type, masterRows).map((candidate) => canonicalKey(candidate.machine)),
      );
      compatibleMachineKeys.set(key, compatible);
    }
    return compatible;
  };
  const compatibleWith = (row: Record<string, unknown>, machine: string) =>
    compatibleKeys(row).has(canonicalKey(machine));
  const candidateRowsByMachine = new Map<string, Array<Record<string, unknown>>>();
  for (const row of movableRows) {
    const currentMachine = canonicalKey(rowText(row, "machine"));
    const rejected = new Set(
      rowText(row, "familyIdleGapRejectedMachines").split(",").map(canonicalKey).filter(Boolean),
    );
    for (const machine of compatibleKeys(row)) {
      if (machine === currentMachine || rejected.has(machine)) continue;
      const candidates = candidateRowsByMachine.get(machine) ?? [];
      candidates.push(row);
      candidateRowsByMachine.set(machine, candidates);
    }
  }
  const placementsByMachine = new Map<string, typeof details>();
  for (const row of placementTargets) {
    const key = canonicalKey(rowText(row, "machine"));
    const rows = placementsByMachine.get(key) ?? [];
    rows.push(row);
    placementsByMachine.set(key, rows);
  }
  for (const [machine, machineRows] of machines) {
    const candidateRows = candidateRowsByMachine.get(canonicalKey(machine)) ?? [];
    if (!candidateRows.length) continue;
    const machinePlacements = placementsByMachine.get(canonicalKey(machine)) ?? [];
    const key = JSON.stringify([
      machine,
      machineRows.map((row) => [planningRowVersion(row), row.toolingNextAvailableDate]),
      candidateRows.map((row) => [
        planningRowVersion(row),
        row.toolingNextAvailableDate,
        row.familyIdleGapRejectedMachines,
      ]),
      machinePlacements.map(planningRowVersion),
    ]);
    let proposal = activePlanningKernel?.gapProposals.get(key);
    if (proposal === undefined) {
      proposal = calculateMachineFamilyGapProposal(
        machine,
        machineRows,
        candidateRows,
        machinePlacements,
        planningCalendar,
        machineUnavailableWindows,
        compatibleWith,
        setupKeys,
      );
      activePlanningKernel?.gapProposals.set(key, proposal);
    }
    if (proposal) {
      const row = candidateRows[proposal.rowIndex]!;
      if (proposal.tail) tailMoves.push({ row, machine, start: proposal.start, end: proposal.end });
      else {
        moveToFamilyIdleGap(row, machine, proposal.start, proposal.end, machineUnavailableWindows);
        return { row, machine };
      }
    }
  }
  const earliestTailMove = tailMoves.sort(
    (a, b) =>
      compareWaitingWork(a.row, b.row) ||
      a.start.localeCompare(b.start) ||
      queueReadyDate(a.row).localeCompare(queueReadyDate(b.row)) ||
      compareNumericText(rowText(a.row, "jcNo"), rowText(b.row, "jcNo")),
  )[0];
  if (earliestTailMove) {
    const { row, machine, start, end } = earliestTailMove;
    moveToFamilyIdleGap(row, machine, start, end, machineUnavailableWindows);
    return { row, machine };
  }
  return undefined;
}

type FamilyGapProposal = { rowIndex: number; start: string; end: string; tail: boolean };
function calculateMachineFamilyGapProposal(
  machine: string,
  machineRows: Array<Record<string, unknown>>,
  candidateRows: Array<Record<string, unknown>>,
  placementTargets: Array<Record<string, unknown>>,
  planningCalendar: PlanningCalendar,
  machineUnavailableWindows: MachineUnavailableWindow[],
  compatibleWith: FamilyIdleGapContext["compatibleWith"],
  setupKeys: ReadonlySet<string>,
): FamilyGapProposal | null {
  const targetWindows = machineUnavailableWindowsFor(machineUnavailableWindows, machine);
  const canUseGap = (row: Record<string, unknown>, start: string) => {
    if (!targetWindows.length) return true;
    const duration = plannedProductionDays(
      parseDate(rowText(row, "plannedProductionStartDate")),
      parseDate(rowText(row, "plannedProductionEndDate")),
      planningCalendar,
    );
    const end = maxDateValue(
      addDays(start, Math.max(0, duration - 1), planningCalendar),
      planningMeta(row).minimumProductionEndDate ?? "",
    );
    return !firstOverlappingMachineUnavailableWindow(targetWindows, start, end);
  };
  // Gaps are where the machine is really idle, so walk it in planned run order.
  const sorted = machineRows
    .filter((row) => parseDate(rowText(row, "setupPlannedDate", "plannedDate")))
    .sort(
      (a, b) =>
        parseDate(rowText(a, "setupPlannedDate", "plannedDate")).localeCompare(parseDate(rowText(b, "setupPlannedDate", "plannedDate"))) ||
        plannedFinishDate(a).localeCompare(plannedFinishDate(b)) ||
        compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")),
    );
  const first = sorted[0];
  if (first) {
    const firstStart = parseDate(rowText(first, "setupPlannedDate", "plannedDate"));
    const leadingGapEnd = firstStart ? addDays(firstStart, -1, planningCalendar) : "";
    const leadingCandidate = leadingFamilyIdleGapCandidate(
      placementTargets,
      {
        targetMachine: machine,
        compatibleWith,
        setupKeys,
        targetMachineType: rowText(first, "machineType"),
        gapEnd: leadingGapEnd,
        excludedKeys: new Set([scheduleRowKey(first)]),
        planningCalendar,
      },
      candidateRows.filter((row) =>
        canUseGap(row, maxDateValue(queueReadyDate(row), currentPlanningProductionDate(planningCalendar))),
      ),
    );
    if (leadingCandidate) {
      const gapStart = maxDateValue(queueReadyDate(leadingCandidate), currentPlanningProductionDate(planningCalendar));
      return { rowIndex: candidateRows.indexOf(leadingCandidate), start: gapStart, end: leadingGapEnd, tail: false };
    }
  }
  let busyUntil = "";
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const current = sorted[index]!;
    const next = sorted[index + 1]!;
    busyUntil = maxDateValue(busyUntil, plannedFinishDate(current));
    const gapStart = maxDateValue(currentPlanningProductionDate(planningCalendar), nextMachineAvailableDate(busyUntil));
    const nextStart = parseDate(rowText(next, "setupPlannedDate", "plannedDate"));
    const gapEnd = nextStart ? addDays(nextStart, -1, planningCalendar) : "";
    if (!gapStart || !gapEnd || gapEnd < gapStart) continue;
    const gapDays = plannedProductionDays(gapStart, gapEnd, planningCalendar);
    if (gapDays <= 0) continue;

    const candidate = familyIdleGapCandidate(
      placementTargets,
      {
        targetMachine: machine,
        compatibleWith,
        setupKeys,
        targetMachineType: rowText(current, "machineType"),
        gapStart,
        gapDays,
        excludedKeys: new Set([scheduleRowKey(current), scheduleRowKey(next)]),
        planningCalendar,
      },
      candidateRows.filter((row) => canUseGap(row, gapStart)),
    );
    if (!candidate) continue;

    return { rowIndex: candidateRows.indexOf(candidate), start: gapStart, end: gapEnd, tail: false };
  }
  // The last reservation (or an empty queue) has no next row to delimit a gap.
  // Bound each proposed move by its old start, then let the normal scheduler
  // validate WIP, shared tools and unavailable windows before retaining it.
  const tailStart = maxDateValue(
    currentPlanningProductionDate(planningCalendar),
    ...sorted.map((row) => nextMachineAvailableDate(parseDate(rowText(row, "plannedProductionEndDate")))),
  );
  const tailCandidate = candidateRows
    .filter((row) => {
      const gapStart = maxDateValue(tailStart, queueReadyDate(row));
      const gapEnd = addDays(parseDate(rowText(row, "plannedProductionStartDate")), -1, planningCalendar);
      return (
        gapEnd >= gapStart &&
        isFamilyIdleGapCandidate(row, {
          targetMachine: machine,
          compatibleWith,
          setupKeys,
          targetMachineType: "",
          gapStart,
          // Nothing follows on the target, so the setup need not fit before its old start.
          gapDays: Number.POSITIVE_INFINITY,
          excludedKeys: new Set(),
          planningCalendar,
        }) &&
        canUseGap(row, gapStart) &&
        !setupAlreadyOnMachine(setupKeys, row, machine) &&
        !machineUnavailablePlacementRejectsGapCandidate(placementTargets, row, machine, gapStart)
      );
    })
    .sort(
      (a, b) =>
        compareWaitingWork(a, b) ||
        queueReadyDate(a).localeCompare(queueReadyDate(b)) ||
        compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")),
    )[0];
  if (tailCandidate) {
    return {
      rowIndex: candidateRows.indexOf(tailCandidate),
      tail: true,
      start: maxDateValue(tailStart, queueReadyDate(tailCandidate)),
      end: addDays(parseDate(rowText(tailCandidate, "plannedProductionStartDate")), -1, planningCalendar),
    };
  }
  return null;
}

function moveToFamilyIdleGap(row: Record<string, unknown>, machine: string, start: string, end: string, windows: MachineUnavailableWindow[]) {
  const fromMachine = rowText(row, "machine");
  setPlanningRowField(row, "familyIdleGapOriginalEnd", parseDate(rowText(row, "plannedProductionEndDate")));
  setPlanningRowField(row, "machine", machine);
  setPlanningMetaField(row, "machineUnavailableWindows", machineUnavailableWindowsFor(windows, machine));
  setPlanningRowField(row, "machineAssignment", "Family idle gap balance");
  setPlanningRowField(row, "familyIdleGapFromMachine", fromMachine);
  setPlanningRowField(row, "familyIdleGapTargetStart", start);
  setPlanningRowField(row, "familyIdleGapTargetEnd", end);
  setPlanningRowField(row, "familyIdleGapReason", `Moved from ${fromMachine} to fill ${machine} idle gap from ${dateLabel(start)} to ${dateLabel(end)}`);
}

type FamilyIdleGapContext = {
  targetMachine: string;
  compatibleWith: (row: Record<string, unknown>, machine: string) => boolean;
  setupKeys: ReadonlySet<string>;
  targetMachineType: string;
  excludedKeys: Set<string>;
  planningCalendar: PlanningCalendar;
};

function familyIdleGapCandidate(
  details: Array<Record<string, unknown>>,
  gap: FamilyIdleGapContext & { gapStart: string; gapDays: number },
  candidates: Array<Record<string, unknown>>,
) {
  return candidates
    .filter((row) => isFamilyIdleGapCandidate(row, gap))
    .filter((row) => !setupAlreadyOnMachine(gap.setupKeys, row, gap.targetMachine))
    .filter((row) => !machineUnavailablePlacementRejectsGapCandidate(details, row, gap.targetMachine, gap.gapStart))
    .sort((a, b) =>
      compareWaitingWork(a, b) ||
      queueReadyDate(a).localeCompare(queueReadyDate(b)) ||
      parseDate(rowText(a, "setupPlannedDate", "plannedDate")).localeCompare(parseDate(rowText(b, "setupPlannedDate", "plannedDate"))) ||
      compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")),
    )[0];
}

function leadingFamilyIdleGapCandidate(
  details: Array<Record<string, unknown>>,
  gap: FamilyIdleGapContext & { gapEnd: string },
  candidates: Array<Record<string, unknown>>,
) {
  if (!gap.gapEnd) return undefined;
  return candidates
    .filter((row) => isLeadingFamilyIdleGapCandidate(row, gap))
    .filter((row) => !setupAlreadyOnMachine(gap.setupKeys, row, gap.targetMachine))
    .filter((row) => !machineUnavailablePlacementRejectsGapCandidate(details, row, gap.targetMachine, ""))
    .sort((a, b) =>
      compareWaitingWork(a, b) ||
      queueReadyDate(a).localeCompare(queueReadyDate(b)) ||
      parseDate(rowText(a, "setupPlannedDate", "plannedDate")).localeCompare(parseDate(rowText(b, "setupPlannedDate", "plannedDate"))) ||
      compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")),
    )[0];
}

// A reviewed placement only stops work jumping ahead of the placed setup. Work
// starting (`start`) after the placed setup finishes is free; no start means
// the front of the queue.
function machineUnavailablePlacementRejectsGapCandidate(
  placementTargets: Array<Record<string, unknown>>,
  candidate: Record<string, unknown>,
  targetMachine: string,
  start: string,
) {
  const targetMachineKey = canonicalKey(targetMachine);
  if (!targetMachineKey || !placementTargets.length) return false;
  const candidateOnTarget = { ...candidate, machine: targetMachine };
  return placementTargets.some((row) => {
    if (canonicalKey(rowText(row, "machine")) !== targetMachineKey) return false;
    const placedEnd = plannedFinishDate(row);
    if (start && placedEnd && placedEnd < start) return false;
    return machineUnavailablePlacesRowBefore(row, candidateOnTarget);
  });
}
function isLeadingFamilyIdleGapCandidate(row: Record<string, unknown>, gap: FamilyIdleGapContext & { gapEnd: string }) {
  if (gap.excludedKeys.has(scheduleRowKey(row))) return false;
  if (familyIdleGapRejectedForMachine(row, gap.targetMachine)) return false;
  if (row.toolingPlanBlocked) return false;
  if (!isMovablePlannedRow(row)) return false;
  const currentMachine = rowText(row, "machine");
  if (!currentMachine || currentMachine === gap.targetMachine) return false;
  if (!gap.compatibleWith(row, gap.targetMachine)) return false;
  if (!machineTypeCompatible(rowText(row, "machineType"), gap.targetMachineType)) return false;
  const currentStart = parseDate(rowText(row, "setupPlannedDate", "plannedDate"));
  const readyDate = maxDateValue(queueReadyDate(row), currentPlanningProductionDate(gap.planningCalendar));
  if (!currentStart || !readyDate || currentStart <= readyDate || readyDate > gap.gapEnd) return false;
  const durationDays = plannedProductionDays(
    parseDate(rowText(row, "setupPlannedDate", "plannedDate")),
    parseDate(rowText(row, "plannedProductionEndDate", "setupPlannedDate", "plannedDate")),
    gap.planningCalendar,
  );
  const gapDays = plannedProductionDays(readyDate, gap.gapEnd, gap.planningCalendar);
  return durationDays > 0 && gapDays > 0 && durationDays <= gapDays;
}

function isFamilyIdleGapCandidate(row: Record<string, unknown>, gap: FamilyIdleGapContext & { gapStart: string; gapDays: number }) {
  if (gap.excludedKeys.has(scheduleRowKey(row))) return false;
  if (familyIdleGapRejectedForMachine(row, gap.targetMachine)) return false;
  if (row.toolingPlanBlocked) return false;
  if (!isMovablePlannedRow(row)) return false;
  const currentMachine = rowText(row, "machine");
  if (!currentMachine || currentMachine === gap.targetMachine) return false;
  if (!gap.compatibleWith(row, gap.targetMachine)) return false;
  if (!machineTypeCompatible(rowText(row, "machineType"), gap.targetMachineType)) return false;
  const currentStart = parseDate(rowText(row, "setupPlannedDate", "plannedDate"));
  if (!currentStart || currentStart <= gap.gapStart) return false;
  const readyDate = maxDateValue(queueReadyDate(row), currentPlanningProductionDate(gap.planningCalendar));
  if (!readyDate || readyDate > gap.gapStart) return false;
  const durationDays = plannedProductionDays(
    parseDate(rowText(row, "setupPlannedDate", "plannedDate")),
    parseDate(rowText(row, "plannedProductionEndDate", "setupPlannedDate", "plannedDate")),
    gap.planningCalendar,
  );
  return durationDays > 0 && durationDays <= gap.gapDays;
}

function calculateIsMovablePlannedRow(row: Record<string, unknown>) {
  if (planningMeta(row).continuityProtected) return false;
  if (rowText(row, "machineAssignment") === "Family idle gap balance") return false;
  return isAutomaticUnstartedPlan(row);
}

function calculateIsAutomaticUnstartedPlan(row: Record<string, unknown>) {
  if (planningMeta(row).assignmentLocked || priorityQueueBeforeSetups(row).length || priorityInterruptedSetups(row).length) return false;
  if (priorityQueueState(row) !== "idle") return false;
  if (actualProductionStartDate(planningMeta(row))) return false;
  return rowText(row, "runningStatus").toLowerCase() === "planned";
}

function calculateRevertInvalidFamilyIdleGapMoves(
  details: Array<Record<string, unknown>>,
  machineUnavailableWindows: MachineUnavailableWindow[],
) {
  let reverted = false;
  for (const row of details) {
    if (rowText(row, "machineAssignment") !== "Family idle gap balance") continue;
    if (familyIdleGapMoveFinishesEarlier(row, machineUnavailableWindows)) continue;
    reverted = undoFamilyIdleGapMove(row, machineUnavailableWindows) || reverted;
  }
  return reverted;
}

function familyIdleGapMoveFinishesEarlier(row: Record<string, unknown>, machineUnavailableWindows: MachineUnavailableWindow[]) {
  const start = parseDate(rowText(row, "plannedProductionStartDate", "setupPlannedDate", "plannedDate"));
  const end = plannedFinishDate(row);
  const originalEnd = parseDate(rowText(row, "familyIdleGapOriginalEnd"));
  return Boolean(start && end && (!originalEnd || end < originalEnd) && !row.toolingPlanBlocked &&
    !firstOverlappingMachineUnavailableWindow(machineUnavailableWindowsFor(machineUnavailableWindows, rowText(row, "machine")), start, end));
}

function undoFamilyIdleGapMove(row: Record<string, unknown>, machineUnavailableWindows: MachineUnavailableWindow[]) {
  const fromMachine = rowText(row, "familyIdleGapFromMachine");
  if (!fromMachine) return false;
  const targetMachine = rowText(row, "machine");
  setPlanningRowField(row, "machine", fromMachine);
  setPlanningMetaField(row, "machineUnavailableWindows", machineUnavailableWindowsFor(machineUnavailableWindows, fromMachine));
  setPlanningRowField(row, "machineAssignment", "Assigned physical machine");
  const rejectedMachines = new Set(rowText(row, "familyIdleGapRejectedMachines").split(",").map((value) => canonicalKey(value)).filter(Boolean));
  rejectedMachines.add(canonicalKey(targetMachine));
  setPlanningRowField(row, "familyIdleGapRejectedMachines", [...rejectedMachines].join(","));
  for (const field of ["familyIdleGapFromMachine", "familyIdleGapTargetStart", "familyIdleGapTargetEnd", "familyIdleGapOriginalEnd", "familyIdleGapReason"])
    setPlanningRowField(row, field, "");
  return true;
}

function familyIdleGapRejectedForMachine(row: Record<string, unknown>, machine: string) {
  const machineKey = canonicalKey(machine);
  if (!machineKey) return false;
  return rowText(row, "familyIdleGapRejectedMachines").split(",").map((value) => canonicalKey(value)).includes(machineKey);
}

function machineTypeCompatible(sourceType: string, targetType: string) {
  const source = canonicalKey(sourceType);
  const target = canonicalKey(targetType);
  return !source || !target || source === target;
}

// Machines a setup may not be moved to: those it already has, and those where a
// planner stopped it to make way for another job.
function setupMachineKeys(details: Array<Record<string, unknown>>) {
  const keys = new Set(details.map(scheduleRowKey));
  const stops = details.flatMap((override) => planOverrideInterruptedSetups(override)
    .filter((stop) => stop.machine).map((stop) => ({ ...stop, decisionAt: override.planOverrideDecisionAt })));
  if (!stops.length) return keys;
  for (const row of details) {
    const job = canonicalKey(rowText(row, "jcNo"));
    for (const stop of stops) {
      if (stop.jcNo === job && plannerSetupKey(stop.setupNo) === plannerSetupKey(rowText(row, "setupNo")) && !shopFloorSupersedesStop(row, stop.decisionAt))
        keys.add(calculateScheduleRowKey({ ...row, machine: stop.machine }));
    }
  }
  return keys;
}

function setupAlreadyOnMachine(setupKeys: ReadonlySet<string>, candidate: Record<string, unknown>, targetMachine: string) {
  const key = [rowText(candidate, "jcNo"), canonicalKey(rowText(candidate, "partCode")), rowText(candidate, "optionNumber"), rowText(candidate, "setupNo"), canonicalKey(targetMachine)].join("|");
  return setupKeys.has(key);
}

function calculateScheduleRowKey(row: Record<string, unknown>) {
  return [rowText(row, "jcNo"), canonicalKey(rowText(row, "partCode")), rowText(row, "optionNumber"), rowText(row, "setupNo"), canonicalKey(rowText(row, "machine"))].join("|");
}

function calculateRefreshSetupDependencyReadyDates(details: Array<Record<string, unknown>>, planningCalendar: PlanningCalendar) {
  const grouped = new Map<string, Array<Record<string, unknown>>>();
  for (const row of details) {
    const key = [rowText(row, "jcNo"), canonicalKey(rowText(row, "partCode")), rowText(row, "optionNumber")].join("|");
    const rows = grouped.get(key) ?? [];
    rows.push(row);
    grouped.set(key, rows);
  }

  for (const rows of grouped.values()) {
    if (rows.every(row => planningMeta(row).simulationReservation)) continue;
    const bySetup = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows) {
      const setup = setupStepKey(rowText(row, "setupNo"), rowText(row, "optionNumber"));
      const setupRows = bySetup.get(setup) ?? [];
      setupRows.push(row);
      bySetup.set(setup, setupRows);
    }
    const setupGroups = [...bySetup.entries()]
      .map(([setup, setupRows]) => ({ setup, rows: setupRows }))
      .sort((a, b) => numericSort(a.setup, b.setup));

    let operationReadyDate = "";
    let operationQueueDate = "";
    const previousSetupEnds: Array<{ machine: string; endDate: string }> = [];
    for (const [index, group] of setupGroups.entries()) {
      const baseReadyDate = maxDateValue(...group.rows.map((row) => planningMeta(row).baseReadyDate ?? ""));
      const earlyGroup = group.rows.some((row) => row.earlyDownstreamWipException);
      const groupReadyDate = earlyGroup ? baseReadyDate : maxDateValue(operationReadyDate, baseReadyDate);
      const groupQueueDate = earlyGroup || !operationQueueDate ? "" : maxDateValue(operationQueueDate, baseReadyDate);
      for (const row of group.rows) {
        const machine = canonicalKey(rowText(row, "machine"));
        setPlanningMetaField(row, "readyDate", groupReadyDate);
        setPlanningMetaField(row, "queueOrderDate", groupQueueDate);
        setPlanningMetaField(row, "earlyProductionReadyDate", earlyGroup ? operationReadyDate : "");
        // The machine queue already orders upstream work on this same machine.
        // When that work is queued behind this row, waiting for it can never
        // settle: each pass pushes both rows a day later.
        setPlanningMetaField(row, "minimumProductionEndDate", maxDateValue(
          ...previousSetupEnds.filter((end) => end.machine !== machine).map((end) => end.endDate),
        ));
      }

      const nextGroup = setupGroups[index + 1];
      const currentCycle = planningMeta(group.rows[0] ?? {}).cycle;
      const nextCycle = nextGroup ? planningMeta(nextGroup.rows[0] ?? {}).cycle : undefined;
      const productionStreams = wipProductionStreamsFromRows(group.rows, planningCalendar);
      const productionEndDates = group.rows.map((row) => parseDate(rowText(row, "plannedProductionEndDate"))).filter(Boolean);
      const actuals = uniqueProductionActuals(group.rows.map((row) => planningMeta(row).productionActual).filter(Boolean) as PlanningProductionActual[]);
      const setupOrderPcs = Math.max(...group.rows.map((row) => planningMeta(row).totalOrderPcs ?? planningMeta(row).orderPcs ?? 0), 0);
      const carriedGoodQty = Math.max(...group.rows.map(row => planningMeta(row).carriedGoodQty ?? 0), 0);
      const consumedQty = Math.max(...(nextGroup?.rows ?? []).map(row => planningMeta(row).upstreamConsumedQty ?? 0), 0);
      const bufferReadyDate = nextGroup ? plannedWipBufferReadyDate({
        productionStreams,
        orderPcs: setupOrderPcs,
        carriedGoodQty,
        consumedQty,
        previousCycle: currentCycle,
        nextCycle,
        nextMachineCount: Math.max(1, nextGroup.rows.length),
        actuals,
        planningCalendar,
      }) : "";
      const nextEarly = nextGroup?.rows.some((row) => row.earlyDownstreamWipException);
      const earlyReadyDate = nextEarly
        ? earlyDownstreamWipDate(group.rows, safeNumber(nextGroup!.rows[0]?.physicalWipQty), planningCalendar)
        : "";
      const groupEndDate = maxDateValue(...productionEndDates);
      const pullForward = nextGroup?.rows.some((row) => planningMeta(row).canPullForward);
      // Recorded stock lets the next setup start today, unless a slower
      // upstream would starve it mid-run: then start when the run can continue.
      const today = currentPlanningProductionDate(planningCalendar);
      operationReadyDate = pullForward
        ? (nextEarly ? today : maxDateValue(today, bufferReadyDate))
        : maxDateValue(groupReadyDate, earlyReadyDate || bufferReadyDate || groupEndDate);
      // Recorded stock lets the next setup start today, but it keeps its place
      // in the queue from the last upstream entry instead of rejoining at today.
      const stockDate = maxDateValue(groupQueueDate || groupReadyDate, ...actuals.map((actual) => actual.latestDate));
      operationQueueDate = pullForward && stockDate && stockDate < operationReadyDate ? stockDate : "";
      for (const row of group.rows) {
        const endDate = parseDate(rowText(row, "plannedProductionEndDate"));
        if (endDate) previousSetupEnds.push({ machine: canonicalKey(rowText(row, "machine")), endDate });
      }
    }
  }
}

function wipProductionStreamsFromRows(rows: Array<Record<string, unknown>>, planningCalendar: PlanningCalendar): WipProductionStream[] {
  return rows
    .map((row) => {
      const meta = planningMeta(row);
      const startDate = addDays(parseDate(rowText(row, "plannedProductionStartDate", "setupPlannedDate", "plannedStartDate")) || "", 0, planningCalendar);
      const endDate = parseDate(rowText(row, "plannedProductionEndDate", "setupPlannedDate", "plannedDate"));
      return {
        machine: rowText(row, "machine"),
        startDate,
        endDate,
        quantity: meta.orderPcs ?? safeNumber(rowValue(row, "orderPcs")),
        dailyQty: cycleDailyQty(meta.cycle, planningCalendar),
      };
    })
    .filter((stream) => stream.startDate && stream.endDate && stream.endDate >= stream.startDate && stream.quantity > 0 && stream.dailyQty > 0);
}

function earlyDownstreamWipDate(upstreamRows: Array<Record<string, unknown>>, availableWipQty: number, planningCalendar: PlanningCalendar) {
  const today = currentPlanningProductionDate(planningCalendar);
  if (availableWipQty > 0) return today;
  const nextSupplyStart = upstreamRows
    .filter((row) => !shopFloorRowIsComplete(row))
    .filter((row) => parseDate(rowText(row, "plannedProductionEndDate")) >= today)
    .map((row) => parseDate(rowText(row, "plannedProductionStartDate")))
    .filter(Boolean)
    .sort()[0];
  return nextSupplyStart ? addDays(maxDateValue(today, nextSupplyStart), 1, planningCalendar) : "";
}

function uniqueProductionActuals(actuals: PlanningProductionActual[]) {
  const seen = new Set<string>();
  return actuals.filter((actual) => {
    const key = [actual.machine, actual.startDate, actual.latestDate, actual.outputQty, actual.actualQty, [...actual.dates].sort().join(",")].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function planningScheduleSignature(details: Array<Record<string, unknown>>) {
  return details.map((row) => [
    rowText(row, "jcNo"),
    rowText(row, "partCode"),
    rowText(row, "optionNumber"),
    rowText(row, "setupNo"),
    rowText(row, "machine"),
    rowText(row, "setupPlannedDate"),
    rowText(row, "plannedProductionEndDate"),
    planningMeta(row).readyDate ?? "",
    planningMeta(row).queueOrderDate ?? "",
    planningMeta(row).earlyProductionReadyDate ?? "",
    planningMeta(row).minimumProductionEndDate ?? "",
  ].join("|")).join("\n");
}

type ProtectedQueueSort = {
  order: number[];
  captures: Array<{ index: number; normalized: Map<string, unknown> }>;
};

function protectedQueueSortKey(rows: Array<Record<string, unknown>>) {
  const resources = activeSimulationResources;
  if (!resources) return undefined;
  const states: Array<[number, number]> = [];
  for (const row of rows) {
    const protectedRow = resources.protectedMutations.get(row);
    const normalized = normalizedRowCache.get(row);
    if (!protectedRow || !planningMeta(row).simulationReservation || normalized !== protectedRow.state.normalized)
      return undefined;
    // These are the only nested rowValue traversals in the canonical sort and
    // reviewed queue placement. All other inputs are tracked top-level facts.
    for (const raw of [
      row.queueBeforeSetups || row.priorityQueueBeforeSetups,
      row.interruptedSetups || row.priorityInterruptedSetups,
      row.planOverrideInterruptedSetups || row.interruptedSetups,
      row.machineUnavailableQueueBeforeSetups,
    ]) if (Array.isArray(raw) && raw.length) return undefined;
    let normalizedId = 0;
    if (normalized) {
      let id = resources.protectedSortMaps.get(normalized);
      if (id === undefined) resources.protectedSortMaps.set(normalized, (id = ++nextPlanningState));
      normalizedId = id;
    }
    states.push([protectedRow.state.version, normalizedId]);
  }
  return JSON.stringify(states);
}

function independentSimulationFocusMachines(details: Array<Record<string, unknown>>, machineRows: Array<Record<string, unknown>> | undefined,
  contribute?: (row: Record<string, unknown>, keys: ReadonlySet<string>) => void) {
  // Only filtered simulation callers may leave private reservation tooling dates unfinished.
  const jobs = activePlanningKernel?.simulationJobs;
  if (!activeSimulationResources || !jobs?.size || !machineRows) return undefined;
  // No guard lookup may capture a detail row's first fallback map.
  if (!details.every((row) => normalizedRowCache.has(row))) return undefined;
  const jobKeys = new Set([...jobs].map(canonicalKey));
  const seen = new Set<Record<string, unknown>>();
  const focus = new Set<string>();
  let dynamicRows = 0;
  for (const row of details) {
    if (seen.has(row)) return undefined;
    seen.add(row);
    const meta = planningMeta(row);
    const job = canonicalKey(rowText(row, "jcNo"));
    if (meta.simulationReservation && jobKeys.has(job)) return undefined;
    const gapMove = rowText(row, "machineAssignment") === "Family idle gap balance";
    if (meta.simulationReservation && meta.assignmentLocked && !gapMove) continue;
    const family = rowText(row, "routeMachine");
    const assigned = canonicalKey(rowText(row, "machine"));
    if (!family || !assigned || (!meta.simulationReservation && !jobs.has(rowText(row, "jcNo")))) return undefined;
    const compatible = activePhysicalMachineRows(family, rowText(row, "machineType"), machineRows);
    const keys = new Set(compatible.map((machine) => canonicalKey(machine.machine)));
    // Initial actual/locked/delay/interruption exceptions must resolve inside
    // this complete physical footprint; otherwise retain the canonical pass.
    if (!keys.has(assigned)) return undefined;
    const actual = canonicalKey(meta.productionActual?.machine ?? "");
    const previous = gapMove ? canonicalKey(rowText(row, "familyIdleGapFromMachine")) : "";
    if ((actual && !keys.has(actual)) || (gapMove && (!previous || !keys.has(previous)))) return undefined;
    contribute?.(row, keys);
    for (const key of keys) focus.add(key);
    if (!meta.simulationReservation) dynamicRows += 1;
  }
  return dynamicRows ? focus : undefined;
}
function plainPrioritySetupList(raw: unknown) {
  const primitive = (value: unknown) => value === null || ["undefined", "string", "number", "boolean"].includes(typeof value);
  if (!Array.isArray(raw)) return primitive(raw);
  if (Object.getPrototypeOf(raw) !== Array.prototype || Object.getOwnPropertySymbols(raw).length) return false;
  const aliases = new Set([
    "targetSetupNumber", "targetSetupNo", "TARGET SETUP NO", "targetSetup", "prioritySetupNo",
    "jobCardNumber", "jcNo", "JC NO", "jobCard", "setupNumber", "setupNo", "SETUP NO", "setup",
    "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO", "finishedQuantity", "finishedQty", "FINISHED QTY",
  ].map(normalizeHeader));
  return Object.entries(Object.getOwnPropertyDescriptors(raw)).every(([key, entry]) => {
    if (!("value" in entry)) return false;
    if (key === "length") return true;
    if (!/^(0|[1-9]\d*)$/.test(key)) return false;
    const item: unknown = entry.value;
    if (typeof item !== "object" || item === null || Array.isArray(item)) return true;
    if (Object.getPrototypeOf(item) !== Object.prototype || Object.getOwnPropertySymbols(item).length) return false;
    return Object.entries(Object.getOwnPropertyDescriptors(item)).every(([name, field]) =>
      "value" in field && (!aliases.has(normalizeHeader(name)) || primitive(field.value)));
  });
}

// Protected membership is fixed within this kernel. Tracked writes invalidate
// its scalar proof; changing current rows must pass the native checks each time.
type ProtectedScalarProof = {
  details: Array<Record<string, unknown>>; length: number; current: Array<Record<string, unknown>>; generation: number;
  owners: Map<string, string>; jobs: Set<string>; references: Set<string>;
  layout: {
    groups: Map<string, Array<Record<string, unknown>>>; codes: Map<string, Set<string>>; users: Map<string, Set<string>>;
    versions: Map<Record<string, unknown>, number>; focus?: Set<string>;
    machineRows?: Array<Record<string, unknown>>; jobs?: ReadonlySet<string>;
  };
};
function protectedScalarCurrent(proof: ProtectedScalarProof) {
  const { details, current, owners, jobs, references } = proof;
  if (current.some((row, index) => details[index] !== row || !normalizedRowCache.has(row))) return false;
  const currentOwners = new Map<string, string>();
  return current.every(row => {
    const before = row.queueBeforeSetups || row.priorityQueueBeforeSetups;
    const interrupted = row.interruptedSetups || row.priorityInterruptedSetups;
    if (!Array.isArray(before) || before.length || Object.getPrototypeOf(before) !== Array.prototype
      || !Array.isArray(interrupted) || interrupted.length || Object.getPrototypeOf(interrupted) !== Array.prototype) return false;
    const rawMachine = rowText(row, "machine"), machine = canonicalKey(rowText(row, "machine", "machineNo"));
    const job = canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"));
    if (!rawMachine || !machine || !job || jobs.has(job) || references.has(job)
      || !Number.isFinite(Number(rowText(row, "setupNo"))) || safeNumber(rowValue(row, "plannerPriorityScore")) !== 0
      || priorityQueueState(row) !== "idle" || priorityApprovalMode(row) !== "idle_queue_only") return false;
    const owner = owners.get(machine) ?? currentOwners.get(machine);
    if (owner !== undefined && owner !== rawMachine) return false;
    currentOwners.set(machine, rawMachine);
    return true;
  });
}
function compileProtectedScalarProof(details: Array<Record<string, unknown>>, members: number, interruptions: boolean,
  versions: Map<Record<string, unknown>, number>) {
  const resources = activeSimulationResources!, kernel = activePlanningKernel!;
  const split = details.findIndex(row => resources.protectedMutations.has(row));
  if (split <= 0 || members !== details.length) return;
  const proof: ProtectedScalarProof = { details, length: details.length, current: details.slice(0, split), generation: 0,
    owners: new Map(), jobs: new Set(), references: new Set(),
    layout: { groups: new Map(), codes: new Map(), users: new Map(), versions } };
  for (let index = split; index < details.length; index++) {
    const row = details[index]!, protectedRow = resources.protectedMutations.get(row);
    if (!protectedRow || !planningMeta(row).simulationReservation || protectedRow.state.normalized !== normalizedRowCache.get(row)) return;
    const facts = protectedRow.state.facts, raw = row.queueBeforeSetups || row.priorityQueueBeforeSetups;
    if (Array.isArray(raw) && raw.length && facts?.priorityQueueBeforeSetups === undefined) return;
    if (interruptions && facts?.priorityApprovalMode !== "idle_queue_only" && facts?.priorityInterruptedSetups === undefined) return;
    const machine = rowText(row, "machine"), layout = proof.layout;
    proof.owners.set(canonicalKey(rowText(row, "machine", "machineNo")), machine);
    const rows = layout.groups.get(machine) ?? []; rows.push(row); layout.groups.set(machine, rows);
    const codes = layout.codes.get(machine) ?? new Set<string>(); layout.codes.set(machine, codes);
    for (const code of requiredToolingCodesFromPlan(row)) {
      codes.add(code);
      const users = layout.users.get(code) ?? new Set<string>(); users.add(machine); layout.users.set(code, users);
    }
    proof.jobs.add(canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO")));
    for (const edge of facts?.priorityQueueBeforeSetups ?? []) proof.references.add(edge.jcNo);
    for (const edge of facts?.priorityInterruptedSetups ?? []) proof.references.add(edge.jcNo);
  }
  // The same nonempty current prefix stays idle/default/score-zero and cannot
  // become a protected reference target, preserving the original scalar proof.
  if (!protectedScalarCurrent(proof)) return;
  proof.generation = kernel.protectedScalarGeneration;
  return proof;
}
function invalidateProtectedScalarProof() {
  if (activePlanningKernel) activePlanningKernel.protectedScalarGeneration++;
}

// Callers prove warm maps, finite setups and unique canonical queue owners.
function scalarQueueOrder(
  members: ReadonlyMap<Record<string, unknown>, unknown>,
  groupByRow: ReadonlyMap<Record<string, unknown>, unknown>,
  knownScoreCount?: number,
  proofEvidence?: { interruptions: boolean },
) {
  let byJob: Map<string, Array<Record<string, unknown>>> | undefined;
  const targets = (jcNo: string) => {
    if (!byJob) {
      byJob = new Map();
      for (const row of members.keys()) {
        const key = canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"));
        const rows = byJob.get(key);
        if (rows) rows.push(row);
        else byJob.set(key, [row]);
      }
    }
    return byJob.get(jcNo) ?? [];
  };
  for (const row of members.keys()) {
    const raw = row.queueBeforeSetups || row.priorityQueueBeforeSetups;
    if (!Array.isArray(raw) || !raw.length) continue;
    const protectedRow = activeSimulationResources!.protectedMutations.get(row);
    const facts = protectedRow ? protectedRow.state.facts : currentPlanningFacts?.get(row);
    let before = facts?.priorityQueueBeforeSetups;
    if (before === undefined) {
      if (!plainPrioritySetupList(raw)) return false;
      before = priorityQueueBeforeSetups(row);
    }
    const setup = plannerSetupKey(rowText(row, "setupNo", "SETUP NO", "SETUP"));
    for (const edge of before) {
      if (plannerSetupKey(edge.targetSetupNo) !== setup) continue;
      for (const target of targets(edge.jcNo))
        if (groupByRow.get(target) !== groupByRow.get(row) && priorityQueueBeforeMatchesRow(edge, target)) return false;
    }
  }
  const scoreCount = knownScoreCount ?? new Set([...members.keys()].map(row => safeNumber(rowValue(row, "plannerPriorityScore")))).size;
  if (scoreCount <= 1) return true;
  let allIdle = true;
  for (const row of members.keys()) if (priorityQueueState(row) !== "idle") { allIdle = false; break; }
  if (allIdle) return true;
  if (proofEvidence) proofEvidence.interruptions = true;
  for (const row of members.keys()) {
    if (priorityApprovalMode(row) === "idle_queue_only") continue;
    const protectedRow = activeSimulationResources!.protectedMutations.get(row);
    const facts = protectedRow ? protectedRow.state.facts : currentPlanningFacts?.get(row);
    let interruptions = facts?.priorityInterruptedSetups;
    if (interruptions === undefined) {
      const raw = row.interruptedSetups || row.priorityInterruptedSetups;
      if (!Array.isArray(raw) || !plainPrioritySetupList(raw)) return false;
      interruptions = priorityInterruptedSetups(row);
    }
    if (!interruptions.length) return false;
    for (const interruption of interruptions)
      for (const target of targets(interruption.jcNo))
        if (groupByRow.get(target) !== groupByRow.get(row) &&
          priorityInterruptionMatchesRow(interruption, target) && priorityQueueState(target) !== "idle") return false;
  }
  return true;
}

function protectedLayoutGroups(byMachine: Map<string, Array<Record<string, unknown>>>, proof: ProtectedScalarProof,
  machineRows: Array<Record<string, unknown>> | undefined) {
  const layout = proof.layout, currentFocus = independentSimulationFocusMachines(proof.current, machineRows);
  const focus = currentFocus ? new Set([...currentFocus, ...layout.focus!]) : undefined;
  let retained: Set<string> | undefined;
  if (focus) {
    retained = new Set();
    for (const [owner, machine] of proof.owners) if (focus.has(owner)) retained.add(machine);
    const currentGroups = new Set<string>(), codes = new Map<string, Set<string>>(), users = new Map<string, Set<string>>();
    for (const row of proof.current) {
      const machine = rowText(row, "machine"); currentGroups.add(machine);
      if (focus.has(canonicalKey(rowText(row, "machine", "machineNo")))) retained.add(machine);
      const groupCodes = codes.get(machine) ?? new Set<string>(); codes.set(machine, groupCodes);
      for (const code of requiredToolingCodesFromPlan(row)) {
        groupCodes.add(code);
        const groupUsers = users.get(code) ?? new Set<string>(); groupUsers.add(machine); users.set(code, groupUsers);
      }
    }
    for (const machine of retained)
      for (const groupCodes of [layout.codes.get(machine), codes.get(machine)])
        for (const code of groupCodes ?? [])
          for (const groupUsers of [layout.users.get(code), users.get(code)])
            for (const user of groupUsers ?? []) retained.add(user);
    if ([...currentGroups].some(machine => !retained!.has(machine))) retained = undefined;
  }
  return {
    groups: [...byMachine].filter(([machine, group]) => (!retained || retained.has(machine)) &&
      (!group.every(row => !requiredToolingCodesFromPlan(row).length) || protectedQueueSortKey(group) === undefined)).map(([, group]) => group),
    scalarOrder: true, focusProjected: retained !== undefined,
  };
}

function earlyProtectedQueueGroups(
  byMachine: Map<string, Array<Record<string, unknown>>>,
  details: Array<Record<string, unknown>>,
  machineRows: Array<Record<string, unknown>> | undefined,
  versions: Map<Record<string, unknown>, number>,
) {
  const groups = [...byMachine.values()];
  const original = { groups, scalarOrder: false, focusProjected: false };
  if (!activeSimulationResources || !activePlanningKernel) return original;
  const kernel = activePlanningKernel;
  if (kernel.protectedScalarProof?.details !== details) kernel.protectedScalarProof = undefined;
  const proof = kernel.protectedScalarProof;
  const lifted = proof && proof.length === details.length && proof.generation === kernel.protectedScalarGeneration
    && protectedScalarCurrent(proof);
  if (lifted && proof.layout.focus && proof.layout.machineRows === machineRows && proof.layout.jobs === kernel.simulationJobs)
    return protectedLayoutGroups(byMachine, proof, machineRows);
  const rows = groups.flat();
  if (!lifted && rows.some(row => !normalizedRowCache.has(row))) return original;
  const groupByRow = new Map<Record<string, unknown>, number>();
  const owners = new Map<string, number>();
  for (const [index, group] of groups.entries()) for (const row of group) {
    if (!lifted && (groupByRow.has(row) || !Number.isFinite(Number(rowText(row, "setupNo"))))) return original;
    const machine = canonicalKey(rowText(row, "machine", "machineNo"));
    const owner = owners.get(machine);
    if (!lifted && owner !== undefined && owner !== index) return original;
    owners.set(machine, index);
    groupByRow.set(row, index);
  }
  const evidence = { interruptions: false };
  if (!lifted && !scalarQueueOrder(groupByRow, groupByRow, undefined, evidence)) return original;
  if (!lifted) kernel.protectedScalarProof = compileProtectedScalarProof(details, groupByRow.size, evidence.interruptions, versions);
  let retained: Set<number> | undefined;
  const compiled = kernel.protectedScalarProof, fixedFocus = compiled ? new Set<string>() : undefined;
  const focus = independentSimulationFocusMachines(details, machineRows, fixedFocus ? (row, keys) => {
    if (activeSimulationResources!.protectedMutations.has(row)) for (const key of keys) fixedFocus.add(key);
  } : undefined);
  if (focus && compiled && compiled.generation === kernel.protectedScalarGeneration) {
    compiled.layout.focus = fixedFocus!; compiled.layout.machineRows = machineRows; compiled.layout.jobs = kernel.simulationJobs;
  }
  if (focus) {
    // Build from ALL original groups, before the existing no-code omission.
    const users = new Map<string, Set<number>>();
    for (const [row, index] of groupByRow) for (const code of requiredToolingCodesFromPlan(row)) {
      const groupsForCode = users.get(code) ?? new Set<number>();
      groupsForCode.add(index);
      users.set(code, groupsForCode);
    }
    retained = new Set<number>();
    for (const [machine, index] of owners) if (focus.has(machine)) retained.add(index);
    for (const index of retained)
      for (const row of groups[index]!)
        for (const code of requiredToolingCodesFromPlan(row))
          for (const user of users.get(code) ?? []) retained.add(user);
    for (const [row, index] of groupByRow)
      if (!retained.has(index) && (!activeSimulationResources.protectedMutations.has(row) || !planningMeta(row).simulationReservation)) {
        retained = undefined;
        break;
      }
  }
  return {
    groups: groups.filter((group, index) => (!retained || retained.has(index)) &&
      (!group.every(row => !requiredToolingCodesFromPlan(row).length) || protectedQueueSortKey(group) === undefined)),
    scalarOrder: true,
    focusProjected: retained !== undefined,
  };
}

function calculateRescheduleMachineQueues(details: Array<Record<string, unknown>>, planningCalendar: PlanningCalendar, machineRows?: Array<Record<string, unknown>>) {
  applyPriorityInterruptionQuantities(details);
  applyPlanOverrideInterruptionQuantities(details);
  const kernel = activePlanningKernel;
  let prepared = kernel?.protectedScalarProof;
  if (!prepared || prepared.details !== details || prepared.length !== details.length || prepared.generation !== kernel!.protectedScalarGeneration
    || !prepared.layout.focus || prepared.layout.machineRows !== machineRows || prepared.layout.jobs !== kernel!.simulationJobs
    || !protectedScalarCurrent(prepared)) prepared = undefined;
  const byMachine = new Map<string, Array<Record<string, unknown>>>();
  for (const [index, row] of details.entries()) {
    setPlanningRowField(row, "toolingNextAvailableDate", "");
    if (prepared && index >= prepared.current.length) continue;
    const machine = rowText(row, "machine");
    if (!machine || shopFloorRowIsProducedHistory(row)) continue;
    const rows = byMachine.get(machine) ?? [];
    rows.push(row);
    byMachine.set(machine, rows);
  }

  const layout = prepared && prepared.generation === kernel!.protectedScalarGeneration ? prepared.layout : undefined;
  if (layout) for (const [machine, rows] of layout.groups) {
    const current = byMachine.get(machine);
    byMachine.set(machine, current ? [...current, ...rows] : rows);
  } else if (prepared) {
    byMachine.clear();
    for (const row of details) {
      const machine = rowText(row, "machine");
      if (!machine || shopFloorRowIsProducedHistory(row)) continue;
      const rows = byMachine.get(machine) ?? []; rows.push(row); byMachine.set(machine, rows);
    }
  }

  // A waiting row's scheduling fields stay fixed in this pass; only its
  // tooling date changes. Reuse the exact comparator until that date changes.
  let queueOrderCache = queueComparisons.get(details);
  if (!queueOrderCache) {
    queueOrderCache = new WeakMap();
    queueComparisons.set(details, queueOrderCache);
  }
  const versions = layout?.versions ?? new Map(details.map((row) => [row, planningRowVersion(row)]));
  if (layout) for (const row of prepared!.current) versions.set(row, planningRowVersion(row));
  const early = earlyProtectedQueueGroups(byMachine, details, machineRows, versions);
  const compareQueueRows = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    let comparisons = queueOrderCache.get(a);
    const cached = comparisons?.get(b);
    if (
      cached &&
      cached.aToolingDate === a.toolingNextAvailableDate &&
      cached.bToolingDate === b.toolingNextAvailableDate &&
      cached.aVersion === versions.get(a) &&
      cached.bVersion === versions.get(b)
    ) {
      return cached.order;
    }
    const order = machineQueueSort(a, b);
    if (!comparisons) {
      comparisons = new WeakMap();
      queueOrderCache.set(a, comparisons);
    }
    comparisons.set(b, {
      aToolingDate: a.toolingNextAvailableDate,
      bToolingDate: b.toolingNextAvailableDate,
      aVersion: versions.get(a)!,
      bVersion: versions.get(b)!,
      order,
    });
    return order;
  };
  const queues = early.groups.map((rows, candidateIndex) => {
    // Queue membership/order and every row/meta value are unchanged on most
    // passes. Tooling dates have just been reset above. Reuse that exact sort,
    // including explicit queue placements, rather than sorting it again.
    const inputKey = rows.map((row) => versions.get(row)).join(",");
    // Ordinary order reuse requires warm maps. The protected-only seam below
    // replays actual first-sort captures instead of initializing them eagerly.
    const cacheable = rows.every((row) => normalizedRowCache.has(row));
    let order = cacheable ? activePlanningKernel?.queueOrders.get(inputKey) : undefined;
    const replayKey = cacheable ? undefined : protectedQueueSortKey(rows);
    const replay = replayKey === undefined ? undefined : activeSimulationResources?.protectedQueueSorts.get(replayKey);
    let queue: typeof rows;
    if (order) queue = order.map((index) => rows[index]!);
    else if (replay) {
      for (const capture of replay.captures) {
        const row = rows[capture.index]!;
        const protectedRow = activeSimulationResources!.protectedMutations.get(row)!;
        const normalized = transitionProtectedPlanningRow(protectedRow, "fallback", undefined, () => capture.normalized).normalized!;
        setToolingPreparationNormalized(row, normalized);
        const state = activePlanningKernel?.rows.get(row);
        if (state) state.dirty = true;
      }
      queue = replay.order.map(index => rows[index]!);
    } else {
      const before = replayKey === undefined ? undefined : rows.map(row => normalizedRowCache.get(row));
      queue = applyMachineUnavailableQueuePlacementOrder([...rows].sort(compareQueueRows));
      order = queue.map((row) => rows.indexOf(row));
      if (cacheable) activePlanningKernel?.queueOrders.set(inputKey, order);
      if (replayKey !== undefined) activeSimulationResources!.protectedQueueSorts.set(replayKey, {
        order,
        captures: rows.flatMap((row, index) => {
          const normalized = normalizedRowCache.get(row);
          return !before![index] && normalized && rows.indexOf(row) === index ? [{ index, normalized }] : [];
        }),
      });
    }
    // First-capture effects are now complete for this proven protected queue.
    // Keep any still-cold rows lease-specific; all other queue paths retain
    // their original pre-sort versions and comparator-cache keys.
    if (replayKey !== undefined)
      for (const row of rows) if (normalizedRowCache.has(row)) versions.set(row, planningRowVersion(row));
    const key = queue.map((row) => versions.get(row)).join(",");
    const state = activePlanningKernel?.queueStates.get(key) ?? ++nextPlanningState;
    activePlanningKernel?.queueStates.set(key, state);
    return {
      queue,
      nextDate: "",
      previousKey: "",
      state,
      candidateIndex,
      ordinal: candidateIndex,
      codes: [...new Set(queue.flatMap(requiredToolingCodesFromPlan))],
      remainingCodedRows: activeSimulationResources
        ? queue.reduce((count, row) => count + Number(requiredToolingCodesFromPlan(row).length > 0), 0) : 0,
    };
  });
  const preparationKernel = activeSimulationResources ? activePlanningKernel : undefined;
  const preparedTooling = preparationKernel?.toolingPreparations.get(details);
  let slots: Map<string, string[]>;
  if (preparedTooling && preparedTooling.generation === preparationKernel!.toolingPreparationGeneration) {
    for (const { row, blocked } of preparedTooling.blockedRows) setPlanningRowField(row, "toolingPlanBlocked", blocked);
    slots = new Map(preparedTooling.capacities.map(([code, capacity]) => [code, Array.from({ length: capacity }, () => "")]));
  } else {
    const blockedRows = preparationKernel ? [] as Array<{ row: Record<string, unknown>; blocked: boolean }> : undefined;
    const knownHolders = new Map<string, number>();
    for (const row of details)
      if (toolingHeld(row)) {
        for (const code of requiredToolingCodesFromPlan(row)) knownHolders.set(code, (knownHolders.get(code) ?? 0) + 1);
      }
    const unplannedHolders = new Map<string, number>();
    for (const row of details)
      for (const code of requiredToolingCodesFromPlan(row)) {
        const known = knownHolders.get(code) ?? 0;
        unplannedHolders.set(code, Math.max(0, safeNumber(asRecord(row.toolingOccupiedQuantities)[code]) - known));
      }
    const blockedJobs = new Set<string>();
    for (const row of [...details].sort((a, b) => numericSort(rowText(a, "setupNo"), rowText(b, "setupNo")))) {
      const key = [row.jcNo, row.partCode, row.optionNumber].join("|");
      setPlanningRowField(
        row,
        "toolingPlanBlocked",
        !toolingHeld(row) &&
          !shopFloorRowIsComplete(row) &&
          safeNumber(row.pendingGoodQty) > 0 &&
          (blockedJobs.has(key) ||
            requiredToolingCodesFromPlan(row).some(
              (code) => toolingCapacity(row, code) <= (unplannedHolders.get(code) ?? 0),
            )),
      );
      if (row.toolingPlanBlocked) blockedJobs.add(key);
      blockedRows?.push({ row, blocked: row.toolingPlanBlocked as boolean });
    }
    slots = new Map<string, string[]>();
    for (const row of details)
      for (const code of requiredToolingCodesFromPlan(row)) {
        if (!slots.has(code))
          slots.set(
            code,
            Array.from({ length: Math.max(0, toolingCapacity(row, code) - (unplannedHolders.get(code) ?? 0)) }, () => ""),
          );
      }
    if (preparationKernel) preparationKernel.toolingPreparations.set(details, {
      generation: preparationKernel.toolingPreparationGeneration,
      blockedRows: blockedRows!,
      capacities: [...slots].map(([code, values]) => [code, values.length]),
    });
  }
  // Waiting rows only acquire a different tooling date when one of their
  // required slots changes. Rebuild these dependencies for every settle pass.
  const waitingRows = new Set(queues.flatMap((item) => item.queue));
  const toolingDependents = new Map<string, Set<Record<string, unknown>>>();
  for (const row of waitingRows)
    for (const code of requiredToolingCodesFromPlan(row)) {
      const dependents = toolingDependents.get(code) ?? new Set<Record<string, unknown>>();
      dependents.add(row);
      toolingDependents.set(code, dependents);
    }
  const changedToolingRows = new Set(waitingRows);
  type HeapCohort = {
    key: string;
    size: number;
    scores: Map<number, number>;
    machines: Map<string, number>;
    unsafe: number;
    nonIdle: number;
    nonDefaultMode: number;
  };
  type QueueCandidate = {
    item: (typeof queues)[number];
    row: Record<string, unknown>;
    held?: boolean;
    sortDate?: string;
    state: number;
    remainingState: number;
    sortState?: { id: number; comparisons: Map<number, number> };
    heapIndex?: number;
    heapGuard?: { cohort: HeapCohort; score: number; machine: string; unsafe: boolean; idle: boolean; defaultMode: boolean };
  };
  const candidates: QueueCandidate[] = [];
  const frontierStates: number[] = [];
  const changedQueues = new Set(queues);
  const queueByRow = new Map(queues.flatMap((item) => item.queue.map((row) => [row, item] as const)));
  const candidateHeld = (candidate: QueueCandidate) => (candidate.held ??= toolingHeld(candidate.row));
  const candidateDate = (candidate: QueueCandidate) =>
    (candidate.sortDate ??= maxDateValue(
      queueReadyDate(candidate.row),
      candidate.item.nextDate,
      toolingReadyDate(candidate.row, slots),
    ));
  const candidateSortState = (candidate: QueueCandidate) => {
    if (candidate.sortState !== undefined) return candidate.sortState;
    const key = JSON.stringify([
      versions.get(candidate.row),
      candidate.row.toolingNextAvailableDate,
      candidateHeld(candidate),
      candidateDate(candidate),
    ]);
    const state = activePlanningKernel?.candidateSortStates.get(key) ?? {
      id: ++nextPlanningState,
      comparisons: new Map<number, number>(),
    };
    activePlanningKernel?.candidateSortStates.set(key, state);
    return (candidate.sortState = state);
  };
  const compareCandidates = (a: QueueCandidate, b: QueueCandidate) => {
    // Simulation heaps need only the already-cached row comparison. Preserve
    // normal planning's frontier comparison cache for its stable-sort path.
    if (activeSimulationResources)
      return Number(candidateHeld(b)) - Number(candidateHeld(a)) ||
        candidateDate(a).localeCompare(candidateDate(b)) || compareQueueRows(a.row, b.row);
    const state = candidateSortState(a),
      other = candidateSortState(b);
    const cached = state.comparisons.get(other.id);
    if (cached !== undefined) return cached;
    const order =
      Number(candidateHeld(b)) - Number(candidateHeld(a)) ||
      candidateDate(a).localeCompare(candidateDate(b)) ||
      compareQueueRows(a.row, b.row);
    if (state.comparisons.size >= 128) state.comparisons.clear();
    state.comparisons.set(other.id, order);
    return order;
  };
  // Different held/date prefixes are already scalar. Within each tied cohort,
  // guard the pair-specific inner comparator before using the existing heap.
  const pendingGuards = new Set<QueueCandidate>();
  const cohorts = new Map<string, HeapCohort>();
  let badCohorts = 0;
  const cohortIsBad = (cohort: HeapCohort) => cohort.size > 1 &&
    (cohort.unsafe > 0 || cohort.machines.size !== cohort.size ||
      (cohort.scores.size > 1 && cohort.nonIdle > 0 && cohort.nonDefaultMode > 0));
  const removeGuard = (candidate: QueueCandidate | undefined) => {
    if (scalarCertified || !candidate) return;
    pendingGuards.delete(candidate);
    const guard = candidate.heapGuard;
    if (!guard) return;
    candidate.heapGuard = undefined;
    const cohort = guard.cohort;
    badCohorts -= Number(cohortIsBad(cohort));
    const scoreCount = cohort.scores.get(guard.score)! - 1;
    if (scoreCount) cohort.scores.set(guard.score, scoreCount);
    else cohort.scores.delete(guard.score);
    const machineCount = cohort.machines.get(guard.machine)! - 1;
    if (machineCount) cohort.machines.set(guard.machine, machineCount);
    else cohort.machines.delete(guard.machine);
    cohort.unsafe -= Number(guard.unsafe);
    cohort.nonIdle -= Number(!guard.idle);
    cohort.nonDefaultMode -= Number(!guard.defaultMode);
    cohort.size -= 1;
    if (!cohort.size) cohorts.delete(cohort.key);
    badCohorts += Number(cohortIsBad(cohort));
  };
  const heapEligible = () => {
    if (!activeSimulationResources || !activePlanningKernel) return false;
    if (scalarCertified) {
      pendingGuards.clear();
      return true;
    }
    // Previously guarded waiting candidates retain their captured maps. Check
    // ALL new candidates before any guard lookup can capture row aliases.
    for (const candidate of pendingGuards)
      if (!normalizedRowCache.has(candidate.row)) return false;
    for (const candidate of pendingGuards) {
      const key = Number(candidateHeld(candidate)) + "," + candidateDate(candidate);
      const cohort = cohorts.get(key) ?? {
        key, size: 0, scores: new Map<number, number>(), machines: new Map<string, number>(),
        unsafe: 0, nonIdle: 0, nonDefaultMode: 0,
      };
      const row = candidate.row;
      const before = row.queueBeforeSetups || row.priorityQueueBeforeSetups;
      const guard = {
        cohort,
        score: safeNumber(rowValue(row, "plannerPriorityScore")),
        idle: priorityQueueState(row) === "idle",
        defaultMode: priorityApprovalMode(row) === "idle_queue_only",
        machine: canonicalKey(rowText(row, "machine", "machineNo")),
        unsafe: (Array.isArray(before) && before.length > 0) || !Number.isFinite(Number(rowText(row, "setupNo"))),
      };
      candidate.heapGuard = guard;
      badCohorts -= Number(cohortIsBad(cohort));
      cohort.size += 1;
      cohort.scores.set(guard.score, (cohort.scores.get(guard.score) ?? 0) + 1);
      cohort.machines.set(guard.machine, (cohort.machines.get(guard.machine) ?? 0) + 1);
      cohort.unsafe += Number(guard.unsafe);
      cohort.nonIdle += Number(!guard.idle);
      cohort.nonDefaultMode += Number(!guard.defaultMode);
      badCohorts += Number(cohortIsBad(cohort));
      cohorts.set(key, cohort);
    }
    pendingGuards.clear();
    // Singletons need no inner proof. Tied cohorts require equal scores, all
    // idle rows, or default approval modes, plus empty lists/distinct machines.
    return badCohorts === 0;
  };
  const heap: QueueCandidate[] = [];
  let heapActive = false;
  const compareHeap = (a: QueueCandidate, b: QueueCandidate) =>
    compareCandidates(a, b) || a.item.ordinal - b.item.ordinal;
  const heapSwap = (left: number, right: number) => {
    const a = heap[left]!, b = heap[right]!;
    heap[left] = b;
    heap[right] = a;
    b.heapIndex = left;
    a.heapIndex = right;
  };
  const siftUp = (start: number) => {
    let index = start;
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      if (compareHeap(heap[index]!, heap[parent]!) >= 0) break;
      heapSwap(index, parent);
      index = parent;
    }
    return index;
  };
  const siftDown = (start: number) => {
    let index = start;
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && compareHeap(heap[child + 1]!, heap[child]!) < 0) child += 1;
      if (compareHeap(heap[index]!, heap[child]!) <= 0) break;
      heapSwap(index, child);
      index = child;
    }
  };
  const heapRemove = (candidate: QueueCandidate | undefined) => {
    const index = candidate?.heapIndex;
    if (index === undefined) return;
    candidate!.heapIndex = undefined;
    const last = heap.pop()!;
    if (index === heap.length) return;
    heap[index] = last;
    last.heapIndex = index;
    siftDown(siftUp(index));
  };
  const heapInsert = (candidate: QueueCandidate) => {
    candidate.heapIndex = heap.length;
    heap.push(candidate);
    siftUp(candidate.heapIndex);
  };
  // Certify ALL remaining rows, including non-heads. Waiting priorities and
  // identities are fixed; only scalar tooling/readiness dates can change.
  // Initialize after the first canonical pop, without capturing cold maps.
  const prepareSuffix = () => {
    if (!activeSimulationResources || !activePlanningKernel) return;
    // Keep the original next-iteration omission trigger without rescanning.
    if (early.scalarOrder) return {
      guards: new Map<Record<string, unknown>, { score: number; unsafe: boolean }>(),
      scores: new Map<number, number>(), unsafe: 0, scalarOrder: true,
    };
    for (const item of queues)
      for (const row of item.queue) if (!normalizedRowCache.has(row)) return;
    const guards = new Map<Record<string, unknown>, { score: number; unsafe: boolean }>();
    const scores = new Map<number, number>();
    const owners = new Map<string, (typeof queues)[number]>();
    let unsafe = 0;
    for (const item of queues) for (const row of item.queue) {
      // Duplicate row objects or canonical machine aliases need the full pass.
      if (guards.has(row) || !waitingRows.has(row)) return;
      const machine = canonicalKey(rowText(row, "machine", "machineNo"));
      const owner = owners.get(machine);
      if (owner && owner !== item) return;
      owners.set(machine, item);
      const before = row.queueBeforeSetups || row.priorityQueueBeforeSetups;
      const guard = {
        score: safeNumber(rowValue(row, "plannerPriorityScore")),
        unsafe: (Array.isArray(before) && before.length > 0) || !Number.isFinite(Number(rowText(row, "setupNo"))),
      };
      guards.set(row, guard);
      scores.set(guard.score, (scores.get(guard.score) ?? 0) + 1);
      unsafe += Number(guard.unsafe);
    }
    const scalarOrder = (() => {
      if (early.scalarOrder || (!unsafe && scores.size <= 1)) return true;
      for (const [row, guard] of guards)
        if (guard.unsafe && !Number.isFinite(Number(rowText(row, "setupNo")))) return false;
      return scalarQueueOrder(guards, queueByRow, scores.size);
    })();
    return { guards, scores, unsafe, scalarOrder };
  };
  let suffixPrepared = false;
  let suffixTracking: ReturnType<typeof prepareSuffix>;
  let scalarCertified = early.scalarOrder;
  let projectionAttempted = false;
  let projectionStarted = false;
  while (changedQueues.size || candidates.length) {
    const afterFirstPop = projectionStarted;
    projectionStarted = true;
    // Remove affected heads while their OLD row/tooling state still holds.
    // This leaves a valid heap of unchanged candidates before slot updates.
    for (const row of changedToolingRows) changedQueues.add(queueByRow.get(row)!);
    for (const item of changedQueues) {
      if (heapActive) heapRemove(candidates[item.candidateIndex]);
      removeGuard(candidates[item.candidateIndex]);
    }
    if (scalarCertified && projectionAttempted) {
      for (const item of changedQueues) {
        if (item.remainingCodedRows !== 0 ||
          !item.queue.every((row) => normalizedRowCache.has(row) && !requiredToolingCodesFromPlan(row).length) ||
          protectedQueueSortKey(item.queue) === undefined) continue;
        const index = item.candidateIndex;
        for (const row of item.queue) waitingRows.delete(row);
        candidates.splice(index, 1);
        frontierStates.splice(index, 1);
        for (let retained = index; retained < candidates.length; retained += 1)
          candidates[retained]!.item.candidateIndex = retained;
        changedQueues.delete(item);
      }
      if (!candidates.length) break;
    }
    const replacements: QueueCandidate[] = [];
    for (const row of changedToolingRows) {
      // Slot changes affect queue readiness; lifecycle and priority facts remain
      // fixed throughout this rescheduling pass.
      const facts = currentPlanningFacts?.get(row);
      if (facts) delete facts.queueReadyDate;
      setPlanningRowField(row, "toolingNextAvailableDate", toolingHeld(row) ? "" : toolingReadyDate(row, slots));
      changedQueues.add(queueByRow.get(row)!);
    }
    changedToolingRows.clear();
    // Only a consumed queue or a changed shared-tool slot can change a waiting
    // candidate. Keep every other candidate in its original global position;
    // the pair-dependent comparator still sees the exact same stable sequence.
    for (const item of changedQueues) {
      const key = JSON.stringify([
        item.state,
        item.nextDate,
        item.previousKey,
        item.codes.map((code) => slots.get(code)?.[0] ?? ""),
      ]);
      let transition = activePlanningKernel?.queueTransitions.get(key);
      if (!transition) {
        const row = takeNextMachineQueueRow([...item.queue], item.nextDate, item.previousKey, currentPlanningProductionDate(planningCalendar));
        const rowIndex = item.queue.indexOf(row);
        const remainingKey = `${item.state},${rowIndex}`;
        const remainingState = activePlanningKernel?.remainingQueues.get(remainingKey) ?? ++nextPlanningState;
        activePlanningKernel?.remainingQueues.set(remainingKey, remainingState);
        transition = { rowIndex, state: ++nextPlanningState, remainingState };
        activePlanningKernel?.queueTransitions.set(key, transition);
      }
      const candidate: QueueCandidate = {
        item,
        row: item.queue[transition.rowIndex]!,
        state: transition.state,
        remainingState: transition.remainingState,
      };
      if (!scalarCertified) pendingGuards.add(candidate);
      replacements.push(candidate);
      candidates[item.candidateIndex] = candidate;
      if (activeSimulationResources) {
        // Preserve the original first-read order: alias maps are captured lazily.
        candidateHeld(candidate);
        candidateDate(candidate);
      } else frontierStates[item.candidateIndex] = candidateSortState(candidate).id;
    }
    changedQueues.clear();
    if (!projectionAttempted && afterFirstPop) {
      projectionAttempted = true;
      const focus = early.focusProjected ? undefined : independentSimulationFocusMachines(details, machineRows);
      if (focus) {
        const queueMachines = new Map<(typeof queues)[number], string>();
        let independent = true;
        for (const [row, item] of queueByRow) {
          const machine = canonicalKey(rowText(row, "machine"));
          queueMachines.set(item, machine);
          if (!focus.has(machine) && (!activeSimulationResources!.protectedMutations.has(row) || !planningMeta(row).simulationReservation))
            independent = false;
        }
        // Use all ORIGINAL queued users, including the first consumed row.
        const retainedQueues = scalarCertified
          ? new Set(queues.filter((item) => focus.has(queueMachines.get(item)!))) : undefined;
        if (retainedQueues) {
          // Scalar order preserves the retained winner sequence across shared
          // tools. Include every original user transitively, even consumed rows.
          for (const item of retainedQueues)
            for (const code of item.codes)
              for (const user of toolingDependents.get(code) ?? [])
                retainedQueues.add(queueByRow.get(user)!);
        } else {
          for (const item of queues) if (focus.has(queueMachines.get(item)!))
            for (const code of item.codes)
              for (const user of toolingDependents.get(code) ?? [])
                if (queueByRow.get(user) !== item) independent = false;
        }
        if (independent) {
          let retained = 0;
          for (let index = 0; index < candidates.length; index += 1) {
            const candidate = candidates[index]!;
            if (retainedQueues ? !retainedQueues.has(candidate.item) : !focus.has(queueMachines.get(candidate.item)!)) {
              removeGuard(candidate);
              for (const row of candidate.item.queue) waitingRows.delete(row);
            } else {
              candidates[retained] = candidate;
              frontierStates[retained] = frontierStates[index]!;
              candidate.item.candidateIndex = retained++;
            }
          }
          if (retained !== candidates.length) {
            // Local independence supersedes the narrower whole-cohort suffix
            // certificate. Keep the retained sequence and rebuild its heap.
            suffixTracking = undefined;
            for (const candidate of heap) candidate.heapIndex = undefined;
            heap.length = 0;
            heapActive = false;
            candidates.length = retained;
            frontierStates.length = retained;
            if (!retained) break;
          }
        }
      }
    }
    if (suffixTracking && (suffixTracking.scalarOrder || (!suffixTracking.unsafe && suffixTracking.scores.size <= 1))) {
      scalarCertified = true;
      // The whole-suffix scalar certificate covers every future frontier.
      // No-code protected pops only advance private machine date/key state.
      suffixTracking = undefined;
      let retained = 0;
      for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index]!;
        const queue = candidate.item.queue;
        if (queue.every((row) => normalizedRowCache.has(row) && !requiredToolingCodesFromPlan(row).length) &&
          protectedQueueSortKey(queue) !== undefined) {
          removeGuard(candidate);
          for (const row of queue) waitingRows.delete(row);
        } else {
          candidates[retained] = candidate;
          frontierStates[retained] = frontierStates[index]!;
          candidate.item.candidateIndex = retained++;
        }
      }
      if (retained !== candidates.length) {
        // Rebuild once from the retained stable sequence; discard old indices.
        for (const candidate of heap) candidate.heapIndex = undefined;
        heap.length = 0;
        heapActive = false;
        candidates.length = retained;
        frontierStates.length = retained;
        if (!retained) break;
      }
    }
    let winner: number;
    if (heapEligible()) {
      if (!heapActive) {
        // Enter a proven-safe interval; retain original queue ordinals for ties.
        for (const candidate of candidates) heapInsert(candidate);
        heapActive = true;
      } else for (const candidate of replacements) heapInsert(candidate);
      winner = heap[0]!.item.candidateIndex;
      // A consumed row is about to mutate, so remove it before scheduling.
      heapRemove(heap[0]);
    } else {
      if (heapActive) {
        for (const candidate of heap) candidate.heapIndex = undefined;
        heap.length = 0;
        heapActive = false;
      }
      // Unsafe cohorts retain the original sequence, stable native sort and
      // exact frontier replay, including non-transitive pair-specific rules.
      const frontier = activeSimulationResources
        ? candidates.map(candidate => candidateSortState(candidate).id).join(",")
        : frontierStates.join(",");
      const cachedWinner = activePlanningKernel?.frontiers.get(frontier);
      if (cachedWinner !== undefined) winner = cachedWinner;
      else {
        const ordered = [...candidates].sort(compareCandidates);
        winner = candidates.indexOf(ordered[0]!);
        activePlanningKernel?.frontiers.set(frontier, winner);
      }
    }
    const { item, row, remainingState } = candidates[winner]!;
    if (activeSimulationResources && requiredToolingCodesFromPlan(row).length) item.remainingCodedRows -= 1;
    item.queue.splice(item.queue.indexOf(row), 1);
    item.state = remainingState;
    waitingRows.delete(row);
    if (!suffixPrepared) {
      suffixPrepared = true;
      suffixTracking = prepareSuffix();
      scalarCertified ||= suffixTracking?.scalarOrder === true;
    } else if (suffixTracking) {
      const guard = suffixTracking.guards.get(row)!;
      suffixTracking.guards.delete(row);
      const count = suffixTracking.scores.get(guard.score)! - 1;
      if (count) suffixTracking.scores.set(guard.score, count);
      else suffixTracking.scores.delete(guard.score);
      suffixTracking.unsafe -= Number(guard.unsafe);
    }
    if (item.queue.length) changedQueues.add(item);
    else {
      removeGuard(candidates[winner]);
      candidates.splice(winner, 1);
      frontierStates.splice(winner, 1);
      for (let index = winner; index < candidates.length; index += 1)
        candidates[index]!.item.candidateIndex = index;
    }
    if (planningMeta(row).simulationReservation) {
      const release = nextMachineAvailableDate(rowText(row, "plannedProductionEndDate"));
      item.nextDate = maxDateValue(item.nextDate, release);
      item.previousKey = scheduleRowKey(row);
      for (const code of requiredToolingCodesFromPlan(row)) {
        const resourceSlots = slots.get(code);
        if (resourceSlots?.length) {
          resourceSlots[0] = maxDateValue(resourceSlots[0] ?? "", release);
          resourceSlots.sort();
          for (const dependent of toolingDependents.get(code) ?? []) {
            if (waitingRows.has(dependent)) changedToolingRows.add(dependent);
          }
        }
      }
      continue;
    }
    if (row.toolingPlanBlocked) continue;
    let machineNextDate = item.nextDate;
    const transitionKey = JSON.stringify([
      versions.get(row),
      machineNextDate,
      row.toolingNextAvailableDate,
      toolingReadyDate(row, slots),
      row.machineUnavailableReason,
      row.plannerActionRequired,
    ]);
    const previousTransition = activePlanningKernel?.rowTransitions.get(transitionKey);
    if (previousTransition) {
      if (!normalizedRowCache.has(row) && previousTransition.normalized)
        setToolingPreparationNormalized(row, previousTransition.normalized);
      for (const [field, value] of Object.entries(previousTransition.fields)) setPlanningRowField(row, field, value);
      item.nextDate = previousTransition.nextDate;
      item.previousKey = scheduleRowKey(row);
    } else {
      {
        const previousFields = new Map(scheduledRowFields
          .filter((field) => Object.hasOwn(row, field))
          .map((field) => [field, row[field]]));
        const meta = planningMeta(row);
        const lockedStartDate = lockedProductionStartDate(row);
        const productionActualStartDate = actualProductionStartDate(meta);
        const rmReplanRequired = rowValue(row, "rmReplanRequired") === true;
        const planningActualStartDate = rmReplanRequired ? "" : productionActualStartDate;
        const readyDate = meta.readyDate || parseDate(rowText(row, "setupPlannedDate")) || "";
        const toolingDate = toolingHeld(row) ? "" : toolingReadyDate(row, slots);
        const currentUnstartedForecastDate = staleUnstartedForecastStartDate(row, planningCalendar);
        let plannedStartDate = maxDateValue(
          readyDate,
          lockedStartDate,
          machineNextDate,
          toolingDate,
          currentUnstartedForecastDate,
        );
        const setupCompletionDate = parseDate(
          rowText(row, "setupCompletionDate", "completionDate", "setupCompletedOn"),
        );
        const unenteredProductionStartDate = unenteredProductionForecastStartDate(row, planningCalendar);
        let plannedProductionStartDate =
          planningActualStartDate &&
          (!requiredToolingCodesFromPlan(row).length || toolingHeld(row) || shopFloorRowIsComplete(row))
            ? planningActualStartDate
            : maxDateValue(
                plannedStartDate,
                setupCompletionDate,
                unenteredProductionStartDate,
                meta.earlyProductionReadyDate ?? "",
              );
        let plannedProductionEndDate = maxDateValue(
          plannedProductionEnd(
            plannedProductionStartDate,
            meta.orderPcs ?? 0,
            meta.cycle,
            meta.productionActual,
            planningCalendar,
          ),
          meta.minimumProductionEndDate ?? "",
          liveRunningMinimumEndDate(row, planningCalendar),
        );
        const unavailableDelay = machineUnavailableProductionDelay(
          row,
          plannedProductionStartDate,
          plannedProductionEndDate,
          planningCalendar,
        );
        if (!planningActualStartDate && unavailableDelay.productionStartDate) {
          plannedProductionStartDate = unavailableDelay.productionStartDate;
          if (machineUnavailableCanMoveSetupDate(row))
            plannedStartDate = maxDateValue(plannedStartDate, plannedProductionStartDate);
          plannedProductionEndDate = maxDateValue(
            plannedProductionEnd(
              plannedProductionStartDate,
              meta.orderPcs ?? 0,
              meta.cycle,
              meta.productionActual,
              planningCalendar,
            ),
            meta.minimumProductionEndDate ?? "",
            liveRunningMinimumEndDate(row, planningCalendar),
          );
        } else if (planningActualStartDate && unavailableDelay.window) {
          plannedProductionEndDate = maxDateValue(
            plannedProductionEndDate,
            machineUnavailableRemainingProductionEnd(row, unavailableDelay.window, planningCalendar),
          );
        }
        if (shopFloorRowIsComplete(row)) {
          plannedProductionEndDate =
            parseDate(rowText(row, "actualCompletionDate", "shopFloorUpdatedAt")) || plannedProductionEndDate;
        }
        if (unavailableDelay.window) {
          setPlanningRowField(row, "machineUnavailableReason", machineUnavailableMessage(unavailableDelay.window));
          setPlanningRowField(
            row,
            "plannerActionRequired",
            uniqueTextValues([rowText(row, "plannerActionRequired"), rowText(row, "machineUnavailableReason")]).join(
              "; ",
            ),
          );
        }
        setPlanningRowField(row, "plannedDate", dateLabel(plannedStartDate));
        setPlanningRowField(row, "setupPlannedDate", dateLabel(plannedStartDate));
        setPlanningRowField(row, "plannedStartDate", dateLabel(plannedStartDate));
        setPlanningRowField(row, "plannedCompletionDate", dateLabel(plannedStartDate));
        setPlanningRowField(row, "plannedProductionStartDate", dateLabel(plannedProductionStartDate));
        setPlanningRowField(row, "plannedProductionEndDate", dateLabel(plannedProductionEndDate));
        setPlanningRowField(
          row,
          "planVsActual",
          setupPlanVsActual(
            plannedStartDate,
            parseDate(rowText(row, "setupCompletionDate")) || rowText(row, "setupCompletionDate"),
          ),
        );
        // Completed work has already released the machine, including today.
        // Forecast/running work still reserves its full planned production day.
        const releasedDate = shopFloorRowIsComplete(row)
          ? maxDateValue(plannedProductionEndDate || plannedStartDate, currentPlanningProductionDate(planningCalendar))
          : nextMachineAvailableDate(plannedProductionEndDate || plannedStartDate);
        machineNextDate = maxDateValue(machineNextDate, releasedDate);
        item.nextDate = machineNextDate;
        item.previousKey = scheduleRowKey(row);
        const fields: Record<string, unknown> = {};
        // Replaying the same input only needs the fields this transition
        // changed. Stable dates need no assignment or fact invalidation.
        for (const field of scheduledRowFields)
          if (Object.hasOwn(row, field) &&
            (!previousFields.has(field) || !Object.is(previousFields.get(field), row[field])))
            fields[field] = row[field];
        activePlanningKernel?.rowTransitions.set(transitionKey, {
          fields,
          nextDate: machineNextDate,
          normalized: normalizedRowCache.get(row),
        });
      }
    }
    if (!shopFloorRowIsComplete(row) && (toolingHeld(row) || safeNumber(row.pendingGoodQty) > 0)) {
      for (const code of requiredToolingCodesFromPlan(row)) {
        const resourceSlots = slots.get(code)!;
        if (resourceSlots.length) {
          const previousDate = resourceSlots[0];
          resourceSlots[0] = item.nextDate;
          resourceSlots.sort();
          if (resourceSlots[0] !== previousDate) {
            for (const dependent of toolingDependents.get(code) ?? []) {
              if (waitingRows.has(dependent)) changedToolingRows.add(dependent);
            }
          }
        }
      }
    }
  }
  return details;
}

function compareMachineQueuePriority(a: Record<string, unknown>, b: Record<string, unknown>) {
  const aScore = safeNumber(rowValue(a, "plannerPriorityScore"));
  const scoreDiff = safeNumber(rowValue(b, "plannerPriorityScore")) - aScore;
  if (scoreDiff || aScore <= 0) return scoreDiff;
  const machine = canonicalKey(rowText(a, "machine", "machineNo"));
  // Decision time orders equal priorities within their physical queue only.
  if (!machine || machine !== canonicalKey(rowText(b, "machine", "machineNo"))) return 0;
  return (Date.parse(rowText(b, "priorityDecisionAt")) || 0) - (Date.parse(rowText(a, "priorityDecisionAt")) || 0);
}

function machineQueueSort(a: Record<string, unknown>, b: Record<string, unknown>) {
  const continuityHistory = Number(shopFloorRowIsComplete(b) && planningMeta(b).continuityProtected)
    - Number(shopFloorRowIsComplete(a) && planningMeta(a).continuityProtected);
  if (continuityHistory) return continuityHistory;
  const aActualStart = lockedProductionStartDate(a);
  const bActualStart = lockedProductionStartDate(b);
  const priorityDiff = compareMachineQueuePriority(a, b);
  const aHeldBeforeB = priorityKeepsRowBefore(b, a);
  const bHeldBeforeA = priorityKeepsRowBefore(a, b);
  if (aHeldBeforeB && !bHeldBeforeA) return -1;
  if (bHeldBeforeA && !aHeldBeforeB) return 1;
  const allowedPriorityDiff = priorityDiff > 0
    ? (canPriorityPreempt(a, b) ? priorityDiff : 0)
    : priorityDiff < 0
      ? (canPriorityPreempt(b, a) ? priorityDiff : 0)
      : 0;
  if (allowedPriorityDiff) return allowedPriorityDiff;
  const aPlanOverridePreemptsB = planOverridePlacesRowBeforeStoppedRow(a, b);
  const bPlanOverridePreemptsA = planOverridePlacesRowBeforeStoppedRow(b, a);
  if (aPlanOverridePreemptsB && !bPlanOverridePreemptsA) return -1;
  if (bPlanOverridePreemptsA && !aPlanOverridePreemptsB) return 1;
  if (aActualStart || bActualStart) {
    if (aActualStart && bActualStart) return aActualStart.localeCompare(bActualStart);
    return aActualStart ? -1 : 1;
  }
  const stateRankDiff = priorityQueueStateRank(a) - priorityQueueStateRank(b);
  if (stateRankDiff) return stateRankDiff;
  const familyTargetDiff = compareFamilyIdleGapSortDates(a, b);
  if (familyTargetDiff) return familyTargetDiff;
  // Half-processed material first, then the older customer PO, once its RM is in.
  const waitingDiff = compareSetupThenPo(a, b);
  if (waitingDiff) return waitingDiff;
  // Then oldest RM first: the 25-day deadline follows the RM inward date.
  const aDeadline = planningMeta(a).queueDeadline;
  const bDeadline = planningMeta(b).queueDeadline;
  return (aDeadline && bDeadline ? aDeadline.localeCompare(bDeadline) : 0) ||
    machineQueueSortDate(a).localeCompare(machineQueueSortDate(b)) ||
    compareNumericText(rowText(a, "jcNo"), rowText(b, "jcNo")) ||
    numericSort(rowText(a, "setupNo"), rowText(b, "setupNo"));
}

function applyMachineUnavailableQueuePlacementOrder(queue: Array<Record<string, unknown>>) {
  // Replay reviewed placements in decision order so the latest queue choice wins.
  const placementTargets = queue.filter(machineUnavailableHasQueuePlacement)
    .sort((left, right) => safeNumber(left.machineUnavailableQueuePlacementAt) - safeNumber(right.machineUnavailableQueuePlacementAt));
  let ordered = [...queue];
  for (const target of placementTargets) {
    const remaining = ordered.filter((row) => row !== target);
    const rowsBeforeTarget = remaining.filter((row) => shouldHoldMachineQueuePosition(row, target));
    const rowsAfterTarget = remaining.filter((row) => !shouldHoldMachineQueuePosition(row, target));
    ordered = [...rowsBeforeTarget, target, ...rowsAfterTarget];
  }
  return ordered;
}

function machineUnavailableKeepsRowBefore(targetRow: Record<string, unknown>, blockingRow: Record<string, unknown>) {
  return machineUnavailableQueueBeforeSetupsForSort(targetRow).some((queueBefore) => machineUnavailableQueueBeforeMatchesRow(queueBefore, blockingRow));
}

function reviewedMachineQueueOrder(a: Record<string, unknown>, b: Record<string, unknown>) {
  const aPlaced = machineUnavailableHasQueuePlacement(a);
  const bPlaced = machineUnavailableHasQueuePlacement(b);
  if (!aPlaced && !bPlaced) return undefined;
  const aPlacementAt = aPlaced ? safeNumber(a.machineUnavailableQueuePlacementAt) : 0;
  const bPlacementAt = bPlaced ? safeNumber(b.machineUnavailableQueuePlacementAt) : 0;
  const placementAt = Math.max(aPlacementAt, bPlacementAt);
  const aPriorityAt = Date.parse(rowText(a, "priorityDecisionAt")) || 0;
  const bPriorityAt = Date.parse(rowText(b, "priorityDecisionAt")) || 0;
  if (Math.max(aPriorityAt, bPriorityAt) > placementAt) {
    const latest = aPriorityAt >= bPriorityAt ? a : b;
    const other = latest === a ? b : a;
    const direction = latest === a ? 1 : -1;
    if (priorityKeepsRowBefore(latest, other)) return direction;
    if (canPriorityPreempt(other, latest)) return -direction;
    if (canPriorityPreempt(latest, other)) return direction;
  }
  if (aPlaced && (!bPlaced || aPlacementAt > bPlacementAt))
    return machineUnavailableKeepsRowBefore(a, b) ? 1 : -1;
  if (bPlaced && (!aPlaced || bPlacementAt > aPlacementAt))
    return machineUnavailableKeepsRowBefore(b, a) ? -1 : 1;
  return undefined;
}

function machineUnavailablePlacesRowBefore(targetRow: Record<string, unknown>, otherRow: Record<string, unknown>) {
  if (!machineUnavailableHasQueuePlacement(targetRow)) return false;
  if (scheduleRowKey(targetRow) === scheduleRowKey(otherRow)) return false;
  if (canonicalKey(rowText(targetRow, "machine", "machineNo")) !== canonicalKey(rowText(otherRow, "machine", "machineNo"))) return false;
  const reviewedOrder = reviewedMachineQueueOrder(targetRow, otherRow);
  if (reviewedOrder !== undefined) return reviewedOrder < 0;
  return !machineUnavailableKeepsRowBefore(targetRow, otherRow);
}

function calculateMachineUnavailableHasQueuePlacement(row: Record<string, unknown>) {
  return rowValue(row, "machineUnavailableQueuePlacementTarget") === true || rowText(row, "machineUnavailableQueuePlacementTarget").toLowerCase() === "true";
}

function calculateMachineUnavailableQueueBeforeSetupsForSort(row: Record<string, unknown>): MachineUnavailableQueueBeforeSetup[] {
  const raw = row.machineUnavailableQueueBeforeSetups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => ({
      jcNo: canonicalKey(rowText(item, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
      setupNo: canonicalKey(rowText(item, "setupNumber", "setupNo", "SETUP NO", "setup")),
      machine: canonicalKey(rowText(item, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
    }))
    .filter((item) => item.jcNo && item.setupNo && item.machine);
}

function machineUnavailableQueueBeforeMatchesRow(queueBefore: MachineUnavailableQueueBeforeSetup, row: Record<string, unknown>) {
  return queueBefore.jcNo === canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"))
    && plannerSetupKey(queueBefore.setupNo) === plannerSetupKey(rowText(row, "setupNo", "SETUP NO", "SETUP"))
    && (!queueBefore.machine || queueBefore.machine === canonicalKey(rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO")));
}
function shopFloorSupersedesStop(row: Record<string, unknown>, decisionAt: unknown) {
  const stage = rowText(row, "shopFloorStage");
  if (!stage || stage === "planned") return false;
  // A finished setup cannot be stopped, however its completion was backdated.
  if (stage === "item_complete") return true;
  const workflowTime = Date.parse(rowText(row, "shopFloorUpdatedAt"));
  const decisionTime = Date.parse(String(decisionAt ?? ""));
  return Number.isFinite(workflowTime) && Number.isFinite(decisionTime) && workflowTime > decisionTime;
}

function applyPlanOverrideInterruptionQuantities(details: Array<Record<string, unknown>>) {
  const stopOverrides = details.filter((row) => planOverrideInterruptedSetups(row).length > 0);
  let jobIndex: OverrideJobIndex | undefined;
  if (stopOverrides.length && activePlanningKernel) {
    jobIndex = activePlanningKernel.overrideJobIndexes.get(details);
    if (!jobIndex || jobIndex.generation !== activePlanningKernel.jcNoGeneration) {
      const rowsByCanonicalJob: NonNullable<OverrideJobIndex["rowsByCanonicalJob"]> = new Map();
      const eligible = details.every((row, index) => {
        const descriptor = Object.getOwnPropertyDescriptor(row, "jcNo");
        if (Object.getPrototypeOf(row) !== Object.prototype || !descriptor || !("value" in descriptor)
          || typeof descriptor.value !== "string" || descriptor.value === "") return false;
        const job = canonicalKey(descriptor.value);
        const entries = rowsByCanonicalJob.get(job) ?? [];
        entries.push({ row, index });
        rowsByCanonicalJob.set(job, entries);
        return true;
      });
      jobIndex = { generation: activePlanningKernel.jcNoGeneration, rowsByCanonicalJob: eligible ? rowsByCanonicalJob : undefined };
      activePlanningKernel.overrideJobIndexes.set(details, jobIndex);
    }
  }
  let preparation = activePlanningKernel?.overridePreparation.get(details);
  if (!preparation && activePlanningKernel) {
    preparation = new Map();
    activePlanningKernel.overridePreparation.set(details, preparation);
  }
  for (const overrideRow of stopOverrides) {
    const setupInterruptions = planOverrideInterruptedSetups(overrideRow);
    const raw = overrideRow.planOverrideInterruptedSetups || overrideRow.interruptedSetups;
    let prepared = preparation?.get(overrideRow);
    if (!prepared || prepared.raw !== raw) {
      prepared = { raw, rows: [], matches: [] };
      preparation?.set(overrideRow, prepared);
    }
    if (prepared.jobIndex !== jobIndex) {
      const entries = new Map<number, { row: Record<string, unknown>; index: number }>();
      for (const interruption of setupInterruptions) {
        for (const entry of jobIndex?.rowsByCanonicalJob?.get(interruption.jcNo) ?? []) entries.set(entry.index, entry);
      }
      prepared.jobIndex = jobIndex;
      prepared.candidates = jobIndex?.rowsByCanonicalJob
        ? [...entries.values()].sort((a, b) => a.index - b.index).map(entry => entry.row)
        : undefined;
      prepared.rows = [];
      prepared.matches = [];
    }
    const candidates = prepared.candidates ?? details;
    let changed = prepared.rows.length !== candidates.length;
    candidates.forEach((row, index) => {
      const previous = prepared.rows[index];
      // Matching reads only these identity aliases and the captured fallback
      // map. Scheduling dates, quantities and metadata cannot change a match.
      if (previous?.row === row && previous.normalized === normalizedRowCache.get(row)
        && interruptionIdentityFields.every((field, fieldIndex) => Object.is(row[field], previous.identity[fieldIndex]))) return;
      const match = setupInterruptions.find((interruption) => priorityInterruptionMatchesRow(interruption, row));
      prepared.rows[index] = { row, identity: interruptionIdentityFields.map(field => row[field]), normalized: normalizedRowCache.get(row), match };
      changed = true;
    });
    if (changed) {
      prepared.rows.length = candidates.length;
      prepared.matches = prepared.rows.filter((entry) => entry.match !== undefined);
    }
    // The raw interruption list and its items are input facts, never mutated
    // by this kernel. Keep first-match and override/detail effect order; live
    // quantities and workflow supersession are deliberately not cached.
    for (const { row, match: matchingInterruption } of prepared.matches) {
      if (!matchingInterruption || shopFloorSupersedesStop(row, overrideRow.planOverrideDecisionAt)) continue;
      const meta = planningMeta(row);
      if (!meta.productionActual && matchingInterruption.finishedQty > 0) {
        const actualDate = parseDate(rowText(row, "setupPlannedDate")) || "";
        setPlanningMetaField(row, "productionActual", {
          machine: rowText(row, "machine"),
          startDate: actualDate,
          latestDate: actualDate,
          outputQty: matchingInterruption.finishedQty,
          actualQty: matchingInterruption.finishedQty,
          rows: 1,
          dates: new Set(actualDate ? [actualDate] : []),
        });
        setPlanningRowField(row, "rawOutputQty", round(matchingInterruption.finishedQty));
        setPlanningRowField(row, "rawActualQty", round(matchingInterruption.finishedQty));
      }
      const actualQty = meta.productionActual?.actualQty ?? 0;
      setPlanningRowField(row, "planOverrideStoppedByJcNo", rowText(overrideRow, "target", "jcNo"));
      setPlanningRowField(row, "planOverrideRemainingQty", round(Math.min(safeNumber(row.setupRemainingQty), Math.max((meta.totalOrderPcs ?? meta.orderPcs ?? safeNumber(rowValue(row, "orderPcs"))) - actualQty, 0))));
      setPlanningRowField(row, "runningStatus", "Planner stopped");
      setPlanningRowField(row, "shopFloorStage", "planned");
      setPlanningRowField(row, "shopFloorStageLabel", "Planner stopped");
    }
  }
}

function calculatePlanOverrideInterruptedSetups(row: Record<string, unknown>) {
  const raw = row.planOverrideInterruptedSetups || row.interruptedSetups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => ({
      jcNo: canonicalKey(rowText(item, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
      setupNo: canonicalKey(rowText(item, "setupNumber", "setupNo", "SETUP NO", "setup")),
      machine: canonicalKey(rowText(item, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
      finishedQty: safeNumber(rowValue(item, "finishedQuantity", "finishedQty", "FINISHED QTY", "producedQty", "PRODUCED QTY")),
    }))
    .filter((item) => item.jcNo && item.setupNo);
}

function planOverridePlacesRowBeforeStoppedRow(targetRow: Record<string, unknown>, blockingRow: Record<string, unknown>) {
  if (shopFloorSupersedesStop(blockingRow, targetRow.planOverrideDecisionAt)) return false;
  if (!machineUnavailableHasQueuePlacement(targetRow)) return false;
  if (scheduleRowKey(targetRow) === scheduleRowKey(blockingRow)) return false;
  if (canonicalKey(rowText(targetRow, "machine", "machineNo")) !== canonicalKey(rowText(blockingRow, "machine", "machineNo"))) return false;
  if (machineUnavailableKeepsRowBefore(targetRow, blockingRow)) return false;
  return planOverrideInterruptedSetups(targetRow).some((interruption) =>
    priorityInterruptionMatchesRow(interruption, blockingRow),
  );
}

function applyPriorityInterruptionQuantities(details: Array<Record<string, unknown>>) {
  const stopApprovals = details.filter((row) => priorityApprovalMode(row) === "allow_stop_running" && priorityApprovalHasFinishedQty(row));
  for (const approval of stopApprovals) {
    for (const row of details) {
      if (!priorityInterruptsRow(approval, row)) continue;
      const meta = planningMeta(row);
      const actualQty = meta.productionActual?.actualQty ?? 0;
      setPlanningRowField(row, "priorityStoppedByJcNo", rowText(approval, "jcNo"));
      setPlanningRowField(row, "priorityRemainingQty", round(Math.min(safeNumber(row.setupRemainingQty), Math.max((meta.totalOrderPcs ?? meta.orderPcs ?? safeNumber(rowValue(row, "orderPcs"))) - actualQty, 0))));
    }
  }
}

function canPriorityPreempt(blockingRow: Record<string, unknown>, priorityRow: Record<string, unknown>) {
  if (compareMachineQueuePriority(priorityRow, blockingRow) >= 0) return false;
  const state = priorityQueueState(blockingRow);
  if (state === "idle") return !priorityKeepsRowBefore(priorityRow, blockingRow);
  const mode = priorityApprovalMode(priorityRow);
  if (state === "started_not_running") {
    if (mode !== "allow_started_not_running" && mode !== "allow_stop_running") return false;
    return priorityInterruptedSetups(priorityRow).length ? priorityInterruptsRow(priorityRow, blockingRow) : true;
  }
  return mode === "allow_stop_running" && priorityInterruptsRow(priorityRow, blockingRow) && priorityInterruptionHasFinishedQty(priorityRow, blockingRow);
}

function priorityInterruptsRow(priorityRow: Record<string, unknown>, row: Record<string, unknown>) {
  if (shopFloorSupersedesStop(row, priorityRow.priorityDecisionAt)) return false;
  const setupInterruptions = priorityInterruptedSetups(priorityRow);
  if (setupInterruptions.length) return setupInterruptions.some((interruption) => priorityInterruptionMatchesRow(interruption, row));

  const stoppedJc = canonicalKey(rowText(priorityRow, "priorityInterruptedJcNo", "interruptedJcNo", "STOPPED JC NO"));
  if (!stoppedJc || stoppedJc !== canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"))) return false;
  const stoppedSetup = plannerSetupKey(rowText(priorityRow, "priorityInterruptedSetupNo", "interruptedSetupNo", "STOPPED SETUP NO"));
  const stoppedMachine = canonicalKey(rowText(priorityRow, "priorityInterruptedMachine", "interruptedMachine", "STOPPED MACHINE"));
  if (stoppedSetup && stoppedSetup !== plannerSetupKey(rowText(row, "setupNo", "SETUP NO", "SETUP"))) return false;
  if (stoppedMachine && stoppedMachine !== canonicalKey(rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO"))) return false;
  return true;
}

function calculatePriorityInterruptedSetups(priorityRow: Record<string, unknown>) {
  const raw = priorityRow.interruptedSetups || priorityRow.priorityInterruptedSetups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => ({
      jcNo: canonicalKey(rowText(item, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
      setupNo: canonicalKey(rowText(item, "setupNumber", "setupNo", "SETUP NO", "setup")),
      machine: canonicalKey(rowText(item, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
      finishedQty: safeNumber(rowValue(item, "finishedQuantity", "finishedQty", "FINISHED QTY")),
    }))
    .filter((item) => item.jcNo && item.setupNo);
}


function calculatePriorityQueueBeforeSetups(priorityRow: Record<string, unknown>) {
  const raw = priorityRow.queueBeforeSetups || priorityRow.priorityQueueBeforeSetups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => ({
      targetSetupNo: canonicalKey(rowText(item, "targetSetupNumber", "targetSetupNo", "TARGET SETUP NO", "targetSetup", "prioritySetupNo")),
      jcNo: canonicalKey(rowText(item, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
      setupNo: canonicalKey(rowText(item, "setupNumber", "setupNo", "SETUP NO", "setup")),
      machine: canonicalKey(rowText(item, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
    }))
    .filter((item) => item.targetSetupNo && item.jcNo && item.setupNo);
}

function priorityKeepsRowBefore(priorityRow: Record<string, unknown>, blockingRow: Record<string, unknown>) {
  const prioritySetupNo = plannerSetupKey(rowText(priorityRow, "setupNo", "SETUP NO", "SETUP"));
  return priorityQueueBeforeSetups(priorityRow).some((queueBefore) =>
    plannerSetupKey(queueBefore.targetSetupNo) === prioritySetupNo && priorityQueueBeforeMatchesRow(queueBefore, blockingRow),
  );
}

function priorityQueueBeforeMatchesRow(queueBefore: ReturnType<typeof priorityQueueBeforeSetups>[number], row: Record<string, unknown>) {
  return queueBefore.jcNo === canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"))
    && plannerSetupKey(queueBefore.setupNo) === plannerSetupKey(rowText(row, "setupNo", "SETUP NO", "SETUP"))
    && (!queueBefore.machine || queueBefore.machine === canonicalKey(rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO")));
}

function priorityInterruptionMatchesRow(interruption: ReturnType<typeof priorityInterruptedSetups>[number], row: Record<string, unknown>) {
  return interruption.jcNo === canonicalKey(rowText(row, "jcNo", "JC NO.", "JC NO"))
    && plannerSetupKey(interruption.setupNo) === plannerSetupKey(rowText(row, "setupNo", "SETUP NO", "SETUP"))
    && (!interruption.machine || interruption.machine === canonicalKey(rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO")));
}

function priorityApprovalHasFinishedQty(priorityRow: Record<string, unknown>) {
  const setupInterruptions = priorityInterruptedSetups(priorityRow);
  if (!setupInterruptions.length) return safeNumber(rowValue(priorityRow, "priorityInterruptedFinishedQty")) > 0;
  return true;
}

function priorityInterruptionHasFinishedQty(priorityRow: Record<string, unknown>, blockingRow: Record<string, unknown>) {
  const setupInterruptions = priorityInterruptedSetups(priorityRow);
  if (!setupInterruptions.length) return safeNumber(rowValue(priorityRow, "priorityInterruptedFinishedQty")) > 0;
  return setupInterruptions.some((interruption) => priorityInterruptionMatchesRow(interruption, blockingRow));
}

function priorityQueueStateRank(row: Record<string, unknown>) {
  const state = priorityQueueState(row);
  if (state === "running") return 0;
  if (state === "started_not_running") return 1;
  return 2;
}

function calculatePriorityQueueState(row: Record<string, unknown>) {
  if (rowText(row, "runningStatus").toLowerCase() === "complete") return "idle";
  if (lockedProductionStartDate(row) || rowText(row, "runningStatus").toLowerCase() === "running") return "running";
  const stage = rowText(row, "shopFloorStage").toLowerCase();
  const runningStatus = rowText(row, "runningStatus").toLowerCase();
  if (stage && stage !== "planned" && stage !== "item_complete") return "started_not_running";
  if (runningStatus === "setup complete") return "started_not_running";
  return "idle";
}

function staleUnstartedForecastStartDate(row: Record<string, unknown>, planningCalendar: PlanningCalendar) {
  const meta = planningMeta(row);
  if (actualProductionStartDate(meta)) return "";
  if (rowText(row, "runningStatus").toLowerCase() === "complete") return "";
  if (setupLifecycleStageRank(rowText(row, "shopFloorStage")) >= setupLifecycleStageRank("setting")) return "";

  const today = currentPlanningProductionDate(planningCalendar);
  const materialReadyDate = meta.readyDate || parseDate(rowText(row, "setupPlannedDate", "plannedStartDate", "plannedDate"));
  return materialReadyDate && today && materialReadyDate < today ? today : "";
}

function unenteredProductionForecastStartDate(row: Record<string, unknown>, planningCalendar: PlanningCalendar) {
  const meta = planningMeta(row);
  if (actualProductionStartDate(meta)) return "";
  if (rowText(row, "runningStatus").toLowerCase() === "complete") return "";

  const today = currentPlanningProductionDate(planningCalendar);
  if (setupLifecycleStageRank(rowText(row, "shopFloorStage")) >= setupLifecycleStageRank("setting")) return today;
  return staleUnstartedForecastStartDate(row, planningCalendar);
}

function liveRunningMinimumEndDate(row: Record<string, unknown>, planningCalendar: PlanningCalendar) {
  if (rowText(row, "priorityStoppedByJcNo")) return "";
  if (rowText(row, "runningStatus").toLowerCase() !== "running") return "";
  if (rowText(row, "shopFloorStage").toLowerCase() === "item_complete") return "";
  return addDays(currentPlanningProductionDate(planningCalendar), 0, planningCalendar);
}

function machineQueueSortDate(row: Record<string, unknown>) {
  const meta = planningMeta(row);
  const queueOrderDate = meta.queueOrderDate && maxDateValue(meta.queueOrderDate, rowText(row, "toolingNextAvailableDate"));
  return actualProductionStartDate(meta) || parseDate(rowText(row, "familyIdleGapTargetStart")) || queueOrderDate || queueReadyDate(row) || parseDate(rowText(row, "setupPlannedDate")) || "";
}

// A later setup whose recorded upstream WIP already lets it start.
function wipReadyDownstreamSetup(row: Record<string, unknown>) {
  const meta = planningMeta(row);
  return Boolean(meta.previousSetupNo) && meta.canPullForward === true;
}

function familyIdleGapSortDate(row: Record<string, unknown>) {
  return parseDate(rowText(row, "familyIdleGapTargetStart")) || "";
}

function compareFamilyIdleGapSortDates(a: Record<string, unknown>, b: Record<string, unknown>) {
  const aDate = familyIdleGapSortDate(a);
  const bDate = familyIdleGapSortDate(b);
  if (aDate && bDate) return aDate.localeCompare(bDate);
  if (aDate) return -1;
  if (bDate) return 1;
  return 0;
}

function actualProductionStartDate(meta: ReturnType<typeof planningMeta>) {
  return parseDate(meta.productionActual?.startDate) || "";
}

function calculateLockedProductionStartDate(row: Record<string, unknown>) {
  if (rowText(row, "runningStatus").toLowerCase() === "complete" || rowText(row, "shopFloorStage") === "planned") return "";
  const metaStart = actualProductionStartDate(planningMeta(row));
  if (metaStart) return metaStart;
  const rowActualStart = parseDate(rowText(row, "actualProductionStartDate", "actualStartDate"));
  if (rowActualStart) return rowActualStart;
  if (rowText(row, "runningStatus").toLowerCase() !== "running") return "";
  return parseDate(rowText(row, "setupCompletionDate", "completionDate", "setupCompletedOn", "plannedProductionStartDate")) || "";
}

function nextMachineAvailableDate(dateValue: string) {
  const date = parseDate(dateValue);
  return date ? addCalendarDays(date, 1) : "";
}

function takeNextMachineQueueRow(queue: Array<Record<string, unknown>>, machineNextDate: string, previousKey: string, today: string) {
  const continuityIndex = previousKey ? queue.findIndex(row => planningMeta(row).continuityAfter === previousKey
    && isQueueReady(row, machineNextDate)) : -1;
  if (continuityIndex >= 0 && !hasQueueBarrierBefore(queue, continuityIndex, queue[continuityIndex]!)) {
    return queue.splice(continuityIndex, 1)[0]!;
  }
  const first = queue[0]!;
  if (shopFloorRowIsComplete(first) && planningMeta(first).continuityProtected) return queue.shift()!;
  // An idle machine's first slot cannot be in the past: work ready by today competes for it.
  const currentSlotDate = machineNextDate || maxDateValue(earliestQueueReadyDate(queue), priorityQueueState(first) === "idle" ? today : "");
  if (isQueueReady(first, currentSlotDate)) return queue.shift()!;
  // A waiting setup whose own earlier setup is queued behind it on this
  // machine can never become ready: run the earlier setup first.
  const upstreamIndex = queue.findIndex((row, index) => index > 0 && isEarlierSetupOfSameJob(row, first));
  if (upstreamIndex > 0) return queue.splice(upstreamIndex, 1)[0]!;
  if (shouldReserveMachineQueueSlot(first, queue)) return queue.shift()!;
  const readyIndex = queue.findIndex((row, index) => {
    const meta = planningMeta(row);
    return index > 0 && meta.canPullForward !== false && isQueueReady(row, currentSlotDate) && !hasQueueBarrierBefore(queue, index, row);
  });
  if (readyIndex > 0) {
    const [readyRow] = queue.splice(readyIndex, 1);
    return readyRow!;
  }
  return queue.shift()!;
}

function isEarlierSetupOfSameJob(row: Record<string, unknown>, later: Record<string, unknown>) {
  return (
    rowText(row, "jcNo") === rowText(later, "jcNo") &&
    canonicalKey(rowText(row, "partCode")) === canonicalKey(rowText(later, "partCode")) &&
    rowText(row, "optionNumber") === rowText(later, "optionNumber") &&
    numericSort(
      setupStepKey(rowText(row, "setupNo"), rowText(row, "optionNumber")),
      setupStepKey(rowText(later, "setupNo"), rowText(later, "optionNumber")),
    ) < 0
  );
}

function shouldReserveMachineQueueSlot(first: Record<string, unknown>, queue: Array<Record<string, unknown>>) {
  if (priorityQueueState(first) !== "idle") return true;
  return shouldReservePriorityQueueSlot(first, queue);
}

function shouldHoldMachineQueuePosition(ahead: Record<string, unknown>, candidate: Record<string, unknown>) {
  if (priorityQueueState(ahead) !== "idle") return true;
  if (priorityQueueState(candidate) !== "idle") return false;
  const reviewedOrder = reviewedMachineQueueOrder(ahead, candidate);
  if (reviewedOrder !== undefined) return reviewedOrder < 0;
  if (machineUnavailableKeepsRowBefore(candidate, ahead)) return true;
  if (machineUnavailablePlacesRowBefore(candidate, ahead)) return false;
  // A reviewed placement ahead is also a barrier when filling an earlier gap.
  if (machineUnavailablePlacesRowBefore(ahead, candidate)) return true;
  return canPriorityPreempt(candidate, ahead);
}

function hasQueueBarrierBefore(queue: Array<Record<string, unknown>>, candidateIndex: number, candidate: Record<string, unknown>) {
  return queue.slice(0, candidateIndex).some((ahead) => shouldHoldMachineQueuePosition(ahead, candidate));
}

function shouldReservePriorityQueueSlot(first: Record<string, unknown>, queue: Array<Record<string, unknown>>) {
  if (safeNumber(rowValue(first, "plannerPriorityScore")) <= 0) return false;
  return queue.slice(1).some((row) => canPriorityPreempt(row, first));
}

function isQueueReady(row: Record<string, unknown>, currentSlotDate: string) {
  const readyDate = queueReadyDate(row);
  return Boolean(readyDate && currentSlotDate && readyDate <= currentSlotDate);
}

function calculateQueueReadyDate(row: Record<string, unknown>) {
  const meta = planningMeta(row);
  // A gap move fills the idle gap only; it must not start ahead of the gap.
  return maxDateValue(
    meta.readyDate || parseDate(rowText(row, "setupPlannedDate")) || "",
    rowText(row, "toolingNextAvailableDate"),
    parseDate(rowText(row, "familyIdleGapTargetStart")),
  );
}

function earliestQueueReadyDate(queue: Array<Record<string, unknown>>) {
  return queue.map(queueReadyDate).filter(Boolean).sort().at(0) ?? "";
}

function planningMeta(row: Record<string, unknown>) {
  return ((row as Record<string, unknown>).__planningMeta ?? {}) as {
    readyDate?: string;
    // When the setup's stock became ready; orders the queue while readyDate
    // still lets pulled-forward work start today.
    queueOrderDate?: string;
    // RM inward + 25 working days, for the whole route.
    queueDeadline?: string;
    // Customer PO date; RM inward date when the job has no PO date.
    queuePoDate?: string;
    // Machine shown in the last published plan.
    lastPlannedMachine?: string;
    baseReadyDate?: string;
    earlyProductionReadyDate?: string;
    minimumProductionEndDate?: string;
    canPullForward?: boolean;
    assignmentLocked?: boolean;
    simulationReservation?: boolean;
    previousSetupNo?: string;
    continuityAfter?: string;
    continuityProtected?: boolean;
    orderPcs?: number;
    totalOrderPcs?: number;
    carriedGoodQty?: number;
    upstreamConsumedQty?: number;
    cycle?: Record<string, unknown>;
    productionActual?: PlanningProductionActual;
    machineUnavailableWindows?: MachineUnavailableWindow[];
  };
}

function latestShopFloorStatusBySetup(rows: Record<string, unknown>[]) {
  const latest = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = setupChecklistKey({
      jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
      partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
      optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
      setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
      machine: rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO."),
    });
    if (!key) continue;
    const current = latest.get(key);
    const currentAt = current ? rowText(current, "completedAt", "createdAt") : "";
    const nextAt = rowText(row, "completedAt", "createdAt");
    if (!current || nextAt >= currentAt) latest.set(key, row);
  }
  return latest;
}

function shopFloorLockedMachinesForSetup(
  rows: Record<string, unknown>[],
  target: { jcNo: string; partCode: string; optionNumber: string; setupNo: string },
) {
  const targetKey = setupKeyWithoutMachine(target);
  if (!targetKey) return new Set<string>();
  const machines = new Set<string>();
  for (const row of rows) {
    if (setupLifecycleStageRank(rowText(row, "stage")) < setupLifecycleStageRank("raw_material_at_machine")) continue;
    const key = setupKeyWithoutMachine({
      jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
      partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
      optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
      setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
    });
    if (key !== targetKey) continue;
    const machine = rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO.");
    if (machine) machines.add(machine);
  }
  return machines;
}

function findShopFloorStatus(
  latest: Map<string, Record<string, unknown>>,
  target: { jcNo: string; partCode: string; optionNumber: string; setupNo: string; machine: string },
) {
  const key = setupChecklistKey(target);
  return key ? latest.get(key) : undefined;
}

const setupLifecycleStages = [
  "planned",
  "raw_material_at_machine",
  "presetting",
  "setting",
  "quality_approval",
  "trial_pieces",
  "trial_approval",
  "operator_started",
  "item_complete",
] as const;

type SetupLifecycleStage = typeof setupLifecycleStages[number];

function effectiveShopFloorStage(
  shopFloorStatus: Record<string, unknown> | undefined,
  productionActual: { rows: number } | undefined,
): SetupLifecycleStage | "" {
  const savedStage = normalizeSetupLifecycleStage(shopFloorStatus ? rowText(shopFloorStatus, "stage") : "");
  // Canonical workflow remains authoritative while a reset setup advances again.
  // Historical output may belong to the previous route or setup attempt.
  if (savedStage === "planned" || (savedStage && typeof shopFloorStatus?.hasRecordedStart === "boolean")) return savedStage;
  const candidates: Array<SetupLifecycleStage | ""> = [
    savedStage,
    productionActual?.rows ? "operator_started" : "",
  ];
  return candidates.sort((a, b) => setupLifecycleStageRank(b) - setupLifecycleStageRank(a))[0] ?? "";
}

function normalizeSetupLifecycleStage(stage: string): SetupLifecycleStage | "" {
  const normalized = ({
    planned: "planned",
    shop_floor_rm: "raw_material_at_machine",
    raw_material_at_machine: "raw_material_at_machine",
    tools_drawing: "presetting",
    presetting: "presetting",
    setting: "setting",
    qc_approval: "quality_approval",
    quality_approval: "quality_approval",
    trial_pieces: "trial_pieces",
    trial_approval: "trial_approval",
    worker_start: "operator_started",
    operator_started: "operator_started",
    item_complete: "item_complete",
  } as Record<string, SetupLifecycleStage>)[stage];
  return normalized ?? "";
}

function setupLifecycleStageRank(stage: string) {
  const index = setupLifecycleStages.indexOf(normalizeSetupLifecycleStage(stage) as SetupLifecycleStage);
  return index >= 0 ? index : -1;
}

function setupLifecycleStageLabel(stage: string) {
  return ({
    planned: "Planned",
    raw_material_at_machine: "Raw material at the machine",
    presetting: "Pre setting done",
    setting: "Setting done",
    quality_approval: "Quality approval",
    trial_pieces: "20 pcs produced",
    trial_approval: "Quality approval of 20 pcs",
    operator_started: "Operator assigned and machine started",
    item_complete: "Item complete",
  } as Record<string, string>)[stage] ?? "";
}

function setupChecklistKey({
  jcNo,
  partCode,
  optionNumber,
  setupNo,
  machine,
}: {
  jcNo: string;
  partCode: string;
  optionNumber: string;
  setupNo: string;
  machine: string;
}) {
  const parts = [canonicalKey(jcNo), canonicalKey(partCode), canonicalKey(optionNumber), setupStepKey(setupNo, optionNumber), canonicalKey(machine)];
  return parts.every(Boolean) ? parts.join("|") : "";
}

function setupKeyWithoutMachine({
  jcNo,
  partCode,
  optionNumber,
  setupNo,
}: {
  jcNo: string;
  partCode: string;
  optionNumber: string;
  setupNo: string;
}) {
  const parts = [canonicalKey(jcNo), canonicalKey(partCode), canonicalKey(optionNumber), setupStepKey(setupNo, optionNumber)];
  return parts.every(Boolean) ? parts.join("|") : "";
}

function productionSetupKey({
  jcNo,
  partCode,
  setupNo,
  machine,
}: {
  jcNo: string;
  partCode: string;
  setupNo: string;
  machine: string;
}) {
  const parts = [canonicalKey(jcNo), canonicalKey(partCode), canonicalKey(setupNo), canonicalKey(machine)];
  return parts.every(Boolean) ? parts.join("|") : "";
}

function productionSetupBaseKey({
  jcNo,
  partCode,
  setupNo,
}: {
  jcNo: string;
  partCode: string;
  setupNo: string;
}) {
  const parts = [canonicalKey(jcNo), canonicalKey(partCode), canonicalKey(setupNo)];
  return parts.every(Boolean) ? parts.join("|") : "";
}

function setupStepKey(setupNo: string, optionNumber: string) {
  const setupKey = canonicalKey(setupNo);
  const optionKey = canonicalKey(optionNumber);
  if (!setupKey) return "";
  const match = setupKey.match(/^(\d+)\.(\d+)$/);
  if (match && match[1] === optionKey) return match[2] ?? "";
  return setupKey;
}

function plannerSetupKey(value: string) {
  const key = canonicalKey(value);
  const numbered = /^(?:p\s*|setup\s*)?(\d+)$/.exec(key);
  return numbered ? String(Number(numbered[1])) : key;
}

function setupPlanVsActual(plannedCompletionDate: string, actualCompletionDate: string) {
  const planned = parseDate(plannedCompletionDate);
  const actual = parseDate(actualCompletionDate);
  if (!planned) return "Plan date missing";
  if (!actual) return "Pending actual";
  if (actual < planned) return "Early";
  if (actual === planned) return "On time";
  return "Delayed";
}

const calendarDateOffsets = createBoundedMemo<string, string>();
function addCalendarDays(dateValue: string, days: number) {
  return calendarDateOffsets(JSON.stringify([dateValue, days]), () => calculateCalendarOffset(dateValue, days));
}

function calculateCalendarOffset(dateValue: string, days: number) {
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addDays(dateValue: string, days: number, planningCalendar: PlanningCalendar = defaultPlanningCalendar) {
  return planningComputation(planningCalendar).workdayOffsets(JSON.stringify([dateValue, days]),
    () => calculateWorkdayOffset(dateValue, days, planningCalendar));
}

function calculateWorkdayOffset(dateValue: string, days: number, planningCalendar: PlanningCalendar) {
  const start = parseDate(dateValue) || dateValue;
  if (!start) return "";
  const step = days < 0 ? -1 : 1;
  if (days === 0) return isPlanningDate(start, planningCalendar) ? start : moveToPlanningDate(start, planningCalendar, step);
  let current = start;
  let remaining = Math.abs(days);
  let guard = 0;
  while (remaining > 0 && guard < 5000) {
    current = addCalendarDays(current, step);
    if (isPlanningDate(current, planningCalendar)) remaining -= 1;
    guard += 1;
  }
  return remaining === 0 ? current : "";
}

function moveToPlanningDate(dateValue: string, planningCalendar: PlanningCalendar, step: 1 | -1) {
  let current = parseDate(dateValue) || dateValue;
  let guard = 0;
  while (current && !isPlanningDate(current, planningCalendar) && guard < 370) {
    current = addCalendarDays(current, step);
    guard += 1;
  }
  return current;
}

function isPlanningDate(dateValue: string, planningCalendar: PlanningCalendar) {
  const normalized = parseDate(dateValue) || dateValue;
  if (!normalized || planningCalendar.holidayDates.has(normalized)) return false;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && isPlanningWorkday(date, planningCalendar.workingDates?.has(normalized));
}

function planningCapacityFraction(date: string, calendar: PlanningCalendar) {
  return isPlanningDate(date, calendar) ? calendar.capacityFractions?.[date] ?? 1 : 0;
}

function planningCalendarFromRows(
  rows: Record<string, unknown>[],
  productiveHoursPerDay: number,
  currentProductionDate: string,
  productionFloorCode: string,
): PlanningCalendar {
  return {
    ...planningCalendarExceptions(rows.map((row) => ({ ...row,
      date: parseDate(rowValue(row, "date", "holidayDate", "fromDate", "startDate")) })), productionFloorCode),
    productiveHoursPerDay,
    currentProductionDate,
  };
}

function currentPlanningProductionDate(planningCalendar: PlanningCalendar) {
  return planningCalendar.currentProductionDate ?? plantIsoDate(planningNow());
}

function planningHolidayViewRows(rows: Record<string, unknown>[]) {
  return rows.map((row) => {
    const date = parseDate(rowValue(row, "date", "holidayDate", "fromDate", "startDate")) || rowText(row, "date", "holidayDate", "fromDate", "startDate");
    return {
      date: dateLabel(date),
      dateValue: date,
      dayType: isWorkingFriday(row) ? "Working Friday" : isShortShift(row) ? "Short Shift" : "Holiday",
      ...(isShortShift(row) ? { endsAt: rowText(row, "endsAt"), openFraction: row.openFraction } : {}),
      reason: rowText(row, "reason", "holidayReason") || "Plant holiday",
      scope: rowText(row, "scope") || "Plant",
      calendarScope: rowText(row, "calendarScope") || "factory",
      shift: rowText(row, "shift") || "All",
      machine: rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO"),
      department: rowText(row, "department"),
      remark: rowText(row, "remark", "remarks"),
    };
  }).sort((a, b) => rowText(a, "dateValue").localeCompare(rowText(b, "dateValue")));
}

function activeMachineUnavailableWindows(machineConstraints: ActionRow[], planningCalendar: PlanningCalendar): MachineUnavailableWindow[] {
  const cached = activeSimulationResources?.windows.get(machineConstraints);
  if (cached) return cached;
  if (activeSimulationResources) {
    const resources = activeSimulationResources;
    const windows = machineConstraints.flatMap(row => {
      let prepared = resources.windowFacts.get(row);
      if (!prepared) {
        prepared = calculateActiveMachineUnavailableWindows([row], planningCalendar);
        resources.windowFacts.set(row, prepared);
      }
      return prepared;
    }).sort((left, right) => left.fromDate.localeCompare(right.fromDate) || compareNumericText(left.machine, right.machine));
    resources.windows.set(machineConstraints, windows);
    return windows;
  }
  return calculateActiveMachineUnavailableWindows(machineConstraints, planningCalendar);
}

function calculateActiveMachineUnavailableWindows(machineConstraints: ActionRow[], planningCalendar: PlanningCalendar): MachineUnavailableWindow[] {
  const today = currentPlanningProductionDate(planningCalendar);
  const windows = machineConstraints
    .filter((row) => isActivePlannerDecision(rowText(row, "status", "STATUS")) || Boolean(rowText(row, "availableOn")))
    .map((row) => {
      const machine = canonicalKey(rowText(row, "machineNo", "machine", "MACHINE NO.", "MACHINE NO", "M/C NO"));
      const fromDate = parseDate(rowText(row, "unavailableFrom", "UNAVAILABLE FROM")) || today;
      const rawToDate = parseDate(rowText(row, "unavailableTo", "UNAVAILABLE TO")) || fromDate;
      let toDate = rawToDate < fromDate ? fromDate : rawToDate;
      const availableOn = parseDate(rowText(row, "availableOn"));
      if (availableOn) {
        const lastUnavailable = new Date(`${availableOn}T00:00:00Z`);
        lastUnavailable.setUTCDate(lastUnavailable.getUTCDate() - 1);
        toDate = minDateValue(toDate, lastUnavailable.toISOString().slice(0, 10));
      }
      return {
        machine,
        fromDate,
        toDate,
        action: rowText(row, "rescheduleAction", "STATUS") || "shift_required",
        reason: rowText(row, "reason", "REASON", "remark", "REMARK"),
        interruptedSetups: machineUnavailableInterruptedSetups(row),
        queuePlacements: machineUnavailableQueuePlacements(row),
      };
    })
    .filter((window) => window.machine && window.fromDate && window.toDate)
    .sort((left, right) => left.fromDate.localeCompare(right.fromDate) || compareNumericText(left.machine, right.machine));
  return windows;
}

function machineUnavailableInterruptedSetups(row: Record<string, unknown>): MachineUnavailableInterruption[] {
  const raw = row.interruptedSetups;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => ({
      jcNo: canonicalKey(rowText(item, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
      setupNo: canonicalKey(rowText(item, "setupNumber", "setupNo", "SETUP NO", "setup")),
      machine: canonicalKey(rowText(item, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
      finishedQty: safeNumber(rowValue(item, "finishedQuantity", "finishedQty", "FINISHED QTY", "producedQty", "PRODUCED QTY")),
    }))
    .filter((item) => item.jcNo && item.setupNo && item.machine);
}

function machineUnavailableQueuePlacements(row: Record<string, unknown>): MachineUnavailableQueuePlacement[] {
  const raw = row.queuePlacements;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "object" && item !== null && !Array.isArray(item))
    .map((item) => item as Record<string, unknown>)
    .map((item) => {
      const rawQueueBefore = item.queueBeforeSetups;
      const queueBeforeSetups = Array.isArray(rawQueueBefore)
        ? rawQueueBefore
          .filter((queueItem) => typeof queueItem === "object" && queueItem !== null && !Array.isArray(queueItem))
          .map((queueItem) => queueItem as Record<string, unknown>)
          .map((queueItem) => ({
            jcNo: canonicalKey(rowText(queueItem, "jobCardNumber", "jcNo", "JC NO", "jobCard")),
            setupNo: canonicalKey(rowText(queueItem, "setupNumber", "setupNo", "SETUP NO", "setup")),
            machine: canonicalKey(rowText(queueItem, "machineNumber", "machine", "machineNo", "MACHINE NO", "M/C NO")),
          }))
          .filter((queueItem) => queueItem.jcNo && queueItem.setupNo && queueItem.machine)
        : [];
      return {
        decisionAt: rowCreatedAtMs(row),
        targetJcNo: canonicalKey(rowText(item, "targetJobCardNumber", "targetJcNo", "jcNo", "JC NO", "jobCard")),
        targetPartCode: canonicalKey(rowText(item, "targetPartCode", "partCode", "PART CODE", "partNo")),
        targetSetupNo: canonicalKey(rowText(item, "targetSetupNumber", "targetSetupNo", "setupNo", "SETUP NO", "setup")),
        targetSourceMachine: canonicalKey(rowText(item, "targetSourceMachineNumber", "targetSourceMachine", "sourceMachine", "fromMachine", "machine")),
        targetMachine: canonicalKey(rowText(item, "targetMachineNumber", "targetMachine", "toMachine", "machine", "machineNo")),
        queueBeforeSetups,
      };
    })
    .filter((item) => item.targetJcNo && item.targetSetupNo && item.targetMachine);
}

function machineUnavailableQueuePlacementForSetup(
  windows: MachineUnavailableWindow[],
  target: { jcNo: string; partCode: string; setupNo: string },
): MachineUnavailableQueuePlacement | undefined {
  const jcKey = canonicalKey(target.jcNo);
  const partKey = canonicalKey(target.partCode);
  const setupKey = plannerSetupKey(target.setupNo);
  if (!jcKey || !setupKey) return undefined;
  let latest: MachineUnavailableQueuePlacement | undefined;
  for (const window of windows) {
    for (const placement of window.queuePlacements) {
      if (placement.targetJcNo !== jcKey) continue;
      if (placement.targetPartCode && partKey && placement.targetPartCode !== partKey) continue;
      if (plannerSetupKey(placement.targetSetupNo) !== setupKey) continue;
      if (!latest || placement.decisionAt > latest.decisionAt) latest = placement;
    }
  }
  return latest;
}

function machineUnavailableQueueBeforeSetupsForMachine(placement: MachineUnavailableQueuePlacement | undefined, machine: string) {
  if (!placement) return [];
  return placement.targetMachine === canonicalKey(machine) ? placement.queueBeforeSetups : [];
}
function machineUnavailableInterruptionForSetup(
  windows: MachineUnavailableWindow[],
  target: { jcNo: string; setupNo: string; lockedMachines: Set<string> },
): MachineUnavailableSetupInterruption | undefined {
  const jcKey = canonicalKey(target.jcNo);
  const setupKey = plannerSetupKey(target.setupNo);
  const lockedMachineList = [...target.lockedMachines].filter(Boolean);
  const lockedMachineKeys = new Set(lockedMachineList.map(canonicalKey));
  if (!jcKey || !setupKey || !lockedMachineKeys.size) return undefined;
  for (const window of windows) {
    for (const interruption of window.interruptedSetups) {
      if (interruption.jcNo !== jcKey || plannerSetupKey(interruption.setupNo) !== setupKey) continue;
      if (!lockedMachineKeys.has(interruption.machine)) continue;
      const lockedMachine = lockedMachineList.find((machine) => canonicalKey(machine) === interruption.machine) ?? interruption.machine;
      return { ...interruption, machine: lockedMachine, finishedQty: Math.max(0, interruption.finishedQty), window };
    }
  }
  return undefined;
}

function machineUnavailableWindowsFor(windows: MachineUnavailableWindow[], machine: string) {
  const machineKeyValue = canonicalKey(machine);
  if (activeSimulationResources) {
    let byMachine = activeSimulationResources.windowsByMachine.get(windows);
    if (!byMachine) {
      byMachine = new Map<string, MachineUnavailableWindow[]>();
      for (const window of windows) {
        if (window.fromDate > window.toDate) continue;
        const matches = byMachine.get(window.machine) ?? [];
        matches.push(window);
        byMachine.set(window.machine, matches);
      }
      activeSimulationResources.windowsByMachine.set(windows, byMachine);
    }
    return byMachine.get(machineKeyValue) ?? [];
  }
  return windows.filter((window) => window.machine === machineKeyValue && window.fromDate <= window.toDate);
}

function candidateMachineAvailableForAssignment(
  machine: string,
  context: {
    readyDate: string;
    orderPcs: number;
    cycle?: Record<string, unknown>;
    machineNextSetupDate: Map<string, string>;
    machineUnavailableWindows: MachineUnavailableWindow[];
    planningCalendar: PlanningCalendar;
  },
) {
  const windows = machineUnavailableWindowsFor(context.machineUnavailableWindows, machine).filter(machineUnavailableWindowWantsAlternate);
  if (!windows.length) return true;
  const machineReadyDate = context.machineNextSetupDate.get(canonicalKey(machine)) ?? "";
  const startDate = maxDateValue(context.readyDate, machineReadyDate);
  const endDate = plannedProductionEnd(startDate, context.orderPcs, context.cycle, undefined, context.planningCalendar);
  return !firstOverlappingMachineUnavailableWindow(windows, startDate, endDate);
}

function machineUnavailableWindowWantsAlternate(window: MachineUnavailableWindow) {
  return canonicalKey(window.action) !== "delay";
}

function machineHasDelayUnavailableWindow(machine: string, windows: MachineUnavailableWindow[]) {
  const machineKeyValue = canonicalKey(machine);
  return Boolean(machineKeyValue) && windows.some((window) => window.machine === machineKeyValue && window.fromDate <= window.toDate && !machineUnavailableWindowWantsAlternate(window));
}

function machineUnavailableProductionDelay(
  row: Record<string, unknown>,
  productionStartDate: string,
  productionEndDate: string,
  planningCalendar: PlanningCalendar,
): { productionStartDate?: string; window?: MachineUnavailableWindow } {
  const meta = planningMeta(row);
  const windows = meta.machineUnavailableWindows ?? [];
  if (!windows.length) return {};
  let adjustedStartDate = parseDate(productionStartDate) || productionStartDate;
  let adjustedEndDate = parseDate(productionEndDate) || productionEndDate;
  if (!adjustedStartDate || !adjustedEndDate) return {};
  let matchedWindow: MachineUnavailableWindow | undefined;

  for (let guard = 0; guard < 20; guard += 1) {
    const window = firstOverlappingMachineUnavailableWindow(windows, adjustedStartDate, adjustedEndDate);
    if (!window) break;
    matchedWindow = window;
    const resumeDate = machineUnavailableResumeDate(window);
    if (!resumeDate || resumeDate <= adjustedStartDate) break;
    adjustedStartDate = resumeDate;
    adjustedEndDate = plannedProductionEnd(adjustedStartDate, meta.orderPcs ?? 0, meta.cycle, meta.productionActual, planningCalendar);
    if (!adjustedEndDate) break;
  }

  return matchedWindow && adjustedStartDate !== (parseDate(productionStartDate) || productionStartDate)
    ? { productionStartDate: adjustedStartDate, window: matchedWindow }
    : matchedWindow
      ? { window: matchedWindow }
      : {};
}

function machineUnavailableRemainingProductionEnd(
  row: Record<string, unknown>,
  window: MachineUnavailableWindow,
  planningCalendar: PlanningCalendar,
) {
  const meta = planningMeta(row);
  const resumeDate = machineUnavailableResumeDate(window);
  if (!resumeDate) return "";
  const remainingQty = Math.max((meta.orderPcs ?? 0) - (meta.productionActual?.actualQty ?? 0), 0);
  if (!remainingQty) return "";
  return plannedProductionEnd(resumeDate, remainingQty, meta.cycle, undefined, planningCalendar);
}
function machineUnavailableSplitPlan({
  setupOrderPcs,
  assignedMachines,
  interruption,
}: {
  setupOrderPcs: number;
  assignedMachines: string[];
  interruption?: MachineUnavailableSetupInterruption;
}): MachineUnavailableSplitPlan | undefined {
  if (!interruption || !assignedMachines.length) return undefined;
  const producedMachineKey = canonicalKey(interruption.machine);
  const remainingMachines = assignedMachines.filter((machine) => canonicalKey(machine) !== producedMachineKey);
  if (!producedMachineKey) return undefined;
  const producedQty = Math.max(0, interruption.finishedQty);
  const remainingQty = Math.max(setupOrderPcs - producedQty, 0);
  const orderPcsByMachine = new Map<string, number>();
  const remainingMachineQty = assignedMachineOrderPcs(remainingQty, Math.max(1, remainingMachines.length));
  const remainingMachineKeys = new Set<string>();
  const assignments: MachineUnavailableSplitAssignment[] = [];
  if (producedQty > 0) {
    orderPcsByMachine.set(producedMachineKey, producedQty);
    assignments.push({ machine: interruption.machine, role: "produced_on_unavailable_machine", orderPcs: producedQty });
  }
  if (remainingMachines.length) {
    for (const [index, machine] of remainingMachines.entries()) {
      const machineKeyValue = canonicalKey(machine);
      if (!machineKeyValue) continue;
      remainingMachineKeys.add(machineKeyValue);
      const machineQty = Math.min(remainingMachineQty, Math.max(remainingQty - index * remainingMachineQty, 0));
      orderPcsByMachine.set(machineKeyValue, machineQty);
      assignments.push({ machine, role: "remaining_moved_to_alternate_machine", orderPcs: machineQty });
    }
  } else if (remainingQty > 0) {
    remainingMachineKeys.add(producedMachineKey);
    assignments.push({ machine: interruption.machine, role: "remaining_delayed_on_same_machine", orderPcs: remainingQty });
  }
  const actualDate = interruption.window.fromDate;
  const producedActualByMachine = new Map<string, PlanningProductionActual>();
  if (actualDate && producedQty > 0) {
    producedActualByMachine.set(producedMachineKey, {
      startDate: actualDate,
      latestDate: actualDate,
      outputQty: producedQty,
      actualQty: producedQty,
      rows: 1,
      dates: new Set([actualDate]),
    });
  }
  return { producedMachineKey, remainingMachineKeys, orderPcsByMachine, producedActualByMachine, assignments, producedQty, remainingQty };
}

function mergedProductionActual(
  actual: PlanningProductionActual | undefined,
  manualActual: PlanningProductionActual | undefined,
) {
  if (!manualActual) return actual;
  if (!actual) return manualActual;
  const dates = new Set([...actual.dates, ...manualActual.dates]);
  return {
    ...actual,
    startDate: actual.startDate || manualActual.startDate,
    latestDate: maxDateValue(actual.latestDate, manualActual.latestDate),
    outputQty: Math.max(actual.outputQty, manualActual.outputQty),
    actualQty: Math.max(actual.actualQty, manualActual.actualQty),
    rows: Math.max(actual.rows, manualActual.rows),
    dates,
  };
}

function firstOverlappingMachineUnavailableWindow(windows: MachineUnavailableWindow[], startDate: string, endDate: string) {
  const start = parseDate(startDate) || startDate;
  const end = parseDate(endDate) || endDate;
  if (!start || !end) return undefined;
  return windows.find((window) => window.fromDate <= window.toDate && start <= window.toDate && end >= window.fromDate);
}

function machineUnavailableResumeDate(window: MachineUnavailableWindow) {
  return addCalendarDays(window.toDate, 1);
}

function machineUnavailableCanMoveSetupDate(row: Record<string, unknown>) {
  return priorityQueueState(row) === "idle";
}

function machineUnavailableMessage(window: MachineUnavailableWindow) {
  const reason = window.reason ? ` (${window.reason})` : "";
  return `Machine ${window.machine} unavailable ${dateLabel(window.fromDate)} to ${dateLabel(window.toDate)}${reason}; forecast moved after availability`;
}
function planOverrideDecisionForSetup(planOverrides: ActionRow[], workOrder: Record<string, unknown>, setupNo: string, displaySetupNo?: string) {
  const matches = matchingPlanOverridesForSetup(planOverrides, workOrder, setupNo, displaySetupNo);
  const parallelOverrides = matches
    .filter(isParallelMachineOverride)
    .sort((left, right) => rowCreatedAtMs(left) - rowCreatedAtMs(right));
  const moveOverrides = matches.filter((row) => !isParallelMachineOverride(row));
  const conflict = planOverrideConflictForMatches(moveOverrides, workOrder, displaySetupNo || setupNo);
  if (conflict) return { override: undefined, parallelOverrides, conflict };
  return {
    override: moveOverrides.sort((left, right) => rowCreatedAtMs(right) - rowCreatedAtMs(left))[0],
    parallelOverrides,
    conflict: undefined,
  };
}

function isParallelMachineOverride(row: ActionRow) {
  return canonicalKey(rowText(row, "assignmentMode", "assignmentAction")) === "add_parallel_machine";
}

function isEarlyDownstreamOverride(row: ActionRow) {
  return canonicalKey(rowText(row, "assignmentMode", "assignmentAction")) === "early_downstream";
}

function matchingPlanOverridesForSetup(planOverrides: ActionRow[], workOrder: Record<string, unknown>, setupNo: string, displaySetupNo?: string) {
  const routeChangedAt = Date.parse(rowText(workOrder, "routeChangeCreatedAt")) || 0;
  const jcKey = canonicalKey(rowText(workOrder, "jcNo", "JC NO.", "JC NO"));
  const partKey = canonicalKey(rowText(workOrder, "partCode", "PART CODE", "PART NO"));
  const setupKeys = new Set([plannerSetupKey(setupNo), plannerSetupKey(displaySetupNo ?? "")].filter(Boolean));
  return planOverrides.filter((row) => {
    if (!isActivePlannerDecision(rowText(row, "status", "STATUS"))) return false;
    if (routeChangedAt && rowCreatedAtMs(row) <= routeChangedAt) return false;
    const rowJcKey = canonicalKey(rowText(row, "jobCardNumber", "jcNo", "JC NO.", "JC NO"));
    // A shared Part Code is metadata when the action targets a specific Job Card.
    const targetKey = rowJcKey || canonicalKey(rowText(row, "target", "partCode", "PART CODE", "PART NO"));
    const rowSetupKey = plannerSetupKey(rowText(row, "setupNumber", "setupNo", "SETUP NO.", "SETUP NO"));
    const targetMatches = Boolean(targetKey && (targetKey === jcKey || (!rowJcKey && targetKey === partKey)));
    const setupMatches = !rowSetupKey || setupKeys.has(rowSetupKey);
    return targetMatches && setupMatches;
  });
}

function planOverrideConflictForMatches(matches: ActionRow[], workOrder: Record<string, unknown>, setupNo: string) {
  if (matches.length < 2) return undefined;
  const activeDecisions = matches
    .map((row) => ({ row, signature: planOverrideDecisionSignature(row) }))
    .filter((entry) => entry.signature);
  const signatures = new Set(activeDecisions.map((entry) => entry.signature));
  if (signatures.size < 2) return undefined;
  const choices = activeDecisions
    .sort((left, right) => rowCreatedAtMs(right.row) - rowCreatedAtMs(left.row))
    .map((entry) => planOverrideConflictChoice(entry.row));
  const target = rowText(workOrder, "jcNo", "JC NO.", "JC NO") || rowText(workOrder, "partCode", "PART CODE", "PART NO");
  return {
    message: `Planner action conflict: ${target || "selected setup"} setup ${setupNo || "-"} has ${choices.length} active machine-switch decisions. Choose one action to keep.`,
    choices,
  };
}

function planOverrideDecisionSignature(row: ActionRow) {
  const targetMachine = canonicalKey(rowText(row, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE"));
  if (!targetMachine) return "";
  const placements = machineUnavailableQueuePlacements(row)
    .map((placement) => `${placement.targetMachine}:${placement.queueBeforeSetups.map((item) => `${item.jcNo}/${item.setupNo}/${item.machine}`).join(",")}`)
    .sort()
    .join("|");
  return `${targetMachine}|${placements}`;
}

function planOverrideConflictChoice(row: ActionRow) {
  return {
    targetTable: "planOverrides",
    targetId: rowText(row, "_id", "id"),
    targetKey: [rowText(row, "target"), rowText(row, "setupNo", "SETUP NO.", "SETUP NO"), rowText(row, "fromMachine"), rowText(row, "toMachine")].filter(Boolean).join(" / "),
    targetLabel: `Keep ${rowText(row, "target") || "setup"} on ${rowText(row, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE") || "target machine"}`,
    target: rowText(row, "target"),
    setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO"),
    fromMachine: rowText(row, "fromMachine", "FROM MACHINE"),
    toMachine: rowText(row, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE"),
    reason: rowText(row, "reason", "REASON"),
    createdAt: rowText(row, "createdAt", "CREATED AT", "timestamp", "updatedAt"),
  };
}

function rowCreatedAtMs(row: Record<string, unknown>) {
  const value = rowText(row, "createdAt", "CREATED AT", "timestamp", "updatedAt");
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}
function planOverrideInterruptionForSetup(
  override: ActionRow,
  target: { jcNo: string; setupNo: string; lockedMachines: Set<string> },
): MachineUnavailableSetupInterruption | undefined {
  if (!isActivePlannerDecision(rowText(override, "status", "STATUS"))) return undefined;
  const jcKey = canonicalKey(target.jcNo);
  const setupKey = plannerSetupKey(target.setupNo);
  const lockedMachineList = [...target.lockedMachines].filter(Boolean);
  const lockedMachineKeys = new Set(lockedMachineList.map(canonicalKey));
  if (!jcKey || !setupKey || !lockedMachineKeys.size) return undefined;
  const interruptions = machineUnavailableInterruptedSetups(override);
  const match = interruptions.find((interruption) => interruption.jcNo === jcKey && plannerSetupKey(interruption.setupNo) === setupKey && lockedMachineKeys.has(interruption.machine));
  if (!match) return undefined;
  const lockedMachine = lockedMachineList.find((machine) => canonicalKey(machine) === match.machine) ?? match.machine;
  const fromDate = parseDate(rowText(override, "createdAt")) || plantIsoDate(planningNow());
  return {
    ...match,
    machine: lockedMachine,
    finishedQty: Math.max(0, match.finishedQty),
    window: {
      machine: canonicalKey(lockedMachine),
      fromDate,
      toDate: fromDate,
      action: "shift_required",
      reason: rowText(override, "reason", "REASON") || "Planner machine switch",
      interruptedSetups: interruptions,
      queuePlacements: machineUnavailableQueuePlacements(override),
    },
  };
}

function planOverrideQueuePlacementForSetup(
  override: ActionRow,
  target: { jcNo: string; partCode: string; setupNo: string },
): MachineUnavailableQueuePlacement | undefined {
  if (!isActivePlannerDecision(rowText(override, "status", "STATUS"))) return undefined;
  const today = plantIsoDate(planningNow());
  return machineUnavailableQueuePlacementForSetup([{
    machine: canonicalKey(rowText(override, "fromMachine", "machine", "machineNo")),
    fromDate: today,
    toDate: today,
    action: "shift_required",
    reason: rowText(override, "reason", "REASON"),
    interruptedSetups: machineUnavailableInterruptedSetups(override),
    queuePlacements: machineUnavailableQueuePlacements(override),
  }], target);
}

function assignedPhysicalMachines({
  routeMachine,
  machineType,
  orderPcs,
  cycle,
  machineRows,
  machineUnavailableWindows,
  machineLoad,
  machineNextSetupDate,
  machinePlannedDays,
  machinePlannedQty,
  machinesWithStartedWork,
  readyDate,
  deadlineDate,
  override,
  additionalMachines,
  productionActualMachines,
  lockedMachines,
  awaitingMaterialMachines,
  previousMachines,
  planningCalendar,
}: {
  routeMachine: string;
  machineType: string;
  orderPcs: number;
  cycle?: Record<string, unknown>;
  machineRows: Array<Record<string, unknown>>;
  machineUnavailableWindows: MachineUnavailableWindow[];
  machineLoad: Map<string, number>;
  machineNextSetupDate: Map<string, string>;
  machinePlannedDays: Map<string, number>;
  machinePlannedQty: Map<string, number>;
  machinesWithStartedWork?: ReadonlySet<string>;
  readyDate: string;
  deadlineDate: string;
  override?: ActionRow;
  additionalMachines?: string[];
  productionActualMachines?: Set<string>;
  lockedMachines?: Set<string>;
  awaitingMaterialMachines?: ReadonlySet<string>;
  previousMachines?: Set<string>;
  planningCalendar: PlanningCalendar;
}) {
  const overrideMachine = override ? rowText(override, "toMachine", "TO MACHINE", "PLAN ON MACHINE", "TARGET MACHINE") : "";
  const candidates = candidatePhysicalMachines(routeMachine, machineType, machineRows, machineLoad, machineNextSetupDate, machinePlannedDays, machinePlannedQty, machinesWithStartedWork)
    .filter(candidate => !awaitingMaterialMachines?.has(canonicalKey(candidate.machine)));
  const availableCandidates = candidates.filter((candidate) => candidateMachineAvailableForAssignment(candidate.machine, {
    readyDate,
    orderPcs,
    cycle,
    machineNextSetupDate,
    machineUnavailableWindows,
    planningCalendar,
  }));
  const assignableCandidates = availableCandidates.length ? availableCandidates : candidates;
  const additionalMachineKeys = new Set((additionalMachines ?? []).map(canonicalKey).filter(Boolean));
  const additionalMachineList = candidates
    .filter((candidate) => additionalMachineKeys.has(canonicalKey(candidate.machine)))
    .map((candidate) => candidate.machine);
  const withAdditionalMachines = (machines: string[]) => {
    const combined = new Map<string, string>();
    for (const machine of [...machines, ...additionalMachineList]) {
      const key = canonicalKey(machine);
      if (key && !combined.has(key)) combined.set(key, machine);
    }
    return [...combined.values()];
  };
  const productionActualMachineList = [...(productionActualMachines ?? new Set<string>())].filter(Boolean).sort(compareNumericText);
  const lockedMachineList = [...(lockedMachines ?? new Set<string>())].filter(Boolean).sort(compareNumericText);
  const previousMachineList = [...(previousMachines ?? new Set<string>())].filter(Boolean).sort(compareNumericText);
  const delayMachineList = previousMachineList.filter((machine) => machineHasDelayUnavailableWindow(machine, machineUnavailableWindows));
  // A machine holding RM or a started setup stays planned once a sibling parallel machine records output.
  if (productionActualMachineList.length) return withAdditionalMachines([...productionActualMachineList, ...lockedMachineList]);
  if (overrideMachine) {
    const exactOverride = assignableCandidates.find((row) => canonicalKey(row.machine) === canonicalKey(overrideMachine));
    if (exactOverride) return withAdditionalMachines([exactOverride.machine]);
  }
  if (lockedMachineList.length) return withAdditionalMachines(lockedMachineList);
  if (delayMachineList.length) return withAdditionalMachines(delayMachineList);
  if (!assignableCandidates.length) return [];
  const assignmentCandidates = stableMachineAssignmentCandidates(assignableCandidates, previousMachineList, {
    machinesWithStartedWork,
    machineLoad,
    machineNextSetupDate,
    machinePlannedDays,
    machinePlannedQty,
    machineUnavailableWindows,
    orderPcs,
    cycle,
    plannedQtyBand: Math.max(1, Math.ceil(cycleDailyQty(cycle, planningCalendar))),
    readyDate,
    planningCalendar,
  });
  const machineCount = requiredMachineCountForTarget({
    orderPcs,
    cycle,
    candidates: assignmentCandidates,
    readyDate,
    deadlineDate,
    machineNextSetupDate,
    planningCalendar,
  });
  return withAdditionalMachines(assignmentCandidates.slice(0, machineCount).map((row) => row.machine));
}
function requiredMachineCountForTarget({
  orderPcs,
  cycle,
  candidates,
  readyDate,
  deadlineDate,
  machineNextSetupDate,
  planningCalendar,
}: {
  orderPcs: number;
  cycle: Record<string, unknown> | undefined;
  candidates: Array<{ machine: string }>;
  readyDate: string;
  deadlineDate: string;
  machineNextSetupDate: Map<string, string>;
  planningCalendar: PlanningCalendar;
}) {
  const availableMachineCount = candidates.length;
  const cycleSeconds = safeNumber(rowValue(cycle ?? {}, "cycleTime", "CYCLE TIME")) + safeNumber(rowValue(cycle ?? {}, "loadingUnloading", "LOADING AND UNLOADING"));
  if (!orderPcs || !cycleSeconds || availableMachineCount <= 1) return 1;
  const estimatedHours = (orderPcs * cycleSeconds) / 3600;
  const productionDays = Math.max(
    1,
    Math.ceil(estimatedHours / planningCalendar.productiveHoursPerDay),
  );
  const availableProductionDays = Math.max(1, planningDispatchTargetDays - planningSetupBufferDays);
  const parallelMachineLimit = Math.min(availableMachineCount, Math.max(1, Math.floor(productionDays / minimumParallelMachineWorkDays)));
  const durationCount = Math.min(parallelMachineLimit, Math.max(1, Math.ceil(productionDays / availableProductionDays)));
  const normalizedReadyDate = parseDate(readyDate) || readyDate;
  const normalizedDeadlineDate = parseDate(deadlineDate) || deadlineDate;
  if (!normalizedReadyDate || !normalizedDeadlineDate) return durationCount;

  for (let machineCount = durationCount; machineCount <= parallelMachineLimit; machineCount += 1) {
    const machineQty = assignedMachineOrderPcs(orderPcs, machineCount);
    const latestEnd = maxDateValue(...candidates.slice(0, machineCount).map((candidate) => {
      const machineReadyDate = machineNextSetupDate.get(canonicalKey(candidate.machine)) ?? "";
      const startDate = maxDateValue(normalizedReadyDate, machineReadyDate);
      return plannedProductionEnd(startDate, machineQty, cycle, undefined, planningCalendar);
    }));
    if (latestEnd && latestEnd <= normalizedDeadlineDate) return machineCount;
  }

  return durationCount;
}

function assignedMachineOrderPcs(orderPcs: number, machineCount: number) {
  if (!orderPcs || machineCount <= 1) return orderPcs;
  return Math.ceil(orderPcs / machineCount);
}

function plannedProductionDays(startDate: string, endDate: string, planningCalendar: PlanningCalendar = defaultPlanningCalendar) {
  return planningComputation(planningCalendar).workdayCounts(startDate, endDate,
    () => calculateProductionDays(startDate, endDate, planningCalendar));
}

function calculateProductionDays(startDate: string, endDate: string, planningCalendar: PlanningCalendar) {
  const start = parseDate(startDate) || startDate;
  const end = parseDate(endDate) || endDate;
  if (!start || !end) return 0;
  if (end < start) return 0;
  let current = start;
  let days = 0;
  let guard = 0;
  while (current && current <= end && guard < 1000) {
    if (isPlanningDate(current, planningCalendar)) days += planningCapacityFraction(current, planningCalendar);
    current = addCalendarDays(current, 1);
    guard += 1;
  }
  return days;
}

function dispatchTargetDate(rmInwardDate: string, planningCalendar: PlanningCalendar) {
  const rmDate = parseDate(rmInwardDate) || rmInwardDate;
  return rmDate ? addDays(rmDate, planningDispatchTargetDays, planningCalendar) : "";
}

function plannedProductionEnd(
  startDate: string,
  orderPcs: number,
  cycle: Record<string, unknown> | undefined,
  actual?: Pick<PlanningProductionActual, "latestDate" | "outputQty" | "actualQty" | "dates">,
  planningCalendar: PlanningCalendar = defaultPlanningCalendar,
) {
  return plannedProductionFinish(startDate, orderPcs, cycle, actual, planningCalendar).date;
}

function plannedProductionFinish(
  startDate: string,
  orderPcs: number,
  cycle: Record<string, unknown> | undefined,
  actual: Pick<PlanningProductionActual, "latestDate" | "outputQty" | "actualQty" | "dates"> | undefined,
  planningCalendar: PlanningCalendar,
): ProductionFinish {
  const computation = planningComputation(planningCalendar);
  const key = JSON.stringify([startDate, orderPcs, computation.identity(cycle),
    actual?.latestDate, actual?.actualQty, actual?.dates.size]);
  return computation.productionFinishes(key,
    () => calculateProductionFinish(startDate, orderPcs, cycle, actual, planningCalendar));
}

function calculateProductionFinish(
  startDate: string,
  orderPcs: number,
  cycle: Record<string, unknown> | undefined,
  actual: Pick<PlanningProductionActual, "latestDate" | "outputQty" | "actualQty" | "dates"> | undefined,
  planningCalendar: PlanningCalendar,
): ProductionFinish {
  const normalizedStartDate = addDays(parseDate(startDate) || startDate, 0, planningCalendar);
  if (!normalizedStartDate) return { date: "", workingHours: null };
  const revisionEffectiveDate = cycleRevisionEffectiveDate(cycle, planningCalendar);
  if (actual?.latestDate && actual.actualQty >= orderPcs) {
    return { date: maxDateValue(normalizedStartDate, actual.latestDate), workingHours: null };
  }
  const remainingStartDate = maxDateValue(
    normalizedStartDate,
    revisionEffectiveDate,
    actual?.latestDate && actual.dates.size
      ? addDays(parseDate(actual.latestDate) || actual.latestDate, 1, planningCalendar)
      : "",
  );
  const cycleSeconds = safeNumber(rowValue(cycle ?? {}, "cycleTime", "CYCLE TIME")) + safeNumber(rowValue(cycle ?? {}, "loadingUnloading", "LOADING AND UNLOADING"));
  if (!orderPcs || !cycleSeconds) return { date: remainingStartDate, workingHours: null };
  const estimatedHours = (Math.max(orderPcs - (actual?.actualQty ?? 0), 0) * cycleSeconds) / 3600;
  let date = addDays(remainingStartDate, 0, planningCalendar);
  let remainingHours = estimatedHours;
  for (let guard = 0; date && guard < 5000; guard += 1) {
    const hours = planningCalendar.productiveHoursPerDay * planningCapacityFraction(date, planningCalendar);
    if (remainingHours <= hours + 0.000001) return { date, workingHours: round(remainingHours, 4) };
    remainingHours -= hours;
    date = addDays(date, 1, planningCalendar);
  }
  return { date: "", workingHours: null };
}

function cycleRevisionEffectiveDate(
  cycle: Record<string, unknown> | undefined,
  planningCalendar: PlanningCalendar,
) {
  const effectiveAt = rowText(cycle ?? {}, "cycleRevisionEffectiveAt");
  return effectiveAt ? addDays(parseDate(effectiveAt) || effectiveAt, 0, planningCalendar) : "";
}

export function plannedWipBufferReadyDate(input: Parameters<typeof calculateWipBufferReadyDate>[0]) {
  const computation = planningComputation(input.planningCalendar ?? defaultPlanningCalendar);
  const key = JSON.stringify([input.productionStreams, input.orderPcs,
    input.carriedGoodQty ?? 0, input.consumedQty ?? 0,
    computation.identity(input.previousCycle), computation.identity(input.nextCycle), input.nextMachineCount ?? 1,
    (input.actuals ?? []).map(actual => [actual.machine, actual.startDate, actual.latestDate,
      actual.outputQty, actual.actualQty, [...actual.dates]])]);
  return computation.wipReadyDates(key, () => calculateWipBufferReadyDate(input));
}

function calculateWipBufferReadyDate({
  productionStreams,
  orderPcs,
  previousCycle,
  nextCycle,
  nextMachineCount = 1,
  carriedGoodQty = 0,
  consumedQty = 0,
  actuals = [],
  planningCalendar = defaultPlanningCalendar,
}: {
  productionStreams: WipProductionStream[];
  orderPcs: number;
  previousCycle: Record<string, unknown> | undefined;
  nextCycle: Record<string, unknown> | undefined;
  nextMachineCount?: number;
  carriedGoodQty?: number;
  consumedQty?: number;
  actuals?: PlanningProductionActual[];
  planningCalendar?: PlanningCalendar;
}) {
  const revisionEffectiveDate = cycleRevisionEffectiveDate(previousCycle, planningCalendar);
  const streams = productionStreams
    .map((stream) => ({
      machine: stream.machine,
      startDate: maxDateValue(
        parseDate(stream.startDate) || stream.startDate,
        revisionEffectiveDate,
      ),
      endDate: parseDate(stream.endDate) || stream.endDate,
      quantity: Math.max(stream.quantity, 0),
      dailyQty: Math.max(stream.dailyQty, 0),
      startWorkingHours: Math.max(stream.startWorkingHours ?? 0, 0),
    }))
    .filter((stream) => stream.startDate && stream.endDate && stream.endDate >= stream.startDate && stream.quantity > 0 && stream.dailyQty > 0);
  const actualStreams = uniqueProductionActuals(actuals)
    .map((actual) => {
      const quantity = Math.max(actual.actualQty, 0);
      const dateCount = actual.dates.size || 1;
      return {
        machine: actual.machine ?? "",
        startDate: parseDate((actual as { startDate?: string }).startDate) || parseDate(actual.latestDate) || actual.latestDate,
        endDate: parseDate(actual.latestDate) || actual.latestDate,
        quantity,
        dailyQty: quantity / dateCount,
        recorded: true,
      };
    })
    .filter((stream) => stream.startDate && stream.endDate && stream.endDate >= stream.startDate && stream.quantity > 0 && stream.dailyQty > 0);
  const actualByMachine = new Map(actualStreams.map((stream) => [canonicalKey(stream.machine), stream]));
  const futurePlannedStreams = streams.flatMap((stream) => {
    const actual = actualByMachine.get(canonicalKey(stream.machine));
    if (!actual) return [stream];
    const remainingQuantity = Math.max(stream.quantity - actual.quantity, 0);
    const remainingStartDate = maxDateValue(
      addDays(actual.endDate, 1, planningCalendar),
      revisionEffectiveDate,
    );
    if (!remainingQuantity || !remainingStartDate || remainingStartDate > stream.endDate) return [];
    return [{
      ...stream,
      startDate: remainingStartDate,
      quantity: remainingQuantity,
      dailyQty: stream.dailyQty,
    }];
  });
  const supplyStreams = [...actualStreams, ...futurePlannedStreams];
  if (!supplyStreams.length || !orderPcs || !nextCycle) return "";
  const futureMachines = new Set(futurePlannedStreams.map((stream) => canonicalKey(stream.machine)));
  const previousDailyQty = sum(futurePlannedStreams.map((stream) => stream.dailyQty))
      + sum(actualStreams
        .filter((stream) => !futureMachines.has(canonicalKey(stream.machine)))
        .map(() => cycleDailyQty(previousCycle, planningCalendar)));
  const nextDailyQty = cycleDailyQty(nextCycle, planningCalendar) * Math.max(1, nextMachineCount);
  if (!previousDailyQty || !nextDailyQty) return "";

  // Route-change quantities describe the new execution only. Old good stock
  // supplies downstream work without reserving its former machines. Deduct
  // downstream output, including rejects, before evaluating the remaining run.
  const supplyOrderPcs = orderPcs + carriedGoodQty;
  orderPcs = Math.max(supplyOrderPcs - consumedQty, 0);
  if (!orderPcs) return "";
  const actualQty = Math.min(orderPcs, Math.max(0, sum(actualStreams.map(stream => stream.quantity)) + carriedGoodQty - consumedQty));
  // The 15-day unlock is for breakdown splits only. While any machine with
  // recorded output is still planned to produce more, upstream keeps feeding
  // WIP, so the normal buffer + feasibility check governs.
  const stoppedMachineUnlockQty = Math.min(orderPcs, nextDailyQty * minimumParallelMachineWorkDays);
  const upstreamStillRunning = actualStreams.some((stream) => futureMachines.has(canonicalKey(stream.machine)));
  const stoppedMachineWipCanStartDownstream = !actualStreams.length || upstreamStillRunning || actualQty >= stoppedMachineUnlockQty;
  const bufferDays = previousDailyQty < nextDailyQty ? 3 : 2;
  const requiredBufferQty = Math.min(orderPcs, nextDailyQty * bufferDays);
  const firstStart = stoppedMachineWipCanStartDownstream
    ? supplyStreams.map((stream) => stream.startDate).sort()[0]
    : futurePlannedStreams.map((stream) => stream.startDate).sort()[0];
  if (!firstStart) return "";
  let date = carriedGoodQty || consumedQty ? maxDateValue(firstStart, currentPlanningProductionDate(planningCalendar)) : firstStart;
  const lastPossibleDate = addDays(maxDateValue(...supplyStreams.map((stream) => stream.endDate)), 1, planningCalendar)
    || addDays(date, Math.max(365, Math.ceil(orderPcs / previousDailyQty) + supplyStreams.length + 30), planningCalendar);
  const supplyThroughDate = pooledWipSupplyThroughDate(supplyStreams, supplyOrderPcs, planningCalendar);
  const availableWipQtyThroughDate = (date: string) => Math.min(orderPcs, Math.max(0, supplyThroughDate(date) + carriedGoodQty - consumedQty));

  while (date && date <= lastPossibleDate) {
    const producedQty = availableWipQtyThroughDate(date);
    if (producedQty >= requiredBufferQty) {
      return downstreamWipFeasibleStartDate({
        supplyStreams,
        startNotBefore: date,
        orderPcs,
        nextDailyQty,
        planningCalendar,
        availableWipQtyThroughDate,
      });
    }
    date = addDays(date, 1, planningCalendar);
  }
  return "";
}

function downstreamWipFeasibleStartDate({
  supplyStreams,
  startNotBefore,
  orderPcs,
  nextDailyQty,
  planningCalendar,
  availableWipQtyThroughDate,
}: {
  supplyStreams: WipProductionStream[];
  startNotBefore: string;
  orderPcs: number;
  nextDailyQty: number;
  planningCalendar: PlanningCalendar;
  availableWipQtyThroughDate: (date: string) => number;
}) {
  let candidate = addDays(startNotBefore, 0, planningCalendar);
  const lastSupplyDate = maxDateValue(...supplyStreams.map((stream) => stream.endDate));
  const runDays = Math.max(1, Math.ceil(orderPcs / nextDailyQty));
  const lastCandidateDate = addDays(maxDateValue(candidate, lastSupplyDate), runDays + 30, planningCalendar);
  let guard = 0;
  while (candidate && candidate <= lastCandidateDate && guard < 1000) {
    if (downstreamWipRunIsFeasible(candidate, availableWipQtyThroughDate, orderPcs, nextDailyQty, planningCalendar)) return candidate;
    candidate = addDays(candidate, 1, planningCalendar);
    guard += 1;
  }
  return "";
}

function downstreamWipRunIsFeasible(
  startDate: string,
  availableWipQtyThroughDate: (date: string) => number,
  orderPcs: number,
  nextDailyQty: number,
  planningCalendar: PlanningCalendar,
) {
  let current = startDate;
  let downstreamConsumedQty = 0;
  let guard = 0;
  while (current && downstreamConsumedQty < orderPcs && guard < 1000) {
    if (isPlanningDate(current, planningCalendar)) {
      downstreamConsumedQty = Math.min(orderPcs, downstreamConsumedQty + nextDailyQty * planningCapacityFraction(current, planningCalendar));
      const availableWipQty = availableWipQtyThroughDate(current);
      if (availableWipQty + 0.001 < downstreamConsumedQty) return false;
    }
    current = addCalendarDays(current, 1);
    guard += 1;
  }
  return downstreamConsumedQty >= orderPcs;
}
function pooledWipSupplyThroughDate(streams: WipProductionStream[], orderPcs: number, planningCalendar: PlanningCalendar) {
  // Each stream walks its calendar at most once per readiness calculation.
  // Retain plannedProductionDays' inclusive count, minimum and 1000-day guard.
  const indexedStreams = streams.map(stream => {
    const start = parseDate(stream.startDate) || stream.startDate;
    const end = parseDate(stream.endDate) || stream.endDate;
    const counts = new Map<string, number>();
    let current = start;
    let countedThrough = "";
    let days = 0;
    let guard = 0;
    return (date: string) => {
      const through = minDateValue(end, parseDate(date) || date);
      if (!start || !through || through < start) return 0;
      let count = counts.get(through);
      if (count === undefined) {
        // Keep the original date behavior for noncanonical dates skipped by
        // JavaScript's calendar rollover; normal planner dates hit the index.
        if (through < countedThrough) count = plannedProductionDays(start, through, planningCalendar);
        else {
          while (current && current <= through && guard < 1000) {
            if (isPlanningDate(current, planningCalendar)) days += stream.recorded ? 1 : planningCapacityFraction(current, planningCalendar);
            counts.set(current, days);
            countedThrough = current;
            current = addCalendarDays(current, 1);
            guard += 1;
          }
          count = days;
        }
      }
      const elapsedDays = stream.recorded ? Math.max(1, count) : Math.max(0, count - (stream.startWorkingHours ?? 0) / planningCalendar.productiveHoursPerDay);
      return Math.min(stream.quantity, elapsedDays * stream.dailyQty);
    };
  });
  // Candidate runs revisit the same supply dates. Bound retention even for
  // unusually long input horizons; reaching the cap only stops memoization.
  const supplyByDate = new Map<string, number>();
  return (date: string) => {
    const cached = supplyByDate.get(date);
    if (cached !== undefined) return cached;
    let quantity = 0;
    let forecastThrough: string | undefined;
    for (const [index, stream] of streams.entries()) {
      if (!stream.recorded) forecastThrough ??= addDays(date, -1, planningCalendar);
      quantity += indexedStreams[index]!(stream.recorded ? date : forecastThrough!);
    }
    const available = Math.min(orderPcs, quantity);
    if (supplyByDate.size < 4096) supplyByDate.set(date, available);
    return available;
  };
}

function actualWipBufferAvailable(input: Parameters<typeof actualWipBufferReadiness>[0]) {
  return actualWipBufferReadiness(input).ready;
}

function actualWipBufferReadiness({
  orderPcs,
  previousCycle,
  nextCycle,
  nextMachineCount = 1,
  consumedQty = 0,
  actuals = [],
  planningCalendar = defaultPlanningCalendar,
}: {
  orderPcs: number;
  previousCycle: Record<string, unknown> | undefined;
  nextCycle: Record<string, unknown> | undefined;
  nextMachineCount?: number;
  consumedQty?: number;
  actuals?: Array<Pick<PlanningProductionActual, "latestDate" | "outputQty" | "actualQty" | "dates">>;
  planningCalendar?: PlanningCalendar;
}) {
  const previousDailyQty = cycleDailyQty(previousCycle, planningCalendar);
  const nextDailyQty = cycleDailyQty(nextCycle, planningCalendar) * Math.max(1, nextMachineCount);
  const actualDailyQty = sum(actuals.map((actual) => {
    const dateCount = actual.dates.size || 1;
    return Math.max(actual.actualQty, 0) / dateCount;
  }));
  const effectivePreviousDailyQty = cycleRevisionEffectiveDate(previousCycle, planningCalendar)
    ? previousDailyQty
    : actualDailyQty || previousDailyQty;
  const bufferDays = effectivePreviousDailyQty < nextDailyQty ? 3 : 2;
  const requiredBufferQty = Math.min(orderPcs, nextDailyQty * bufferDays);
  const actualQty = Math.min(orderPcs, Math.max(0, sum(actuals.map((actual) => Math.max(actual.actualQty, 0))) - consumedQty));
  return {
    ready: Boolean(orderPcs && previousDailyQty && nextDailyQty && actualQty >= requiredBufferQty),
    availableQty: actualQty,
    requiredQty: requiredBufferQty,
    bufferDays,
    machineCount: Math.max(1, nextMachineCount),
  };
}

function cycleDailyQty(
  cycle: Record<string, unknown> | undefined,
  planningCalendar: PlanningCalendar = defaultPlanningCalendar,
) {
  const cycleSeconds = safeNumber(rowValue(cycle ?? {}, "cycleTime", "CYCLE TIME")) + safeNumber(rowValue(cycle ?? {}, "loadingUnloading", "LOADING AND UNLOADING"));
  return cycleSeconds
    ? (planningCalendar.productiveHoursPerDay * 3600) / cycleSeconds
    : 0;
}

function maxDateValue(...values: string[]) {
  let latest = "";
  for (const value of values) {
    const date = parseDate(value);
    if (date > latest) latest = date;
  }
  return latest;
}

function minDateValue(...values: string[]) {
  let earliest = "";
  for (const value of values) {
    const date = parseDate(value);
    if (date && (!earliest || date < earliest)) earliest = date;
  }
  return earliest;
}

function candidatePhysicalMachines(
  routeMachine: string,
  machineType: string,
  machineRows: Array<Record<string, unknown>>,
  machineLoad: Map<string, number>,
  machineNextSetupDate: Map<string, string>,
  machinePlannedDays: Map<string, number>,
  machinePlannedQty: Map<string, number>,
  machinesWithStartedWork: ReadonlySet<string> = new Set(),
) {
  // Prefer a truly idle machine over one whose started work is not yet planned.
  const busy = (machine: string) => Number(
    (machinePlannedDays.get(canonicalKey(machine)) ?? 0) > 0 || machinesWithStartedWork.has(canonicalKey(machine)),
  );
  return activePhysicalMachineRows(routeMachine, machineType, machineRows)
    .sort((a, b) =>
      busy(a.machine) - busy(b.machine) ||
      (machinePlannedDays.get(canonicalKey(a.machine)) ?? 0) - (machinePlannedDays.get(canonicalKey(b.machine)) ?? 0) ||
      (machinePlannedQty.get(canonicalKey(a.machine)) ?? 0) - (machinePlannedQty.get(canonicalKey(b.machine)) ?? 0) ||
      (machineNextSetupDate.get(canonicalKey(a.machine)) ?? "").localeCompare(machineNextSetupDate.get(canonicalKey(b.machine)) ?? "") ||
      (machineLoad.get(canonicalKey(a.machine)) ?? 0) - (machineLoad.get(canonicalKey(b.machine)) ?? 0) ||
      compareNumericText(a.machine, b.machine),
    );
}

export function stableMachineAssignmentCandidates(
  candidates: Array<{ machine: string }>,
  previousMachineList: string[],
  context: {
    machinesWithStartedWork?: ReadonlySet<string>;
    machineLoad: Map<string, number>;
    machineNextSetupDate: Map<string, string>;
    machinePlannedDays: Map<string, number>;
    machinePlannedQty: Map<string, number>;
    machineUnavailableWindows: MachineUnavailableWindow[];
    orderPcs: number;
    cycle?: Record<string, unknown>;
    plannedQtyBand: number;
    readyDate: string;
    planningCalendar: PlanningCalendar;
  },
) {
  if (!previousMachineList.length || candidates.length <= 1) return candidates;
  const previousCandidates = previousMachineList
    .map((machine) => candidates.find((candidate) => canonicalKey(candidate.machine) === canonicalKey(machine)))
    .filter((candidate): candidate is { machine: string } => Boolean(candidate));
  if (!previousCandidates.length) return candidates;
  const bestCandidate = candidates[0];
  const previousCandidate = previousCandidates[0];
  if (!bestCandidate || !previousCandidate || canonicalKey(bestCandidate.machine) === canonicalKey(previousCandidate.machine)) return candidates;
  if (previousAssignmentMoveIsMaterial(bestCandidate, previousCandidate, context)) return candidates;
  const previousKeys = new Set(previousCandidates.map((candidate) => canonicalKey(candidate.machine)));
  return [
    ...previousCandidates,
    ...candidates.filter((candidate) => !previousKeys.has(canonicalKey(candidate.machine))),
  ];
}

function previousAssignmentMoveIsMaterial(
  bestCandidate: { machine: string },
  previousCandidate: { machine: string },
  context: {
    machinesWithStartedWork?: ReadonlySet<string>;
    machineLoad: Map<string, number>;
    machineNextSetupDate: Map<string, string>;
    machinePlannedDays: Map<string, number>;
    machinePlannedQty: Map<string, number>;
    machineUnavailableWindows: MachineUnavailableWindow[];
    orderPcs: number;
    cycle?: Record<string, unknown>;
    plannedQtyBand: number;
    readyDate: string;
    planningCalendar: PlanningCalendar;
  },
) {
  const bestKey = canonicalKey(bestCandidate.machine);
  const previousKey = canonicalKey(previousCandidate.machine);
  const bestStart = feasibleMachineAssignmentStart(bestCandidate.machine, context);
  const previousStart = feasibleMachineAssignmentStart(previousCandidate.machine, context);
  // Leave a machine whose started work is not yet planned for a truly idle one.
  // Checked before comparing starts: a running machine's next setup date can be stale.
  const startedWork = context.machinesWithStartedWork;
  if (startedWork?.has(previousKey) && !startedWork.has(bestKey) && !(context.machinePlannedDays.get(bestKey) ?? 0)) return true;
  if (bestStart > previousStart) return false;
  const plannedDaysGain = (context.machinePlannedDays.get(previousKey) ?? 0) - (context.machinePlannedDays.get(bestKey) ?? 0);
  if (plannedDaysGain >= 2) return true;
  const plannedQtyGain = (context.machinePlannedQty.get(previousKey) ?? 0) - (context.machinePlannedQty.get(bestKey) ?? 0);
  if (plannedQtyGain >= context.plannedQtyBand) return true;
  const nextAvailableGain = planningDateGap(
    context.machineNextSetupDate.get(previousKey) ?? "",
    context.machineNextSetupDate.get(bestKey) ?? "",
    context.readyDate,
    context.planningCalendar,
  );
  if (nextAvailableGain >= 2) return true;
  const loadGain = (context.machineLoad.get(previousKey) ?? 0) - (context.machineLoad.get(bestKey) ?? 0);
  return loadGain >= 2;
}

function feasibleMachineAssignmentStart(
  machine: string,
  context: {
    readyDate: string;
    machineNextSetupDate: Map<string, string>;
    machineUnavailableWindows: MachineUnavailableWindow[];
    orderPcs: number;
    cycle?: Record<string, unknown>;
    planningCalendar: PlanningCalendar;
  },
) {
  let start = maxDateValue(context.readyDate, context.machineNextSetupDate.get(canonicalKey(machine)) ?? "");
  const windows = machineUnavailableWindowsFor(context.machineUnavailableWindows, machine);
  for (let guard = 0; guard < 20; guard += 1) {
    const end = plannedProductionEnd(start, context.orderPcs, context.cycle, undefined, context.planningCalendar);
    const overlapping = firstOverlappingMachineUnavailableWindow(windows, start, end);
    if (!overlapping) break;
    const resumeDate = machineUnavailableResumeDate(overlapping);
    if (!resumeDate || resumeDate <= start) break;
    start = resumeDate;
  }
  return start;
}

function planningDateGap(leftDate: string, rightDate: string, fallbackDate: string, planningCalendar: PlanningCalendar) {
  const left = parseDate(leftDate) || parseDate(fallbackDate) || "";
  const right = parseDate(rightDate) || parseDate(fallbackDate) || "";
  if (!left || !right || left === right) return 0;
  const start = left < right ? left : right;
  const end = left < right ? right : left;
  const gap = planningDaysBetween(start, end, planningCalendar);
  return left > right ? gap : -gap;
}

function planningDaysBetween(startDate: string, endDate: string, planningCalendar: PlanningCalendar) {
  let current = startDate;
  let days = 0;
  let guard = 0;
  while (current && current < endDate && guard < 5000) {
    current = addCalendarDays(current, 1);
    if (current <= endDate && isPlanningDate(current, planningCalendar)) days += 1;
    guard += 1;
  }
  return days;
}

// `home` reads the machine a job had before an older-PO or idle-gap move, so every build
// repeats those moves from the same start instead of stacking new ones on top.
function previousMachineAssignmentsBySetup(rows: Array<Record<string, unknown>>, home = false) {
  const assignments = new Map<string, Set<string>>();
  for (const row of rows) {
    const machine = (home && rowText(row, "planningHomeMachine", "familyIdleGapFromMachine")) || rowText(row, "machine", "machineNo", "M/C NO", "MACHINE NO", "MACHINE NO.");
    const key = machinePlanSetupKey({
      jcNo: rowText(row, "jcNo", "JC NO.", "JC NO"),
      partCode: rowText(row, "partCode", "partNo", "PART CODE", "PART NO"),
      optionNumber: rowText(row, "optionNumber", "OPTION NUMBER", "OPTION NO"),
      setupNo: rowText(row, "setupNo", "SETUP NO.", "SETUP NO", "SET UP"),
      routeMachine: rowText(row, "routeMachine", "MACHINE USED", "machineUsed", "routeMachineCode"),
    });
    if (!key || !machine) continue;
    const machines = assignments.get(key) ?? new Set<string>();
    machines.add(machine);
    assignments.set(key, machines);
  }
  return assignments;
}

function machinePlanSetupKey({
  jcNo,
  partCode,
  optionNumber,
  setupNo,
  routeMachine,
}: {
  jcNo: string;
  partCode: string;
  optionNumber: string;
  setupNo: string;
  routeMachine: string;
}) {
  const parts = [canonicalKey(jcNo), canonicalKey(partCode), canonicalKey(optionNumber), setupStepKey(setupNo, optionNumber), canonicalKey(routeMachine)];
  return parts.every(Boolean) ? parts.join("|") : "";
}
function activePhysicalMachineRows(
  routeMachine: string,
  machineType: string,
  machineRows: Array<Record<string, unknown>>,
) {
  if (!activeSimulationResources) return calculateActivePhysicalMachineRows(routeMachine, machineType, machineRows);
  const key = JSON.stringify([routeMachine, machineType]);
  let machines = activeSimulationResources.machines.get(key);
  if (!machines) {
    machines = calculateActivePhysicalMachineRows(routeMachine, machineType, machineRows);
    activeSimulationResources.machines.set(key, machines);
  }
  // Assignment ranks its returned candidates in place for the current load.
  return [...machines];
}

function calculateActivePhysicalMachineRows(
  routeMachine: string,
  machineType: string,
  machineRows: Array<Record<string, unknown>>,
) {
  const typeKey = canonicalKey(machineType);
  return machineRows
    .map((row) => ({
      machine: rowText(row, "machine", "machineNo", "MACHINE NO", "M/C NO", "MACHINE NO."),
      machineType: rowText(row, "machineType", "MACHINE TYPE", "type", "TYPE"),
      machineFamily: machineMasterFamily(row),
      status: rowText(row, "status", "activeStatus", "isActive", "ACTIVE", "active", "Active"),
    }))
    .filter((row) => row.machine)
    .filter((row) => isMachineActive(row.status))
    .filter((row) => machineFamilyMatches(routeMachine, row.machineFamily))
    .filter((row) => !typeKey || !canonicalKey(row.machineType) || canonicalKey(row.machineType) === typeKey)
    .sort((a, b) => compareNumericText(a.machine, b.machine));
}

function isMachineActive(status: string) {
  const normalized = status.toLowerCase();
  return !normalized || ["active", "yes", "true", "running", "available"].includes(normalized);
}

function groupRouteRows(rows: Record<string, unknown>[]) {
  const groups = new Map<string, Map<string, Record<string, unknown>>>();
  for (const row of rows) {
    const key = [canonicalKey(rowText(row, "PART NO", "PART CODE", "partNo")), rowText(row, "OPTION NUMBER", "optionNumber")].join("|");
    const setupKey = masterKey(row);
    if (!setupKey) continue;
    const list = groups.get(key) ?? new Map<string, Record<string, unknown>>();
    const current = list.get(setupKey);
    if (!current || rowText(row, "createdAt") >= rowText(current, "createdAt")) {
      list.set(setupKey, row);
    }
    groups.set(key, list);
  }
  const dedupedGroups = new Map<string, Record<string, unknown>[]>();
  for (const [key, rowsInGroup] of groups.entries()) {
    const rows = [...rowsInGroup.values()];
    rows.sort((a, b) => numericSort(setupStepKey(rowText(a, "SETUP NO.", "SETUP CODE", "setupNo"), rowText(a, "OPTION NUMBER", "optionNumber")), setupStepKey(rowText(b, "SETUP NO.", "SETUP CODE", "setupNo"), rowText(b, "OPTION NUMBER", "optionNumber"))));
    dedupedGroups.set(key, rows);
  }
  return dedupedGroups;
}

function routeOptionSummariesByPart(rows: Record<string, unknown>[]) {
  const summaries = new Map<string, {
    partKey: string;
    optionNumber: string;
    setupCount: number;
    machines: Set<string>;
    setupNames: Set<string>;
    reworkJobCardNumber: string;
  }>();
  for (const row of latestMasterRows(rows).values()) {
    const partKey = canonicalKey(rowText(row, "PART NO", "PART CODE", "partNo"));
    if (!partKey) continue;
    const optionNumber = rowText(row, "OPTION NUMBER", "optionNumber");
    if (!optionNumber) continue;
    const key = [partKey, optionNumber].join("|");
    const summary = summaries.get(key) ?? {
      partKey,
      optionNumber,
      setupCount: 0,
      machines: new Set<string>(),
      setupNames: new Set<string>(),
      reworkJobCardNumber: rowText(row, "reworkJobCardNumber"),
    };
    summary.setupCount += 1;
    const machine = rowText(row, "MACHINE USED", "machineUsed", "MACHINE TYPE", "machineType");
    const setupName = rowText(row, "SETUP NAME", "setupName", "SETUP NO.", "setupNo");
    if (machine) summary.machines.add(machine);
    if (setupName) summary.setupNames.add(setupName);
    summaries.set(key, summary);
  }
  const byPart = new Map<string, Array<Record<string, unknown>>>();
  for (const summary of summaries.values()) {
    const rowsForPart = byPart.get(summary.partKey) ?? [];
    rowsForPart.push({
      optionNumber: summary.optionNumber,
      reworkJobCardNumber: summary.reworkJobCardNumber,
      setupCount: summary.setupCount,
      machineUsed: compactJoin([...summary.machines], 3),
      setupName: compactJoin([...summary.setupNames], 3),
    });
    byPart.set(summary.partKey, rowsForPart);
  }
  for (const rowsForPart of byPart.values()) {
    rowsForPart.sort((a, b) => numericSort(rowText(a, "optionNumber"), rowText(b, "optionNumber")));
  }
  return byPart;
}

function masterKey(row: Record<string, unknown>) {
  const optionNumber = rowText(row, "OPTION NUMBER", "optionNumber");
  return [
    canonicalKey(rowText(row, "PART NO", "PART CODE", "partNo", "partCode")),
    optionNumber,
    setupStepKey(rowText(row, "SETUP NO.", "SETUP CODE", "setupNo"), optionNumber),
  ].join("|");
}

function routeMasterTableRow(row: Record<string, unknown>) {
  const optionNumber = rowText(row, "OPTION NUMBER", "optionNumber");
  const setupNo = rowText(row, "SETUP NO.", "SETUP NO", "SETUP CODE", "setupNo");
  const machineFamily = rowText(
    row,
    "MACHINE FAMILY",
    "machineFamily",
    "MACHINE USED",
    "machineUsed",
    "machine",
  );
  return {
    _id: row._id,
    partNo: rowText(row, "PART NO", "PART CODE", "partNo", "partCode"),
    optionNumber,
    setupNo,
    displaySetupNo: setupStepKey(setupNo, optionNumber),
    numberOfSetups: rowValue(row, "NO. OF SETUP", "NO OF SETUP", "numberOfSetups"),
    setupName: rowText(row, "SETUP NAME", "setupName"),
    machineFamily,
    machineUsed: machineFamily,
    machineType: rowText(row, "MACHINE TYPE", "machineType"),
    stageWeight: rowValue(row, "STAGE WEIGHT", "STAGE WEIGHT GRAM", "stageWeight"),
    measuringProgramAvailable: row.measuringProgramAvailable === true,
  };
}

function cycleMasterTableRow(row: Record<string, unknown>) {
  const cycleTime = row.cycleBasis === "weight_batch"
    ? rowValue(row, "cycleTime")
    : rowValue(row, "CYCLE TIME", "CYCLE TIME SEC", "cycleTime");
  const loading = rowValue(row, "LOADING", "LOADING SEC", "loading");
  const unloading = rowValue(row, "UNLOADING", "UNLOADING SEC", "unloading");
  const loadingUnloading = rowValue(row, "LOADING/UNLOADING", "LOADING UNLOADING", "LOADING/UNLOADING SEC", "loadingUnloading");
  const hasSplitTimings = loading !== undefined || unloading !== undefined;
  const totalTime = rowValue(row, "TOTAL TIME", "TOTAL TIME SEC", "totalTime") ?? (
    safeNumber(cycleTime) + (hasSplitTimings
      ? safeNumber(loading) + safeNumber(unloading)
      : safeNumber(loadingUnloading))
  );
  return {
    partNo: rowText(row, "PART NO", "PART CODE", "partNo", "partCode"),
    optionNumber: rowText(row, "OPTION NUMBER", "optionNumber"),
    setupNo: rowText(row, "SETUP NO.", "SETUP NO", "SETUP CODE", "setupNo"),
    setupName: rowText(row, "SETUP NAME", "setupName"),
    cycleTime,
    cycleBasis: rowText(row, "cycleBasis"),
    batchWeightKg: rowValue(row, "batchWeightKg"),
    batchTimeMinutes: rowValue(row, "batchTimeMinutes"),
    loading,
    unloading,
    totalTime,
    loadingUnloading,
    setupTimeMinutes: rowValue(row, "SETUP TIME MIN", "setupTimeMinutes"),
    qualityApprovalMinutes: rowValue(row, "QUALITY APPROVAL TIME MIN", "qualityApprovalMinutes"),
  };
}

function toolingMasterTableRow(row: Record<string, unknown>) {
  return {
    partNo: rowText(row, "PART NO", "PART CODE", "partNo", "partCode"),
    optionNumber: rowText(row, "OPTION NUMBER", "optionNumber"),
    setupNo: rowText(row, "SETUP NO.", "SETUP NO", "SETUP CODE", "setupNo"),
    setupName: rowText(row, "SETUP NAME", "setupName"),
    fixture: rowText(row, "FIXTURE", "fixture"),
    fixtureQty: rowValue(row, "FIXTURE QTY", "fixtureQty"),
    tooling: rowText(row, "TOOLING", "tooling"),
    toolingQty: rowValue(row, "TOOLING QTY", "toolingQty"),
    foamTool: rowText(row, "FOAM TOOL", "foamTool"),
    foamToolQty: rowValue(row, "FOAM QTY", "FOAM TOOL QTY", "foamToolQty"),
    remarks: rowText(row, "REMARKS", "remarks"),
  };
}

function employeeMasterTableRow(row: Record<string, unknown>) {
  return {
    empId: rowText(row, "Emp ID", "EMP ID", "empId"),
    employeeType: rowText(row, "Employee Type", "EMPLOYEE TYPE", "employeeType"),
    employeeName: rowText(row, "Employee Name", "EMPLOYEE NAME", "employeeName"),
    location: rowText(row, "Location", "LOCATION", "location"),
    doj: rowValue(row, "DOJ", "doj"),
    terminatedDate: rowValue(row, "Terminated Date", "TERMINATED DATE", "terminatedDate"),
    status: rowText(row, "Status", "STATUS", "status") || "Active",
  };
}
function latestMasterRows(rows: Record<string, unknown>[]) {
  const latest = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = masterKey(row);
    if (!key || key.split("|").some((part) => !part)) continue;
    const current = latest.get(key);
    if (!current || rowText(row, "createdAt") >= rowText(current, "createdAt")) {
      latest.set(key, row);
    }
  }
  return latest;
}

/** Setups whose tooling is decided; one still "TO MAKE" keeps the setup in Part Readiness. */
function readyToolingKeys(toolingByKey: Map<string, Record<string, unknown>>) {
  return new Set([...toolingByKey].filter(([, row]) => !hasToolingToMake(row)).map(([key]) => key));
}

function routeKey(partNo: unknown, setup: unknown) {
  const partText = keyText(partNo);
  const setupText = keyText(setup);
  return partText && setupText ? `${partText}|${setupText}` : "";
}

const normalizedRowCache = new WeakMap<Record<string, unknown>, Map<string, unknown>>();

function setToolingPreparationNormalized(row: Record<string, unknown>, normalized: Map<string, unknown> | undefined) {
  if (activeSimulationResources?.protectedMutations.has(row) && normalizedRowCache.get(row) !== normalized)
    invalidateProtectedScalarProof();
  if (activeSimulationResources && activePlanningKernel && normalizedRowCache.get(row) !== normalized)
    activePlanningKernel.toolingPreparationGeneration += 1;
  if (normalized) normalizedRowCache.set(row, normalized);
  else normalizedRowCache.delete(row);
}

function rowValue(row: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    const value = row[name];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  let normalized = normalizedRowCache.get(row);
  if (!normalized) {
    const protectedRow = activeSimulationResources?.protectedMutations.get(row);
    const calculate = () => new Map(Object.entries(row).map(([key, value]) => [normalizeHeader(key), value]));
    normalized = protectedRow
      ? transitionProtectedPlanningRow(protectedRow, "fallback", undefined, calculate).normalized!
      : calculate();
    setToolingPreparationNormalized(row, normalized);
    const state = activePlanningKernel?.rows.get(row);
    if (state) state.dirty = true;
  }
  for (const name of names) {
    const value = normalized.get(normalizeHeader(name));
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function rowText(row: Record<string, unknown>, ...names: string[]) {
  return cleanText(rowValue(row, ...names));
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const normalizedHeaderCache = new Map<string, string>();
function normalizeHeader(value: string) {
  const cached = normalizedHeaderCache.get(value);
  if (cached !== undefined) return cached;
  const normalized = value.toUpperCase().replace(/\s+/g, " ").trim();
  if (normalizedHeaderCache.size >= 1024) normalizedHeaderCache.clear();
  normalizedHeaderCache.set(value, normalized);
  return normalized;
}

function calculateCleanText(value: unknown) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function keyText(value: unknown) {
  return cleanText(value);
}

function text(value: unknown) {
  return cleanText(value);
}

function calculateCanonicalKey(value: unknown) {
  return cleanText(value).replace(/\s+/g, "").toLowerCase();
}

function safeNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function round(value: number, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function ratio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : 0;
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function emptyTotals(): Totals {
  return { output: 0, target: 0, reject: 0, runs: 0 };
}

function emptyRichTotals(): RichTotals {
  return { ...emptyTotals(), downtime: 0, runtimeHours: 0, loggedHours: 0 };
}

function addTotals(target: Totals, output: number, totalTarget: number, reject: number) {
  target.output += output;
  target.target += totalTarget;
  target.reject += reject;
  target.runs += 1;
}

function addRichTotals(target: RichTotals, output: number, totalTarget: number, reject: number, downtime: number, runtimeHours: number, loggedHours: number) {
  addTotals(target, output, totalTarget, reject);
  target.downtime += downtime;
  target.runtimeHours += runtimeHours;
  target.loggedHours += loggedHours;
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V) {
  const existing = map.get(key);
  if (existing) return existing;
  const value = create();
  map.set(key, value);
  return value;
}

const parsedStringDates = createBoundedMemo<string, string>();
function parseDate(value: unknown) {
  return typeof value === "string" ? parsedStringDates(value, () => calculateParsedDate(value)) : calculateParsedDate(value);
}

function calculateParsedDate(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return plantIsoDate(value);
  if (typeof value === "number" && Number.isFinite(value)) return excelSerialIsoDate(value);
  const raw = cleanText(value);
  if (!raw) return "";
  if (/^\d{4,6}(?:\.\d+)?$/.test(raw)) return excelSerialIsoDate(Number(raw));
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const namedDayFirstMatch = raw.match(/^(\d{1,2})[-\s]([A-Za-z]+)[-\s](\d{2}|\d{4})(?:\s|$)/);
  if (namedDayFirstMatch) {
    const [, dayText, monthText, yearText] = namedDayFirstMatch;
    const day = Number(dayText);
    const month = monthText ? monthNames[monthText.toLowerCase()] : undefined;
    const rawYear = Number(yearText);
    const year = yearText && yearText.length === 2 ? 2000 + rawYear : rawYear;
    if (day >= 1 && day <= 31 && month !== undefined && month >= 1 && month <= 12 && Number.isFinite(year)) {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
      ) {
        return date.toISOString().slice(0, 10);
      }
    }
  }
  const dayFirstMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)/);
  if (dayFirstMatch) {
    const day = Number(dayFirstMatch[1]);
    const month = Number(dayFirstMatch[2]);
    const year = Number(dayFirstMatch[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      day >= 1 && day <= 31 &&
      month >= 1 && month <= 12 &&
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date.toISOString().slice(0, 10);
    }
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return plantIsoDate(parsed);
  return "";
}

function recordedCompletionDate(value: unknown) {
  const raw = cleanText(value);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw)) {
    const instant = new Date(raw);
    if (!Number.isNaN(instant.getTime())) return plantIsoDate(instant);
  }
  return parseDate(value);
}

function excelSerialIsoDate(value: number) {
  const wholeDays = Math.floor(value);
  const epoch = Date.UTC(1899, 11, 30);
  const date = new Date(epoch + wholeDays * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function plantIsoDate(date: Date) {
  const parts: Record<string, string> = {};
  for (const part of plantDateFormatter.formatToParts(date)) parts[part.type] = part.value;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function monthKey(value: string) {
  const date = parseDate(value);
  if (!date) return ["", cleanText(value)] as const;
  const monthIndex = Number(date.slice(5, 7)) - 1;
  return [date.slice(0, 7), `${monthShortLegacy[monthIndex]}-${date.slice(2, 4)}`] as const;
}

function dateKey(value: string) {
  const date = parseDate(value);
  return [date, dateLabel(date)] as const;
}

function calculateDateLabel(value: unknown) {
  const date = parseDate(value);
  if (!date) return cleanText(value);
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

function monthLabelFromKey(key: string) {
  if (!/^\d{4}-\d{2}$/.test(key)) return key;
  const monthIndex = Number(key.slice(5, 7)) - 1;
  return `${monthShortLegacy[monthIndex]}-${key.slice(2, 4)}`;
}

function attendanceMonthBounds(key: string) {
  if (!/^\d{4}-\d{2}$/.test(key)) return ["", ""] as const;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return [start, `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`] as const;
}

function durationMinutes(value: unknown) {
  const raw = cleanText(value);
  if (!raw) return 0;
  const timeMatch = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (timeMatch) {
    return Number(timeMatch[1]) * 60 + Number(timeMatch[2]) + Number(timeMatch[3] ?? 0) / 60;
  }
  const numeric = safeNumber(value);
  return numeric <= 1 && numeric > 0 ? numeric * 24 * 60 : numeric;
}

function timeRangeMinutes(start: unknown, end: unknown) {
  const startMinutes = durationMinutes(start);
  let endMinutes = durationMinutes(end);
  if (!startMinutes || !endMinutes) return 0;
  if (endMinutes < startMinutes) endMinutes += 24 * 60;
  return Math.max(endMinutes - startMinutes, 0);
}

function elapsedMinutesFromRow(row: Record<string, unknown>) {
  const totalMinutes = timeRangeMinutes(rowValue(row, "MACHINE START TIME", "M/C START TIME"), rowValue(row, "MACHINE END TIME", "M/C END TIME"));
  if (totalMinutes) return Math.max(totalMinutes - durationMinutes(rowValue(row, "SCHEDULED BREAK TIME (MINUTES)", "BREAK TIME (MINUTES)", "Breaks")), 0);
  const hours = safeNumber(rowValue(row, "AVAILABLE RUN HOURS", "LOGGED HOURS AFTER LUNCH", "LOGGED HOURS", "TOTAL HOUR"));
  const minutes = safeNumber(rowValue(row, "AVAILABLE RUN MINUTES REMAINING", "LOGGED MINUTES AFTER LUNCH", "LOGGED MINUTES", "TOTAL MIN"));
  if (hours || minutes) return hours * 60 + minutes;
  return durationMinutes(rowValue(row, "AVAILABLE MACHINE TIME (MINUTES)", "AVAILABLE RUN TIME (MINUTES)", "LOGGED TIME IN MINUTES AFTER LUNCH", "LOGGED TIME IN MINUTES", "TOTAL MACHINE RUN TIME IN MIN"));
}

function downtimeValuesFromRow(row: Record<string, unknown>) {
  const values: Array<[string, number]> = [];
  for (const [label, aliases] of downtimeReasonFields) {
    const minutes = durationMinutes(rowValue(row, ...aliases));
    if (minutes > 0) values.push([label, minutes]);
  }
  const reasonTotal = sum(values.map(([, minutes]) => minutes));
  const totalDowntime = durationMinutes(rowValue(row, "TOTAL DOWNTIME MINUTES", "M/C DOWN TIME", "DownTime"));
  const effectiveDowntime = Math.max(reasonTotal, totalDowntime);
  const missingReasonMinutes = Math.max(totalDowntime - reasonTotal, 0);
  if (missingReasonMinutes > 0) values.push([unassignedDowntimeReason, missingReasonMinutes]);
  return [values, effectiveDowntime] as const;
}

function runtimeHoursFromRow(row: Record<string, unknown>, downtimeMinutes: number) {
  const elapsed = elapsedMinutesFromRow(row);
  return Math.max(elapsed - downtimeMinutes, 0) / 60;
}

export function rejectionEntriesFromRow(row: Record<string, unknown>) {
  const entries: Array<Record<string, unknown>> = [];
  for (let index = 1; index <= rejectionEntryCount; index += 1) {
    const qty = safeNumber(rowValue(row, `REJECTION ${index} QUANTITY (PCS)`, `REJECTION ${index} REJECTION QUANTITY`, `REJECTION ${index} QTY (PCS)`, `RejQty${index}`));
    if (qty <= 0) continue;
    entries.push({
      type: rowText(row, `REJECTION ${index} TYPE OF REJECTION`, `REJECTION ${index} TYPE`, `RejType${index}`),
      reason: rowText(row, `REJECTION ${index} REASON FOR REJECTION`, `REJECTION ${index} REASON`, `RejReason${index}`),
      remark: rowText(row, `REJECTION ${index} REMARK`, `REJECTION ${index} REJECTION REMARK`, `RejRemarks${index}`),
      qty,
    });
  }
  if (!entries.length) {
    const legacyReject = safeNumber(rowValue(row, "REJECTION QTY (PCS)", "REJ QTY IN PCS"));
    if (legacyReject > 0) {
      entries.push({ type: "Unclassified Rejection", reason: "Legacy rejection quantity", remark: rowText(row, "REMARKS", "REMARK"), qty: legacyReject });
    }
  }
  return entries;
}

function rejectionTotalFromRow(row: Record<string, unknown>) {
  return sum(rejectionEntriesFromRow(row).map((entry) => safeNumber(rowValue(entry, "qty"))));
}

function emptyAnalysisRow(code: string, name: string) {
  return { code, name, reject: 0, entries: 0, operators: new Set<string>(), machines: new Set<string>(), parts: new Set<string>(), setups: new Set<string>() };
}

function addAnalysisRow(row: ReturnType<typeof emptyAnalysisRow>, rejectQty: number, operator: string, machine: string, part: string, setup: string) {
  row.reject += rejectQty;
  row.entries += 1;
  row.operators.add(operator);
  row.machines.add(machine);
  row.parts.add(part);
  row.setups.add(setup);
}

function analysisRows(rows: Map<string, ReturnType<typeof emptyAnalysisRow>>) {
  return [...rows.values()]
    .map((row) => ({
      code: row.code,
      name: row.name,
      reject: round(row.reject),
      entries: row.entries,
      operators: row.operators.size,
      machines: row.machines.size,
      parts: row.parts.size,
      setups: row.setups.size,
    }))
    .sort((a, b) => b.reject - a.reject || b.entries - a.entries);
}

function richDowntimeRow(prefix: Record<string, unknown>, row: RichTotals & { reasons: Map<string, number> }) {
  return {
    ...prefix,
    downtime: round(row.downtime),
    runtimeHours: round(row.runtimeHours),
    loggedHours: round(row.loggedHours),
    cardEntries: row.runs,
    topReason: topReason(row.reasons),
    output: round(row.output),
    target: round(row.target),
    reject: round(row.reject),
    efficiency: ratio(row.output, row.target),
    rejectRate: ratio(row.reject, row.output),
    runs: row.runs,
  };
}

function topReason(reasons: Map<string, number>) {
  const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? `${top[0]} (${round(top[1])} min)` : "-";
}

function settingMinutesFromRow(row: Record<string, unknown>) {
  const explicit = durationMinutes(rowValue(row, "SETTING TIME (MIN)", "SETTING MINUTES", "SETTING DURATION"));
  if (explicit) return explicit;
  return timeRangeMinutes(rowValue(row, "SETTING START TIME", "START TIME", "settingStartTime"), rowValue(row, "SETTING END TIME", "END TIME", "settingEndTime"));
}

function addSetupTotal(row: { settings: number; totalMinutes: number; machines: Set<string>; itemSetups: Set<string> }, minutes: number, machine: string, itemSetupKey: string) {
  row.settings += 1;
  row.totalMinutes += minutes;
  row.machines.add(machine);
  row.itemSetups.add(itemSetupKey);
}

type WithoutSetFields<T> = {
  [K in keyof T as T[K] extends Set<unknown> ? never : K]: T[K];
};

type SetupAggregateBase = Record<string, unknown> & {
  settings: number;
  totalMinutes: number;
  machines: Set<string>;
  itemSetups: Set<string>;
};

function setupAggregateRow<T extends SetupAggregateBase>(row: T): WithoutSetFields<T> & {
  settings: number;
  totalMinutes: number;
  avgMinutes: number;
  machines: number;
  itemSetups: number;
} {
  return {
    ...withoutSets(row),
    settings: row.settings,
    totalMinutes: round(row.totalMinutes),
    avgMinutes: ratio(row.totalMinutes, row.settings),
    machines: row.machines.size,
    itemSetups: row.itemSetups.size,
  };
}

function withoutSets<T extends Record<string, unknown>>(row: T): WithoutSetFields<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => !(value instanceof Set))) as WithoutSetFields<T>;
}

function toolCodesFromText(value: unknown) {
  const source = cleanText(value).toUpperCase();
  if (!source || ["-", "NA", "N/A", "NONE", "NIL", "NOT APPLICABLE"].includes(source)) return [];
  return [...source.matchAll(/\b([A-Z]{1,3})\s*-?\s*(\d+)\b/g)].map((match) => [match[1]!, Number(match[2])] as [string, number]);
}

function countBy<T>(rows: T[], key: (row: T) => string) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
  return [...counts.entries()];
}

function compactJoin(values: unknown[], limit = 4) {
  const cleaned = values.map(cleanText).filter(Boolean);
  if (cleaned.length <= limit) return cleaned.join(", ");
  return `${cleaned.slice(0, limit).join(", ")} +${cleaned.length - limit}`;
}

function numericSort(a: string, b: string) {
  const left = Number(a);
  const right = Number(b);
  if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
  return compareNumericText(a, b);
}

function maxDate(values: string[]) {
  return values.filter(Boolean).sort().at(-1) ?? "";
}

function latestMeetingMonthLabel(rows: Record<string, unknown>[]) {
  const labels = rows.map((row) => meetingMonthLabelFromRow(row)).filter(Boolean);
  return labels.sort().at(-1) ?? "";
}

function meetingMonthLabelFromRow(row: Record<string, unknown>) {
  const raw = rowText(row, "Month");
  if (!raw) return "";
  if (raw.includes("-")) return raw;
  const month = monthNames[raw.toLowerCase()];
  if (!month) return raw;
  const meetingDate = parseDate(rowValue(row, "Meeting Date"));
  const year = meetingDate ? meetingDate.slice(2, 4) : planningNow().getFullYear().toString().slice(2, 4);
  return `${monthShortLegacy[month - 1]}-${year}`;
}

function meetingMonthMatches(row: Record<string, unknown>, monthLabel: string) {
  const rowLabel = meetingMonthLabelFromRow(row);
  if (!monthLabel) return true;
  return rowLabel.toLowerCase() === monthLabel.toLowerCase() || rowLabel.slice(0, 3).toLowerCase() === monthLabel.slice(0, 3).toLowerCase();
}

function isBlankish(value: unknown) {
  return ["", "-", "na", "n/a", "no", "none", "nil", "nothing", "no issue", "no issues"].includes(cleanText(value).toLowerCase());
}

function employeeIdCandidates(value: unknown) {
  const employeeId = cleanText(value);
  if (!employeeId) return new Set<string>();
  const candidates = new Set([employeeId, employeeId.toUpperCase()]);
  if (/^\d+$/.test(employeeId)) {
    candidates.add(`E${employeeId}`);
    candidates.add(`E${employeeId.padStart(3, "0")}`);
  }
  if (/^E\d+$/i.test(employeeId)) {
    const numeric = employeeId.slice(1);
    candidates.add(numeric);
    candidates.add(String(Number(numeric)));
  }
  return candidates;
}

function meetingThemeFor(field: string, answer: unknown) {
  const value = cleanText(answer);
  if (isBlankish(value)) return "";
  const lowered = value.toLowerCase();
  if (field === "Are the targets realistic?") {
    return ["no", "not", "high", "unrealistic", "difficult", "hard"].some((word) => lowered.includes(word))
      ? "Target concern"
      : "Targets acceptable";
  }
  const groups: Array<[string, string[]]> = [
    ["Machine / tool issue", ["machine", "tool", "maintenance", "breakdown", "wear", "downtime", "mc"]],
    ["Setup / setting delay", ["setup", "setting", "changeover"]],
    ["Material / RM issue", ["material", "rm", "raw material", "brass"]],
    ["Waiting / planning delay", ["waiting", "wait", "planning", "plan", "approval"]],
    ["Training / support need", ["training", "support", "learn", "skill", "cnc", "help"]],
    ["Quality / rejection issue", ["quality", "qc", "reject", "rejection", "inspection"]],
    ["People / staffing issue", ["operator", "staff", "helper", "team"]],
    ["Motivation / growth", ["motivat", "growth", "promotion", "salary", "increment", "recognition"]],
    ["Work environment", ["frustrat", "pressure", "stress", "environment"]],
  ];
  return groups.find(([, keywords]) => keywords.some((keyword) => lowered.includes(keyword)))?.[0] ?? "Other";
}

function incrementTheme(counts: Map<string, number>, theme: string) {
  if (!theme) return;
  counts.set(theme, (counts.get(theme) ?? 0) + 1);
}

function themeRows(counts: Map<string, number>) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([theme, count]) => ({ theme, count }));
}

function productionOutputTableRows(productionRows: ProductionRow[]) {
  return productionRows.map((row) => ({
    prodDate: rowText(row, "PRODUCTION DATE", "PROD DATE"),
    operatorId: rowText(row, "OPERATOR ID", "operatorId"),
    operatorName: rowText(row, "OPERATOR NAME", "operatorName"),
    machineType: rowText(row, "MACHINE TYPE", "machineType"),
    machine: rowText(row, "MACHINE NO", "machine"),
    partCode: rowText(row, "PART CODE", "partCode"),
    jobCard: rowText(row, "JobCardNo", "JOB CARD NO.", "jobCard"),
    setupNo: rowText(row, "SETUP CODE", "setupNo"),
    outputQty: safeNumber(rowValue(row, "PRODUCTION QTY (PCS)", "outputQty")),
    actualQty: safeNumber(rowValue(row, "ACTUAL QTY IN PCS", "actualQty")),
    targetQty: safeNumber(rowValue(row, "TARGET QTY (PCS)", "targetQty")),
    rejectQty: rejectionTotalFromRow(row),
    rejectionType: rowText(row, "REJECTION 1 TYPE OF REJECTION", "rejectionType"),
    rejectionRemark: rowText(row, "REJECTION 1 REMARK", "rejectionRemark"),
    downtimeMinutes: safeNumber(rowValue(row, "TOTAL DOWNTIME MINUTES", "downtimeMinutes")),
    downtimeReason: rowText(row, "DOWNTIME REASON", "downtimeReason"),
  }));
}

function shopFloorRowIsComplete(row: Record<string, unknown>): ReturnType<typeof calculateShopFloorRowIsComplete> {
  return planningRowFact(row, "shopFloorRowIsComplete", calculateShopFloorRowIsComplete);
}

function priorityQueueState(row: Record<string, unknown>): ReturnType<typeof calculatePriorityQueueState> {
  return planningRowFact(row, "priorityQueueState", calculatePriorityQueueState);
}

function lockedProductionStartDate(row: Record<string, unknown>): ReturnType<typeof calculateLockedProductionStartDate> {
  return planningRowFact(row, "lockedProductionStartDate", calculateLockedProductionStartDate);
}

function scheduleRowKey(row: Record<string, unknown>): ReturnType<typeof calculateScheduleRowKey> {
  return planningRowFact(row, "scheduleRowKey", calculateScheduleRowKey);
}

function toolingHeld(row: Record<string, unknown>): ReturnType<typeof calculateToolingHeld> {
  return planningRowFact(row, "toolingHeld", calculateToolingHeld);
}

function isMovablePlannedRow(row: Record<string, unknown>): ReturnType<typeof calculateIsMovablePlannedRow> {
  return planningRowFact(row, "isMovablePlannedRow", calculateIsMovablePlannedRow);
}

function isAutomaticUnstartedPlan(row: Record<string, unknown>): ReturnType<typeof calculateIsAutomaticUnstartedPlan> {
  return planningRowFact(row, "isAutomaticUnstartedPlan", calculateIsAutomaticUnstartedPlan);
}

function priorityApprovalMode(row: Record<string, unknown>): ReturnType<typeof calculatePriorityApprovalMode> {
  return planningRowFact(row, "priorityApprovalMode", calculatePriorityApprovalMode);
}

function planOverrideInterruptedSetups(row: Record<string, unknown>): ReturnType<typeof calculatePlanOverrideInterruptedSetups> {
  return planningRowFact(row, "planOverrideInterruptedSetups", calculatePlanOverrideInterruptedSetups);
}

function priorityInterruptedSetups(row: Record<string, unknown>): ReturnType<typeof calculatePriorityInterruptedSetups> {
  return planningRowFact(row, "priorityInterruptedSetups", calculatePriorityInterruptedSetups);
}

function priorityQueueBeforeSetups(row: Record<string, unknown>): ReturnType<typeof calculatePriorityQueueBeforeSetups> {
  return planningRowFact(row, "priorityQueueBeforeSetups", calculatePriorityQueueBeforeSetups);
}

function machineUnavailableHasQueuePlacement(row: Record<string, unknown>): ReturnType<typeof calculateMachineUnavailableHasQueuePlacement> {
  return planningRowFact(row, "machineUnavailableHasQueuePlacement", calculateMachineUnavailableHasQueuePlacement);
}

function machineUnavailableQueueBeforeSetupsForSort(row: Record<string, unknown>): ReturnType<typeof calculateMachineUnavailableQueueBeforeSetupsForSort> {
  return planningRowFact(row, "machineUnavailableQueueBeforeSetupsForSort", calculateMachineUnavailableQueueBeforeSetupsForSort);
}

function queueReadyDate(row: Record<string, unknown>): ReturnType<typeof calculateQueueReadyDate> {
  return planningRowFact(row, "queueReadyDate", calculateQueueReadyDate);
}

type PlanningRowFacts = {
  shopFloorRowIsComplete: ReturnType<typeof calculateShopFloorRowIsComplete>;
  priorityQueueState: ReturnType<typeof calculatePriorityQueueState>;
  lockedProductionStartDate: ReturnType<typeof calculateLockedProductionStartDate>;
  scheduleRowKey: ReturnType<typeof calculateScheduleRowKey>;
  toolingHeld: ReturnType<typeof calculateToolingHeld>;
  isMovablePlannedRow: ReturnType<typeof calculateIsMovablePlannedRow>;
  isAutomaticUnstartedPlan: ReturnType<typeof calculateIsAutomaticUnstartedPlan>;
  priorityApprovalMode: ReturnType<typeof calculatePriorityApprovalMode>;
  planOverrideInterruptedSetups: ReturnType<typeof calculatePlanOverrideInterruptedSetups>;
  priorityInterruptedSetups: ReturnType<typeof calculatePriorityInterruptedSetups>;
  priorityQueueBeforeSetups: ReturnType<typeof calculatePriorityQueueBeforeSetups>;
  machineUnavailableHasQueuePlacement: ReturnType<typeof calculateMachineUnavailableHasQueuePlacement>;
  machineUnavailableQueueBeforeSetupsForSort: ReturnType<typeof calculateMachineUnavailableQueueBeforeSetupsForSort>;
  queueReadyDate: ReturnType<typeof calculateQueueReadyDate>;
};
let currentPlanningFacts: WeakMap<Record<string, unknown>, Partial<PlanningRowFacts>> | undefined;
function withPlanningFacts<Result>(calculate: () => Result): Result {
  const previous = currentPlanningFacts;
  currentPlanningFacts = activePlanningKernel?.facts ?? new WeakMap();
  try {
    return calculate();
  } finally {
    currentPlanningFacts = previous;
  }
}
function planningRowFact<Key extends keyof PlanningRowFacts>(row: Record<string, unknown>, key: Key, calculate: (row: Record<string, unknown>) => PlanningRowFacts[Key]): PlanningRowFacts[Key] {
  const protectedRow = activeSimulationResources?.protectedMutations.get(row);
  if (protectedRow) {
    const cached = protectedRow.state.facts?.[key];
    if (cached !== undefined) return cached;
    const value = calculate(row);
    // A fact may perform the first fallback lookup. Store it against the
    // resulting complete state, not the state from before that lookup.
    const facts = protectedRow.state.facts ??= {};
    facts[key] = value;
    return value;
  }
  if (!currentPlanningFacts) return calculate(row);
  let facts = currentPlanningFacts.get(row);
  if (!facts) {
    facts = {};
    currentPlanningFacts.set(row, facts);
  }
  const cached = facts[key];
  if (cached !== undefined) return cached;
  return facts[key] = calculate(row);
}

function refreshSetupDependencyReadyDates(
  ...args: Parameters<typeof calculateRefreshSetupDependencyReadyDates>
): ReturnType<typeof calculateRefreshSetupDependencyReadyDates> {
  return withPlanningFacts(() => {
    const kernel = activePlanningKernel;
    if (!kernel) return calculateRefreshSetupDependencyReadyDates(...args);
    const [details, calendar] = args;
    if (!kernel.dependencyGroups) {
      const groups = new Map<string, number[]>();
      details.forEach((row, index) => {
        const key = [rowText(row, "jcNo"), canonicalKey(rowText(row, "partCode")), rowText(row, "optionNumber")].join(
          "|",
        );
        const group = groups.get(key) ?? [];
        group.push(index);
        groups.set(key, group);
      });
      // The canonical dependency calculation skips wholly protected jobs.
      // Omit those groups before versioning/snapshotting them on every pass;
      // mixed jobs still receive the complete calculation in original order.
      kernel.dependencyGroups = [...groups.values()].filter(indices =>
        !activeSimulationResources || indices.some(index => !planningMeta(details[index]!).simulationReservation)
      );
    }
    for (const [groupIndex, indices] of kernel.dependencyGroups.entries()) {
      const rows = indices.map((index) => details[index]!);
      const previous = kernel.settledDependencyGroups.get(groupIndex);
      // Between passes, most jobs have no changed schedule or WIP inputs.
      // Check the complete row/meta state before rebuilding dependency keys.
      // Row identity also prevents a continuity trial from reusing its parent's
      // output without first applying it to the forked rows.
      if (previous && rows.every((row, index) =>
        row === previous[index]?.row &&
        planningRowVersion(row) === previous[index]?.version &&
        normalizedRowCache.get(row) === previous[index]?.normalized
      )) continue;
      const key = JSON.stringify([
        groupIndex,
        rows.map((row) => {
          const meta = planningMeta(row);
          return [
            meta.baseReadyDate,
            row.earlyDownstreamWipException,
            meta.totalOrderPcs,
            meta.carriedGoodQty,
            meta.upstreamConsumedQty,
            meta.orderPcs,
            meta.canPullForward,
            row.physicalWipQty,
            rowText(row, "machine"),
            rowText(row, "plannedProductionStartDate", "setupPlannedDate", "plannedStartDate"),
            rowText(row, "plannedProductionEndDate", "setupPlannedDate", "plannedDate"),
            kernel.identity(meta.cycle),
            kernel.identity(meta.productionActual),
          ];
        }),
      ]);
      let output = kernel.dependencies.get(key);
      if (!output) {
        calculateRefreshSetupDependencyReadyDates(rows, calendar);
        output = rows.map((row) => {
          const { readyDate, queueOrderDate, earlyProductionReadyDate, minimumProductionEndDate } = planningMeta(row);
          return { readyDate, queueOrderDate, earlyProductionReadyDate, minimumProductionEndDate };
        });
        kernel.dependencies.set(key, output);
      } else {
        rows.forEach((row, index) => {
          for (const field of ["readyDate", "queueOrderDate", "earlyProductionReadyDate", "minimumProductionEndDate"] as const) {
            setPlanningMetaField(row, field, output![index]![field]);
          }
        });
      }
      kernel.settledDependencyGroups.set(groupIndex, rows.map((row) => ({
        row,
        version: planningRowVersion(row),
        normalized: normalizedRowCache.get(row),
      })));
    }
  });
}

function rescheduleMachineQueues(...args: Parameters<typeof calculateRescheduleMachineQueues>): ReturnType<typeof calculateRescheduleMachineQueues> {
  return withPlanningFacts(() => {
    const kernel = activePlanningKernel;
    if (!activeSimulationResources || !kernel) return calculateRescheduleMachineQueues(...args);
    const [details, calendar, machineRows] = args;
    // Replay the same rows, complete state and fallback maps within the same
    // master-machine and filtered-simulation context.
    const key = JSON.stringify([kernel.identity(calendar), kernel.identity(machineRows), kernel.identity(kernel.simulationJobs), currentPlanningProductionDate(calendar), details.map(row => {
      const protectedRow = activeSimulationResources!.protectedMutations.get(row);
      const normalized = normalizedRowCache.get(row);
      // The complete protected state includes slot dates, own-field presence
      // and the captured alias map. Keep row identity for replay bindings.
      if (protectedRow && protectedRow.state.normalized === normalized)
        return [kernel.identity(row), protectedRow.state.version, normalized ? 0 : protectedRow.lease];
      return [kernel.identity(row), planningRowVersion(row), kernel.identity(normalized),
        Object.hasOwn(row, "toolingNextAvailableDate"), row.toolingNextAvailableDate];
    })]);
    const cached = kernel.queuePasses.get(key);
    if (cached) {
      for (const change of cached.changes) {
        if (change.meta) setPlanningMetaField(change.row, change.field, change.value);
        else setPlanningRowField(change.row, change.field, change.value);
      }
      for (const { row, normalized } of cached.normalized) {
        setToolingPreparationNormalized(row, normalized);
        kernel.facts.delete(row);
        const state = kernel.rows.get(row);
        if (state) state.dirty = true;
      }
      return details;
    }
    const normalized = details.map(row => normalizedRowCache.get(row));
    const previous = activeQueuePassChanges;
    const changes: QueuePassChange[] = [];
    activeQueuePassChanges = changes;
    try {
      const result = calculateRescheduleMachineQueues(...args);
      kernel.queuePasses.set(key, {
        changes,
        normalized: details.flatMap((row, index) => normalized[index] === normalizedRowCache.get(row)
          ? [] : [{ row, normalized: normalizedRowCache.get(row) }]),
      });
      return result;
    } finally {
      activeQueuePassChanges = previous;
    }
  });
}

function balanceMachineFamilyIdleGaps(...args: Parameters<typeof calculateBalanceMachineFamilyIdleGaps>): ReturnType<typeof calculateBalanceMachineFamilyIdleGaps> {
  return withPlanningFacts(() => calculateBalanceMachineFamilyIdleGaps(...args));
}

function revertInvalidFamilyIdleGapMoves(...args: Parameters<typeof calculateRevertInvalidFamilyIdleGapMoves>): ReturnType<typeof calculateRevertInvalidFamilyIdleGapMoves> {
  return withPlanningFacts(() => calculateRevertInvalidFamilyIdleGapMoves(...args));
}

const canonicalKeyStrings = createBoundedMemo<string, string>();
function canonicalKey(value: Parameters<typeof calculateCanonicalKey>[0]): string {
  return typeof value === "string" ? canonicalKeyStrings(value, () => calculateCanonicalKey(value)) : calculateCanonicalKey(value);
}

function cleanText(value: Parameters<typeof calculateCleanText>[0]): string {
  return calculateCleanText(value);
}

const dateLabelStrings = createBoundedMemo<string, string>();
function dateLabel(value: Parameters<typeof calculateDateLabel>[0]): string {
  return typeof value === "string" ? dateLabelStrings(value, () => calculateDateLabel(value)) : calculateDateLabel(value);
}

type QueueComparison = { aToolingDate: unknown; bToolingDate: unknown; aVersion: number; bVersion: number; order: number };
const scheduledRowFields = ["plannedDate", "setupPlannedDate", "plannedStartDate", "plannedCompletionDate",
  "plannedProductionStartDate", "plannedProductionEndDate", "planVsActual", "machineUnavailableReason", "plannerActionRequired"];
const toolingPreparationReadFields = new Set([
  "requiredToolingCodes", "toolingOccupiedQuantities", "toolingAllocatedQuantities", "pendingGoodQty",
  "jcNo", "partCode", "optionNumber", "setupNo", "runningStatus", "shopFloorStage",
  "priorityStoppedByJcNo", "planOverrideStoppedByJcNo", "toolingPlanBlocked",
  "__proto__", "constructor", "prototype",
]);
const scheduleDateFields = new Set(scheduledRowFields.slice(0, 6));
const scheduleDateFacts = ["queueReadyDate", "lockedProductionStartDate", "priorityQueueState", "isAutomaticUnstartedPlan", "isMovablePlannedRow"] as const;
type PlanningRowState = {
  row: Record<string, unknown>; meta: ReturnType<typeof planningMeta>;
  rowKeys: string[]; metaKeys: string[]; version: number; normalized?: Map<string, unknown>;
};
const interruptionIdentityFields = ["jcNo", "JC NO.", "JC NO", "setupNo", "SETUP NO", "SETUP", "machine", "machineNo", "MACHINE NO", "M/C NO"] as const;
type ProtectedPlanningState = {
  version: number;
  normalized: Map<string, unknown> | undefined;
  facts?: Partial<PlanningRowFacts>;
};
type ProtectedPlanningMutations = {
  state: ProtectedPlanningState;
  version: number;
  lease: number;
  changedFields?: Set<string>;
  changedMeta?: Set<keyof ReturnType<typeof planningMeta>>;
  prepared?: PreparedProtectedPlanningRow;
};
type PreparedProtectedPlanningRow = {
  row: Record<string, unknown>;
  meta: ReturnType<typeof planningMeta>;
  initial: ProtectedPlanningState;
  forkInitial: ProtectedPlanningState;
  available: Array<Record<string, unknown>>;
  solve: number;
};

function prepareProtectedPlanningRow(original: Record<string, unknown>) {
  const resources = activeSimulationResources!;
  let prepared = resources.protectedRows.get(original);
  if (!prepared) {
    const row = { ...original };
    const meta = { simulationReservation: true, assignmentLocked: true,
      readyDate: parseDate(rowText(row, "plannedProductionStartDate")) };
    const initial = { version: ++nextPlanningState, normalized: normalizedRowCache.get(row) };
    prepared = { row, meta, initial, forkInitial: { version: ++nextPlanningState, normalized: undefined }, available: [], solve: -1 };
    resources.protectedRows.set(original, prepared);
  }
  if (prepared.solve === resources.solve) {
    // Repeated references in an input still represent separate physical rows.
    const duplicate = Object.defineProperty({ ...prepared.row }, "__planningMeta", {
      enumerable: false, value: { ...prepared.meta },
    });
    if (prepared.initial.normalized) setToolingPreparationNormalized(duplicate, prepared.initial.normalized);
    const version = ++nextPlanningState;
    resources.protectedMutations.set(duplicate, { state: { ...prepared.initial, version }, version, lease: ++nextPlanningState });
    invalidateProtectedScalarProof();
    return duplicate;
  }
  prepared.solve = resources.solve;
  return acquireProtectedPlanningRow(prepared, prepared.initial);
}

function acquireProtectedPlanningRow(prepared: PreparedProtectedPlanningRow, initial: ProtectedPlanningState) {
  invalidateProtectedScalarProof();
  const resources = activeSimulationResources!;
  let working = prepared.available.pop();
  if (!working) {
    working = Object.defineProperty({ ...prepared.row }, "__planningMeta", {
      enumerable: false, value: { ...prepared.meta },
    });
    resources.protectedMutations.set(working, { state: initial, version: initial.version, lease: 0,
      changedFields: new Set(), changedMeta: new Set(), prepared });
  }
  const mutations = resources.protectedMutations.get(working)!;
  if (activePlanningKernel && mutations.changedFields!.size) activePlanningKernel.toolingPreparationGeneration += 1;
  for (const field of mutations.changedFields!) {
    if (Object.hasOwn(prepared.row, field)) working[field] = prepared.row[field];
    else delete working[field];
  }
  const meta = planningMeta(working);
  for (const field of mutations.changedMeta!) {
    if (Object.hasOwn(prepared.meta, field)) Object.assign(meta, { [field]: prepared.meta[field] });
    else delete meta[field];
  }
  mutations.changedFields!.clear();
  mutations.changedMeta!.clear();
  mutations.state = initial;
  mutations.version = initial.version;
  mutations.lease = ++nextPlanningState;
  setToolingPreparationNormalized(working, initial.normalized);
  resources.protectedLeases.add(working);
  return working;
}

function releaseProtectedPlanningRows(rows: Iterable<Record<string, unknown>>) {
  const resources = activeSimulationResources;
  if (!resources) return;
  for (const row of rows) {
    const prepared = resources.protectedMutations.get(row)?.prepared;
    if (prepared && resources.protectedLeases.delete(row)) prepared.available.push(row);
  }
}

const negativeZeroPlanningValue = Symbol("negative zero");
function transitionProtectedPlanningRow(
  row: ProtectedPlanningMutations,
  field: string,
  value: unknown,
  normalize?: () => Map<string, unknown>,
): ProtectedPlanningState {
  const transitions = activeSimulationResources!.protectedTransitions;
  const parent = field === "row:toolingNextAvailableDate" ? row.version : row.state.version;
  let fields = transitions.get(parent);
  if (!fields) transitions.set(parent, (fields = new Map()));
  let values = fields.get(field);
  if (!values) fields.set(field, (values = new Map()));
  const key = Object.is(value, -0) ? negativeZeroPlanningValue : value;
  let next = values.get(key);
  if (!next) {
    next = { version: ++nextPlanningState, normalized: normalize ? normalize() : row.state.normalized };
    if (field === "row:toolingNextAvailableDate" && row.state.facts) {
      // The captured fallback map and all other fact inputs stay unchanged.
      next.facts = { ...row.state.facts };
      delete next.facts.queueReadyDate;
    }
    // Eviction only loses reuse. IDs are never recycled.
    if (values.size >= 128) values.clear();
    values.set(key, next);
  }
  if (field !== "row:toolingNextAvailableDate" || next.normalized !== row.state.normalized) invalidateProtectedScalarProof();
  row.state = next;
  // Queue versions, as in the canonical kernel, ignore slot-only changes.
  // The complete token still includes them for exact fallback-map capture.
  if (field !== "row:toolingNextAvailableDate") row.version = next.version;
  return next;
}
type QueuePassChange = {
  row: Record<string, unknown>;
} & ({ meta: false; field: string; value: unknown } | {
  meta: true; field: keyof ReturnType<typeof planningMeta>;
  value: ReturnType<typeof planningMeta>[keyof ReturnType<typeof planningMeta>];
});
let activeQueuePassChanges: QueuePassChange[] | undefined;
type OverrideJobIndex = {
  generation: number;
  rowsByCanonicalJob: Map<string, Array<{ row: Record<string, unknown>; index: number }>> | undefined;
};
type OverridePreparation = {
  raw: unknown;
  jobIndex?: OverrideJobIndex;
  candidates?: Array<Record<string, unknown>>;
  rows: Array<{
    row: Record<string, unknown>;
    identity: unknown[];
    normalized: Map<string, unknown> | undefined;
    match: ReturnType<typeof calculatePlanOverrideInterruptedSetups>[number] | undefined;
  }>;
  matches: OverridePreparation["rows"];
};
let nextPlanningState = 0;
function createPlanningQueueCache() {
  return {
    queueStates: new PlanningStateMap<string, number>(),
    queueOrders: new PlanningStateMap<string, number[]>(),
    remainingQueues: new PlanningStateMap<string, number>(),
    queueTransitions: new PlanningStateMap<string, { rowIndex: number; state: number; remainingState: number }>(),
    candidateSortStates: new PlanningStateMap<string, { id: number; comparisons: Map<number, number> }>(),
    frontiers: new PlanningStateMap<string, number>(4096),
  };
}
function createIncrementalPlanningKernel() {
  const identities = new WeakMap<object, number>();
  return {
    jcNoGeneration: 0,
    protectedScalarGeneration: 0,
    protectedScalarProof: undefined as ProtectedScalarProof | undefined,
    toolingPreparationGeneration: 0,
    toolingPreparations: new WeakMap<Array<Record<string, unknown>>, {
      generation: number;
      blockedRows: Array<{ row: Record<string, unknown>; blocked: boolean }>;
      capacities: Array<[string, number]>;
    }>(),
    overrideJobIndexes: new WeakMap<Array<Record<string, unknown>>, OverrideJobIndex>(),
    simulationJobs: undefined as ReadonlySet<string> | undefined,
    rows: new WeakMap<Record<string, unknown>, { states: PlanningRowState[]; dirty: boolean; current?: number }>(),
    facts: new WeakMap<Record<string, unknown>, Partial<PlanningRowFacts>>(),
    normalizedMatches: new WeakMap<Map<string, unknown>, WeakMap<Map<string, unknown>, boolean>>(),
    overridePreparation: new WeakMap<Array<Record<string, unknown>>, Map<Record<string, unknown>, OverridePreparation>>(),
    queuePasses: new PlanningStateMap<string, {
      changes: QueuePassChange[];
      normalized: Array<{ row: Record<string, unknown>; normalized: Map<string, unknown> | undefined }>;
    }>(16),
    // Queue keys contain the complete row/meta/fallback versions plus the
    // changing queue frontier and tooling slots. Keep only these exact caches
    // across simulations; dependency membership and gap proposals stay local.
    ...(activeSimulationResources?.queues ?? createPlanningQueueCache()),
    rowTransitions: new PlanningStateMap<
      string,
      { fields: Record<string, unknown>; nextDate: string; normalized?: Map<string, unknown> }
    >(),
    dependencyGroups: undefined as number[][] | undefined,
    settledDependencyGroups: new Map<number, Array<{
      row: Record<string, unknown>;
      version: number;
      normalized: Map<string, unknown> | undefined;
    }>>(),
    dependencies: new PlanningStateMap<
      string,
      Array<
        Pick<ReturnType<typeof planningMeta>, "readyDate" | "queueOrderDate" | "earlyProductionReadyDate" | "minimumProductionEndDate">
      >
    >(),
    compatibleMachines: new Map<string, Set<string>>(),
    gapMachineOrders: new Map<string, string[]>(),
    gapProposals: new PlanningStateMap<string, FamilyGapProposal | null>(),
    identity(value: object | undefined) {
      if (!value) return 0;
      let id = identities.get(value);
      if (id === undefined) identities.set(value, (id = ++nextPlanningState));
      return id;
    },
  };
}
class PlanningStateMap<Key, Value> extends Map<Key, Value> {
  private maximumEntries: number;
  constructor(maximumEntries = 16384) {
    super();
    this.maximumEntries = maximumEntries;
  }
  override set(key: Key, value: Value) {
    if (this.size >= this.maximumEntries && !this.has(key)) this.clear();
    return super.set(key, value);
  }
}
let activePlanningKernel: ReturnType<typeof createIncrementalPlanningKernel> | undefined;
function forkPlanningRow(plan: Record<string, unknown>) {
  const resources = activeSimulationResources;
  const protectedRow = resources?.protectedMutations.get(plan);
  if (protectedRow?.prepared) {
    const fork = acquireProtectedPlanningRow(protectedRow.prepared, protectedRow.prepared.forkInitial);
    for (const field of protectedRow.changedFields!) setPlanningRowField(fork, field, plan[field]);
    for (const field of protectedRow.changedMeta!) setPlanningMetaField(fork, field, planningMeta(plan)[field]);
    return fork;
  }
  const fork = Object.defineProperty({ ...plan }, "__planningMeta", {
    enumerable: false,
    value: { ...planningMeta(plan) },
  });
  const states = activePlanningKernel?.rows.get(plan);
  if (states) activePlanningKernel!.rows.set(fork, { ...states, dirty: true });
  if (protectedRow) {
    // A fork starts with the same enumerable row/meta values, but, as before,
    // without the parent's captured legacy fallback map.
    const version = ++nextPlanningState;
    activeSimulationResources!.protectedMutations.set(fork, { state: { version, normalized: undefined }, version, lease: ++nextPlanningState });
    invalidateProtectedScalarProof();
  }
  return fork;
}
function setPlanningRowField(row: Record<string, unknown>, field: string, value: unknown) {
  if (!Object.hasOwn(row, field) || !Object.is(row[field], value)) {
    // Direct preparation fields and prototype keys dirty this generation.
    // Captured fallback aliases are guarded by normalized-map identity changes.
    if (field !== "toolingNextAvailableDate" && activeSimulationResources && activePlanningKernel &&
      toolingPreparationReadFields.has(field)) activePlanningKernel.toolingPreparationGeneration += 1;
    activeQueuePassChanges?.push({ row, field, value, meta: false });
    if (activePlanningKernel && field === "jcNo") activePlanningKernel.jcNoGeneration += 1;
    row[field] = value;
    const protectedRow = activeSimulationResources?.protectedMutations.get(row);
    if (protectedRow) {
      protectedRow.changedFields?.add(field);
      transitionProtectedPlanningRow(protectedRow, `row:${field}`, value);
    }
    if (field === "toolingNextAvailableDate") {
      const facts = activePlanningKernel?.facts.get(row);
      if (facts) delete facts.queueReadyDate;
    } else if (scheduleDateFields.has(field)) {
      // Forecast dates may supply a missing actual-start/readiness fallback;
      // identities, decisions, tooling-held and lifecycle completion stay valid.
      const facts = activePlanningKernel?.facts.get(row);
      if (facts) for (const key of scheduleDateFacts) delete facts[key];
    } else activePlanningKernel?.facts.delete(row);
    const state = activePlanningKernel?.rows.get(row);
    if (state && field !== "toolingNextAvailableDate") state.dirty = true;
  }
}
function setPlanningMetaField<Key extends keyof ReturnType<typeof planningMeta>>(
  row: Record<string, unknown>,
  field: Key,
  value: ReturnType<typeof planningMeta>[Key],
) {
  const meta = planningMeta(row);
  if (
    field === "machineUnavailableWindows" &&
    Array.isArray(meta[field]) &&
    Array.isArray(value) &&
    meta[field].length === value.length &&
    meta[field].every((window, index) => window === value[index])
  )
    return;
  if (!Object.hasOwn(meta, field) || !Object.is(meta[field], value)) {
    activeQueuePassChanges?.push({ row, field, value, meta: true });
    meta[field] = value;
    const protectedRow = activeSimulationResources?.protectedMutations.get(row);
    if (protectedRow) {
      protectedRow.changedMeta?.add(field);
      // Protected reservations bypass window-aware scheduling.
      if (field !== "machineUnavailableWindows")
        transitionProtectedPlanningRow(protectedRow, `meta:${field}`, value);
    }
    activePlanningKernel?.facts.delete(row);
    const state = activePlanningKernel?.rows.get(row);
    if (state) state.dirty = true;
  }
}
const queueComparisons = new WeakMap<Record<string, unknown>[], WeakMap<Record<string, unknown>, WeakMap<Record<string, unknown>, QueueComparison>>>();
const planningRowVersions = new WeakMap<Record<string, unknown>, {
  row: Record<string, unknown>; meta: ReturnType<typeof planningMeta>;
  rowKeys: string[]; metaKeys: string[]; version: number;
}>();
function planningRowVersion(row: Record<string, unknown>) {
  const protectedRow = activeSimulationResources?.protectedMutations.get(row);
  if (protectedRow) {
    if (protectedRow.state.normalized) return protectedRow.version;
    // Before the first legacy fallback, do not share queue decisions with a
    // prior solve that might have initialized that map inside a comparator.
    const cold = activeSimulationResources!.coldProtectedVersions;
    const key = `${protectedRow.lease},${protectedRow.version}`;
    let version = cold.get(key);
    if (version === undefined) cold.set(key, (version = ++nextPlanningState));
    return version;
  }
  if (activePlanningKernel) {
    let record = activePlanningKernel.rows.get(row);
    if (!record) activePlanningKernel.rows.set(row, (record = { states: [], dirty: true }));
    if (!record.dirty && record.current !== undefined) return record.current;
    const meta = planningMeta(row),
      rowKeys = Object.keys(row),
      metaKeys = Object.keys(meta);
    const normalized = normalizedRowCache.get(row);
    const matching = record.states.find(
      (state) =>
        rowKeys.length === state.rowKeys.length &&
        metaKeys.length === state.metaKeys.length &&
        metaKeys.every((key) => Object.is(meta[key as keyof typeof meta], state.meta[key as keyof typeof meta])) &&
        // Reject changed schedule fields before traversing the much wider
        // immutable payload. The complete row comparison still proves reuse.
        scheduledRowFields.every((key) => Object.is(row[key], state.row[key])) &&
        rowKeys.every((key) => Object.is(row[key], state.row[key])) &&
        matchingNormalizedRows(normalized, state.normalized),
    );
    record.dirty = false;
    if (matching) return (record.current = matching.version);
    const version = ++nextPlanningState;
    record.states.unshift({ row: { ...row }, meta: { ...meta }, rowKeys, metaKeys, version, normalized });
    if (record.states.length > 16) record.states.pop();
    return (record.current = version);
  }
  const meta = planningMeta(row),
    rowKeys = Object.keys(row),
    metaKeys = Object.keys(meta);
  const previous = planningRowVersions.get(row);
  if (
    previous &&
    rowKeys.length === previous.rowKeys.length &&
    metaKeys.length === previous.metaKeys.length &&
    rowKeys.every((key) => Object.is(row[key], previous.row[key])) &&
    metaKeys.every((key) => Object.is(meta[key as keyof typeof meta], previous.meta[key as keyof typeof meta]))
  )
    return previous.version;
  const version = (previous?.version ?? 0) + 1;
  planningRowVersions.set(row, { row: { ...row }, meta: { ...meta }, rowKeys, metaKeys, version });
  return version;
}

function matchingNormalizedRows(left: Map<string, unknown> | undefined, right: Map<string, unknown> | undefined) {
  if (left === right) return true;
  if (!left || !right || left.size !== right.size) return false;
  // Fallback maps capture values once and never mutate. Compare each pair
  // once per solve, preserving every alias, absent value and object identity.
  const comparisons = activePlanningKernel?.normalizedMatches;
  let matches = comparisons?.get(left);
  const previous = matches?.get(right);
  if (previous !== undefined) return previous;
  let equal = true;
  for (const [key, value] of left) {
    if (!right.has(key) || !Object.is(value, right.get(key))) {
      equal = false;
      break;
    }
  }
  if (comparisons) {
    if (!matches) comparisons.set(left, (matches = new WeakMap()));
    matches.set(right, equal);
  }
  return equal;
}

type CachedPlanningRow = {
  row: Record<string, unknown>;
  meta: ReturnType<typeof planningMeta>;
  normalized: Map<string, unknown> | undefined;
  cycleNormalized: Map<string, unknown> | undefined;
};
let allowFinalizedPlanReuse = true;
const finalizedPlans = new Map<string, Buffer>();
const maximumCachedPlanBytes = 8 * 1024 * 1024;
let cachedPlanBytes = 0;
function cachedPlanningRow(row: Record<string, unknown>): CachedPlanningRow {
  const meta = planningMeta(row);
  return { row, meta, normalized: normalizedRowCache.get(row),
    cycleNormalized: meta.cycle ? normalizedRowCache.get(meta.cycle) : undefined };
}
function finalizeMachineAndSetupSchedule(...args: Parameters<typeof calculateFinalizedMachineAndSetupSchedule>): ReturnType<typeof calculateFinalizedMachineAndSetupSchedule> {
  if (!allowFinalizedPlanReuse || !args[0].length) return calculateFinalizedMachineAndSetupSchedule(...args);
  const [details, calendar, machines, windows] = args;
  // V8 preserves Sets, Maps, undefined, dates and aliasing in this server-side
  // calculation state. A byte-identical key includes the prior-plan baseline
  // and legacy fallback lookups, as well as all quantities and decisions.
  let inputState: Buffer;
  try {
    inputState = serialize([details.map(cachedPlanningRow), calendar, machines.map(cachedPlanningRow), windows,
      currentPlanningProductionDate(calendar)]);
  } catch { return calculateFinalizedMachineAndSetupSchedule(...args); }
  if (inputState.length > maximumCachedPlanBytes * 2) return calculateFinalizedMachineAndSetupSchedule(...args);
  const key = createHash("sha256").update(inputState).digest("hex");
  const cached = finalizedPlans.get(key);
  if (cached) {
    try {
      const rows = deserialize(brotliDecompressSync(cached)) as CachedPlanningRow[];
      finalizedPlans.delete(key);
      finalizedPlans.set(key, cached);
      return rows.map(({ row, meta, normalized, cycleNormalized }) => {
        Object.defineProperty(row, "__planningMeta", { enumerable: false, value: meta });
        if (normalized) setToolingPreparationNormalized(row, normalized);
        if (meta.cycle && cycleNormalized) setToolingPreparationNormalized(meta.cycle, cycleNormalized);
        return row;
      });
    } catch {
      finalizedPlans.delete(key);
      cachedPlanBytes -= cached.length;
    }
  }
  const scheduled = calculateFinalizedMachineAndSetupSchedule(...args);
  let stored: Buffer;
  try {
    stored = brotliCompressSync(serialize(scheduled.map(cachedPlanningRow)), {
      params: { [compression.BROTLI_PARAM_QUALITY]: 1 },
    });
  } catch { return scheduled; }
  if (stored.length > maximumCachedPlanBytes / 2) return scheduled;
  while (finalizedPlans.size >= 8 || cachedPlanBytes + stored.length > maximumCachedPlanBytes) {
    const oldest = finalizedPlans.keys().next().value;
    if (oldest === undefined) break;
    cachedPlanBytes -= finalizedPlans.get(oldest)!.length;
    finalizedPlans.delete(oldest);
  }
  finalizedPlans.set(key, stored);
  cachedPlanBytes += stored.length;
  return scheduled;
}

let planningCalculationTime: number | undefined;
function planningNow() {
  return new Date(planningCalculationTime ?? Date.now());
}
