import {
  defaultProductionFloorCode,
  normalizeProductionFloorCode,
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors";
import {
  normalizeSourceCoverage,
  type SourceCoverage,
} from "@workspace/db/dashboard-coverage";
import { tableFilterDate } from "@workspace/ui/lib/table-date-filter";
import { applyDashboardStateDelta, applyLiveControlPatch } from "./dashboard-state-delta";

export type DashboardRecord = Record<string, unknown>;

export {
  defaultProductionFloorCode,
  normalizeProductionFloorCode,
  productionFloors,
  type ProductionFloorCode,
};

export class DashboardStateNormalizationError extends Error {}

function canonicalFloor(value: unknown): ProductionFloorCode | null {
  return typeof value === "string" && productionFloors.some((floor) => floor.code === value)
    ? (value as ProductionFloorCode)
    : null;
}

function canonicalVersion(value: unknown) {
  if (value === null || value === undefined) return null;
  const version = Number(value);
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
}

export function mergeDashboardStateResponse(
  currentState: DashboardRecord | undefined,
  nextState: DashboardRecord,
  requestedFloor: unknown = nextState.productionFloorCode,
) {
  const expectedFloor = normalizeProductionFloorCode(requestedFloor);
  const nextDashboard = isRecord(nextState.dashboard) ? nextState.dashboard : null;
  const responseFloor =
    canonicalFloor(nextState.productionFloorCode) ??
    canonicalFloor(nextDashboard?.productionFloorCode);
  if (responseFloor !== expectedFloor) {
    throw new DashboardStateNormalizationError(
      "Dashboard state did not match the requested floor.",
    );
  }

  const nextVersion =
    canonicalVersion(nextState.version) ??
    canonicalVersion(nextDashboard?.readModelVersion);
  const currentDashboard =
    currentState && isRecord(currentState.dashboard) ? currentState.dashboard : null;
  const currentFloor =
    canonicalFloor(currentState?.productionFloorCode) ??
    canonicalFloor(currentDashboard?.productionFloorCode);
  const currentVersion =
    canonicalVersion(currentState?.version) ??
    canonicalVersion(currentDashboard?.readModelVersion);

  if (nextState.notModified === true) {
    if (
      !currentState ||
      !currentDashboard ||
      currentFloor !== expectedFloor ||
      nextVersion === null ||
      nextVersion !== currentVersion
    ) {
      throw new DashboardStateNormalizationError(
        "An unchanged dashboard response requires the exact retained same-floor payload.",
      );
    }
    return {
      ...currentState,
      ...nextState,
      coverage: dashboardCoverageFromState(currentState),
      dashboard: currentDashboard,
      productionFloorCode: expectedFloor,
      version: nextVersion,
    };
  }

  if (isRecord(nextState.patch)) {
    if (!currentDashboard || currentFloor !== expectedFloor || nextVersion !== currentVersion) {
      throw new DashboardStateNormalizationError("Live status requires the retained published floor version.");
    }
    const currentControl = asPatchRecord(currentDashboard.productionControl);
    const patchControl = "controlKeys" in nextState.patch
      ? applyLiveControlPatch(currentControl, nextState.patch)
      : asPatchRecord(nextState.patch.productionControl);
    if (!patchControl) {
      throw new DashboardStateNormalizationError("Live changes did not match the retained payload.");
    }
    return {
      ...currentState, ...nextState, patch: undefined,
      // Tokens describe the client's live lists; lists outside the patch keep theirs.
      liveTokens: isRecord(nextState.liveTokens)
        ? { ...asPatchRecord(currentState?.liveTokens), ...nextState.liveTokens }
        : undefined,
      coverage: dashboardCoverageFromState(currentState),
      dashboard: { ...currentDashboard, productionControl: { ...currentControl, ...patchControl } },
    };
  }

  if (nextState.delta !== undefined) {
    const dashboard =
      currentDashboard && currentFloor === expectedFloor
        ? applyDashboardStateDelta(currentDashboard, currentVersion, nextState.delta)
        : null;
    if (!dashboard) {
      throw new DashboardStateNormalizationError(
        "Dashboard changes did not match the retained payload.",
      );
    }
    return mergeDashboardStateResponse(
      currentState,
      { ...nextState, delta: undefined, dashboard },
      requestedFloor,
    );
  }

  if (!nextDashboard) {
    throw new DashboardStateNormalizationError(
      "A changed dashboard response requires a floor payload.",
    );
  }
  if ("productionFloorSnapshots" in nextDashboard) {
    throw new DashboardStateNormalizationError(
      "A changed dashboard response cannot contain all floor snapshots.",
    );
  }
  if (canonicalFloor(nextDashboard.productionFloorCode) !== expectedFloor) {
    throw new DashboardStateNormalizationError(
      "Dashboard payload did not match the requested floor.",
    );
  }
  const payloadVersion = canonicalVersion(nextDashboard.readModelVersion);
  if (nextVersion !== null && payloadVersion !== nextVersion) {
    throw new DashboardStateNormalizationError(
      "Dashboard response version metadata did not match its payload.",
    );
  }
  if (
    currentFloor === expectedFloor &&
    currentVersion !== null &&
    nextVersion !== null &&
    nextVersion < currentVersion
  ) {
    throw new DashboardStateNormalizationError(
      "Dashboard response contained a regressive version.",
    );
  }

  const coverage = dashboardCoverageFromState(nextState);
  return {
    ...nextState,
    coverage,
    dashboard: {
      ...nextDashboard,
      ...(coverage ? { sourceCoverage: coverage } : {}),
      productionFloorCode: expectedFloor,
      ...(nextVersion === null ? {} : { readModelVersion: nextVersion }),
    },
    productionFloorCode: expectedFloor,
    version: nextVersion,
  };
}

function asPatchRecord(value: unknown) {
  return isRecord(value) ? value : {};
}

export function dashboardPayloadFromState(state: unknown) {
  return isRecord(state) ? isRecord(state.dashboard) ? state.dashboard : {} : undefined;
}

export function dashboardRefreshStatusFromState(state: unknown) {
  return isRecord(state) ? isRecord(state.status) ? state.status : {} : undefined;
}

export function dashboardCoverageFromState(state: unknown): SourceCoverage | null {
  if (!isRecord(state)) return null;
  const dashboard = isRecord(state.dashboard) ? state.dashboard : {};
  const coverage = state.coverage ?? dashboard.sourceCoverage;
  return isRecord(coverage) ? normalizeSourceCoverage(coverage) : null;
}

type DashboardRankedRow = {
  label: string;
  detail: string;
  value: number;
  secondary: number;
  rate: number;
};

type DashboardTrendPoint = {
  label: string;
  output: number;
  target: number;
  reject: number;
  efficiency: number;
};

type DashboardMetric = {
  label: string;
  value: string;
  detail: string;
  tone: "default" | "good" | "warning";
};

export type DashboardScheduleSummary = {
  plannedStart: string;
  plannedEnd: string;
  actualStart: string;
  actualEnd: string;
};

export type DashboardViewModel = {
  workbook: string;
  updatedAt: string;
  metrics: DashboardMetric[];
  trend: DashboardTrendPoint[];
  machines: DashboardRankedRow[];
  operators: DashboardRankedRow[];
  parts: DashboardRankedRow[];
  rejections: DashboardRankedRow[];
  downtime: DashboardRankedRow[];
  training: DashboardRankedRow[];
  filters: {
    month: string;
    machineType: string;
  };
};

const numberFormatter = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 1,
});

export function dashboardPayloadForProductionFloor(
  payload: unknown,
  requestedFloor: unknown,
): DashboardRecord {
  const dashboard = isRecord(payload) ? payload : {};
  const floorCode = normalizeProductionFloorCode(requestedFloor);
  const snapshots = isRecord(dashboard.productionFloorSnapshots)
    ? dashboard.productionFloorSnapshots
    : {};
  const payloadFloorCode =
    typeof dashboard.productionFloorCode === "string"
      ? normalizeProductionFloorCode(dashboard.productionFloorCode)
      : undefined;
  const selected = isRecord(snapshots[floorCode])
    ? snapshots[floorCode]
    : payloadFloorCode === floorCode
      ? dashboard
    : floorCode === defaultProductionFloorCode
      ? dashboard
      : {};
  const selectedPayload = { ...selected };
  delete selectedPayload.productionFloorSnapshots;
  delete selectedPayload.productionFloors;
  return {
    ...selectedPayload,
    productionFloorCode: floorCode,
    productionFloors,
  };
}

export function universalProductionDashboardRows(
  floorPayloads: readonly {
    productionFloorCode: ProductionFloorCode;
    payload: unknown;
  }[],
): DashboardRecord[] {
  const payloadByFloor = new Map<ProductionFloorCode, DashboardRecord>();
  for (const value of floorPayloads) {
    if (!isRecord(value.payload)) continue;
    payloadByFloor.set(value.productionFloorCode, value.payload);
  }

  return productionFloors
    .flatMap((floor) => {
      const payload = payloadByFloor.get(floor.code);
      const productionControl = isRecord(payload?.productionControl)
        ? payload.productionControl
        : {};
      const rows = Array.isArray(productionControl.productionDashboardRows)
        ? productionControl.productionDashboardRows.filter(isRecord)
        : [];
      return rows.map((row): DashboardRecord => ({
        ...row,
        productionFloorCode: floor.code,
        productionUnit: floor.label,
      }));
    })
    .sort((left, right) =>
      Number(str(left.status).toLowerCase() === "dispatched") -
        Number(str(right.status).toLowerCase() === "dispatched") ||
      dateSortValue(left.currentProbableDispatchDate) -
        dateSortValue(right.currentProbableDispatchDate) ||
      str(left.productionUnit).localeCompare(str(right.productionUnit)) ||
      str(left.jcNo).localeCompare(str(right.jcNo), undefined, {
        numeric: true,
      }),
    );
}

export function toDashboardViewModel(payload: unknown): DashboardViewModel {
  const data = isRecord(payload) ? payload : {};
  const summary = isRecord(data.summary) ? data.summary : data;
  const trend = firstArray(data, [
    "monthSeries",
    "monthlyProduction",
    "productionTrend",
    "trend",
  ]).map((row, index) => ({
    label: text(row, ["month", "monthLabel", "label", "date"], `Period ${index + 1}`),
    output: num(row, ["output", "outputQty", "totalOutput", "actualQty"]),
    target: num(row, ["target", "targetQty", "totalTarget"]),
    reject: num(row, ["reject", "rejectQty", "totalReject"]),
    efficiency: num(row, ["efficiency", "avgEfficiency", "outputRate"]),
  }));

  const totalOutput =
    num(summary, ["totalOutput", "output", "outputQty"]) ||
    sum(trend.map((point) => point.output));
  const totalTarget =
    num(summary, ["totalTarget", "target", "targetQty"]) ||
    sum(trend.map((point) => point.target));
  const totalReject =
    num(summary, ["totalReject", "reject", "rejectQty"]) ||
    sum(trend.map((point) => point.reject));
  const efficiency =
    num(summary, ["avgEfficiency", "efficiency", "outputRate"]) ||
    safeRatio(totalOutput, totalTarget);
  const rejectRate =
    num(summary, ["rejectRate", "rejectionRate"]) || safeRatio(totalReject, totalOutput);
  const attendanceRows = firstArray(data, ["attendance", "attendanceRows"]);
  const attendancePct = weightedAttendance(attendanceRows);
  const machines = rankedRows(firstArray(data, ["machineSummary", "machines", "machinePerformance", "machineRows"]), {
    label: ["machine", "machineName", "name"],
    detail: ["machineType", "type", "partCode"],
    value: ["output", "outputQty", "totalOutput", "actualQty"],
    secondary: ["target", "targetQty", "totalTarget"],
    rate: ["efficiency", "avgEfficiency", "outputRate"],
  });
  const operators = rankedRows(firstArray(data, ["operatorSummary", "operators", "operatorPerformance"]), {
    label: ["operatorName", "operator", "name"],
    detail: ["operatorId", "department", "machine"],
    value: ["output", "outputQty", "totalOutput", "actualQty"],
    secondary: ["target", "targetQty", "totalTarget"],
    rate: ["efficiency", "avgEfficiency", "outputRate"],
  });

  return {
    workbook: str(data.workbook) || str(data.workbookName) || "Mrmpl Workbook",
    updatedAt: str(data.updatedAt) || "",
    metrics: [
      {
        label: "Total Output",
        value: formatNumber(totalOutput),
        detail: `${formatNumber(totalTarget)} Target`,
        tone: "default",
      },
      {
        label: "Target",
        value: formatNumber(totalTarget),
        detail: "Planned Production Quantity",
        tone: "default",
      },
      {
        label: "Efficiency",
        value: formatPercent(efficiency),
        detail: "Actual Output Vs Target",
        tone: efficiency >= 0.9 ? "good" : efficiency >= 0.75 ? "default" : "warning",
      },
      {
        label: "Reject Pcs / Rate",
        value: `${formatNumber(totalReject)} | ${formatPercent(rejectRate)}`,
        detail: "Rejected Quantity And Rejection Rate",
        tone: rejectRate > 0.05 ? "warning" : "good",
      },
      {
        label: "Active Operators",
        value: formatNumber(num(summary, ["activeOperators"]) || operators.length),
        detail: `${formatNumber(num(summary, ["activeMachines"]) || machines.length)} Machines Tracked`,
        tone: "default",
      },
      {
        label: "Attendance",
        value: attendancePct ? formatPercent(attendancePct) : "No Data",
        detail: str(summary.attendanceScope) || "Selected Attendance Scope",
        tone: attendancePct >= 0.9 ? "good" : attendancePct > 0 ? "warning" : "default",
      },
    ],
    trend,
    machines,
    operators,
    parts: rankedRows(firstArray(data, ["partSummary", "parts", "partPerformance"]), {
      label: ["partCode", "part", "name"],
      detail: ["jobCard", "setupNo", "machineType"],
      value: ["output", "outputQty", "totalOutput", "actualQty"],
      secondary: ["target", "targetQty", "totalTarget"],
      rate: ["rejectRate", "rejectionRate"],
    }),
    rejections: rankedRows(firstArray(data, ["rejectionByType", "rejections", "rejectionSummary", "rejectionTypeAnalysis", "rejectHotspots"]), {
      label: ["rejectionType", "type", "reason", "name", "code", "partNo", "partCode"],
      detail: ["rejectionRemark", "remark", "machine", "machineType", "setup"],
      value: ["reject", "rejectQty", "count", "totalReject"],
      secondary: ["output", "outputQty", "totalOutput"],
      rate: ["rejectRate", "rejectionRate"],
    }),
    downtime: rankedRows(firstArray(data, ["downtimeByMachine", "downtime", "downtimeSummary"]), {
      label: ["machine", "machineName", "reason"],
      detail: ["downtimeReason", "machineType", "reason"],
      value: ["downtimeMinutes", "minutes", "duration"],
      secondary: ["output", "outputQty", "totalOutput"],
      rate: ["efficiency", "avgEfficiency", "outputRate"],
    }),
    training: rankedRows(firstArray(data, ["trainingByType", "monthlyTrainingPlan", "trainingRecords"]), {
      label: ["trainingType", "type", "topic"],
      detail: ["trainer", "department", "status"],
      value: ["count", "planned", "total"],
      secondary: ["completed", "done"],
      rate: ["completionRate", "rate"],
    }),
    filters: {
      month: nestedText(data, ["filters", "selectedMonth"]) || "All months",
      machineType: nestedText(data, ["filters", "selectedMachineType"]) || "All machines",
    },
  };
}

export function formatNumber(value: number) {
  return numberFormatter.format(Math.round(value * 10) / 10);
}

function formatPercent(value: number) {
  const percent = Math.abs(value) <= 1 ? value * 100 : value;
  return `${numberFormatter.format(Math.round(percent * 10) / 10)}%`;
}

export function jobCardScheduleSummary(
  row: DashboardRecord,
  setupRows: DashboardRecord[],
): DashboardScheduleSummary {
  return {
    plannedStart: firstDateLabel(setupRows, "plannedProductionStartDate"),
    plannedEnd: lastDateLabel(setupRows, "plannedProductionEndDate") || displayText(row.deliveryDate),
    actualStart: firstDateLabel(setupRows, "actualProductionStartDate"),
    actualEnd: lastDateLabel(setupRows, "actualProductionEndDate") || "-",
  };
}

function firstDateLabel(rows: DashboardRecord[], key: string) {
  return sortedDateLabels(rows, key)[0] ?? "-";
}

function lastDateLabel(rows: DashboardRecord[], key: string) {
  const labels = sortedDateLabels(rows, key);
  return labels[labels.length - 1] ?? "";
}

function sortedDateLabels(rows: DashboardRecord[], key: string) {
  return rows
    .map((row) => displayText(row[key]))
    .filter((value) => value !== "-")
    .sort((a, b) => dateSortValue(a) - dateSortValue(b) || a.localeCompare(b));
}

export function dateSortValue(value: unknown) {
  const parsedDate = parseSortableDate(value);
  return parsedDate ? parsedDate.getTime() : Number.MAX_SAFE_INTEGER;
}

export function parseSortableDate(value: unknown) {
  const raw = str(value);
  if (!raw || raw === "-") return undefined;
  const calendar = tableFilterDate(raw);
  if (!calendar) return undefined;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:/.test(raw)) {
    const instant = new Date(raw);
    return Number.isNaN(instant.getTime()) ? undefined : instant;
  }
  // Calendar dates compare on the same local day, independent of browser locale.
  return new Date(calendar.year, calendar.month - 1, calendar.day);
}

function rankedRows(
  rows: DashboardRecord[],
  keys: {
    label: string[];
    detail: string[];
    value: string[];
    secondary: string[];
    rate: string[];
  },
) {
  return rows
    .map((row, index) => ({
      label: text(row, keys.label, `Row ${index + 1}`),
      detail: text(row, keys.detail, "No detail"),
      value: num(row, keys.value),
      secondary: num(row, keys.secondary),
      rate: num(row, keys.rate),
    }))
    .filter((row) => row.label !== "Row 0")
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);
}

function firstArray(data: DashboardRecord, keys: string[]) {
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) {
      return value.filter(isRecord);
    }
  }
  return [];
}

function nestedText(data: DashboardRecord, path: string[]) {
  let current: unknown = data;
  for (const key of path) {
    if (!isRecord(current)) return "";
    current = current[key];
  }
  return str(current);
}

function text(row: DashboardRecord, keys: string[], fallback: string) {
  for (const key of keys) {
    const value = str(row[key]);
    if (value) return value;
  }
  return fallback;
}

function num(row: DashboardRecord, keys: string[]) {
  for (const key of keys) {
    const value = Number(row[key]);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function displayText(value: unknown) {
  if (value === undefined || value === null || value === "") return "-";
  return String(value);
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0);
}

function weightedAttendance(rows: DashboardRecord[]) {
  const present = sum(rows.map((row) => num(row, ["presentDays", "present", "present_days"])));
  const working = sum(rows.map((row) => num(row, ["workingDays", "working", "working_days"])));
  if (working) return present / working;
  const rates = rows.map((row) => num(row, ["attendancePct", "attendance", "score"])).filter((value) => value > 0);
  return rates.length ? sum(rates) / rates.length : 0;
}

function safeRatio(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : 0;
}

function isRecord(value: unknown): value is DashboardRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
