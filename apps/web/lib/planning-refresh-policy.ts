import { productionMasterTableEntryTypes } from "./production-master-tables";

const autoRefreshActionPaths = new Set([
  "dispatch-approval",
  "planner-priority",
  "machine-constraint",
  "machine-constraint-review",
  "plan-override",
  "setup-reopen",
  "setup-release",
  "raw-material-short-accept",
  "quality-parameter-set",
  "raw-material-rejection",
  "work-order-cancellation",
  "route-change",
  "route-selection",
  "rework-route",
  "mark-complete",
  "master-delete",
  "rm-inward-delete",
]);

const autoRefreshDataEntryTypes = new Set([
  ...productionMasterTableEntryTypes,
  "work_order",
  "rework_received",
  "rework_rejected",
  "rm_inward",
  "production_session_close",
  "production_session_correct",
  "production_session_downtime",
  "production_session_rejection",
  "production_session_start",
  "software_raw",
]);

const autoRefreshShopFloorStages = new Set([
  "trial_approval",
  "operator_started",
  "item_complete",
]);

const autoRefreshTargetTables = new Set([
  "productionEntries",
  "routeSelections",
  "plannerPriorities",
  "machineConstraints",
  "planOverrides",
  "routeChanges",
  "dispatchApprovals",
  "setupCompletions",
]);

export function shouldQueuePlanningRefresh(path: string, body: Record<string, unknown> = {}) {
  if (path === "data-import" && body.entryType === "rm_inward" && body.importMode === "update_locations") return false;
  if (path === "data-import" && body.entryType === "work_order" && body.importMode === "update_required_rm") return false;
  if (autoRefreshActionPaths.has(path)) return true;
  if (path === "data-entry" || path === "data-import") {
    return shouldQueueDataEntryPlanningRefresh(body);
  }
  if (path === "reverse-entry") {
    return autoRefreshTargetTables.has(text(body.targetTable)) || shouldQueueDataEntryPlanningRefresh(body);
  }
  return false;
}

export function planningRefreshStatusMessage(autoRefresh: boolean, path = "", body: Record<string, unknown> = {}) {
  if (path === "rm-inward-location") return "Planning recalculation not required.";
  if (path === "data-import" && body.entryType === "rm_inward" && body.importMode === "update_locations") return "Planning recalculation not required.";
  if (path === "data-import" && body.entryType === "work_order" && body.importMode === "update_required_rm") return "Planning recalculation not required.";
  if (path === "quality-measuring-program" || path === "production-session-efficiency-flag-close") return "Planning recalculation not required.";
  if (autoRefresh && productionMasterTableEntryTypes.some((entry) => entry === text(body.entryType))) return "Master table refresh queued.";
  if (autoRefresh) return "Planning recalculation queued.";
  if (isWorkflowProgressChange(path, body)) return "Planning recalculation not required for this workflow step.";
  return "Use Recalculate planning after master changes.";
}

export function shouldRefreshStalePlanningSnapshot(payload: unknown, now = new Date()) {
  return Boolean(stalePlanningRefreshKey(payload, now));
}

export function stalePlanningRefreshKey(payload: unknown, now = new Date()) {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return "";
  const record = payload as Record<string, unknown>;
  const cacheStatus = text(record.cacheStatus);
  if (cacheStatus === "missing") return "missing";
  if (cacheStatus !== "ready") return "";

  const snapshotCacheDate = localDateKey(record.snapshotCacheUpdatedAt);
  const today = localDateKey(now);
  return snapshotCacheDate && today && snapshotCacheDate < today ? `ready:${snapshotCacheDate}` : "";
}

function shouldQueueDataEntryPlanningRefresh(body: Record<string, unknown>) {
  const entryType = text(body.entryType);
  if (entryType === "shop_floor_status") {
    const payload = record(body.payload);
    return autoRefreshShopFloorStages.has(normalizeShopFloorStage(payload.stage ?? payload.shopFloorStage));
  }
  return autoRefreshDataEntryTypes.has(entryType);
}

function isWorkflowProgressChange(path: string, body: Record<string, unknown>) {
  if (path !== "data-entry" && path !== "reverse-entry") return false;
  const entryType = text(body.entryType);
  return entryType === "shop_floor_status" || entryType === "first_piece_inspection_report";
}

function record(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim();
}

function localDateKey(value: unknown) {
  const date = value instanceof Date ? value : new Date(text(value));
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
import { normalizeShopFloorStage } from "./shop-floor-workflow";
