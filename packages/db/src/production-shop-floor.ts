import { assertToolingAvailable } from "./tooling-availability"
import { readJobCardRevisions, readJobCardRevisionHistory } from "./job-card-revisions"
import { randomUUID } from "node:crypto"
import { materialWaitPending, readJobCardMaterialBalances, readMaterialFlowReviews } from "./production-material"
import { busyElsewhereExcuses, busyElsewhereMinutesSql, idealSetupAllowance, idealSetupDefaultMinutes, lateMaterialMovementMinutes, materialMovementLimitMinutes, qualityApprovalAllowance, qualityApprovalPerBusyMinutes, qualityApprovalStandardMinutes, readMaterialMovementWaits } from "./material-movement-waits"
import {
  assertSettingChecklistComplete,
  pinSetupChecklistTemplate,
  resolveSetupChecklistTemplate,
} from "./setup-checklist-validation"
import { settingSentBackSql } from "./setting-sent-back"

import type { PoolClient } from "pg"

import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { recordAssetLossInTransaction } from "./department-stores"
import { readDashboardSourceRevision } from "./dashboard-direct-facts"
import {
  productionBreakMinutes,
  validateProductionBreaks,
  type ProductionBreak,
  type TimeInterval,
} from "./production-breaks"
import {
  repositoryPool,
  withTransaction as transaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import {
  approvedBeforeTrialPieces,
  floorHasTrialPieces,
  isShopFloorDepartment,
  workerFloorCodes,
  normalizeProductionFloorCode,
  productionFloorFromDepartment,
  productionFloorCodeForRecord,
  ProductionUnitAccessError,
  type ProductionFloorCode,
} from "./production-floors"
import {
  assertProductionSessionCanClose,
  calculateProductionSessionOutput,
  productionWeighingTotals,
  type ProductionWeighing,
  formatProductionSessionReference,
  productionDowntimeEndOutcome,
  productionFloorUsesMachineCounter,
  productionSessionEfficiency,
  productionSessionShiftTarget,
  productionShiftAt,
  type ProductionMeasurementMethod,
} from "./production-session-domain"
import {
  buildDeliveryPerformance,
  buildJobCardAnalytics,
  buildMaterialYield,
  buildPlannerMovementRecord,
  buildSetupTiming,
  readRequiredRawMaterialKg,
  normalizeDeliveryTargets,
  normalizePlannerMovementActionType,
} from "./job-card-workspace"
import { calculateCasting } from "./pricing-calculation"
import { finalSetupJoinSql } from "./finished-goods"
import { readFinishedShortJobCards } from "./finished-short"
import { cancelInHouseTool, confirmToolMade, orderOwnPieceInHouse, orderToolInHouse } from "./in-house-tool-orders"
import { readToolingShortages } from "./tooling-shortage"
import { weightBatchCycleTimeSeconds } from "./production-cycle"

const firstReworkReleaseBlockedReason = "The first rework setup cannot wait for fresh RM. Use Move Setup to change machines, or Rework Rejected if the batch cannot be reworked."

export class ShopFloorConflictError extends Error {
  readonly status = 409
}

type RawMaterialReceiptInput = {
  actorUserId?: string | null
  organizationId: string
  payload: Record<string, unknown>
  productionFloorCode?: string
  requiredProductionFloorCode?: ProductionFloorCode
  quantityKg: number
  receiptNumber: string
  receivedOn: string
  sourceId?: string
}

type RawMaterialWorkOrder = {
  job_card_number: string
  part_code: string
  rm_po_number: string
  source_payload: unknown
  status: string
}

type WorkOrderContext = {
  item_id: string
  route_option_id: string | null
  work_order_id: string
  source_payload: unknown
  status: string
}

type DispatchSetup = {
  id: string
  operation_name: string | null
  route_option_id: string
  setup_number: number
  source_payload: Record<string, unknown> | null
}

function dispatchSetupSignature(setup: DispatchSetup) {
  const nested = setup.source_payload?.payload
  const source = nested && typeof nested === "object" && !Array.isArray(nested)
    ? nested as Record<string, unknown>
    : setup.source_payload ?? {}
  const key = (value: unknown) => String(value ?? "").replace(/\s+/g, "").toLowerCase()
  const name = key(source.setupName ?? source["SETUP NAME"] ?? setup.operation_name)
  const family = key(source.machineFamily ?? source["MACHINE FAMILY"]
    ?? source["Machine Family"] ?? source["MACHINE USED"] ?? source.machineUsed)
  const weight = Number(String(source.stageWeight ?? source["STAGE WEIGHT"]
    ?? source["STAGE WEIGHT GRAM"] ?? source["STAGE WEIGHT (GRAM)"] ?? "").replace(/,/g, "").trim())
  return name && family && weight > 0 && Number.isFinite(weight)
    ? `${name}|${family}|${weight}` : null
}

async function finishedGoodPieces(
  executor: Pick<PoolClient, "query">,
  organizationId: string,
  workOrderId: string,
  finalSetup: DispatchSetup,
) {
  const produced = await executor.query<{ good_pieces: string }>(
    `SELECT COALESCE(sum(entry.quantity_good), 0)::text AS good_pieces
     FROM manufacturing.production_entries entry
     WHERE entry.organization_id = $1 AND entry.work_order_id = $2
       AND entry.operation_setup_id = $3 AND entry.reversed_at IS NULL`,
    [organizationId, workOrderId, finalSetup.id]
  )
  let goodPieces = Number(produced.rows[0]?.good_pieces ?? 0)
  const routeChanges = await executor.query<{
    from_route_option_id: string | null
    to_route_option_id: string
    source_payload: Record<string, unknown> | null
  }>(
    `SELECT from_route_option_id, to_route_option_id, source_payload
     FROM manufacturing.route_change_events
     WHERE work_order_id = $1 AND reversed_at IS NULL
     ORDER BY occurred_at DESC, id DESC`,
    [workOrderId]
  )
  const countedSetups = new Set([finalSetup.id])
  let carriedSetup = finalSetup
  for (const change of routeChanges.rows) {
    const previousRouteId = change.from_route_option_id
    const remaining = change.source_payload?.remainingSetups
    const remainingSetups = Array.isArray(remaining)
      ? remaining.filter((row): row is Record<string, unknown> =>
        typeof row === "object" && row !== null && !Array.isArray(row))
      : []
    const zeroRemaining = remainingSetups.length > 0 && remainingSetups.every((row) =>
      Number(row.quantity ?? row.qty ?? row.remainingQty) === 0)
    const finalCarried = remainingSetups.some((row) =>
      Number(row.setupNumber ?? row.setupNo) === carriedSetup.setup_number)
    if (!previousRouteId || previousRouteId === carriedSetup.route_option_id
      || change.to_route_option_id !== carriedSetup.route_option_id
      || !zeroRemaining || !finalCarried) break
    const previousSetups = await executor.query<DispatchSetup>(
      `SELECT id, route_option_id, setup_number, operation_name, source_payload
       FROM manufacturing.operation_setups
       WHERE route_option_id = $1 AND active`,
      [previousRouteId]
    )
    const signature = dispatchSetupSignature(carriedSetup)
    const matching = signature
      ? previousSetups.rows.filter((setup) => dispatchSetupSignature(setup) === signature)
      : []
    if (matching.length !== 1 || countedSetups.has(matching[0]!.id)) break
    carriedSetup = matching[0]!
    countedSetups.add(carriedSetup.id)
    const priorProduction = await executor.query<{ good_pieces: string }>(
      `SELECT COALESCE(sum(quantity_good), 0)::text AS good_pieces
       FROM manufacturing.production_entries
       WHERE organization_id = $1 AND work_order_id = $2
         AND operation_setup_id = $3 AND reversed_at IS NULL`,
      [organizationId, workOrderId, carriedSetup.id]
    )
    goodPieces += Number(priorProduction.rows[0]?.good_pieces ?? 0)
  }
  return goodPieces
}

type ProductionSessionEndReason =
  | "operator_change"
  | "shift_end"
  | "shift_change"
  | "item_complete"
  | "job_change"
  | "manual_stop"
  | "awaiting_material"

type ProductionEntryRole = "quality" | "shop_floor" | "machinist" | "authorized_staff"

const stageAliases: Record<string, string> = {
  item_complete: "item_complete",
  operator_started: "operator_started",
  presetting: "presetting",
  qc_approval: "quality_approval",
  quality_approval: "quality_approval",
  raw_material_at_machine: "raw_material_at_machine",
  resetting: "resetting",
  setting: "setting",
  shop_floor_rm: "raw_material_at_machine",
  tools_drawing: "presetting",
  trial_approval: "trial_approval",
  trial_pieces: "trial_pieces",
  worker_start: "operator_started",
}

const stageRanks = new Map([
  ["raw_material_at_machine", 0],
  ["presetting", 1],
  ["setting", 2],
  ["quality_approval", 3],
  ["trial_pieces", 4],
  ["trial_approval", 5],
  ["operator_started", 6],
  ["item_complete", 7],
])

function requiredText(value: string, label: string) {
  const cleaned = value.trim()
  if (!cleaned) throw new Error(`${label} is required.`)
  return cleaned
}

type MachineSettingFixInput = { issue?: string; resetByCode?: string; resetByName?: string }

// A "Machine Setting" stop means the machine was re-set after Setting Done, so record who did it and why.
function machineSettingFix(reasonCode: string, reasonName: string, input: MachineSettingFixInput | undefined) {
  if (reasonCode !== "DC063" && !/machine setting/i.test(reasonName)) return {}
  const resetByName = input?.resetByName?.trim() ?? ""
  const issue = input?.issue?.trim() ?? ""
  if (!resetByName || !issue) {
    throw new ShopFloorConflictError("Machine Setting stop: select who re-set the machine and type what the issue was.")
  }
  return { settingFix: { issue, resetByCode: input?.resetByCode?.trim() || null, resetByName } }
}

// Quality found the dimensions wrong while approving: the setup goes back to the machinist, who fixes it and
// presses Setting Done again (same checklist). The fix counts in the setup time; the time the setup sat with
// Quality before the send-back counts in the approval time (qualityMinutes, read at Quality approved). Sent back
// after the 20 pieces, everything since Setting Done (outsideSettingMinutes) stays out of the setup time.
async function sendBackForResetting(client: PoolClient, input: {
  actorUserId?: string | null; organizationId: string; payload: Record<string, unknown>
  jobCardNumber: string; machineNumber: string; operationSetupCode: string
  workOrderId: string; routeOptionId: string; setupId: string; machineId: string
}) {
  const state = await client.query<{ id: string; stage: string; active: boolean; source_payload: Record<string, unknown> | null }>(
    `SELECT id, stage, active, source_payload FROM manufacturing.shop_floor_setup_state
     WHERE work_order_id = $1 AND route_option_id = $2 AND operation_setup_id = $3 AND machine_id = $4
     ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
    [input.workOrderId, input.routeOptionId, input.setupId, input.machineId])
  const current = state.rows[0]
  if (!current?.active || !["setting", "trial_pieces"].includes(current.stage)) {
    throw new ShopFloorConflictError("Only a setup waiting for Quality approval can be sent back for re-setting. Refresh the tasks.")
  }
  const lastEvent = async (stage: string) => (await client.query<{ id: string; at: Date }>(
    `SELECT id, occurred_at AS at FROM manufacturing.shop_floor_stage_events
     WHERE setup_state_id = $1 AND to_stage = $2 AND from_stage IS DISTINCT FROM to_stage AND reversed_at IS NULL
     ORDER BY occurred_at DESC LIMIT 1`, [current.id, stage])).rows[0]
  const requestedAt = new Date(String(input.payload.completedAt ?? ""))
  const sentBackAt = Number.isNaN(requestedAt.getTime()) ? new Date() : requestedAt
  const settingDone = await lastEvent("setting")
  const request = current.stage === "setting" ? settingDone : await lastEvent(current.stage)
  const minutesSince = (event: { at: Date } | undefined) =>
    event ? Math.max(0, Math.round((sentBackAt.getTime() - event.at.getTime()) / 60_000)) : 0
  const note = String(input.payload.remark ?? "").trim()
  const by = String(input.payload.doneBy ?? "").trim()
  const statePayload = { ...(current.source_payload ?? {}), stage: "raw_material_at_machine",
    stageLabel: "Sent back for re-setting", doneBy: by, worker: "", remark: note,
    completedAt: sentBackAt.toISOString(), sentBackForResetting: true }
  await client.query(
    `UPDATE manufacturing.shop_floor_setup_state
     SET stage = 'raw_material_at_machine', source_payload = $1, updated_by_user_id = $2,
       updated_at = now(), row_version = row_version + 1
     WHERE id = $3`, [statePayload, input.actorUserId ?? null, current.id])
  await client.query(
    `INSERT INTO manufacturing.shop_floor_stage_events (
       organization_id, setup_state_id, from_stage, to_stage, machine_id, occurred_at, actor_user_id,
       legacy_actor, reason, source_system, source_table, source_id, source_payload)
     VALUES ($1, $2, $10, 'resetting', $3, $4, $5, $6, $7, 'mrm-dashboard', 'shop_floor_status', $8, $9)`,
    [input.organizationId, current.id, input.machineId, sentBackAt, input.actorUserId ?? null, by || null, note || null,
      randomUUID(), { jobCardNumber: input.jobCardNumber, machineNumber: input.machineNumber,
        operationSetupCode: input.operationSetupCode, stage: "resetting", doneBy: by,
        doneByEmployeeCode: input.payload.doneByEmployeeCode ?? null, note,
        settingEventId: settingDone?.id ?? null, settingDoneAt: settingDone?.at.toISOString() ?? null,
        qualityMinutes: minutesSince(request), outsideSettingMinutes: minutesSince(settingDone) }, current.stage])
  await queueDashboardRefresh(client, input.organizationId)
  return { id: current.id, ok: true }
}

function requiredTimestamp(value: string, label: string) {
  const timestamp = new Date(requiredText(value, label))
  if (Number.isNaN(timestamp.getTime())) {
    throw new Error(`${label} must be a valid date and time.`)
  }
  return timestamp
}

function requiredDowntimeTimestamp(value: string, label: string) {
  const timestamp = requiredTimestamp(value, label)
  if (timestamp.getTime() > Date.now()) {
    throw new Error(`${label} cannot be in the future.`)
  }
  return timestamp
}

function nonNegativeWholeNumber(value: number | undefined, label: string) {
  if (value === undefined || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative whole number.`)
  }
  return value
}

function positiveWholeNumber(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive whole number.`)
  }
  return value
}

function productionSessionTiming(input: {
  breaks: ProductionBreak[]
  cycleTimeSeconds: number
  downtime: TimeInterval[]
  downtimeMinutes: number
  endedAt: Date
  startedAt: Date
}) {
  const elapsedMinutes = Math.max(
    Math.round((input.endedAt.getTime() - input.startedAt.getTime()) / 60_000),
    0
  )
  const { breakMinutes, additionalBreakMinutes } = productionBreakMinutes(input)
  const runtimeMinutes = Math.max(
    elapsedMinutes - input.downtimeMinutes - additionalBreakMinutes, 0
  )
  return {
    additionalBreakMinutes,
    breakMinutes,
    // Shown downtime leaves out scheduled break minutes it overlaps.
    downtimeMinutes: Math.max(
      input.downtimeMinutes - (breakMinutes - additionalBreakMinutes), 0
    ),
    elapsedMinutes,
    runtimeMinutes,
    targetPieces: input.cycleTimeSeconds > 0
      ? Math.floor((runtimeMinutes * 60) / input.cycleTimeSeconds)
      : 0,
  }
}

/** Closed-session downtime minus the break overlap saved at close. */
function closedSessionDowntimeMinutes(
  recordedMinutes: number,
  payload: Record<string, unknown>
) {
  const breakMinutes = Number(payload.breakMinutes ?? 0)
  const overlap = breakMinutes -
    Number(payload.additionalBreakMinutes ?? breakMinutes)
  return Math.max(recordedMinutes - Math.max(overlap, 0), 0)
}

function savedBreaks(payload: Record<string, unknown>) {
  if (!Array.isArray(payload.breakSchedule)) return null
  return validateProductionBreaks(payload.breakSchedule.map((value) => {
    const row = objectRecord(value)
    return { startTime: String(row.startTime ?? ""), endTime: String(row.endTime ?? "") }
  }))
}

function eventTimeMs(value: unknown) {
  return (value instanceof Date ? value.getTime() : Date.parse(String(value ?? ""))) || 0
}

function downtimeIntervals(events: unknown, now: Date): TimeInterval[] {
  if (!Array.isArray(events)) return []
  return events.flatMap((event) => {
    const value = objectRecord(event)
    const startedAt = new Date(String(value.startedAt))
    const endedAt = value.endedAt ? new Date(String(value.endedAt)) : now
    return Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())
      ? [] : [{ startedAt, endedAt }]
  })
}

async function readProductionBreaks(
  client: PoolClient,
  organizationId: string,
  floorCode: ProductionFloorCode
) {
  const result = await client.query<{ breaks: ProductionBreak[] }>(
    `SELECT schedule.breaks FROM manufacturing.production_break_schedules schedule
     JOIN manufacturing.production_floors floor
       ON floor.id = schedule.production_floor_id
     WHERE schedule.organization_id = $1 AND floor.code = $2`,
    [organizationId, floorCode]
  )
  return validateProductionBreaks(result.rows[0]?.breaks ?? [])
}

async function readSessionDowntime(
  client: PoolClient,
  sessionId: string
) {
  const result = await client.query<{ started_at: Date; ended_at: Date | null }>(
    `SELECT started_at, ended_at
     FROM manufacturing.production_session_downtime_events
     WHERE production_session_id = $1 AND reversed_at IS NULL`,
    [sessionId]
  )
  return result.rows.filter((row): row is { started_at: Date; ended_at: Date } =>
    row.ended_at !== null).map((row) => ({
    startedAt: row.started_at,
    endedAt: row.ended_at,
  }))
}

async function nextSessionSequence(client: PoolClient, machineId: string, productionDate: string) {
  // References retain their issued date after a start correction; never reuse them.
  const result = await client.query<{ value: string }>(`
    SELECT (GREATEST(
      COALESCE(max(daily_sequence) FILTER (WHERE production_date = $2::text::date), 0),
      COALESCE(max(substring(session_reference from '-([0-9]+)$')::integer)
        FILTER (WHERE substring(session_reference from '-([0-9]{8})-[0-9]+$') = replace($2::text, '-', '')), 0)
    ) + 1)::text AS value
    FROM manufacturing.production_sessions WHERE machine_id = $1`,
    [machineId, productionDate])
  return Number(result.rows[0]!.value)
}

function productionMeasurementMethod(value: string) {
  if (value !== "weight" && value !== "counter") {
    throw new Error("Production measurement method must be weight or counter.")
  }
  return value satisfies ProductionMeasurementMethod
}

function productionSessionEndReason(value: string) {
  const reasons = new Set<ProductionSessionEndReason>([
    "operator_change",
    "shift_end",
    "shift_change",
    "item_complete",
    "job_change",
    "manual_stop",
    "awaiting_material",
  ])
  if (!reasons.has(value as ProductionSessionEndReason)) {
    throw new Error("A valid production session end reason is required.")
  }
  return value as ProductionSessionEndReason
}

function productionEntryRole(value: string) {
  const roles = new Set<ProductionEntryRole>([
    "authorized_staff",
    "quality",
    "shop_floor",
    "machinist",
  ])
  if (!roles.has(value as ProductionEntryRole)) {
    throw new Error("A valid production entry role is required.")
  }
  return value as ProductionEntryRole
}

function canonicalStage(value: string) {
  const cleaned = requiredText(value, "Shop-floor stage").toLowerCase()
  return stageAliases[cleaned] ?? cleaned
}

function stageIsActive(value: string) {
  const stage = canonicalStage(value)
  return stageRanks.has(stage) && stage !== "item_complete"
}

function valueIsBlank(value: unknown) {
  if (value === undefined || value === null || value === "") return true
  if (typeof value === "number") return value === 0
  if (typeof value === "object" && !Array.isArray(value)) {
    return Object.keys(value as Record<string, unknown>).length === 0
  }
  return false
}

function mergeProductionCardPayload(
  previous: Record<string, unknown>,
  next: Record<string, unknown>
) {
  const merged = { ...previous, ...next }
  for (const [key, value] of Object.entries(next)) {
    if (key === "savedAt") continue
    const previousValue = previous[key]
    if (valueIsBlank(value) && !valueIsBlank(previousValue)) {
      merged[key] = previousValue
    }
  }
  return merged
}


function payloadText(payload: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = String(payload[key] ?? "").trim()
    if (value) return value
  }
  return ""
}

function sameIdentifier(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

async function writeRawMaterialReceipt(
  client: PoolClient,
  input: RawMaterialReceiptInput
) {
  const requestedJobCard = requiredText(
    payloadText(input.payload, "jcNo", "jobCard"),
    "Job card"
  )
  if (!(input.quantityKg > 0)) {
    throw new ShopFloorConflictError("Raw-material receipt quantity must be positive.")
  }

  const workOrderResult = await client.query<RawMaterialWorkOrder>(
    `
      SELECT work_order.job_card_number, work_order.source_payload,
        work_order.status, item.uid AS part_code,
        COALESCE(
          NULLIF(btrim(work_order.source_payload->>'rmPoNo'), ''),
          NULLIF(btrim(work_order.source_payload->>'RM PO NO.'), ''),
          NULLIF(btrim(work_order.source_payload->>'RM PO NO'), '')
        ) AS rm_po_number
      FROM manufacturing.work_orders work_order
      JOIN catalog.items item ON item.id = work_order.item_id
      WHERE work_order.organization_id = $1
        AND lower(work_order.job_card_number) = lower($2)
      FOR UPDATE OF work_order
    `,
    [input.organizationId, requestedJobCard]
  )
  const workOrder = workOrderResult.rows[0]
  if (!workOrder) {
    throw new ShopFloorConflictError(
      `RM receipt rejected: Job Card "${requestedJobCard}" was not found in Work Orders.`
    )
  }
  if (["Cancelled", "Rejected"].includes(workOrder.status)) {
    throw new ShopFloorConflictError(
      `RM receipt rejected: Work Order for Job Card "${workOrder.job_card_number}" is ${workOrder.status.toLowerCase()}.`
    )
  }
  if (input.requiredProductionFloorCode && productionFloorCodeForRecord({ sourcePayload: workOrder.source_payload }) !== input.requiredProductionFloorCode) {
    throw new ProductionUnitAccessError("This Job Card belongs to another Production Unit.")
  }
  if (!workOrder.rm_po_number) {
    throw new ShopFloorConflictError(
      `RM receipt rejected: Work Order for Job Card "${workOrder.job_card_number}" has no RM PO Number.`
    )
  }

  const requestedRmPo = payloadText(input.payload, "rmPoNo")
  if (requestedRmPo && !sameIdentifier(requestedRmPo, workOrder.rm_po_number)) {
    throw new ShopFloorConflictError(
      `RM receipt rejected: RM PO Number "${requestedRmPo}" does not match Work Order "${workOrder.rm_po_number}" for Job Card "${workOrder.job_card_number}".`
    )
  }
  const requestedPartCode = payloadText(input.payload, "partCode", "partNo")
  if (
    requestedPartCode &&
    !sameIdentifier(requestedPartCode, workOrder.part_code)
  ) {
    throw new ShopFloorConflictError(
      `RM receipt rejected: Part Code "${requestedPartCode}" does not match Work Order "${workOrder.part_code}" for Job Card "${workOrder.job_card_number}".`
    )
  }

  const receiptNumber = workOrder.rm_po_number
  const sourceId = input.sourceId?.trim() || randomUUID()
  const sourcePayload: Record<string, unknown> = {
    ...input.payload,
    jcNo: workOrder.job_card_number,
    rmPoNo: workOrder.rm_po_number,
    partCode: workOrder.part_code,
  }
  // Old CSV files and open pages may still send the removed reason.
  delete sourcePayload.extraRmReason
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('production.raw-material'), hashtext(lower($1) || '|' || lower($2)))",
    [receiptNumber, workOrder.job_card_number]
  )
  const existing = await client.query<{
    id: string
    job_card_number: string
    receipt_number: string
    reversed_at: Date | null
    source_payload: unknown
  }>(
    `
      SELECT id, job_card_number, receipt_number, reversed_at, source_payload
      FROM manufacturing.raw_material_receipts
      WHERE organization_id = $1 AND source_system = 'mrm-dashboard'
        AND source_table = 'rm_inward' AND source_id = $2
      FOR UPDATE
    `,
    [input.organizationId, sourceId]
  )
  if (
    existing.rows[0] &&
    (!sameIdentifier(existing.rows[0].receipt_number, receiptNumber) ||
      !sameIdentifier(existing.rows[0].job_card_number, workOrder.job_card_number))
  ) {
    throw new ShopFloorConflictError("RM receipt source identity already belongs to another receipt.")
  }
  if (existing.rows[0] && input.requiredProductionFloorCode && productionFloorCodeForRecord({ sourcePayload: existing.rows[0].source_payload }) !== input.requiredProductionFloorCode) {
    throw new ProductionUnitAccessError("This raw-material receipt belongs to another Production Unit.")
  }
  if (existing.rows[0]?.reversed_at) {
    throw new ShopFloorConflictError("This RM Inward row was deleted. Correct the row before uploading it again.")
  }
  if (existing.rows[0]) return { ...existing.rows[0], alreadySaved: true }
  const created = (
    await client.query<{ id: string }>(
      `
        INSERT INTO manufacturing.raw_material_receipts (
          organization_id, receipt_number, job_card_number,
          received_on, quantity_kg, remaining_quantity_kg,
          created_by_user_id, updated_by_user_id, source_system,
          source_table, source_id, source_payload
        )
        VALUES ($1, $2, $3,
          COALESCE(migration.try_date($4), current_date),
          $5, $5, $6, $6, 'mrm-dashboard', 'rm_inward', $7, $8)
        RETURNING id
      `,
      [
        input.organizationId,
        receiptNumber,
        workOrder.job_card_number,
        input.receivedOn,
        input.quantityKg,
        input.actorUserId ?? null,
        sourceId,
        sourcePayload,
      ]
    )
  ).rows[0]!
  return { ...created, alreadySaved: false }
}

async function workOrderContext(
  client: PoolClient,
  organizationId: string,
  jobCardNumber: string,
  productionFloorCode?: string
) {
  const result = await client.query<WorkOrderContext>(
    `
      SELECT work_order.id AS work_order_id, work_order.item_id,
        work_order.source_payload, work_order.status,
        COALESCE(route_change.to_route_option_id,
          CASE WHEN imported.route_code IS NOT NULL THEN imported_route.id
            ELSE COALESCE(selection.route_option_id, automatic_route.route_option_id)
          END) AS route_option_id
      FROM manufacturing.work_orders work_order
      LEFT JOIN LATERAL (
        SELECT to_route_option_id
        FROM manufacturing.route_change_events
        WHERE work_order_id = work_order.id AND reversed_at IS NULL
        ORDER BY occurred_at DESC, id DESC LIMIT 1
      ) route_change ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(
          NULLIF(btrim(work_order.source_payload->>'OPTION NUMBER'), ''),
          NULLIF(btrim(work_order.source_payload->>'optionNumber'), '')
        ) AS route_code
      ) imported ON true
      LEFT JOIN LATERAL (
        SELECT route.id
        FROM manufacturing.route_options route
        JOIN manufacturing.production_floors floor
          ON floor.id = route.production_floor_id
        WHERE route.organization_id = work_order.organization_id
          AND route.item_id = work_order.item_id AND route.active AND route.work_order_id IS NULL
          AND floor.code = $3
          AND (lower(route.route_code) = lower(imported.route_code)
            OR lower(COALESCE(route.legacy_option_number, '')) = lower(imported.route_code))
        ORDER BY route.revision DESC LIMIT 1
      ) imported_route ON imported.route_code IS NOT NULL
      LEFT JOIN LATERAL (
        SELECT route_option_id
        FROM manufacturing.route_selections
        WHERE work_order_id = work_order.id AND reversed_at IS NULL
        ORDER BY selected_at DESC, id DESC LIMIT 1
      ) selection ON true
      LEFT JOIN LATERAL (
        SELECT CASE WHEN count(*) = 1
          THEN (array_agg(route.id))[1]
          ELSE NULL
        END AS route_option_id
        FROM manufacturing.route_options route
        JOIN manufacturing.production_floors floor
          ON floor.id = route.production_floor_id
        WHERE route.organization_id = work_order.organization_id
          AND route.item_id = work_order.item_id
          AND route.active AND route.work_order_id IS NULL
          AND floor.code = $3
      ) automatic_route ON selection.route_option_id IS NULL
        AND COALESCE(work_order.source_payload->>'isRevision', 'false') <> 'true'
        AND imported.route_code IS NULL
        AND route_change.to_route_option_id IS NULL
      WHERE work_order.organization_id = $1
        AND lower(work_order.job_card_number) = lower($2)
      FOR UPDATE OF work_order
    `,
    [
      organizationId,
      requiredText(jobCardNumber, "Job card"),
      normalizeProductionFloorCode(productionFloorCode),
    ]
  )
  if (!result.rows[0]) throw new Error("Production work order was not found.")
  if (["Cancelled", "Rejected"].includes(result.rows[0].status)) {
    throw new Error(`${result.rows[0].status} Work Order lines cannot receive production activity.`)
  }
  if (objectRecord(result.rows[0].source_payload).isRevision === true && !result.rows[0].route_option_id) {
    throw new Error("Select the rework route in Part Readiness before recording production activity.")
  }
  return result.rows[0]
}

async function operationSetupForCode(
  client: PoolClient,
  routeOptionId: string | null,
  setupCode?: string | null
) {
  if (!routeOptionId || !setupCode?.trim()) return null
  const result = await client.query<{ id: string }>(
    `
      SELECT id FROM manufacturing.operation_setups
      WHERE route_option_id = $1 AND active
        AND (
          lower(COALESCE(legacy_setup_code, '')) = lower($2)
          OR setup_number::text = btrim($2)
        )
      ORDER BY
        (lower(COALESCE(legacy_setup_code, '')) = lower($2)) DESC,
        sequence
      LIMIT 1
      FOR UPDATE
    `,
    [routeOptionId, setupCode]
  )
  if (!result.rows[0]) throw new Error("Production route setup was not found.")
  return result.rows[0].id
}

async function machineIdFor(
  client: PoolClient,
  organizationId: string,
  machineNumber: string | null | undefined,
  productionFloorCode: ProductionFloorCode
) {
  if (!machineNumber?.trim()) return null
  const result = await client.query<{ id: string }>(
    `
      SELECT machine.id FROM catalog.machines machine
      JOIN manufacturing.production_floors floor
        ON floor.id = machine.production_floor_id
      WHERE machine.organization_id = $1
        AND lower(machine.machine_number) = lower($2)
        AND floor.code = $3
        AND machine.active
      FOR UPDATE
    `,
    [organizationId, machineNumber.trim(), productionFloorCode]
  )
  if (!result.rows[0]) throw new Error("Physical machine was not found.")
  return result.rows[0].id
}

async function employeeIdFor(
  client: PoolClient,
  organizationId: string,
  employeeCode?: string | null
) {
  if (!employeeCode?.trim()) return null
  const result = await client.query<{ id: string }>(
    `
      SELECT id FROM workforce.employees
      WHERE organization_id = $1 AND lower(employee_code) = lower($2)
      LIMIT 1
    `,
    [organizationId, employeeCode.trim()]
  )
  return result.rows[0]?.id ?? null
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function objectRows(value: unknown) {
  return Array.isArray(value)
    ? value.filter((row): row is Record<string, unknown> =>
        Boolean(row) && typeof row === "object" && !Array.isArray(row)
      )
    : []
}

function optionalWorkingDays(value: unknown) {
  if (value === undefined || value === null || value === "") return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 365
    ? parsed
    : null
}

function rawMaterialSummary(
  rows: Array<Record<string, unknown>>,
  requiredKg: number | null
) {
  let receivedKg = 0
  let rawMaterialCompleteDate: string | null = null
  for (const row of rows) {
    receivedKg += Number(row.quantityKg ?? 0)
    if (!rawMaterialCompleteDate && requiredKg !== null && requiredKg > 0 && receivedKg >= requiredKg) {
      rawMaterialCompleteDate = String(row.receivedOn ?? "") || null
    }
  }
  return {
    requiredKg,
    rawMaterialCompleteDate,
    receivedKg,
    remainingKg: rows.reduce(
      (total, row) => total + Number(row.remainingQuantityKg ?? 0),
      0
    ),
  }
}

async function requiredActiveEmployeeIdFor(
  client: PoolClient,
  organizationId: string,
  employeeCode: string,
  productionFloorCode: ProductionFloorCode,
  actorUserId?: string | null
) {
  const normalizedEmployeeCode = requiredText(employeeCode, "Operator code")
  const departments = await client.query<{ id: string; code: string; name: string }>(
    "SELECT id, code, name FROM recruitment.departments WHERE organization_id = $1 AND active",
    [organizationId]
  )
  const departmentIds = departments.rows
    .filter((department) => workerFloorCodes(productionFloorCode).some((floor) =>
      isShopFloorDepartment(department.name, department.code, floor)
    ))
    .map((department) => department.id)
  const forgingDepartmentIds = productionFloorCode === "forging"
    ? departments.rows.filter((department) =>
        productionFloorFromDepartment(department.name, department.code) === "forging"
      ).map((department) => department.id)
    : []
  const projected = await client.query<{ id: string }>(
    `
      WITH active_post AS MATERIALIZED (
        SELECT post.id, btrim(post.employee_code) AS employee_code,
          btrim(post.employee_name) AS employee_name,
          department.name AS department_name,
          department.code AS department_code,
          designation.name AS designation_name,
          post.joining_date, post.last_working_date
        FROM recruitment.posts post
        JOIN recruitment.departments department
          ON department.id = post.department_id AND department.active
        JOIN recruitment.designations designation
          ON designation.id = post.designation_id AND designation.active
        WHERE post.organization_id = $1
          AND lower(btrim(post.employee_code)) = lower($2)
          AND post.status = 'Occupied'
          AND (
            (department.id = ANY($3::uuid[])
              AND designation.name !~* '(^|[^a-z])(hod|manager|management)([^a-z]|$)')
            OR (department.id = ANY($5::uuid[])
              AND designation.name !~* '(^|[^a-z])management([^a-z]|$)'
              AND (designation.name ~* 'machinist'
                OR department.name ~* 'machinist'
                OR upper(btrim(department.code)) = 'PPC-FGM'))
          )
          AND nullif(btrim(post.employee_name), '') IS NOT NULL
        ORDER BY post.updated_at DESC, post.id
        LIMIT 1
      ), projected AS (
        INSERT INTO workforce.employees (
          organization_id, employee_code, name, department, designation,
          active, joined_on, left_on, created_by_user_id,
          updated_by_user_id, source_system, source_table, source_id,
          source_payload
        )
        SELECT $1, employee_code, employee_name, department_name,
          designation_name, true, joining_date, last_working_date, $4, $4,
          -- Posts are reused for replacements; retain a distinct source identity per worker.
          'mrm-dashboard', 'recruitment.posts', id::text || ':employee:' || lower(employee_code),
          jsonb_build_object(
            'postId', id,
            'departmentCode', department_code,
            'projectedFor', 'production_session'
          )
        FROM active_post
        ON CONFLICT (organization_id, lower(employee_code))
        DO UPDATE SET name = EXCLUDED.name,
          department = EXCLUDED.department,
          designation = EXCLUDED.designation,
          active = true,
          joined_on = EXCLUDED.joined_on,
          left_on = EXCLUDED.left_on,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          source_payload = EXCLUDED.source_payload,
          updated_at = now(),
          row_version = workforce.employees.row_version + 1
        WHERE ROW(
          workforce.employees.name,
          workforce.employees.department,
          workforce.employees.designation,
          workforce.employees.active,
          workforce.employees.joined_on,
          workforce.employees.left_on
        ) IS DISTINCT FROM ROW(
          EXCLUDED.name,
          EXCLUDED.department,
          EXCLUDED.designation,
          EXCLUDED.active,
          EXCLUDED.joined_on,
          EXCLUDED.left_on
        )
        RETURNING id
      )
      SELECT id FROM projected
      UNION ALL
      SELECT employee.id
      FROM workforce.employees employee
      WHERE employee.organization_id = $1
        AND lower(btrim(employee.employee_code)) = lower($2)
        AND employee.active
        AND EXISTS (SELECT 1 FROM active_post)
      LIMIT 1
    `,
    [
      organizationId,
      normalizedEmployeeCode,
      departmentIds,
      actorUserId ?? null,
      forgingDepartmentIds,
    ]
  )
  if (projected.rows[0]) return projected.rows[0].id

  const result = await client.query<{ id: string }>(
    `
      SELECT id FROM workforce.employees
      WHERE organization_id = $1
        AND lower(employee_code) = lower($2)
        AND active
      LIMIT 1
      FOR UPDATE
    `,
    [organizationId, normalizedEmployeeCode]
  )
  if (!result.rows[0]) {
    throw new Error("The selected active production operator was not found.")
  }
  return result.rows[0].id
}

async function plannerAssignmentMode(
  client: PoolClient,
  input: {
    fromMachineId: string
    operationSetupId: string
    releasedAt?: string
    targetMachineId: string
    workOrderId: string
  }
) {
  const result = await client.query<{ assignment_mode: string | null }>(
    `
      SELECT source_payload->>'assignmentMode' AS assignment_mode
      FROM manufacturing.plan_override_events
      WHERE work_order_id = $1
        AND (operation_setup_id = $2 OR operation_setup_id IS NULL)
        AND target_machine_id = $3
        AND (source_machine_id = $4 OR source_machine_id IS NULL)
        AND ($5::timestamptz IS NULL OR occurred_at >= $5)
        AND reversed_at IS NULL
      ORDER BY occurred_at DESC
      LIMIT 1
    `,
    [
      input.workOrderId,
      input.operationSetupId,
      input.targetMachineId,
      input.fromMachineId,
      input.releasedAt ?? null,
    ]
  )
  if (!result.rows[0]) return null
  return result.rows[0].assignment_mode === "add_parallel_machine" ? "add_parallel_machine" : "move"
}

async function assertEarlyDownstreamWip(
  client: PoolClient,
  input: {
    workOrderId: string
    operationSetupId: string
    machineId: string
    requestedTotalPieces?: number
    excludeProductionEntryId?: string
  }
) {
  const exception = await client.query<{ upstream_setup_id: string; target_machine_id: string; assignment_mode: string }>(
    `SELECT prior.id AS upstream_setup_id, decision.target_machine_id, decision.assignment_mode
     FROM manufacturing.operation_setups setup
     JOIN LATERAL (
       SELECT id FROM manufacturing.operation_setups
       WHERE route_option_id = setup.route_option_id AND active
         AND sequence < setup.sequence
       ORDER BY sequence DESC LIMIT 1
     ) prior ON true
     JOIN LATERAL (
       SELECT target_machine_id, source_payload->>'assignmentMode' AS assignment_mode FROM manufacturing.plan_override_events
       WHERE work_order_id = $1 AND operation_setup_id = setup.id
         AND (source_payload->>'assignmentMode' = 'early_downstream'
           OR (source_payload->>'assignmentMode' = 'add_parallel_machine'
             AND source_payload->>'allowEarlyWipStart' = 'true'))
         AND reversed_at IS NULL
       ORDER BY occurred_at DESC LIMIT 1
     ) decision ON true
     WHERE setup.id = $2`,
    [input.workOrderId, input.operationSetupId]
  )
  const upstreamSetupId = exception.rows[0]?.upstream_setup_id
  if (!upstreamSetupId) return
  if (exception.rows[0]?.assignment_mode === "early_downstream" && exception.rows[0]?.target_machine_id !== input.machineId) {
    throw new ShopFloorConflictError("Use the machine reserved by the Planner's early setup decision.")
  }
  await client.query("SELECT id FROM manufacturing.work_orders WHERE id = $1 FOR UPDATE", [input.workOrderId])
  const stock = await client.query<{ upstream_good: string; downstream_processed: string }>(
    `SELECT COALESCE(sum(entry.quantity_good) FILTER (WHERE setup.setup_number = upstream.setup_number), 0)::text AS upstream_good,
            COALESCE(sum(quantity_good + quantity_rejected) FILTER (
              WHERE setup.setup_number = downstream.setup_number AND entry.id IS DISTINCT FROM $4::uuid), 0)::text AS downstream_processed
     FROM manufacturing.production_entries entry
     JOIN manufacturing.operation_setups setup ON setup.id = entry.operation_setup_id
     JOIN manufacturing.operation_setups upstream ON upstream.id = $2
     JOIN manufacturing.operation_setups downstream ON downstream.id = $3
     WHERE entry.work_order_id = $1 AND entry.reversed_at IS NULL
       AND setup.setup_number IN (upstream.setup_number, downstream.setup_number)`,
    [input.workOrderId, upstreamSetupId, input.operationSetupId, input.excludeProductionEntryId ?? null]
  )
  const available = Number(stock.rows[0]?.upstream_good ?? 0) - Number(stock.rows[0]?.downstream_processed ?? 0)
  const required = input.requestedTotalPieces ?? 1
  if (available < required) {
    throw new ShopFloorConflictError(
      `This setup has ${Math.max(0, available)} recorded WIP pieces available; ${required} pieces are required. Record more good output on the previous setup first.`
    )
  }
}

// Undoing a parallel-machine decision must not leave its target machine claimed.
// RM alone is released; later shop-floor progress blocks the undo.
export async function releaseReversedParallelMachineClaim(
  client: PoolClient,
  input: { organizationId: string; overrideSourceId: string; actorUserId: string; reason: string }
) {
  const claims = await client.query<{
    id: string; stage: string; source_payload: Record<string, unknown> | null
    machine_id: string; machine_number: string; job_card_number: string; setup_number: number
  }>(
    `SELECT state.id, state.stage, state.source_payload, state.machine_id, machine.machine_number,
       work_order.job_card_number, setup.setup_number
     FROM manufacturing.plan_override_events override_event
     JOIN manufacturing.shop_floor_setup_state state
       ON state.work_order_id = override_event.work_order_id
      AND state.machine_id = override_event.target_machine_id
      AND (override_event.operation_setup_id IS NULL OR state.operation_setup_id = override_event.operation_setup_id)
      AND state.active
     JOIN catalog.machines machine ON machine.id = state.machine_id
     JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
     JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
     WHERE override_event.organization_id = $1
       AND (override_event.source_id = $2 OR override_event.source_payload->>'_id' = $2)
       AND override_event.source_payload->>'assignmentMode' = 'add_parallel_machine'
     FOR UPDATE OF state`,
    [input.organizationId, input.overrideSourceId]
  )
  const started = claims.rows.find((row) => row.stage !== "planned" && row.stage !== "raw_material_at_machine")
  if (started) {
    throw new ShopFloorConflictError(
      `${started.machine_number} has already started Job Card ${started.job_card_number}, Setup ${started.setup_number}. Complete the item or release the machine before undoing this parallel machine.`
    )
  }
  for (const claim of claims.rows) {
    const payload = { ...claim.source_payload, stage: "planned", active: false,
      actionType: "Parallel machine undone", releasedAt: new Date().toISOString(), reason: input.reason }
    await client.query(
      `UPDATE manufacturing.shop_floor_setup_state SET stage = 'planned', active = false, completed_at = NULL,
         source_payload = $1, updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
       WHERE id = $3`,
      [payload, input.actorUserId, claim.id]
    )
    await client.query(
      `INSERT INTO manufacturing.shop_floor_stage_events
         (organization_id, setup_state_id, from_stage, to_stage, machine_id, actor_user_id, reason,
          source_system, source_table, source_id, source_payload)
       VALUES ($1, $2, $3, 'planned', $4, $5, $6, 'mrm-dashboard', 'shop_floor_status', $7, $8)`,
      [input.organizationId, claim.id, claim.stage, claim.machine_id, input.actorUserId, input.reason, randomUUID(), payload]
    )
  }
  return claims.rows.length
}

async function restoreParallelShopFloorState(
  client: PoolClient,
  input: {
    actorUserId?: string | null
    machineId: string
    operationSetupId: string
    organizationId: string
    routeOptionId: string
    workOrderId: string
  }
) {
  const evidence = await client.query<{
    event_id: string
    source_payload: Record<string, unknown> | null
    to_stage: string
  }>(
    `SELECT event.id AS event_id, event.source_payload, event.to_stage
     FROM manufacturing.shop_floor_stage_events event
     JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
     WHERE state.organization_id = $1 AND state.work_order_id = $2
       AND state.route_option_id = $3 AND state.operation_setup_id = $4
       AND event.machine_id = $5 AND event.reversed_at IS NULL
     ORDER BY event.occurred_at DESC, event.id DESC LIMIT 1`,
    [input.organizationId, input.workOrderId, input.routeOptionId,
      input.operationSetupId, input.machineId]
  )
  if (evidence.rows[0]?.to_stage !== "operator_started") return
  const eligible = await client.query<{ id: string }>(
    `SELECT session.id
     FROM manufacturing.production_sessions session
     WHERE session.id = (
       SELECT latest.id FROM manufacturing.production_sessions latest
       WHERE latest.organization_id = $1 AND latest.work_order_id = $2
         AND latest.route_option_id = $3 AND latest.operation_setup_id = $4
         AND latest.machine_id = $5 AND latest.reversed_at IS NULL
       ORDER BY latest.started_at DESC, latest.id DESC LIMIT 1
     )
       AND session.status = 'closed' AND session.end_reason <> 'item_complete'
       AND NOT EXISTS (
         SELECT 1 FROM manufacturing.shop_floor_setup_state existing
         WHERE existing.work_order_id = session.work_order_id
           AND existing.route_option_id = session.route_option_id
           AND existing.operation_setup_id = session.operation_setup_id
           AND existing.machine_id = session.machine_id
       )
       AND NOT EXISTS (
         SELECT 1 FROM manufacturing.shop_floor_setup_state occupied
         WHERE occupied.machine_id = session.machine_id AND occupied.active
       )
       AND EXISTS (
         SELECT 1 FROM manufacturing.shop_floor_setup_state sibling
         WHERE sibling.work_order_id = session.work_order_id
           AND sibling.route_option_id = session.route_option_id
           AND sibling.operation_setup_id = session.operation_setup_id
           AND sibling.machine_id <> session.machine_id AND sibling.active
       )
       AND EXISTS (
         SELECT 1 FROM manufacturing.plan_override_events override_event
         WHERE override_event.work_order_id = session.work_order_id
           AND (override_event.operation_setup_id = session.operation_setup_id
             OR override_event.operation_setup_id IS NULL)
           AND override_event.source_payload->>'assignmentMode' = 'add_parallel_machine'
           AND override_event.reversed_at IS NULL
           AND (override_event.target_machine_id = session.machine_id OR EXISTS (
             SELECT 1 FROM manufacturing.shop_floor_setup_state sibling
             WHERE sibling.work_order_id = session.work_order_id
               AND sibling.route_option_id = session.route_option_id
               AND sibling.operation_setup_id = session.operation_setup_id
               AND sibling.machine_id = override_event.target_machine_id AND sibling.active
           ))
           AND NOT EXISTS (
             SELECT 1 FROM manufacturing.plan_override_events later_move
             WHERE later_move.work_order_id = session.work_order_id
               AND (later_move.operation_setup_id = session.operation_setup_id
                 OR later_move.operation_setup_id IS NULL)
               AND later_move.source_machine_id = session.machine_id
               AND later_move.source_payload->>'assignmentMode' = 'move'
               AND later_move.occurred_at > override_event.occurred_at
               AND later_move.reversed_at IS NULL
           )
       )
     LIMIT 1`,
    [input.organizationId, input.workOrderId, input.routeOptionId,
      input.operationSetupId, input.machineId]
  )
  if (!eligible.rows[0]) return
  const payload = {
    ...evidence.rows[0].source_payload,
    recoveredFromStageEventId: evidence.rows[0].event_id,
  }
  const restored = await client.query<{ id: string }>(
    `INSERT INTO manufacturing.shop_floor_setup_state (
       organization_id, work_order_id, route_option_id, operation_setup_id,
       machine_id, stage, active, started_at, created_by_user_id,
       updated_by_user_id, source_system, source_table, source_id, source_payload
     ) VALUES ($1, $2, $3, $4, $5, 'operator_started', true, now(), $6, $6,
       'mrm-dashboard', 'shop_floor_status_recovery', $7, $8)
     RETURNING id`,
    [input.organizationId, input.workOrderId, input.routeOptionId,
      input.operationSetupId, input.machineId, input.actorUserId ?? null,
      randomUUID(), payload]
  )
  await client.query(
    `INSERT INTO manufacturing.shop_floor_stage_events (
       organization_id, setup_state_id, from_stage, to_stage, machine_id,
       actor_user_id, reason, source_system, source_table, source_id, source_payload
     ) VALUES ($1, $2, NULL, 'operator_started', $3, $4,
       'Restored parallel machine setup state from prior stage and session evidence',
       'mrm-dashboard', 'shop_floor_status_recovery', $5, $6)`,
    [input.organizationId, restored.rows[0]!.id, input.machineId,
      input.actorUserId ?? null, randomUUID(), payload]
  )
}

async function lockProductionSessionMachine(
  client: PoolClient,
  input: { organizationId: string; sessionId: string }
) {
  const workOrder = await client.query<{ status: string }>(`SELECT work_order.status
    FROM manufacturing.work_orders work_order JOIN manufacturing.production_sessions session ON session.work_order_id = work_order.id
    WHERE session.id = $1 AND session.organization_id = $2 FOR UPDATE OF work_order`, [input.sessionId, input.organizationId])
  if (workOrder.rows[0]?.status === "Rejected") throw new ShopFloorConflictError("Failed rework is closed. Its trial records are retained with the replacement revision.")
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext('production.session'), hashtext(machine_id::text))
     FROM manufacturing.production_sessions
     WHERE id = $1 AND organization_id = $2 AND reversed_at IS NULL`,
    [input.sessionId, input.organizationId]
  )
}

async function assertProductionSessionDoesNotOverlap(
  client: PoolClient,
  input: { machineId: string; startedAt: Date; endedAt?: Date; sessionId?: string }
) {
  const overlap = await client.query<{ id: string }>(
    `SELECT id FROM manufacturing.production_sessions
     WHERE machine_id = $1 AND id IS DISTINCT FROM $2::uuid AND reversed_at IS NULL
       AND COALESCE(ended_at, 'infinity'::timestamptz) > started_at
       AND COALESCE(ended_at, 'infinity'::timestamptz) > $3::timestamptz
       AND (($4::timestamptz IS NULL AND started_at <= $3::timestamptz)
         OR ($4::timestamptz IS NOT NULL AND started_at < $4::timestamptz AND $3::timestamptz < $4::timestamptz))
     LIMIT 1`,
    [input.machineId, input.sessionId ?? null, input.startedAt.toISOString(), input.endedAt?.toISOString() ?? null]
  )
  if (overlap.rows[0]) {
    throw new ShopFloorConflictError("Session time overlaps another production session on this machine.")
  }
}

async function assertMaterialCompletion(client: PoolClient, organizationId: string, workOrderId: string) {
  await client.query("SELECT id FROM manufacturing.work_orders WHERE id = $1 AND organization_id = $2 FOR UPDATE", [workOrderId, organizationId])
  const [material] = await readJobCardMaterialBalances(client, organizationId, undefined, workOrderId)
  if (material?.isRework) return
  if (!material || material.requiredKg === null) {
    throw new ShopFloorConflictError("Enter Required RM (kg) in the Work Order before marking Item Complete.")
  }
  if (!material.receiptSufficient && !material.shortAccepted) {
    throw new ShopFloorConflictError(`RM is pending for ${material.jobCardNumber}. Usable RM must reach 95% of the requirement, or the planner must Accept short RM before marking any setup Item Complete.`)
  }
}

async function upstreamGoodForSetup(client: Pick<PoolClient, "query">, workOrderId: string, setupId: string) {
  const result = await client.query<{ id: string; good: string; complete: boolean | null }>(`SELECT previous.id,
      COALESCE((SELECT sum(quantity_good) FROM manufacturing.production_entries
        WHERE work_order_id = $1 AND operation_setup_id = previous.id AND reversed_at IS NULL), 0)::text AS good,
      (SELECT bool_and(stage = 'item_complete' AND NOT active) FROM manufacturing.shop_floor_setup_state
        WHERE work_order_id = $1 AND operation_setup_id = previous.id) AS complete
    FROM manufacturing.operation_setups current_setup
    JOIN manufacturing.operation_setups previous ON previous.route_option_id = current_setup.route_option_id
      AND previous.sequence < current_setup.sequence AND previous.active
    WHERE current_setup.id = $2 ORDER BY previous.sequence DESC LIMIT 1`, [workOrderId, setupId])
  return result.rows[0]
}

// Release awaiting material only when there is something to wait for:
// first setup needs RM received less, later setups need an unfinished earlier setup.
async function readMaterialReleaseBlocks(
  client: Pick<PoolClient, "query">,
  organizationId: string,
  setups: ReadonlyArray<{ workOrderId: string; setupId: string }>
) {
  const blocks = new Map<string, string | null>()
  if (!setups.length) return blocks
  const [upstream, materials] = await Promise.all([
    client.query<{ workOrderId: string; setupId: string; hasUpstream: boolean; upstreamComplete: boolean | null }>(
      `SELECT pair.work_order_id AS "workOrderId", pair.setup_id AS "setupId",
        previous.id IS NOT NULL AS "hasUpstream",
        (SELECT bool_and(stage = 'item_complete' AND NOT active) FROM manufacturing.shop_floor_setup_state
          WHERE work_order_id = pair.work_order_id AND operation_setup_id = previous.id) AS "upstreamComplete"
      FROM unnest($1::uuid[], $2::uuid[]) AS pair(work_order_id, setup_id)
      JOIN manufacturing.operation_setups current_setup ON current_setup.id = pair.setup_id
      LEFT JOIN LATERAL (SELECT previous.id FROM manufacturing.operation_setups previous
        WHERE previous.route_option_id = current_setup.route_option_id
          AND previous.sequence < current_setup.sequence AND previous.active
        ORDER BY previous.sequence DESC LIMIT 1) previous ON true`,
      [setups.map(setup => setup.workOrderId), setups.map(setup => setup.setupId)]
    ),
    readJobCardMaterialBalances(client, organizationId, undefined, [...new Set(setups.map(setup => setup.workOrderId))]),
  ])
  // Planner-accepted short RM means no more RM is coming.
  const rmShort = new Set(materials.filter(row => row.requiredKg !== null && !row.receiptSufficient && !row.shortAccepted).map(row => row.id))
  for (const row of upstream.rows) {
    blocks.set(`${row.workOrderId}|${row.setupId}`, row.hasUpstream
      ? row.upstreamComplete ? "The earlier setup is complete, so there is no WIP to wait for." : null
      : rmShort.has(row.workOrderId) ? null : "RM is not received less for this Job Card, or the planner accepted the short RM, so there is no material to wait for.")
  }
  return blocks
}

async function assertSetupMaterialWait(client: PoolClient, organizationId: string, workOrderId: string, setupId: string, machineId: string) {
  const waits = await client.query<{ machine_id: string; source_payload: Record<string, unknown> }>(`SELECT machine_id, source_payload
    FROM manufacturing.shop_floor_setup_state WHERE work_order_id = $1 AND operation_setup_id = $2
      AND stage = 'planned' AND source_payload ? 'awaitingMaterial'
      AND NOT EXISTS (SELECT 1 FROM manufacturing.shop_floor_setup_state running
        WHERE running.work_order_id = $1 AND running.operation_setup_id = $2
          AND running.machine_id = $3 AND running.active)`, [workOrderId, setupId, machineId])
  if (!waits.rows.length) return
  const machineWaits = waits.rows.filter(row => row.machine_id === machineId)
  const applicableWaits = machineWaits.length ? machineWaits : waits.rows
  const [material] = await readJobCardMaterialBalances(client, organizationId, undefined, workOrderId)
  const upstream = await upstreamGoodForSetup(client, workOrderId, setupId)
  if (applicableWaits.every(row => materialWaitPending(row.source_payload, material?.usableKg ?? 0, Number(upstream?.good ?? 0),
    Boolean(material?.receiptSufficient || material?.shortAccepted)))) {
    throw new ShopFloorConflictError("This setup was released awaiting material. Record more RM or upstream good output before starting it again.")
  }
}

async function releaseSetupAwaitingMaterialInTransaction(
  client: PoolClient,
  input: {
    organizationId: string
    actorUserId?: string | null
    productionFloorCode: string
    setupStateId: string
    expectedRowVersion?: number
    reason: string
    // Session close may release only when RM is received less or an earlier setup is unfinished.
    sessionClose?: boolean
  }
) {
  const result = await client.query<{
    id: string; machine_id: string; work_order_id: string; operation_setup_id: string
    route_option_id: string; stage: string; active: boolean; row_version: string
    source_payload: Record<string, unknown>; snapshot: Record<string, unknown>; context: Record<string, unknown>
  }>(`SELECT state.*, to_jsonb(state) AS snapshot,
      jsonb_build_object('jcNo', work_order.job_card_number, 'partCode', item.uid,
        'optionNumber', route.route_code, 'setupNo', setup.setup_number::text, 'machine', machine.machine_number,
        'productionFloorCode', floor.code) AS context
    FROM manufacturing.shop_floor_setup_state state
    JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
    JOIN catalog.items item ON item.id = work_order.item_id
    JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
    JOIN manufacturing.route_options route ON route.id = state.route_option_id
    JOIN catalog.machines machine ON machine.id = state.machine_id
    JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
    WHERE state.id = $1 AND state.organization_id = $2 AND floor.code = $3 FOR UPDATE OF state`,
  [input.setupStateId, input.organizationId, input.productionFloorCode])
  const state = result.rows[0]
  if (!state || !state.active || state.stage === "item_complete" ||
    (input.expectedRowVersion !== undefined && Number(state.row_version) !== input.expectedRowVersion)) {
    throw new ShopFloorConflictError("Setup changed. Refresh and select its current machine assignment.")
  }
  const order = await workOrderContext(client, input.organizationId, String(state.context.jcNo), input.productionFloorCode)
  if (order.route_option_id !== state.route_option_id) throw new ShopFloorConflictError("The selected setup belongs to an earlier route. Refresh the assignments.")
  const session = await client.query(`SELECT id FROM manufacturing.production_sessions
    WHERE work_order_id = $1 AND operation_setup_id = $2 AND machine_id = $3
      AND status = 'open' AND reversed_at IS NULL`, [state.work_order_id, state.operation_setup_id, state.machine_id])
  if (session.rows.length) throw new ShopFloorConflictError("Close the Production Session and record its output before releasing this machine.")
  const upstream = await upstreamGoodForSetup(client, state.work_order_id, state.operation_setup_id)
  if (objectRecord(order.source_payload).isRework === true && !upstream) {
    throw new ShopFloorConflictError(firstReworkReleaseBlockedReason)
  }
  if (input.sessionClose) {
    const blocked = (await readMaterialReleaseBlocks(client, input.organizationId,
      [{ workOrderId: state.work_order_id, setupId: state.operation_setup_id }])).values().next().value
    if (blocked) throw new ShopFloorConflictError(blocked)
  }
  const [material] = await readJobCardMaterialBalances(client, input.organizationId, undefined, state.work_order_id)
  const payload = { ...state.source_payload, ...state.context, stage: "planned", active: false, status: "stopped",
    actionType: input.sessionClose ? "Session closed awaiting material" : "Release machine", releasedAt: new Date().toISOString(), reason: input.reason,
    // A finished upstream setup will never add WIP, so waiting for more would block the setup forever.
    awaitingMaterial: upstream?.complete ? undefined
      : { kind: upstream ? "wip" : "rm", availableAtRelease: upstream ? Number(upstream.good) : material?.usableKg ?? 0 } }
  await client.query(`UPDATE manufacturing.shop_floor_setup_state SET stage = 'planned', active = false,
    completed_at = NULL, source_payload = $1, updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1 WHERE id = $3`,
  [payload, input.actorUserId ?? null, state.id])
  await client.query(`INSERT INTO manufacturing.shop_floor_stage_events
    (organization_id, setup_state_id, from_stage, to_stage, machine_id, actor_user_id, reason, source_system, source_table, source_id, source_payload)
    VALUES ($1, $2, $3, 'planned', $4, $5, $6, 'mrm-dashboard', 'shop_floor_status', $7, $8)`,
  [input.organizationId, state.id, state.stage, state.machine_id, input.actorUserId ?? null, input.reason, randomUUID(), payload])
  await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
    target_id, actor_user_id, reason, before_state, after_state, source_system, source_table, source_id)
    VALUES ($1, 'production.setup.released_awaiting_material', 'manufacturing', 'shop_floor_setup_state',
      $2, $3, $4, $5, $6, 'mrm-dashboard', 'setup_release', $7)`,
  [input.organizationId, state.id, input.actorUserId ?? null, input.reason, state.snapshot, payload, randomUUID()])
  return { id: state.id, stage: "planned" as const }
}

async function completeProductionSessionSetup(
  client: PoolClient,
  input: {
    actorUserId?: string | null
    correctionReason?: string
    endedAt: Date
    organizationId: string
    sessionId: string
    sourcePayload: Record<string, unknown>
    // Fixing a mistaken Awaiting material close: complete the released setup.
    fromMaterialWait?: boolean
  }
) {
  const session = await client.query<{ work_order_id: string }>("SELECT work_order_id FROM manufacturing.production_sessions WHERE id = $1 AND organization_id = $2", [input.sessionId, input.organizationId])
  if (!session.rows[0]) throw new Error("Production session was not found.")
  const result = await client.query<{
    id: string
    machine_id: string
    context: Record<string, unknown>
    stage: string
    superseded: boolean
  }>(
    `SELECT state.id, state.machine_id, state.stage,
       jsonb_build_object('jcNo', session.job_card_number_snapshot,
         'partCode', session.part_code_snapshot, 'optionNumber', session.option_number_snapshot,
         'setupNo', session.setup_number_snapshot, 'machine', session.machine_number_snapshot) AS context,
       EXISTS (
         SELECT 1 FROM manufacturing.production_sessions later
         WHERE later.machine_id = session.machine_id AND later.reversed_at IS NULL
           -- A released machine may run other jobs; only this setup's later sessions matter.
           AND (state.active OR (later.work_order_id = session.work_order_id
             AND later.operation_setup_id = session.operation_setup_id))
           AND (later.started_at, later.created_at, later.id)
             > (session.started_at, session.created_at, session.id)
       ) AS superseded
     FROM manufacturing.production_sessions session
     JOIN manufacturing.shop_floor_setup_state state
       ON state.work_order_id = session.work_order_id
       AND state.route_option_id = session.route_option_id
       AND state.operation_setup_id = session.operation_setup_id
       AND state.machine_id = session.machine_id
       AND (state.active OR (state.stage = 'planned' AND (
         ($3 AND state.source_payload ? 'awaitingMaterial')
         -- Correcting the last session to Item Complete after a planner moved the setup off this machine.
         OR ($4 AND state.source_payload ? 'plannerDecisionId'))))
     WHERE session.id = $1 AND session.organization_id = $2
     ORDER BY state.active DESC LIMIT 1
     FOR UPDATE OF state`,
    [input.sessionId, input.organizationId, input.fromMaterialWait ?? false, Boolean(input.correctionReason)]
  )
  const state = result.rows[0]
  if (input.fromMaterialWait && !state) {
    throw new ShopFloorConflictError("Setup changed. Refresh and check its current machine assignment.")
  }
  if (input.correctionReason && state?.superseded) {
    throw new Error("This setup has later activity. Complete its latest production session instead.")
  }
  await assertMaterialCompletion(client, input.organizationId, session.rows[0].work_order_id)
  if (!state) return
  const completionPayload = {
    ...input.sourcePayload, ...state.context,
    stage: "item_complete", completedAt: input.endedAt.toISOString(),
  }
  await client.query(
    `UPDATE manufacturing.shop_floor_setup_state
     SET stage = 'item_complete', active = false, completed_at = $1,
       updated_by_user_id = $2, source_payload = $3, updated_at = now(),
       row_version = row_version + 1
     WHERE id = $4`,
    [input.endedAt.toISOString(), input.actorUserId ?? null, completionPayload, state.id]
  )
  await client.query(
    `INSERT INTO manufacturing.shop_floor_stage_events (
       organization_id, setup_state_id, from_stage, to_stage, machine_id,
       occurred_at, actor_user_id, reason, source_system, source_table,
       source_id, source_payload
     ) VALUES ($1, $2, $3, 'item_complete', $4, $5, $6, $7,
       'mrm-dashboard', 'production_session', $8, $9)`,
    [input.organizationId, state.id, state.stage, state.machine_id,
      input.endedAt.toISOString(), input.actorUserId ?? null,
      input.correctionReason ?? "Production session closed as item complete",
      randomUUID(), completionPayload]
  )
}

export function createProductionShopFloorRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)

  async function upsertRawMaterialReceipts(inputs: RawMaterialReceiptInput[]) {
    return transaction(pool, async (client) => {
      const receipts = []
      for (const input of inputs) {
        receipts.push(await writeRawMaterialReceipt(client, input))
      }
      if (inputs[0]) {
        await queueDashboardRefresh(client, inputs[0].organizationId)
      }
      return receipts
    })
  }

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [requiredText(code, "Organization code")]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async readProductionBreakSchedule(input: {
      organizationId: string
      productionFloorCode: string
    }) {
      const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
      const client = await pool.connect()
      try {
        return {
          breaks: await readProductionBreaks(client, input.organizationId, floorCode),
          productionFloorCode: floorCode,
        }
      } finally {
        client.release()
      }
    },

    async saveProductionBreakSchedule(input: {
      actorUserId?: string | null
      breaks: ProductionBreak[]
      organizationId: string
      productionFloorCode: string
    }) {
      const breaks = validateProductionBreaks(input.breaks)
      const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
      return transaction(pool, async (client) => {
        const floor = await client.query<{ id: string }>(
          `SELECT id FROM manufacturing.production_floors
           WHERE organization_id = $1 AND code = $2`,
          [input.organizationId, floorCode]
        )
        if (!floor.rows[0]) throw new Error("Production unit was not found.")
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('production.breaks'), hashtext($1))",
          [`${input.organizationId}:${floorCode}`]
        )
        const previous = await client.query<{
          breaks: ProductionBreak[]
          id: string
          snapshot: Record<string, unknown>
        }>(
          `SELECT id, breaks, to_jsonb(schedule) AS snapshot
           FROM manufacturing.production_break_schedules schedule
           WHERE organization_id = $1 AND production_floor_id = $2
           FOR UPDATE`,
          [input.organizationId, floor.rows[0].id]
        )
        const existing = previous.rows[0]
        if (existing && JSON.stringify(validateProductionBreaks(existing.breaks)) ===
          JSON.stringify(breaks)) {
          return { breaks, productionFloorCode: floorCode }
        }
        const saved = await client.query<{
          id: string
          snapshot: Record<string, unknown>
        }>(
          existing
            ? `UPDATE manufacturing.production_break_schedules schedule
               SET breaks = $1, updated_at = now(), updated_by_user_id = $2
               WHERE id = $3 RETURNING id, to_jsonb(schedule) AS snapshot`
            : `INSERT INTO manufacturing.production_break_schedules AS schedule (
                 breaks, updated_by_user_id, organization_id, production_floor_id
               ) VALUES ($1, $2, $3, $4)
               RETURNING id, to_jsonb(schedule) AS snapshot`,
          existing
            ? [JSON.stringify(breaks), input.actorUserId ?? null, existing.id]
            : [JSON.stringify(breaks), input.actorUserId ?? null, input.organizationId, floor.rows[0].id]
        )
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, before_state, after_state,
             source_system, source_table, source_id
           ) VALUES ($1, 'production_break_schedule.updated', 'manufacturing',
             'production_break_schedules', $2, $3, $4, $5, $6,
             'mrm-dashboard', 'production_break_schedule', $7)`,
          [input.organizationId, saved.rows[0]!.id, input.actorUserId ?? null,
            "Production break schedule changed", existing?.snapshot ?? null,
            saved.rows[0]!.snapshot, randomUUID()]
        )
        return { breaks, productionFloorCode: floorCode }
      })
    },

    async upsertRawMaterialReceipt(input: RawMaterialReceiptInput) {
      return (await upsertRawMaterialReceipts([input]))[0]!
    },

    upsertRawMaterialReceipts,

    async updateRawMaterialLocations(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: ProductionFloorCode
      rows: { jobCardNumber: string; receivedOn: string; location: string }[]
    }) {
      const rows = input.rows.filter(row => row.location.trim()).map((row, index) => ({
        request_index: index + 1,
        job_card: requiredText(row.jobCardNumber, "Job Card").toLowerCase(),
        received_on: row.receivedOn,
        location: row.location.trim(),
      }))
      if (!rows.length) throw new ShopFloorConflictError("No RM locations entered. Fill RM Location in the downloaded receipt CSV.")
      const locations = new Map<string, string>()
      for (const row of rows) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.received_on)) {
          throw new ShopFloorConflictError("Location update requires the original receipt date.")
        }
        const key = JSON.stringify([row.job_card, row.received_on])
        if (locations.has(key) && locations.get(key) !== row.location) {
          throw new ShopFloorConflictError(`Conflicting RM locations for Job Card "${row.job_card}" on ${row.received_on}. No locations saved.`)
        }
        locations.set(key, row.location)
      }
      return transaction(pool, async client => {
        const matched = await client.query<{
          id: string
          request_index: number
          location: string
          current_location: string | null
          before_state: Record<string, unknown>
        }>(
          `SELECT receipt.id, requested.request_index,
             requested.location, receipt.source_payload->>'rmLocation' AS current_location,
             to_jsonb(receipt) AS before_state
           FROM jsonb_to_recordset($2::jsonb) AS requested(
             request_index integer, job_card text, received_on date, location text
           )
           JOIN manufacturing.raw_material_receipts receipt
             ON receipt.organization_id = $1
             AND lower(receipt.job_card_number) = requested.job_card
             AND receipt.received_on = requested.received_on
             AND receipt.reversed_at IS NULL
             AND derived.dashboard_production_floor_code(receipt.source_payload) = $3
           ORDER BY receipt.id
           FOR UPDATE OF receipt`,
          [input.organizationId, JSON.stringify(rows), input.productionFloorCode]
        )
        const matchedIndexes = new Set(matched.rows.map(row => row.request_index))
        const missing = rows.findIndex((_row, index) => !matchedIndexes.has(index + 1))
        if (missing !== -1) {
          const row = rows[missing]!
          throw new ShopFloorConflictError(`No saved receipt matches Job Card "${row.job_card}" on ${row.received_on} in this Production Unit. Keep the original Job Card and date. No locations saved.`)
        }
        const changes = [...new Map(matched.rows
          .filter(row => (row.current_location ?? "") !== row.location)
          .map(row => [row.id, row])).values()]
        if (!changes.length) return { updated: 0 }
        const updated = await client.query<{ id: string; after_state: Record<string, unknown> }>(
          `UPDATE manufacturing.raw_material_receipts receipt
           SET source_payload = receipt.source_payload || jsonb_build_object('rmLocation', change.location),
             updated_at = now(), updated_by_user_id = $3, row_version = receipt.row_version + 1
           FROM jsonb_to_recordset($2::jsonb) AS change(id uuid, location text)
           WHERE receipt.organization_id = $1 AND receipt.id = change.id
           RETURNING receipt.id, to_jsonb(receipt) AS after_state`,
          [input.organizationId, JSON.stringify(changes.map(row => ({ id: row.id, location: row.location }))), input.actorUserId ?? null]
        )
        const beforeById = new Map(changes.map(row => [row.id, row.before_state]))
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table, target_id,
             actor_user_id, reason, before_state, after_state, source_system, source_table, source_id
           ) SELECT $1, 'raw_material_receipt.location_updated', 'manufacturing',
             'raw_material_receipts', change.id, $3, 'RM location CSV update',
              change.before_state, change.after_state, 'mrm-dashboard', 'rm_location', change.event_id
            FROM jsonb_to_recordset($2::jsonb) AS change(id uuid, event_id text, before_state jsonb, after_state jsonb)`,
          [input.organizationId, JSON.stringify(updated.rows.map(row => ({
            id: row.id, event_id: randomUUID(), before_state: beforeById.get(row.id), after_state: row.after_state,
          }))), input.actorUserId ?? null]
        )
        return { updated: updated.rows.length }
      })
    },

    async updateRawMaterialLocation(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: ProductionFloorCode
      sourceId: string
      location: string
    }) {
      const sourceId = requiredText(input.sourceId, "RM Inward entry")
      const location = requiredText(input.location, "RM Location")
      return transaction(pool, async client => {
        const found = await client.query<{
          id: string
          source_payload: Record<string, unknown>
          snapshot: Record<string, unknown>
        }>(
          `SELECT id, source_payload, to_jsonb(receipt) AS snapshot
           FROM manufacturing.raw_material_receipts receipt
           WHERE organization_id = $1 AND source_id = $2 AND reversed_at IS NULL
             AND (source_table = 'dataEntries'
               OR (source_system = 'mrm-dashboard' AND source_table = 'rm_inward'))
           FOR UPDATE`,
          [input.organizationId, sourceId]
        )
        if (found.rows.length !== 1) {
          throw new ShopFloorConflictError("RM Inward entry was not found or is ambiguous. Refresh records and try again.")
        }
        const receipt = found.rows[0]!
        if (productionFloorCodeForRecord({ sourcePayload: receipt.source_payload }) !== input.productionFloorCode) {
          throw new ProductionUnitAccessError("This RM Inward entry belongs to another Production Unit.")
        }
        if (receipt.source_payload.rmLocation === location) return { updated: 0 }
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(
          `UPDATE manufacturing.raw_material_receipts receipt
           SET source_payload = source_payload || jsonb_build_object('rmLocation', $2::text),
             updated_at = now(), updated_by_user_id = $3, row_version = row_version + 1
           WHERE id = $1 RETURNING to_jsonb(receipt) AS snapshot`,
          [receipt.id, location, input.actorUserId ?? null]
        )
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table, target_id,
             actor_user_id, reason, before_state, after_state, source_system, source_table, source_id
           ) VALUES ($1, 'raw_material_receipt.location_updated', 'manufacturing',
             'raw_material_receipts', $2, $3, 'Individual RM location update', $4, $5,
             'mrm-dashboard', 'rm_location', $6)`,
          [input.organizationId, receipt.id, input.actorUserId ?? null,
            receipt.snapshot, updated.rows[0]!.snapshot, randomUUID()]
        )
        return { updated: 1 }
      })
    },

    async reverseRawMaterialReceipt(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: ProductionFloorCode
      reason: string
      sourceId: string
    }) {
      return transaction(pool, async (client) => {
        const reason = requiredText(input.reason, "Deletion reason")
        const sourceId = requiredText(input.sourceId, "RM Inward entry")
        const found = await client.query<{
          id: string
          job_card_number: string
          reversed_at: Date | null
          source_payload: unknown
          snapshot: Record<string, unknown>
        }>(
          `SELECT id, job_card_number, reversed_at, source_payload,
             to_jsonb(receipt) AS snapshot
           FROM manufacturing.raw_material_receipts receipt
           WHERE organization_id = $1 AND source_id = $2
             AND source_payload IS NOT NULL
             AND (source_table = 'dataEntries'
               OR (source_system = 'mrm-dashboard' AND source_table = 'rm_inward'))
           FOR UPDATE`,
          [input.organizationId, sourceId]
        )
        if (found.rows.length !== 1) {
          throw new Error(found.rows.length
            ? "This RM Inward entry is ambiguous; contact an administrator."
            : "RM Inward entry was not found.")
        }
        const receipt = found.rows[0]!
        if (receipt.reversed_at) throw new Error("This RM Inward entry was already deleted.")
        if (productionFloorCodeForRecord({ sourcePayload: receipt.source_payload }) !== input.productionFloorCode) {
          throw new ProductionUnitAccessError("This RM Inward entry belongs to another Production Unit.")
        }
        const reversed = await client.query<{ snapshot: Record<string, unknown> }>(
          `UPDATE manufacturing.raw_material_receipts receipt
           SET reversed_at = now(), reversed_by_user_id = $1,
             reversal_reason = $2, updated_at = now(),
             updated_by_user_id = $1, row_version = row_version + 1
           WHERE id = $3
           RETURNING to_jsonb(receipt) AS snapshot`,
          [input.actorUserId ?? null, reason, receipt.id]
        )
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, before_state, after_state,
             source_system, source_table, source_id
           ) VALUES ($1, 'rm_inward.deleted', 'manufacturing',
             'raw_material_receipts', $2, $3, $4, $5, $6,
             'mrm-dashboard', 'rm_inward_reversals', $7)`,
          [input.organizationId, receipt.id, input.actorUserId ?? null,
            reason, receipt.snapshot, reversed.rows[0]!.snapshot, randomUUID()]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: receipt.id, jobCardNumber: receipt.job_card_number }
      })
    },

    async startProductionSession(input: {
      actorUserId?: string | null
      cycleTimeSeconds?: number
      jobCardNumber: string
      machineNumber: string
      measurementMethod: string
      operationSetupCode: string
      operatorCode: string
      organizationId: string
      pieceWeightGrams: number
      productionDate?: string
      productionFloorCode?: string
      shift?: string
      sourcePayload?: Record<string, unknown>
      startCount?: number
      startedAt: string
    }) {
      return transaction(pool, async (client) => {
        const floorCode = normalizeProductionFloorCode(
          input.productionFloorCode
        )
        const measurementMethod = productionMeasurementMethod(
          input.measurementMethod
        )
        if (measurementMethod === "counter" && !productionFloorUsesMachineCounter(floorCode)) {
          throw new Error("Machine-counter sessions are available only in CNC and Forging.")
        }
        const startedAt = requiredTimestamp(input.startedAt, "Session start")
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          floorCode
        )
        if (!workOrder.route_option_id) {
          throw new Error("Select a route before starting production.")
        }
        const setupId = await operationSetupForCode(
          client,
          workOrder.route_option_id,
          input.operationSetupCode
        )
        if (!setupId) throw new Error("Production setup is required.")
        // Serialize session creation with cycle revisions, including an absent master.
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
          ["manufacturing.cycle", setupId.toLowerCase()]
        )
        const machineId = await machineIdFor(
          client,
          input.organizationId,
          input.machineNumber,
          floorCode
        )
        if (!machineId) throw new Error("Production machine is required.")
        await assertToolingAvailable(client, { organizationId: input.organizationId,
          setupId, workOrderId: workOrder.work_order_id, machineId, floorCode })
        const operatorId = await requiredActiveEmployeeIdFor(
          client,
          input.organizationId,
          input.operatorCode,
          floorCode,
          input.actorUserId
        )
        const weightMaster = await client.query<{ setup_payload: Record<string, unknown> | null; cycle_payload: Record<string, unknown> | null }>(
          `SELECT setup.source_payload AS setup_payload, cycle.source_payload AS cycle_payload
           FROM manufacturing.operation_setups setup
           LEFT JOIN LATERAL (
             SELECT source_payload FROM manufacturing.operation_cycle_standards
             WHERE operation_setup_id = setup.id AND effective_to IS NULL
             ORDER BY created_at DESC, id DESC LIMIT 1
           ) cycle ON true WHERE setup.id = $1 FOR SHARE OF setup`, [setupId]
        )
        const weightRow = weightMaster.rows[0]
        const cycleWeightPayload = { ...weightRow?.cycle_payload, ...objectRecord(weightRow?.cycle_payload?.payload) }
        const routeWeightPayload = { ...weightRow?.setup_payload, ...objectRecord(weightRow?.setup_payload?.payload) }
        const operationWeight = Number(cycleWeightPayload.operationWeight)
        const stageWeight = Number(routeWeightPayload.stageWeight)
        const pieceWeightGrams = operationWeight > 0 ? operationWeight
          : routeWeightPayload.stageWeight != null && routeWeightPayload.stageWeight !== ""
            ? stageWeight : input.pieceWeightGrams
        if (!(pieceWeightGrams > 0) || !Number.isFinite(pieceWeightGrams)) {
          throw new Error("Piece weight from Cycle Time or Route Master is required.")
        }
        const shiftContext = productionShiftAt(floorCode, startedAt)
        if (!shiftContext) {
          throw new Error(
            "Session start is outside the configured production shift."
          )
        }

        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('production.session'), hashtext($1))",
          [machineId]
        )
        let ready = await client.query<{ stage: string }>(
          `
            SELECT stage
            FROM manufacturing.shop_floor_setup_state
            WHERE organization_id = $1 AND work_order_id = $2
              AND route_option_id = $3 AND operation_setup_id = $4
              AND machine_id = $5 AND active
            FOR UPDATE
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            workOrder.route_option_id,
            setupId,
            machineId,
          ]
        )
        if (!ready.rows[0]) {
          await restoreParallelShopFloorState(client, {
            actorUserId: input.actorUserId,
            machineId,
            operationSetupId: setupId,
            organizationId: input.organizationId,
            routeOptionId: workOrder.route_option_id,
            workOrderId: workOrder.work_order_id,
          })
          ready = await client.query<{ stage: string }>(
            `SELECT stage FROM manufacturing.shop_floor_setup_state
             WHERE organization_id = $1 AND work_order_id = $2
               AND route_option_id = $3 AND operation_setup_id = $4
               AND machine_id = $5 AND active FOR UPDATE`,
            [input.organizationId, workOrder.work_order_id,
              workOrder.route_option_id, setupId, machineId]
          )
        }
        if (ready.rows[0]?.stage !== "operator_started") {
          throw new Error(
            "The machinist must finish setup and start the machine before a production session can begin."
          )
        }
        await assertSetupMaterialWait(client, input.organizationId, workOrder.work_order_id, setupId, machineId)
        await assertEarlyDownstreamWip(client, {
          workOrderId: workOrder.work_order_id,
          operationSetupId: setupId,
          machineId,
        })
        const open = await client.query<{ id: string }>(
          `
            SELECT id FROM manufacturing.production_sessions
            WHERE machine_id = $1 AND status = 'open' AND reversed_at IS NULL
            FOR UPDATE
          `,
          [machineId]
        )
        if (open.rows[0]) {
          throw new Error("This machine already has an open production session.")
        }
        await assertProductionSessionDoesNotOverlap(client, { machineId, startedAt })
        const openBreakdown = await client.query<{ id: string }>(
          `
            SELECT task.id
            FROM maintenance.tasks task
            JOIN maintenance.machine_schedules schedule
              ON schedule.id = task.machine_schedule_id
             AND schedule.organization_id = task.organization_id
            WHERE task.organization_id = $1
              AND schedule.machine_id = $2
              AND lower(task.task_type) = 'breakdown'
              AND task.status = 'In Progress'
            LIMIT 1
          `,
          [input.organizationId, machineId]
        )
        if (openBreakdown.rows[0]) {
          throw new Error(
            "Complete the open machine breakdown before starting production."
          )
        }

        const dailySequence = await nextSessionSequence(client, machineId, shiftContext.productionDate)
        const snapshot = await client.query<{
          job_card_number: string
          machine_number: string
          operator_code: string
          operator_name: string
          option_number: string
          part_code: string
          setup_number: string
        }>(
          `
            SELECT work_order.job_card_number,
              machine.machine_number,
              employee.employee_code AS operator_code,
              employee.name AS operator_name,
              route.route_code AS option_number,
              item.uid AS part_code,
              setup.setup_number::text AS setup_number
            FROM manufacturing.work_orders work_order
            JOIN catalog.items item ON item.id = work_order.item_id
            JOIN manufacturing.route_options route ON route.id = $2
            JOIN manufacturing.operation_setups setup ON setup.id = $3
            JOIN catalog.machines machine ON machine.id = $4
            JOIN workforce.employees employee ON employee.id = $5
            WHERE work_order.id = $1
          `,
          [
            workOrder.work_order_id,
            workOrder.route_option_id,
            setupId,
            machineId,
            operatorId,
          ]
        )
        const sessionSnapshot = snapshot.rows[0]!
        const sessionReference = formatProductionSessionReference({
          dailySequence,
          machineNumber: sessionSnapshot.machine_number,
          productionDate: shiftContext.productionDate,
        })
        const cycleStandard = await client.query<{
          cycle_time_seconds: string
          source_payload: Record<string, unknown> | null
        }>(
          `SELECT cycle_time_seconds, source_payload FROM manufacturing.operation_cycle_standards
           WHERE operation_setup_id = $1 AND effective_to IS NULL
           ORDER BY created_at DESC, id DESC LIMIT 1`,
          [setupId]
        )
        const cycleSource = cycleStandard.rows[0]?.source_payload
        const cyclePayload = { ...cycleSource, ...objectRecord(cycleSource?.payload) }
        const weightBatch = cyclePayload.cycleBasis === "weight_batch"
        const requestedCycleTime = weightBatch
          ? weightBatchCycleTimeSeconds({
              batchWeightKg: cyclePayload.batchWeightKg,
              batchTimeMinutes: cyclePayload.batchTimeMinutes,
              pieceWeightGrams,
            })
          : Number(cycleStandard.rows[0]?.cycle_time_seconds
              ?? input.cycleTimeSeconds ?? input.sourcePayload?.cycleTime ?? 0)
        const cycleTimeSeconds = Number.isFinite(requestedCycleTime)
          ? Math.max(requestedCycleTime, 0)
          : 0
        const breakSchedule = await readProductionBreaks(
          client, input.organizationId, floorCode
        )

        const previous = await client.query<{
          end_count: string | null
          id: string
          measurement_method: ProductionMeasurementMethod
          operation_setup_id: string
          route_option_id: string
          work_order_id: string
        }>(
          `
            SELECT id, work_order_id, route_option_id, operation_setup_id,
              measurement_method, end_count
            FROM manufacturing.production_sessions
            WHERE machine_id = $1 AND status = 'closed'
              AND reversed_at IS NULL AND ended_at <= $2
            ORDER BY ended_at DESC, created_at DESC
            LIMIT 1
            FOR UPDATE
          `,
          [machineId, startedAt.toISOString()]
        )
        const prior = previous.rows[0]
        const canCarry = measurementMethod === "counter"
          && prior?.measurement_method === "counter"
          && prior.work_order_id === workOrder.work_order_id
          && prior.route_option_id === workOrder.route_option_id
          && prior.operation_setup_id === setupId
          && prior.end_count !== null
        const carriedFromSessionId = canCarry ? prior.id : null
        const startCount = measurementMethod === "counter"
          ? canCarry
            ? Number(prior.end_count)
            : nonNegativeWholeNumber(input.startCount, "Start count")
          : null
        const sourcePayload = {
          ...input.sourcePayload,
          breakSchedule,
          carriedFromSessionId,
          cycleTime: cycleTimeSeconds,
          cycleBasis: weightBatch ? "weight_batch" : "piece",
          ...(weightBatch ? {
            batchWeightKg: Number(cyclePayload.batchWeightKg),
            batchTimeMinutes: Number(cyclePayload.batchTimeMinutes),
          } : {}),
          dailySequence,
          jobCard: sessionSnapshot.job_card_number,
          jcNo: sessionSnapshot.job_card_number,
          partCode: sessionSnapshot.part_code,
          optionNumber: sessionSnapshot.option_number,
          setupNo: sessionSnapshot.setup_number,
          machine: sessionSnapshot.machine_number,
          productionFloorCode: floorCode,
          measurementMethod,
          operatorId: input.operatorCode,
          outputQty: 0,
          actualQty: 0,
          prodDate: shiftContext.productionDate,
          rejectQty: 0,
          sessionReference,
          shift: shiftContext.shift,
          startCount,
          startTime: startedAt.toISOString(),
        }
        const created = await client.query<{
          carried_from_session_id: string | null
          id: string
          start_count: string | null
        }>(
          `
            INSERT INTO manufacturing.production_sessions (
              organization_id, work_order_id, route_option_id,
              operation_setup_id, machine_id, operator_employee_id,
              production_date, shift, measurement_method, started_at,
              start_count, carried_from_session_id, piece_weight_grams,
              started_by_user_id, source_payload, session_reference,
              daily_sequence, machine_number_snapshot,
              job_card_number_snapshot, part_code_snapshot,
              option_number_snapshot, setup_number_snapshot,
              operator_code_snapshot, operator_name_snapshot,
              cycle_time_seconds, started_by_role
            )
            VALUES ($1, $2, $3, $4, $5, $6,
              $7::date, $8, $9, $10, $11, $12, $13, $14, $15,
              $16, $17, $18, $19, $20, $21, $22, $23, $24,
              $25, 'authorized_staff')
            RETURNING id, start_count, carried_from_session_id,
              session_reference
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            workOrder.route_option_id,
            setupId,
            machineId,
            operatorId,
            shiftContext.productionDate,
            shiftContext.shift,
            measurementMethod,
            startedAt.toISOString(),
            startCount,
            carriedFromSessionId,
            pieceWeightGrams,
            input.actorUserId ?? null,
            sourcePayload,
            sessionReference,
            dailySequence,
            sessionSnapshot.machine_number,
            sessionSnapshot.job_card_number,
            sessionSnapshot.part_code,
            sessionSnapshot.option_number,
            sessionSnapshot.setup_number,
            sessionSnapshot.operator_code,
            sessionSnapshot.operator_name,
            cycleTimeSeconds,
          ]
        )
        const productionEntry = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.production_entries (
              organization_id, work_order_id, route_option_id,
              operation_setup_id, machine_id, operator_employee_id,
              production_date, shift, quantity_good, quantity_rejected,
              started_at, recorded_by_user_id, source_system, source_table,
              source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6,
              $7::date,
              $9, 0, 0, $8, $10, 'mrm-dashboard',
              'production_session', $11, $12)
            RETURNING id
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            workOrder.route_option_id,
            setupId,
            machineId,
            operatorId,
            shiftContext.productionDate,
            startedAt.toISOString(),
            shiftContext.shift,
            input.actorUserId ?? null,
            created.rows[0]!.id,
            sourcePayload,
          ]
        )
        await client.query(
          `
            UPDATE manufacturing.production_sessions
            SET production_entry_id = $1
            WHERE id = $2
          `,
          [productionEntry.rows[0]!.id, created.rows[0]!.id]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return {
          carriedFromSessionId: created.rows[0]!.carried_from_session_id,
          dailySequence,
          id: created.rows[0]!.id,
          productionDate: shiftContext.productionDate,
          sessionReference,
          shift: shiftContext.shift,
          startCount: created.rows[0]!.start_count === null
            ? null
            : Number(created.rows[0]!.start_count),
        }
      })
    },

    async recordProductionSessionDowntime(input: {
      actorUserId?: string | null
      correctionReason?: string
      endedAt: string
      enteredRole: string
      organizationId: string
      reasonCode: string
      reasonName: string
      sessionId: string
      settingFix?: MachineSettingFixInput
      startedAt: string
    }) {
      return transaction(pool, async (client) => {
        const enteredRole = productionEntryRole(input.enteredRole)
        const settingFix = machineSettingFix(input.reasonCode, input.reasonName, input.settingFix)
        const startedAt = requiredDowntimeTimestamp(input.startedAt, "Downtime start")
        const endedAt = requiredDowntimeTimestamp(input.endedAt, "Downtime end")
        const durationMinutes = Math.round(
          (endedAt.getTime() - startedAt.getTime()) / 60_000
        )
        if (durationMinutes <= 0) {
          throw new Error("Downtime end must be after downtime start.")
        }
        const session = await client.query<{
          cycle_time_seconds: string
          ended_at: Date | null
          production_entry_id: string
          snapshot: Record<string, unknown>
          source_payload: Record<string, unknown>
          started_at: Date
          status: "open" | "closed"
        }>(
          `
            SELECT session.started_at, session.ended_at,
              session.production_entry_id, session.cycle_time_seconds,
              session.source_payload, session.status,
              to_jsonb(session) AS snapshot
            FROM manufacturing.production_sessions session
            WHERE session.id = $1 AND session.organization_id = $2
              AND session.reversed_at IS NULL
            FOR UPDATE OF session
          `,
          [input.sessionId, input.organizationId]
        )
        const current = session.rows[0]
        if (!current) throw new Error("Production session was not found.")
        const correctionReason = current.status === "closed"
          ? requiredText(input.correctionReason ?? "", "Correction reason")
          : undefined
        if (
          startedAt < current.started_at ||
          (current.ended_at && endedAt > current.ended_at)
        ) {
          throw new Error("Downtime must remain inside the production session.")
        }
        const overlap = await client.query<{ id: string }>(
          `
            SELECT id
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
              AND started_at < $2
              AND COALESCE(ended_at, 'infinity'::timestamptz) > $3
            LIMIT 1
          `,
          [input.sessionId, endedAt.toISOString(), startedAt.toISOString()]
        )
        if (overlap.rows[0]) {
          throw new Error("Downtime entries cannot overlap.")
        }
        const sourcePayload = {
          ...input,
          settingFix: undefined,
          ...settingFix,
          correctionReason,
          durationMinutes,
          enteredRole,
        }
        const created = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.production_session_downtime_events (
              organization_id, production_session_id, reason_code,
              reason_name, started_at, ended_at, duration_minutes,
              end_outcome, entered_role, entered_by_user_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'resolved', $8, $9, $10)
            RETURNING id
          `,
          [
            input.organizationId,
            input.sessionId,
            requiredText(input.reasonCode, "Downtime code"),
            requiredText(input.reasonName, "Downtime reason"),
            startedAt.toISOString(),
            endedAt.toISOString(),
            durationMinutes,
            enteredRole,
            input.actorUserId ?? null,
            sourcePayload,
          ]
        )
        const totalDowntime = await client.query<{ minutes: string }>(
          `
            SELECT COALESCE(sum(duration_minutes), 0)::text AS minutes
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
          `,
          [input.sessionId]
        )
        const timing = current.ended_at
          ? productionSessionTiming({
              breaks: savedBreaks(current.source_payload) ?? [],
              cycleTimeSeconds: Number(current.cycle_time_seconds),
              downtime: await readSessionDowntime(client, input.sessionId),
              downtimeMinutes: Number(totalDowntime.rows[0]!.minutes),
              endedAt: current.ended_at,
              startedAt: current.started_at,
            })
          : null
        const downtimePayload = {
          correctionReason,
          downtimeCode: input.reasonCode,
          downtimeMinutes: timing?.downtimeMinutes ?? Number(totalDowntime.rows[0]!.minutes),
          downtimeReason: input.reasonName,
          ...(timing ? {
            additionalBreakMinutes: timing.additionalBreakMinutes,
            breakMinutes: timing.breakMinutes,
            runtimeMinutes: timing.runtimeMinutes,
            targetQty: timing.targetPieces,
          } : {}),
        }
        const updatedSession = await client.query<{
          snapshot: Record<string, unknown>
        }>(
          `
            UPDATE manufacturing.production_sessions
            SET source_payload = source_payload || $1::jsonb,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $2
            RETURNING to_jsonb(production_sessions) AS snapshot
          `,
          [downtimePayload, input.sessionId]
        )
        await client.query(
          `
            UPDATE manufacturing.production_entries
            SET source_payload = source_payload || $1::jsonb
            WHERE id = $2
          `,
          [downtimePayload, current.production_entry_id]
        )
        if (correctionReason) {
          await client.query(
            `
              INSERT INTO audit.events (
                organization_id, event_type, target_schema, target_table,
                target_id, actor_user_id, reason, before_state, after_state,
                metadata, source_system, source_table, source_id
              )
              VALUES ($1, 'production.session.downtime_added', 'manufacturing',
                'production_sessions', $2, $3, $4, $5, $6,
                jsonb_build_object('correctionType', 'downtime',
                  'enteredRole', $7::text, 'downtimeEventId', $8::uuid),
                'mrm-dashboard', 'production_session_correction', $9)
            `,
            [
              input.organizationId,
              input.sessionId,
              input.actorUserId ?? null,
              correctionReason,
              current.snapshot,
              updatedSession.rows[0]!.snapshot,
              enteredRole,
              created.rows[0]!.id,
              randomUUID(),
            ]
          )
        }
        await queueDashboardRefresh(client, input.organizationId)
        return { durationMinutes, id: created.rows[0]!.id }
      })
    },

    async startProductionSessionDowntime(input: {
      actorUserId?: string | null
      accident?: {
        description: string
        remarks?: string
        lostUnitIds: string[]
        consumables: Array<{ itemTypeId: string; quantity: number }>
      }
      enteredRole: string
      organizationId: string
      reasonCode: string
      reasonName: string
      sessionId: string
      startedAt: string
    }) {
      return transaction(pool, async (client) => {
        const enteredRole = productionEntryRole(input.enteredRole)
        const startedAt = requiredDowntimeTimestamp(input.startedAt, "Downtime start")
        const session = await client.query<{ session_reference: string; started_at: Date; status: string }>(
          `
            SELECT session_reference, started_at, status
            FROM manufacturing.production_sessions
            WHERE id = $1 AND organization_id = $2 AND reversed_at IS NULL
            FOR UPDATE
          `,
          [input.sessionId, input.organizationId]
        )
        const current = session.rows[0]
        if (!current) throw new Error("Production session was not found.")
        if (current.status !== "open") {
          throw new Error("Downtime can start only on a running session.")
        }
        if (startedAt < current.started_at) {
          throw new Error("Downtime must remain inside the production session.")
        }
        const accident = input.accident
        const description = accident
          ? requiredText(accident.description, "What happened")
          : ""
        const lostUnitIds = accident?.lostUnitIds.map((id) => requiredText(id, "Unit ID")) ?? []
        const consumables = accident?.consumables ?? []
        if (lostUnitIds.length > 50 || consumables.length > 50 ||
          new Set(lostUnitIds.map((id) => id.toLowerCase())).size !== lostUnitIds.length ||
          new Set(consumables.map((item) => item.itemTypeId)).size !== consumables.length ||
          consumables.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
          throw new Error("Select distinct lost Unit IDs and valid consumable quantities.")
        }
        const consumed = consumables.length
          ? await client.query<{ assetName: string; id: string; typeCode: string; unit: string }>(
              `SELECT id, type_code AS "typeCode", asset_name AS "assetName", unit
               FROM store.item_types
               WHERE organization_id = $1 AND id = ANY($2::uuid[])
                 AND tracking_mode = 'CONSUMABLE' AND active`,
              [input.organizationId, consumables.map((item) => item.itemTypeId)]
            )
          : null
        if (consumed && consumed.rows.length !== consumables.length) {
          throw new Error("An active Consumable Asset Code was not found.")
        }
        const lostUnits = []
        for (const assetCode of lostUnitIds) {
          lostUnits.push(await recordAssetLossInTransaction(client, {
            actorUserId: input.actorUserId,
            allowOccupiedToolingLoss: true,
            assetCode,
            organizationId: input.organizationId,
            remark: `Production accident ${current.session_reference}: ${description}`,
          }))
        }
        const accidentReport = accident ? {
          description,
          remarks: accident.remarks?.trim() || null,
          lostUnits,
          consumables: consumables.map((item) => {
            const type = consumed!.rows.find((row) => row.id === item.itemTypeId)!
            return { typeCode: type.typeCode, assetName: type.assetName,
              unit: type.unit, quantity: item.quantity }
          }),
        } : null
        const created = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.production_session_downtime_events (
              organization_id, production_session_id, reason_code,
              reason_name, started_at, entered_role,
              entered_by_user_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING id
          `,
          [
            input.organizationId,
            input.sessionId,
            requiredText(input.reasonCode, "Downtime code"),
            requiredText(input.reasonName, "Downtime reason"),
            startedAt.toISOString(),
            enteredRole,
            input.actorUserId ?? null,
            { ...input, enteredRole, startedAt: startedAt.toISOString(),
              ...(accidentReport ? { accident: accidentReport } : {}) },
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: created.rows[0]!.id, startedAt: startedAt.toISOString() }
      })
    },

    async startBulkProductionSessionDowntime(input: {
      actorUserId?: string | null
      enteredRole: string
      expectedSessionIds: string[]
      organizationId: string
      productionFloorCode: ProductionFloorCode
      reasonCode: string
      reasonName: string
      startedAt: string
    }) {
      const now = new Date()
      const shift = productionShiftAt(input.productionFloorCode, now)
      const startedAt = requiredTimestamp(input.startedAt, "Breakdown start")
      const enteredRole = productionEntryRole(input.enteredRole)
      const reasonCode = requiredText(input.reasonCode, "Downtime code")
      const reasonName = requiredText(input.reasonName, "Downtime reason")
      if (startedAt > now) throw new Error("Breakdown cannot start in the future.")
      if (!shift) throw new Error("No running sessions in the current production shift.")

      return transaction(pool, async (client) => {
        // Lock sessions before checking downtime, just like the single-session action.
        const sessions = await client.query<{ id: string; started_at: Date }>(
          `SELECT session.id, session.started_at
           FROM manufacturing.production_sessions session
           JOIN catalog.machines machine ON machine.id = session.machine_id
           JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
           WHERE session.organization_id = $1 AND floor.code = $2
             AND session.production_date = $3::date AND session.shift = $4
             AND session.status = 'open' AND session.reversed_at IS NULL
             AND session.started_at <= $5
           ORDER BY session.id FOR UPDATE OF session`,
          [input.organizationId, input.productionFloorCode, shift.productionDate, shift.shift, now]
        )
        const openDowntime = await client.query<{ production_session_id: string }>(
          `SELECT production_session_id FROM manufacturing.production_session_downtime_events
           WHERE production_session_id = ANY($1::uuid[])
             AND ended_at IS NULL AND reversed_at IS NULL`,
          [sessions.rows.map((session) => session.id)]
        )
        const unavailable = new Set(openDowntime.rows.map((event) => event.production_session_id))
        const targets = sessions.rows.filter((session) => !unavailable.has(session.id))
        const expected = new Set(input.expectedSessionIds)
        if (!targets.length || targets.length !== expected.size || targets.some((session) => !expected.has(session.id))) {
          throw new ShopFloorConflictError("Running sessions changed or none are available. Refresh the bulk breakdown preview before saving.")
        }
        if (targets.some((session) => startedAt < session.started_at)) {
          throw new Error("Breakdown start must be on or after every affected session's start.")
        }
        const overlap = await client.query(
          `SELECT id FROM manufacturing.production_session_downtime_events
           WHERE production_session_id = ANY($1::uuid[]) AND reversed_at IS NULL
             AND COALESCE(ended_at, 'infinity'::timestamptz) > $2 LIMIT 1`,
          [targets.map((session) => session.id), startedAt]
        )
        if (overlap.rows.length) throw new Error("Breakdown start overlaps existing downtime. Choose a later start time.")
        const batchId = randomUUID()
        const created = await client.query<{ id: string }>(
          `INSERT INTO manufacturing.production_session_downtime_events (
             organization_id, production_session_id, reason_code, reason_name,
             started_at, entered_role, entered_by_user_id, source_payload
           ) SELECT $1, session_id, $3, $4, $5, $6, $7, $8
             FROM unnest($2::uuid[]) AS session_id
           RETURNING id`,
          [input.organizationId, targets.map((session) => session.id), reasonCode, reasonName,
            startedAt.toISOString(), enteredRole, input.actorUserId ?? null,
            { bulkBreakdownId: batchId, productionFloorCode: input.productionFloorCode,
              reasonCode, reasonName, enteredRole, startedAt: startedAt.toISOString() }]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { batchId, rowsUpdated: created.rows.length }
      })
    },

    async endProductionSessionDowntime(input: {
      actorUserId?: string | null
      endOutcome: string
      endedAt: string
      organizationId: string
      sessionId: string
      settingFix?: MachineSettingFixInput
    }) {
      return transaction(pool, async (client) => {
        const endOutcome = productionDowntimeEndOutcome(input.endOutcome)
        const endedAt = requiredDowntimeTimestamp(input.endedAt, "Downtime end")
        const event = await client.query<{
          floor_code: ProductionFloorCode
          has_accident_loss: boolean
          id: string
          machine_id: string
          operation_setup_id: string
          reason_code: string
          reason_name: string
          started_at: Date
          work_order_id: string
        }>(
          `
            SELECT event.id, event.started_at, event.reason_code, event.reason_name,
              session.work_order_id, session.operation_setup_id, session.machine_id,
              floor.code AS floor_code,
              jsonb_array_length(COALESCE(event.source_payload->'accident'->'lostUnits', '[]'::jsonb)) > 0
                AS has_accident_loss
            FROM manufacturing.production_session_downtime_events event
            JOIN manufacturing.production_sessions session
              ON session.id = event.production_session_id
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
            WHERE event.production_session_id = $1
              AND session.organization_id = $2
              AND event.ended_at IS NULL
              AND event.reversed_at IS NULL
              AND session.reversed_at IS NULL
            FOR UPDATE OF event
          `,
          [input.sessionId, input.organizationId]
        )
        const current = event.rows[0]
        if (!current) throw new Error("No open downtime was found.")
        if (endedAt <= current.started_at) {
          throw new Error("Downtime end must be after downtime start.")
        }
        const settingFix = endOutcome === "resolved"
          ? machineSettingFix(current.reason_code, current.reason_name, input.settingFix)
          : {}
        if (endOutcome === "resolved" && current.has_accident_loss) {
          await assertToolingAvailable(client, {
            organizationId: input.organizationId,
            setupId: current.operation_setup_id,
            workOrderId: current.work_order_id,
            machineId: current.machine_id,
            floorCode: current.floor_code,
          })
        }
        const durationMinutes = Math.max(
          Math.ceil((endedAt.getTime() - current.started_at.getTime()) / 60_000),
          1
        )
        await client.query(
          `
            UPDATE manufacturing.production_session_downtime_events
            SET ended_at = $1, duration_minutes = $2,
              end_outcome = $3, ended_by_user_id = $4, updated_at = now(),
              source_payload = source_payload || $5::jsonb
            WHERE id = $6
          `,
          [
            endedAt.toISOString(),
            durationMinutes,
            endOutcome,
            input.actorUserId ?? null,
            { endOutcome, endedAt: endedAt.toISOString(), ...settingFix },
            current.id,
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { durationMinutes, endOutcome, id: current.id }
      })
    },

    async resolveCarriedProductionSessionDowntime(input: {
      actorUserId?: string | null
      eventId: string
      organizationId: string
      resolvedAt: string
      settingFix?: MachineSettingFixInput
    }) {
      return transaction(pool, async (client) => {
        const resolvedAt = requiredDowntimeTimestamp(input.resolvedAt, "Resolution time")
        const event = await client.query<{
          carry_forward_resolved_at: Date | null
          ended_at: Date
          id: string
          reason_code: string
          reason_name: string
        }>(
          `
            SELECT event.id, event.ended_at, event.carry_forward_resolved_at,
              event.reason_code, event.reason_name
            FROM manufacturing.production_session_downtime_events event
            JOIN manufacturing.production_sessions session
              ON session.id = event.production_session_id
            WHERE event.id = $1 AND session.organization_id = $2
              AND event.end_outcome = 'shift_end_unresolved'
              AND event.reversed_at IS NULL AND session.reversed_at IS NULL
            FOR UPDATE OF event
          `,
          [input.eventId, input.organizationId]
        )
        const current = event.rows[0]
        if (!current) throw new Error("Carried downtime was not found.")
        if (current.carry_forward_resolved_at) {
          throw new Error("Carried downtime is already resolved.")
        }
        if (resolvedAt < current.ended_at) {
          throw new Error("Resolution time cannot be before the shift-end closure.")
        }
        const settingFix = machineSettingFix(current.reason_code, current.reason_name, input.settingFix)
        await client.query(
          `
            UPDATE manufacturing.production_session_downtime_events
            SET carry_forward_resolved_at = $1,
              carry_forward_resolved_by_user_id = $2,
              updated_at = now(),
              source_payload = source_payload || $3::jsonb
            WHERE id = $4
          `,
          [
            resolvedAt.toISOString(),
            input.actorUserId ?? null,
            { carryForwardResolvedAt: resolvedAt.toISOString(), ...settingFix },
            current.id,
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: current.id, resolvedAt: resolvedAt.toISOString() }
      })
    },

    async recordProductionSessionRejection(input: {
      actorUserId?: string | null
      correctionReason?: string
      enteredRole: string
      organizationId: string
      quantity: number
      reasonCode: string
      reasonName: string
      remarkCode: string
      remarkName: string
      sessionId: string
      typeCode: string
      typeName: string
    }) {
      return transaction(pool, async (client) => {
        const enteredRole = productionEntryRole(input.enteredRole)
        if (enteredRole !== "quality") {
          throw new Error("Only Quality can record rejection entries.")
        }
        const quantity = positiveWholeNumber(input.quantity, "Rejected pieces")
        const session = await client.query<{
          output_pending: boolean
          production_entry_id: string | null
          snapshot: Record<string, unknown>
          status: "open" | "closed"
          total_pieces: string
        }>(
          `
            SELECT session.status, session.total_pieces,
              session.production_entry_id,
              session.status = 'closed'
                AND session.measurement_method = 'weight'
                AND session.gross_weight_kg IS NULL AS output_pending,
              to_jsonb(session) AS snapshot
            FROM manufacturing.production_sessions session
            WHERE session.id = $1 AND session.organization_id = $2
              AND session.reversed_at IS NULL
            FOR UPDATE OF session
          `,
          [input.sessionId, input.organizationId]
        )
        const current = session.rows[0]
        if (!current) throw new Error("Production session was not found.")
        const correctionReason = current.status === "closed"
          ? requiredText(input.correctionReason ?? "", "Correction reason")
          : undefined
        const existing = await client.query<{ quantity: string }>(
          `
            SELECT COALESCE(sum(quantity), 0)::text AS quantity
            FROM manufacturing.production_session_rejection_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
          `,
          [input.sessionId]
        )
        const rejectedPieces = Number(existing.rows[0]!.quantity) + quantity
        const totalPieces = Number(current.total_pieces)
        if (
          current.status === "closed" &&
          !current.output_pending &&
          rejectedPieces > totalPieces
        ) {
          throw new Error("Rejected pieces cannot exceed total produced pieces.")
        }
        const sourcePayload = {
          ...input,
          correctionReason,
          enteredRole,
          quantity,
        }
        const created = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.production_session_rejection_events (
              organization_id, production_session_id, quantity,
              type_code, type_name, reason_code, reason_name,
              remark_code, remark_name, entered_role,
              entered_by_user_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            RETURNING id
          `,
          [
            input.organizationId,
            input.sessionId,
            quantity,
            requiredText(input.typeCode, "Rejection type code"),
            requiredText(input.typeName, "Rejection type"),
            requiredText(input.reasonCode, "Rejection reason code"),
            requiredText(input.reasonName, "Rejection reason"),
            requiredText(input.remarkCode, "Rejection remark code"),
            requiredText(input.remarkName, "Rejection remark"),
            enteredRole,
            input.actorUserId ?? null,
            sourcePayload,
          ]
        )
        const updatedSession = await client.query<{
          snapshot: Record<string, unknown>
        }>(
          `
            UPDATE manufacturing.production_sessions
            SET quantity_rejected = $1,
              quantity_good = CASE
                WHEN status = 'closed' AND NOT $2::boolean
                  THEN total_pieces - $1
                WHEN status = 'closed' THEN 0
                ELSE quantity_good
              END,
              source_payload = source_payload || $3::jsonb,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $4
            RETURNING to_jsonb(production_sessions) AS snapshot
          `,
          [
            rejectedPieces,
            current.output_pending,
            {
              correctionReason,
              rejectQty: rejectedPieces,
              rejectionReason: input.reasonName,
              rejectionReasonCode: input.reasonCode,
              rejectionRemark: input.remarkName,
              rejectionRemarkCode: input.remarkCode,
              rejectionType: input.typeName,
              rejectionTypeCode: input.typeCode,
            },
            input.sessionId,
          ]
        )
        if (current.production_entry_id) {
          await client.query(
            `
              UPDATE manufacturing.production_entries
              SET quantity_rejected = $1, quantity_good = $2,
                source_payload = source_payload || $3::jsonb
              WHERE id = $4
            `,
            [
              rejectedPieces,
              current.status === "closed" && !current.output_pending
                ? totalPieces - rejectedPieces
                : 0,
              {
                correctionReason,
                outputQty: current.status === "closed"
                  ? current.output_pending
                    ? 0
                    : totalPieces - rejectedPieces
                  : 0,
                rejectQty: rejectedPieces,
                rejectionReason: input.reasonName,
                rejectionReasonCode: input.reasonCode,
                rejectionRemark: input.remarkName,
                rejectionRemarkCode: input.remarkCode,
                rejectionType: input.typeName,
                rejectionTypeCode: input.typeCode,
              },
              current.production_entry_id,
            ]
          )
        }
        if (correctionReason) {
          await client.query(
            `
              INSERT INTO audit.events (
                organization_id, event_type, target_schema, target_table,
                target_id, actor_user_id, reason, before_state, after_state,
                metadata, source_system, source_table, source_id
              )
              VALUES ($1, 'production.session.rejection_added', 'manufacturing',
                'production_sessions', $2, $3, $4, $5, $6,
                jsonb_build_object('correctionType', 'rejection',
                  'enteredRole', $7::text, 'rejectionEventId', $8::uuid),
                'mrm-dashboard', 'production_session_correction', $9)
            `,
            [
              input.organizationId,
              input.sessionId,
              input.actorUserId ?? null,
              correctionReason,
              current.snapshot,
              updatedSession.rows[0]!.snapshot,
              enteredRole,
              created.rows[0]!.id,
              randomUUID(),
            ]
          )
        }
        await queueDashboardRefresh(client, input.organizationId)
        return { id: created.rows[0]!.id, rejectedPieces }
      })
    },

    async closeProductionSession(input: {
      actorUserId?: string | null
      crateCount?: number
      crateWeightKg?: number
      endCount?: number
      endedAt: string
      endReason: string
      enteredRole?: string
      grossWeightKg?: number
      organizationId: string
      productionFloorCode?: string
      sessionId: string
      weighings?: ProductionWeighing[]
    }) {
      const weighed = input.weighings?.length ? productionWeighingTotals(input.weighings) : null
      if (weighed) {
        input = {
          ...input,
          crateCount: weighed.crateCount,
          crateWeightKg: weighed.crateWeightKg,
          grossWeightKg: weighed.grossWeightKg,
        }
      }
      return transaction(pool, async (client) => {
        const endedAt = requiredTimestamp(input.endedAt, "Session end")
        if (endedAt > new Date()) throw new Error("Session end cannot be in the future.")
        const endReason = productionSessionEndReason(input.endReason)
        const closedByRole = input.enteredRole
          ? productionEntryRole(input.enteredRole)
          : "shop_floor"
        if (closedByRole === "machinist") {
          throw new Error("Machinist cannot close a production session.")
        }
        await lockProductionSessionMachine(client, input)
        const session = await client.query<{
          has_open_downtime: boolean
          cycle_time_seconds: string
          machine_id: string
          measurement_method: ProductionMeasurementMethod
          operation_setup_id: string
          operator_employee_id: string
          piece_weight_grams: string
          production_entry_id: string
          production_floor_code: ProductionFloorCode
          production_date: Date
          route_option_id: string
          shift: string
          source_payload: Record<string, unknown>
          start_count: string | null
          started_at: Date
          status: "open" | "closed"
          work_order_id: string
        }>(
          `
            SELECT session.work_order_id, session.route_option_id,
              session.operation_setup_id,
              machine_id, operator_employee_id, production_date, shift,
              measurement_method, started_at, start_count,
              cycle_time_seconds,
              piece_weight_grams, production_entry_id, session.source_payload,
              session.status, floor.code AS production_floor_code,
              EXISTS (
                SELECT 1
                FROM manufacturing.production_session_downtime_events downtime
                WHERE downtime.production_session_id = session.id
                  AND downtime.ended_at IS NULL
                  AND downtime.reversed_at IS NULL
              ) AS has_open_downtime
            FROM manufacturing.production_sessions session
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor
              ON floor.id = machine.production_floor_id
            WHERE session.id = $1 AND session.organization_id = $2
              AND session.reversed_at IS NULL
            FOR UPDATE OF session
          `,
          [input.sessionId, input.organizationId]
        )
        const current = session.rows[0]
        if (!current) throw new Error("Production session was not found.")
        if (input.productionFloorCode !== undefined &&
          normalizeProductionFloorCode(input.productionFloorCode) !== current.production_floor_code) {
          throw new ProductionUnitAccessError("This production session belongs to another Production Unit.")
        }
        if (current.status !== "open") {
          throw new Error("Production session is already closed.")
        }
        if (endedAt < current.started_at) {
          throw new Error("Session end cannot be before session start.")
        }
        await assertProductionSessionDoesNotOverlap(client, {
          machineId: current.machine_id, startedAt: current.started_at, endedAt, sessionId: input.sessionId,
        })
        if (current.has_open_downtime && endReason === "shift_end") {
          const breakdownDowntime = await client.query<{
            id: string
            started_at: Date
          }>(
            `
              SELECT downtime.id, downtime.started_at
              FROM manufacturing.production_session_downtime_events downtime
              JOIN maintenance.tasks task
                ON task.organization_id = downtime.organization_id
               AND task.task_key = downtime.source_payload->>'maintenanceTaskKey'
               AND lower(task.task_type) = 'breakdown'
               AND task.status = 'In Progress'
              WHERE downtime.production_session_id = $1
                AND downtime.ended_at IS NULL
                AND downtime.reversed_at IS NULL
              LIMIT 1
              FOR UPDATE OF downtime
            `,
            [input.sessionId]
          )
          const linked = breakdownDowntime.rows[0]
          if (linked) {
            if (endedAt <= linked.started_at) {
              throw new Error("Session end must be after breakdown downtime start.")
            }
            const durationMinutes = Math.max(
              Math.ceil(
                (endedAt.getTime() - linked.started_at.getTime()) / 60_000
              ),
              1
            )
            await client.query(
              `
                UPDATE manufacturing.production_session_downtime_events
                SET ended_at = $1, duration_minutes = $2,
                  end_outcome = 'shift_end_unresolved',
                  ended_by_user_id = $3, updated_at = now(),
                  source_payload = source_payload || $4::jsonb
                WHERE id = $5
              `,
              [
                endedAt.toISOString(),
                durationMinutes,
                input.actorUserId ?? null,
                { closedWithShiftSession: true },
                linked.id,
              ]
            )
            current.has_open_downtime = false
          }
        }
        assertProductionSessionCanClose({
          hasOpenDowntime: current.has_open_downtime,
        })
        const laterDowntime = await client.query<{ id: string }>(
          `
            SELECT id
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
              AND ended_at > $2
            LIMIT 1
          `,
          [input.sessionId, endedAt.toISOString()]
        )
        if (laterDowntime.rows[0]) {
          throw new ShopFloorConflictError("Session end cannot be before its downtime entries. Review the session timeline.")
        }
        const rejection = await client.query<{
          quantity: string
          reason_name: string | null
          remark_name: string | null
          type_name: string | null
        }>(
          `
            SELECT COALESCE(sum(quantity), 0)::text AS quantity,
              (array_agg(type_name ORDER BY recorded_at DESC))[1] AS type_name,
              (array_agg(reason_name ORDER BY recorded_at DESC))[1] AS reason_name,
              (array_agg(remark_name ORDER BY recorded_at DESC))[1] AS remark_name
            FROM manufacturing.production_session_rejection_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
          `,
          [input.sessionId]
        )
        const rejectedPieces = Number(rejection.rows[0]!.quantity)
        const downtime = await client.query<{ minutes: string }>(
          `
            SELECT COALESCE(sum(duration_minutes), 0)::text AS minutes
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
          `,
          [input.sessionId]
        )
        const downtimeMinutes = Number(downtime.rows[0]!.minutes)
        const cycleTimeSeconds = Number(current.cycle_time_seconds)
        const breaks = savedBreaks(current.source_payload) ?? await readProductionBreaks(
          client, input.organizationId, current.production_floor_code
        )
        const timing = productionSessionTiming({
          breaks,
          cycleTimeSeconds,
          downtime: await readSessionDowntime(client, input.sessionId),
          downtimeMinutes,
          endedAt,
          startedAt: current.started_at,
        })
        const hasAnyWeightOutput = input.grossWeightKg !== undefined ||
          input.crateCount !== undefined || input.crateWeightKg !== undefined
        const hasCompleteWeightOutput = input.grossWeightKg !== undefined &&
          input.crateCount !== undefined && input.crateWeightKg !== undefined
        if (
          current.measurement_method === "weight" &&
          hasAnyWeightOutput &&
          !hasCompleteWeightOutput
        ) {
          throw new Error(
            "Enter gross weight, crates, and crate weight, or leave all three blank to complete weight later."
          )
        }
        const outputPending = current.measurement_method === "weight" &&
          !hasCompleteWeightOutput
        if (endReason === "awaiting_material" && outputPending) {
          throw new Error("Record the actual weight output before releasing the machine awaiting material.")
        }
        const output = current.measurement_method === "counter"
          ? calculateProductionSessionOutput({
              endCount: nonNegativeWholeNumber(input.endCount, "End count"),
              measurementMethod: "counter",
              rejectedPieces,
              startCount: Number(current.start_count),
            })
          : outputPending
            ? {
                goodPieces: 0,
                netWeightKg: null,
                rejectedPieces,
                totalPieces: 0,
              }
            : calculateProductionSessionOutput({
              crateCount: weighed ? 1 : nonNegativeWholeNumber(input.crateCount, "Crates used"),
              crateWeightKg: weighed?.crateTareKg ?? input.crateWeightKg ?? -1,
              grossWeightKg: input.grossWeightKg ?? -1,
              measurementMethod: "weight",
              pieceWeightGrams: Number(current.piece_weight_grams),
              rejectedPieces,
            })
        await assertEarlyDownstreamWip(client, {
          workOrderId: current.work_order_id,
          operationSetupId: current.operation_setup_id,
          machineId: current.machine_id,
          excludeProductionEntryId: current.production_entry_id,
          requestedTotalPieces: output.totalPieces,
        })
        const sourcePayload = {
          ...current.source_payload,
          ...input,
          actualQty: output.goodPieces,
          additionalBreakMinutes: timing.additionalBreakMinutes,
          breakMinutes: timing.breakMinutes,
          breakSchedule: breaks,
          downtimeMinutes: timing.downtimeMinutes,
          endTime: endedAt.toISOString(),
          measurementMethod: current.measurement_method,
          outputPending,
          outputQty: output.goodPieces,
          rejectQty: output.rejectedPieces,
          rejectionReason: rejection.rows[0]!.reason_name,
          rejectionRemark: rejection.rows[0]!.remark_name,
          rejectionType: rejection.rows[0]!.type_name,
          runtimeMinutes: timing.runtimeMinutes,
          targetQty: timing.targetPieces,
          totalPieces: output.totalPieces,
          weighings: input.weighings,
        }
        await client.query(
          `
            UPDATE manufacturing.production_entries
            SET quantity_good = $1, quantity_rejected = $2,
              completed_at = $3, recorded_by_user_id = $4,
              source_payload = $5
            WHERE id = $6
          `,
          [
            output.goodPieces,
            output.rejectedPieces,
            endedAt.toISOString(),
            input.actorUserId ?? null,
            sourcePayload,
            current.production_entry_id,
          ]
        )
        await client.query(
          `
            UPDATE manufacturing.production_sessions
            SET status = 'closed', ended_at = $1, end_reason = $2,
              end_count = $3, gross_weight_kg = $4, crate_count = $5,
              crate_weight_kg = $6, net_weight_kg = $7,
              total_pieces = $8, quantity_good = $9,
              quantity_rejected = $10, closed_by_user_id = $11,
              closed_by_role = $12, source_payload = $13, updated_at = now(),
              closed_recorded_at = now(),
              row_version = row_version + 1
            WHERE id = $14
          `,
          [
            endedAt.toISOString(),
            endReason,
            current.measurement_method === "counter" ? input.endCount : null,
            current.measurement_method === "weight" ? input.grossWeightKg : null,
            current.measurement_method === "weight" ? input.crateCount : null,
            current.measurement_method === "weight" ? input.crateWeightKg : null,
            output.netWeightKg,
            output.totalPieces,
            output.goodPieces,
            output.rejectedPieces,
            input.actorUserId ?? null,
            closedByRole,
            sourcePayload,
            input.sessionId,
          ]
        )
        if (endReason === "item_complete") {
          await completeProductionSessionSetup(client, {
            ...input, endedAt, sourcePayload,
          })
        } else if (endReason === "awaiting_material") {
          const setup = await client.query<{ id: string }>(
            `SELECT id FROM manufacturing.shop_floor_setup_state
             WHERE organization_id = $1 AND work_order_id = $2 AND route_option_id = $3
               AND operation_setup_id = $4 AND machine_id = $5 AND active
             FOR UPDATE`,
            [input.organizationId, current.work_order_id, current.route_option_id,
              current.operation_setup_id, current.machine_id]
          )
          if (!setup.rows[0]) {
            throw new ShopFloorConflictError("Setup changed. Refresh and select its current machine assignment.")
          }
          await releaseSetupAwaitingMaterialInTransaction(client, {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            productionFloorCode: current.production_floor_code,
            setupStateId: setup.rows[0].id,
            reason: "Production session ended awaiting material",
            sessionClose: true,
          })
        }
        await queueDashboardRefresh(client, input.organizationId)
        return {
          goodPieces: output.goodPieces,
          id: input.sessionId,
          outputPending,
          rejectedPieces: output.rejectedPieces,
          totalPieces: output.totalPieces,
        }
      })
    },

    async correctProductionSessionStartCount(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: string
      sessionId: string
      startCount: number
      expectedRowVersion: number
      correctionReason: string
      enteredRole?: string
    }) {
      const startCount = nonNegativeWholeNumber(input.startCount, "Start count")
      const reason = requiredText(input.correctionReason, "Correction reason")
      const enteredRole = productionEntryRole(input.enteredRole ?? "authorized_staff")
      if (enteredRole === "machinist") throw new Error("Machinist cannot correct a production session.")
      return transaction(pool, async client => {
        await lockProductionSessionMachine(client, input)
        const result = await client.query<{
          work_order_id: string; operation_setup_id: string; machine_id: string
          production_entry_id: string; measurement_method: ProductionMeasurementMethod
          status: "open" | "closed"; start_count: string | null; end_count: string | null
          total_pieces: string | null; quantity_good: string; quantity_rejected: string
          production_floor_code: ProductionFloorCode; row_version: string
          source_payload: Record<string, unknown>; snapshot: Record<string, unknown>
        }>(`SELECT session.work_order_id, session.operation_setup_id, session.machine_id,
            session.production_entry_id, session.measurement_method, session.status,
            session.start_count, session.end_count, session.total_pieces,
            session.quantity_good, session.quantity_rejected, session.row_version,
            session.source_payload, floor.code AS production_floor_code, to_jsonb(session) AS snapshot
          FROM manufacturing.production_sessions session
          JOIN catalog.machines machine ON machine.id = session.machine_id
          JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
          WHERE session.id = $1 AND session.organization_id = $2 AND floor.code = $3
            AND session.reversed_at IS NULL
          FOR UPDATE OF session`,
          [input.sessionId, input.organizationId, normalizeProductionFloorCode(input.productionFloorCode)])
        const current = result.rows[0]
        if (!current || Number(current.row_version) !== input.expectedRowVersion) {
          throw new ShopFloorConflictError("Production session changed. Refresh it before correcting the start count.")
        }
        if (current.measurement_method !== "counter") {
          throw new Error("Start count can be corrected only for a machine-counter session.")
        }
        if (startCount === Number(current.start_count)) {
          throw new Error("Enter a different start count to save a correction.")
        }
        const output = current.status === "closed"
          ? calculateProductionSessionOutput({
              measurementMethod: "counter", startCount,
              endCount: nonNegativeWholeNumber(current.end_count === null ? undefined : Number(current.end_count), "End count"),
              rejectedPieces: Number(current.quantity_rejected),
            })
          : null
        if (output) {
          await assertEarlyDownstreamWip(client, {
            workOrderId: current.work_order_id, operationSetupId: current.operation_setup_id,
            machineId: current.machine_id, excludeProductionEntryId: current.production_entry_id,
            requestedTotalPieces: output.totalPieces,
          })
        }
        const sourcePayload = {
          ...current.source_payload, startCount, carriedFromSessionId: null,
          correctionReason: reason, correctedAt: new Date().toISOString(),
          ...(output ? {
            actualQty: output.goodPieces, outputQty: output.goodPieces,
            rejectQty: output.rejectedPieces, totalPieces: output.totalPieces,
          } : {}),
        }
        await client.query(`UPDATE manufacturing.production_entries
          SET quantity_good = $1, source_payload = $2
          WHERE id = $3 AND organization_id = $4`,
          [output?.goodPieces ?? current.quantity_good, sourcePayload,
            current.production_entry_id, input.organizationId])
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(`
          UPDATE manufacturing.production_sessions
          SET start_count = $1, carried_from_session_id = NULL, total_pieces = $2,
            quantity_good = $3, source_payload = $4, updated_at = now(), row_version = row_version + 1
          WHERE id = $5 RETURNING to_jsonb(production_sessions) AS snapshot`,
          [startCount, output?.totalPieces ?? current.total_pieces,
            output?.goodPieces ?? current.quantity_good, sourcePayload, input.sessionId])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.session.corrected', 'manufacturing', 'production_sessions', $2, $3, $4, $5, $6,
            jsonb_build_object('correctionType', 'start_count', 'enteredRole', $7::text),
            'mrm-dashboard', 'production_session_correction', $8)`,
          [input.organizationId, input.sessionId, input.actorUserId ?? null, reason,
            current.snapshot, updated.rows[0]!.snapshot, enteredRole, randomUUID()])
        await queueDashboardRefresh(client, input.organizationId)
        return { id: input.sessionId, ok: true }
      })
    },

    // The session keeps the piece weight it started with; a master correction never
    // changes it. This recounts the saved net weight at the weight the user enters.
    async correctProductionSessionPieceWeight(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: string
      sessionId: string
      pieceWeightGrams: number
      expectedRowVersion: number
      correctionReason: string
      enteredRole?: string
    }) {
      const pieceWeightGrams = Math.round(input.pieceWeightGrams * 1000) / 1000
      if (!(pieceWeightGrams > 0) || !Number.isFinite(pieceWeightGrams)) {
        throw new Error("Piece weight must be greater than zero.")
      }
      const reason = requiredText(input.correctionReason, "Correction reason")
      const enteredRole = productionEntryRole(input.enteredRole ?? "authorized_staff")
      if (enteredRole === "machinist") throw new Error("Machinist cannot correct a production session.")
      return transaction(pool, async client => {
        await lockProductionSessionMachine(client, input)
        const result = await client.query<{
          work_order_id: string; operation_setup_id: string; machine_id: string
          production_entry_id: string; measurement_method: ProductionMeasurementMethod
          started_at: Date; ended_at: Date | null; net_weight_kg: string | null
          piece_weight_grams: string; cycle_time_seconds: string; row_version: string
          total_pieces: string; quantity_good: string; quantity_rejected: string
          source_payload: Record<string, unknown>; snapshot: Record<string, unknown>
        }>(`SELECT session.work_order_id, session.operation_setup_id, session.machine_id,
            session.production_entry_id, session.measurement_method, session.started_at, session.ended_at,
            session.net_weight_kg, session.piece_weight_grams, session.cycle_time_seconds, session.row_version,
            session.total_pieces, session.quantity_good, session.quantity_rejected,
            session.source_payload, to_jsonb(session) AS snapshot
          FROM manufacturing.production_sessions session
          JOIN catalog.machines machine ON machine.id = session.machine_id
          JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
          WHERE session.id = $1 AND session.organization_id = $2 AND floor.code = $3
            AND session.reversed_at IS NULL
          FOR UPDATE OF session`,
          [input.sessionId, input.organizationId, normalizeProductionFloorCode(input.productionFloorCode)])
        const current = result.rows[0]
        if (!current || Number(current.row_version) !== input.expectedRowVersion) {
          throw new ShopFloorConflictError("Production session changed. Refresh it before correcting the piece weight.")
        }
        if (current.measurement_method !== "weight") {
          throw new Error("Piece weight can be corrected only for a session recorded by weight.")
        }
        if (pieceWeightGrams === Number(current.piece_weight_grams)) {
          throw new Error("Enter a different piece weight to save a correction.")
        }
        // Net weight is already without crates. It is blank while the weight is pending.
        const output = current.net_weight_kg === null ? null : calculateProductionSessionOutput({
          measurementMethod: "weight", grossWeightKg: Number(current.net_weight_kg),
          crateCount: 0, crateWeightKg: 0, pieceWeightGrams,
          rejectedPieces: Number(current.quantity_rejected),
        })
        if (output) {
          await assertEarlyDownstreamWip(client, {
            workOrderId: current.work_order_id, operationSetupId: current.operation_setup_id,
            machineId: current.machine_id, excludeProductionEntryId: current.production_entry_id,
            requestedTotalPieces: output.totalPieces,
          })
        }
        // A weight batch (blasting) takes its time per piece from the piece weight.
        const weightBatch = current.source_payload.cycleBasis === "weight_batch"
        const cycleTimeSeconds = weightBatch
          ? weightBatchCycleTimeSeconds({
              batchWeightKg: current.source_payload.batchWeightKg,
              batchTimeMinutes: current.source_payload.batchTimeMinutes,
              pieceWeightGrams,
            })
          : Number(current.cycle_time_seconds)
        let targetQty: number | undefined
        if (weightBatch && current.ended_at) {
          const downtime = await client.query<{ minutes: string }>(`
            SELECT COALESCE(sum(duration_minutes), 0)::text AS minutes
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL`, [input.sessionId])
          targetQty = productionSessionTiming({
            breaks: savedBreaks(current.source_payload) ?? [], cycleTimeSeconds,
            downtime: await readSessionDowntime(client, input.sessionId),
            downtimeMinutes: Number(downtime.rows[0]!.minutes),
            endedAt: current.ended_at, startedAt: current.started_at,
          }).targetPieces
        }
        const sourcePayload = {
          ...current.source_payload, pieceWeightGrams,
          correctionReason: reason, correctedAt: new Date().toISOString(),
          ...(weightBatch ? { cycleTime: cycleTimeSeconds } : {}),
          ...(targetQty === undefined ? {} : { targetQty }),
          ...(output ? {
            actualQty: output.goodPieces, outputQty: output.goodPieces,
            rejectQty: output.rejectedPieces, totalPieces: output.totalPieces,
          } : {}),
        }
        await client.query(`UPDATE manufacturing.production_entries
          SET quantity_good = $1, source_payload = $2
          WHERE id = $3 AND organization_id = $4`,
          [output?.goodPieces ?? current.quantity_good, sourcePayload,
            current.production_entry_id, input.organizationId])
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(`
          UPDATE manufacturing.production_sessions
          SET piece_weight_grams = $1, cycle_time_seconds = $2, total_pieces = $3,
            quantity_good = $4, source_payload = $5, updated_at = now(), row_version = row_version + 1
          WHERE id = $6 RETURNING to_jsonb(production_sessions) AS snapshot`,
          [pieceWeightGrams, cycleTimeSeconds, output?.totalPieces ?? current.total_pieces,
            output?.goodPieces ?? current.quantity_good, sourcePayload, input.sessionId])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.session.corrected', 'manufacturing', 'production_sessions', $2, $3, $4, $5, $6,
            jsonb_build_object('correctionType', 'piece_weight', 'enteredRole', $7::text),
            'mrm-dashboard', 'production_session_correction', $8)`,
          [input.organizationId, input.sessionId, input.actorUserId ?? null, reason,
            current.snapshot, updated.rows[0]!.snapshot, enteredRole, randomUUID()])
        await queueDashboardRefresh(client, input.organizationId)
        return { id: input.sessionId, ok: true }
      })
    },

    async correctProductionSessionStart(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: string
      sessionId: string
      startedAt: string
      expectedRowVersion: number
      correctionReason: string
      enteredRole?: string
    }) {
      const startedAt = requiredTimestamp(input.startedAt, "Session start")
      const reason = requiredText(input.correctionReason, "Correction reason")
      const enteredRole = productionEntryRole(input.enteredRole ?? "authorized_staff")
      if (enteredRole === "machinist") throw new Error("Machinist cannot correct a production session.")
      if (startedAt > new Date()) throw new Error("Session start cannot be in the future.")
      return transaction(pool, async client => {
        await lockProductionSessionMachine(client, input)
        const result = await client.query<{
          machine_id: string; production_entry_id: string; started_at: Date; ended_at: Date | null
          production_date: string; daily_sequence: number; cycle_time_seconds: string
          production_floor_code: ProductionFloorCode; row_version: string
          source_payload: Record<string, unknown>; snapshot: Record<string, unknown>
        }>(`SELECT session.machine_id, session.production_entry_id, session.started_at, session.ended_at,
            session.production_date::text, session.daily_sequence, session.cycle_time_seconds,
            session.row_version, session.source_payload, floor.code AS production_floor_code,
            to_jsonb(session) AS snapshot
          FROM manufacturing.production_sessions session
          JOIN catalog.machines machine ON machine.id = session.machine_id
          JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
          WHERE session.id = $1 AND session.organization_id = $2 AND floor.code = $3
            AND session.reversed_at IS NULL
          FOR UPDATE OF session`, [input.sessionId, input.organizationId, normalizeProductionFloorCode(input.productionFloorCode)])
        const current = result.rows[0]
        if (!current || Number(current.row_version) !== input.expectedRowVersion) {
          throw new ShopFloorConflictError("Production session changed. Refresh it before correcting the start.")
        }
        if (current.ended_at && startedAt > current.ended_at) {
          throw new Error("Session start cannot be after session end.")
        }
        const shift = productionShiftAt(current.production_floor_code, startedAt)
        if (!shift) throw new Error("Session start must be within a production shift.")
        if (startedAt.getTime() !== current.started_at.getTime()) {
          // An open session occupies the machine until now.
          await assertProductionSessionDoesNotOverlap(client, {
            machineId: current.machine_id, startedAt, endedAt: current.ended_at ?? new Date(), sessionId: input.sessionId,
          })
        }
        const downtime = await client.query<{ started_at: Date; ended_at: Date | null; duration_minutes: number | null }>(`
          SELECT started_at, ended_at, duration_minutes FROM manufacturing.production_session_downtime_events
          WHERE production_session_id = $1 AND reversed_at IS NULL`, [input.sessionId])
        if (downtime.rows.some(event => event.started_at < startedAt)) {
          throw new ShopFloorConflictError("Session start cannot be after recorded downtime. Correct the downtime separately first.")
        }
        const intervals = downtime.rows.flatMap(event => event.ended_at
          ? [{ startedAt: event.started_at, endedAt: event.ended_at }] : [])
        const timing = current.ended_at ? productionSessionTiming({
          startedAt, endedAt: current.ended_at,
          breaks: savedBreaks(current.source_payload) ?? [],
          cycleTimeSeconds: Number(current.cycle_time_seconds), downtime: intervals,
          downtimeMinutes: downtime.rows.reduce((total, event) => total + Number(event.duration_minutes ?? 0), 0),
        }) : null
        const dailySequence = current.production_date === shift.productionDate
          ? current.daily_sequence : await nextSessionSequence(client, current.machine_id, shift.productionDate)
        const sourcePayload = {
          ...current.source_payload,
          startedAt: startedAt.toISOString(), startTime: startedAt.toISOString(),
          productionDate: shift.productionDate, prodDate: shift.productionDate, shift: shift.shift,
          dailySequence, correctionReason: reason, correctedAt: new Date().toISOString(),
          ...(timing ? { runtimeMinutes: timing.runtimeMinutes, targetQty: timing.targetPieces,
            breakMinutes: timing.breakMinutes, additionalBreakMinutes: timing.additionalBreakMinutes,
            downtimeMinutes: timing.downtimeMinutes } : {}),
        }
        await client.query(`UPDATE manufacturing.production_entries
          SET started_at = $1, production_date = $2::date, shift = $3, source_payload = $4
          WHERE id = $5 AND organization_id = $6`,
          [startedAt.toISOString(), shift.productionDate, shift.shift, sourcePayload,
            current.production_entry_id, input.organizationId])
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(`
          UPDATE manufacturing.production_sessions
          SET started_at = $1, production_date = $2::date, shift = $3, source_payload = $4,
            daily_sequence = $5, updated_at = now(), row_version = row_version + 1
          WHERE id = $6 RETURNING to_jsonb(production_sessions) AS snapshot`,
          [startedAt.toISOString(), shift.productionDate, shift.shift, sourcePayload, dailySequence, input.sessionId])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.session.corrected', 'manufacturing', 'production_sessions', $2, $3, $4, $5, $6,
            jsonb_build_object('correctionType', 'start_details', 'enteredRole', $7::text),
            'mrm-dashboard', 'production_session_correction', $8)`,
          [input.organizationId, input.sessionId, input.actorUserId ?? null, reason,
            current.snapshot, updated.rows[0]!.snapshot, enteredRole, randomUUID()])
        await queueDashboardRefresh(client, input.organizationId)
        return { id: input.sessionId, ok: true }
      })
    },

    async correctProductionSession(input: {
      actorUserId?: string | null
      correctionReason: string
      crateCount?: number
      crateWeightKg?: number
      downtimeCorrection?: {
        action: "edit" | "reverse"
        eventId: string
        expectedUpdatedAt: string
        startedAt?: string
        endedAt?: string
        reasonCode?: string
        reasonName?: string
      }
      endCount?: number
      endedAt: string
      endReason: string
      enteredRole?: string
      expectedRowVersion?: number
      grossWeightKg?: number
      organizationId: string
      sessionId: string
      weighings?: ProductionWeighing[]
    }) {
      const weighed = input.weighings?.length ? productionWeighingTotals(input.weighings) : null
      if (weighed) {
        input = {
          ...input,
          crateCount: weighed.crateCount,
          crateWeightKg: weighed.crateWeightKg,
          grossWeightKg: weighed.grossWeightKg,
        }
      }
      return transaction(pool, async (client) => {
        const correctionReason = requiredText(
          input.correctionReason,
          "Correction reason"
        )
        const endedAt = requiredTimestamp(input.endedAt, "Session end")
        if (endedAt > new Date()) throw new Error("Session end cannot be in the future.")
        const endReason = productionSessionEndReason(input.endReason)
        const enteredRole = input.enteredRole
          ? productionEntryRole(input.enteredRole)
          : "shop_floor"
        if (enteredRole === "machinist") {
          throw new Error("Machinist cannot correct a closed production session.")
        }
        await lockProductionSessionMachine(client, input)
        const session = await client.query<{
          work_order_id: string
          operation_setup_id: string
          crate_weight_kg: string | null
          cycle_time_seconds: string
          end_reason: ProductionSessionEndReason
          end_count: string | null
          ended_at: Date
          gross_weight_kg: string | null
          machine_id: string
          measurement_method: ProductionMeasurementMethod
          piece_weight_grams: string
          production_entry_id: string
          production_floor_code: ProductionFloorCode
          row_version: string
          snapshot: Record<string, unknown>
          source_payload: Record<string, unknown>
          start_count: string | null
          started_at: Date
          status: "open" | "closed"
        }>(
          `
            SELECT session.work_order_id, session.operation_setup_id,
              session.machine_id, session.measurement_method,
              session.started_at, session.start_count, session.end_count, session.end_reason, session.ended_at,
              session.piece_weight_grams, session.gross_weight_kg, session.crate_weight_kg,
              session.cycle_time_seconds, session.production_entry_id,
              session.source_payload, session.status, session.row_version,
              floor.code AS production_floor_code,
              to_jsonb(session) AS snapshot
            FROM manufacturing.production_sessions session
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor
              ON floor.id = machine.production_floor_id
            WHERE session.id = $1 AND session.organization_id = $2
              AND session.reversed_at IS NULL
            FOR UPDATE OF session
          `,
          [input.sessionId, input.organizationId]
        )
        const current = session.rows[0]
        if (!current) throw new Error("Production session was not found.")
        if (current.status !== "closed") {
          throw new Error("Only a closed production session can be corrected.")
        }
        const releasesMachine = endReason === "awaiting_material" && current.end_reason !== "awaiting_material"
        const fixesMaterialWait = current.end_reason === "awaiting_material" && endReason === "item_complete"
        if (current.end_reason === "awaiting_material" && endReason !== current.end_reason && !fixesMaterialWait) {
          throw new ShopFloorConflictError("Awaiting material can only be corrected to Item Complete.")
        }
        if (releasesMachine && current.end_reason === "item_complete") {
          throw new ShopFloorConflictError("Use Reopen Setup before releasing a setup marked Item Complete.")
        }
        if ((input.downtimeCorrection || releasesMachine || fixesMaterialWait) && input.expectedRowVersion !== Number(current.row_version)) {
          throw new ShopFloorConflictError("Production session changed. Refresh it before saving the correction.")
        }
        if (endedAt < current.started_at) {
          throw new Error("Session end cannot be before session start.")
        }
        if (endedAt.getTime() !== current.ended_at.getTime()) {
          await assertProductionSessionDoesNotOverlap(client, {
            machineId: current.machine_id, startedAt: current.started_at, endedAt, sessionId: input.sessionId,
          })
        }
        if (input.downtimeCorrection) {
          const change = input.downtimeCorrection
          const event = await client.query<{
            end_outcome: string | null
            ended_at: Date | null
            id: string
            source_payload: Record<string, unknown>
            started_at: Date
            updated_at: Date
            snapshot: Record<string, unknown>
          }>(
            `SELECT id, started_at, ended_at, end_outcome, updated_at,
                source_payload, to_jsonb(event) AS snapshot
             FROM manufacturing.production_session_downtime_events event
             WHERE id = $1 AND production_session_id = $2
               AND organization_id = $3 AND reversed_at IS NULL
             FOR UPDATE`,
            [change.eventId, input.sessionId, input.organizationId]
          )
          const previous = event.rows[0]
          if (!previous) throw new ShopFloorConflictError("Downtime entry was not found. Refresh the session.")
          if (previous.updated_at.getTime() !== new Date(change.expectedUpdatedAt).getTime()) {
            throw new ShopFloorConflictError("Downtime entry changed. Refresh the session before correcting it.")
          }
          if (!previous.ended_at || previous.end_outcome === "shift_end_unresolved" ||
            previous.source_payload.maintenanceTaskKey) {
            throw new ShopFloorConflictError("This downtime is linked to an active workflow and cannot be corrected here.")
          }
          if (change.action === "reverse" && previous.source_payload.accident) {
            throw new ShopFloorConflictError("Accident downtime with posted Store losses cannot be reversed here.")
          }
          let updatedEvent: Record<string, unknown>
          if (change.action === "reverse") {
            const updated = await client.query<{ snapshot: Record<string, unknown> }>(
              `UPDATE manufacturing.production_session_downtime_events
               SET reversed_at = now(), reversal_reason = $1, updated_at = now()
               WHERE id = $2 RETURNING to_jsonb(production_session_downtime_events) AS snapshot`,
              [correctionReason, change.eventId]
            )
            updatedEvent = updated.rows[0]!.snapshot
          } else if (change.action === "edit") {
            const downtimeStart = requiredTimestamp(change.startedAt ?? "", "Downtime start")
            const downtimeEnd = requiredTimestamp(change.endedAt ?? "", "Downtime end")
            const reasonCode = requiredText(change.reasonCode ?? "", "Downtime code")
            const reasonName = requiredText(change.reasonName ?? "", "Downtime reason")
            if (downtimeStart < current.started_at || downtimeEnd > endedAt || downtimeEnd <= downtimeStart) {
              throw new ShopFloorConflictError("Corrected downtime must fall within the production session.")
            }
            const overlap = await client.query(
              `SELECT id FROM manufacturing.production_session_downtime_events
               WHERE production_session_id = $1 AND id <> $2 AND reversed_at IS NULL
                 AND started_at < $4 AND COALESCE(ended_at, 'infinity'::timestamptz) > $3
               LIMIT 1`,
              [input.sessionId, change.eventId, downtimeStart.toISOString(), downtimeEnd.toISOString()]
            )
            if (overlap.rows[0]) throw new ShopFloorConflictError("Corrected downtime overlaps another downtime entry.")
            const durationMinutes = Math.max(Math.ceil((downtimeEnd.getTime() - downtimeStart.getTime()) / 60_000), 1)
            const updated = await client.query<{ snapshot: Record<string, unknown> }>(
              `UPDATE manufacturing.production_session_downtime_events
               SET started_at = $1, ended_at = $2, duration_minutes = $3,
                 reason_code = $4, reason_name = $5, updated_at = now()
               WHERE id = $6 RETURNING to_jsonb(production_session_downtime_events) AS snapshot`,
              [downtimeStart.toISOString(), downtimeEnd.toISOString(), durationMinutes, reasonCode, reasonName, change.eventId]
            )
            updatedEvent = updated.rows[0]!.snapshot
          } else {
            throw new ShopFloorConflictError("Choose Edit or Reverse for the downtime correction.")
          }
          await client.query(
            `INSERT INTO audit.events (
               organization_id, event_type, target_schema, target_table,
               target_id, actor_user_id, reason, before_state, after_state,
               metadata, source_system, source_table, source_id
             ) VALUES ($1, 'production.session.downtime_corrected', 'manufacturing',
               'production_session_downtime_events', $2, $3, $4, $5, $6,
               jsonb_build_object('action', $7::text, 'sessionId', $8::text),
               'mrm-dashboard', 'production_session_downtime_correction', $9)`,
            [input.organizationId, change.eventId, input.actorUserId ?? null,
              correctionReason, previous.snapshot, updatedEvent, change.action, input.sessionId, randomUUID()]
          )
        }
        const laterDowntime = await client.query<{ id: string }>(
          `
            SELECT id
            FROM manufacturing.production_session_downtime_events
            WHERE production_session_id = $1 AND reversed_at IS NULL
              AND ended_at > $2
            LIMIT 1
          `,
          [input.sessionId, endedAt.toISOString()]
        )
        if (laterDowntime.rows[0]) {
          throw new ShopFloorConflictError("Session end cannot be before its downtime entries. Review the session timeline.")
        }
        const aggregates = await client.query<{
          downtime_minutes: string
          rejected_pieces: string
        }>(
          `
            SELECT
              COALESCE((
                SELECT sum(duration_minutes)
                FROM manufacturing.production_session_downtime_events
                WHERE production_session_id = $1 AND reversed_at IS NULL
              ), 0)::text AS downtime_minutes,
              COALESCE((
                SELECT sum(quantity)
                FROM manufacturing.production_session_rejection_events
                WHERE production_session_id = $1 AND reversed_at IS NULL
              ), 0)::text AS rejected_pieces
          `,
          [input.sessionId]
        )
        const downtimeMinutes = Number(aggregates.rows[0]!.downtime_minutes)
        const rejectedPieces = Number(aggregates.rows[0]!.rejected_pieces)
        if (current.measurement_method === "counter") {
          const endCount = nonNegativeWholeNumber(input.endCount, "End count")
          const carried = await client.query<{ id: string }>(
            `
              SELECT id
              FROM manufacturing.production_sessions
              WHERE carried_from_session_id = $1 AND reversed_at IS NULL
              LIMIT 1
            `,
            [input.sessionId]
          )
          if (
            carried.rows[0] &&
            endCount !== Number(current.end_count)
          ) {
            throw new Error(
              "End count cannot change after it has been carried into a later session."
            )
          }
        }
        const hasAnyWeightOutput = input.grossWeightKg !== undefined ||
          input.crateCount !== undefined || input.crateWeightKg !== undefined
        const hasCompleteWeightOutput = input.grossWeightKg !== undefined &&
          input.crateCount !== undefined && input.crateWeightKg !== undefined
        if (current.measurement_method === "weight" && hasAnyWeightOutput && !hasCompleteWeightOutput) {
          throw new ShopFloorConflictError("Enter gross weight, crates, and crate weight together.")
        }
        const outputPending = current.measurement_method === "weight" &&
          current.gross_weight_kg === null && !hasAnyWeightOutput
        if (endReason === "awaiting_material" && outputPending) {
          throw new ShopFloorConflictError("Record the actual weight output before releasing the machine awaiting material.")
        }
        const output = current.measurement_method === "counter"
          ? calculateProductionSessionOutput({
              endCount: nonNegativeWholeNumber(input.endCount, "End count"),
              measurementMethod: "counter",
              rejectedPieces,
              startCount: Number(current.start_count),
            })
          : outputPending
            ? { goodPieces: 0, netWeightKg: null, rejectedPieces, totalPieces: 0 }
            : calculateProductionSessionOutput({
              crateCount: weighed ? 1 : nonNegativeWholeNumber(input.crateCount, "Crates used"),
              crateWeightKg: weighed?.crateTareKg ?? input.crateWeightKg ??
                Number(current.crate_weight_kg ?? -1),
              grossWeightKg: input.grossWeightKg ?? -1,
              measurementMethod: "weight",
              pieceWeightGrams: Number(current.piece_weight_grams),
              rejectedPieces,
            })
        await assertEarlyDownstreamWip(client, {
          workOrderId: current.work_order_id,
          operationSetupId: current.operation_setup_id,
          machineId: current.machine_id,
          excludeProductionEntryId: current.production_entry_id,
          requestedTotalPieces: output.totalPieces,
        })
        const timing = productionSessionTiming({
          breaks: savedBreaks(current.source_payload) ?? [],
          cycleTimeSeconds: Number(current.cycle_time_seconds),
          downtime: await readSessionDowntime(client, input.sessionId),
          downtimeMinutes,
          endedAt,
          startedAt: current.started_at,
        })
        const sourcePayload = {
          ...current.source_payload,
          ...input,
          actualQty: output.goodPieces,
          additionalBreakMinutes: timing.additionalBreakMinutes,
          breakMinutes: timing.breakMinutes,
          correctionReason,
          correctedAt: new Date().toISOString(),
          downtimeMinutes: timing.downtimeMinutes,
          endTime: endedAt.toISOString(),
          measurementMethod: current.measurement_method,
          outputPending,
          outputQty: output.goodPieces,
          rejectQty: output.rejectedPieces,
          runtimeMinutes: timing.runtimeMinutes,
          targetQty: timing.targetPieces,
          totalPieces: output.totalPieces,
          weighings: input.weighings,
        }
        await client.query(
          `
            UPDATE manufacturing.production_entries
            SET quantity_good = $1, quantity_rejected = $2,
              completed_at = $3, source_payload = $4
            WHERE id = $5
          `,
          [
            output.goodPieces,
            output.rejectedPieces,
            endedAt.toISOString(),
            sourcePayload,
            current.production_entry_id,
          ]
        )
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(
          `
            UPDATE manufacturing.production_sessions
            SET ended_at = $1, end_reason = $2,
              end_count = $3, gross_weight_kg = $4, crate_count = $5,
              crate_weight_kg = $6, net_weight_kg = $7,
              total_pieces = $8, quantity_good = $9,
              quantity_rejected = $10, source_payload = $11,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $12
            RETURNING to_jsonb(production_sessions) AS snapshot
          `,
          [
            endedAt.toISOString(),
            endReason,
            current.measurement_method === "counter" ? input.endCount : null,
            current.measurement_method === "weight" ? input.grossWeightKg : null,
            current.measurement_method === "weight" ? input.crateCount : null,
            current.measurement_method === "weight"
              ? outputPending ? null : input.crateWeightKg ?? Number(current.crate_weight_kg ?? 0)
              : null,
            output.netWeightKg,
            output.totalPieces,
            output.goodPieces,
            output.rejectedPieces,
            sourcePayload,
            input.sessionId,
          ]
        )
        await client.query(
          `
            INSERT INTO audit.events (
              organization_id, event_type, target_schema, target_table,
              target_id, actor_user_id, reason, before_state, after_state,
              metadata, source_system, source_table, source_id
            )
            VALUES ($1, 'production.session.corrected', 'manufacturing',
              'production_sessions', $2, $3, $4, $5, $6,
              jsonb_build_object('correctionType', $9::text,
                'enteredRole', $7::text),
              'mrm-dashboard', 'production_session_correction', $8)
          `,
          [
            input.organizationId,
            input.sessionId,
            input.actorUserId ?? null,
            correctionReason,
            current.snapshot,
            updated.rows[0]!.snapshot,
            enteredRole,
            randomUUID(),
            input.downtimeCorrection ? "downtime_and_end_details" : "end_details",
          ]
        )
        if (endReason === "item_complete") {
          await completeProductionSessionSetup(client, {
            ...input, correctionReason, endedAt, sourcePayload, fromMaterialWait: fixesMaterialWait,
          })
        } else if (releasesMachine) {
          const setup = await client.query<{ id: string; superseded: boolean }>(
            `SELECT state.id, EXISTS (
               SELECT 1 FROM manufacturing.production_sessions later
               WHERE later.machine_id = session.machine_id AND later.reversed_at IS NULL
                 AND (later.started_at, later.created_at, later.id)
                   > (session.started_at, session.created_at, session.id)
             ) AS superseded
             FROM manufacturing.production_sessions session
             JOIN manufacturing.shop_floor_setup_state state
               ON state.work_order_id = session.work_order_id
               AND state.route_option_id = session.route_option_id
               AND state.operation_setup_id = session.operation_setup_id
               AND state.machine_id = session.machine_id AND state.active
             WHERE session.id = $1 AND session.organization_id = $2
             FOR UPDATE OF state`,
            [input.sessionId, input.organizationId]
          )
          const state = setup.rows[0]
          if (!state) {
            throw new ShopFloorConflictError("Setup changed. Refresh and select its current machine assignment.")
          }
          if (state.superseded) {
            throw new ShopFloorConflictError("This setup has later activity. Correct its latest production session instead.")
          }
          await releaseSetupAwaitingMaterialInTransaction(client, {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            productionFloorCode: current.production_floor_code,
            setupStateId: state.id,
            reason: correctionReason,
            sessionClose: true,
          })
        }
        await queueDashboardRefresh(client, input.organizationId)
        return {
          goodPieces: output.goodPieces,
          id: input.sessionId,
          rejectedPieces: output.rejectedPieces,
          runtimeMinutes: timing.runtimeMinutes,
          targetPieces: timing.targetPieces,
          totalPieces: output.totalPieces,
        }
      })
    },

    async saveJobCardDispatchCommitment(input: {
      actorUserId?: string | null
      committedDispatchDate: string
      expectedCommittedDispatchDate: string | null
      jobCardNumber: string
      organizationId: string
      productionFloorCode: ProductionFloorCode
    }) {
      const committedDispatchDate = requiredText(input.committedDispatchDate, "Committed dispatch date")
      const parsed = new Date(`${committedDispatchDate}T00:00:00Z`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(committedDispatchDate)
        || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== committedDispatchDate) {
        throw new Error("Enter a valid committed dispatch date.")
      }
      return transaction(pool, async (client) => {
        const result = await client.query<{
          id: string; sourcePayload: Record<string, unknown>
        }>(`SELECT id, source_payload AS "sourcePayload"
          FROM manufacturing.work_orders
          WHERE organization_id = $1 AND lower(job_card_number) = lower($2)
          FOR UPDATE`, [input.organizationId, requiredText(input.jobCardNumber, "Job card")])
        const order = result.rows[0]
        if (!order) throw new Error("Job Card was not found.")
        if (productionFloorCodeForRecord(order) !== input.productionFloorCode) {
          throw new ProductionUnitAccessError("Job Card belongs to another Production Unit.")
        }
        const previousDate = objectRecord(order.sourcePayload).committedDispatchDate ?? null
        if (previousDate !== input.expectedCommittedDispatchDate) {
          throw new ShopFloorConflictError("Dispatch commitment changed. Refresh the Job Card before saving.")
        }
        await client.query(`UPDATE manufacturing.work_orders
          SET source_payload = COALESCE(source_payload, '{}'::jsonb)
              || jsonb_build_object('committedDispatchDate', $1::text),
            updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
          WHERE id = $3`, [committedDispatchDate, input.actorUserId ?? null, order.id])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
            target_id, actor_user_id, before_state, after_state, source_system, source_table, source_id)
          VALUES ($1, 'planning.dispatch_commitment.saved', 'manufacturing', 'work_orders', $2, $3,
            $4, $5, 'mrm-dashboard', 'dispatch_commitments', $6)`,
        [input.organizationId, order.id, input.actorUserId ?? null,
          { committedDispatchDate: previousDate }, { committedDispatchDate }, randomUUID()])
        await queueDashboardRefresh(client, input.organizationId)
        return { jobCardNumber: input.jobCardNumber, committedDispatchDate }
      })
    },

    async saveJobCardDeliveryTarget(input: {
      actorUserId?: string | null
      jobCardNumber: string
      jobCardOverrideWorkingDays?: number | null
      organizationId: string
      productDefaultWorkingDays?: number | null
    }) {
      const jobCardNumber = requiredText(input.jobCardNumber, "Job card")
      const targets = normalizeDeliveryTargets({
        jobCardOverrideWorkingDays: input.jobCardOverrideWorkingDays,
        productDefaultWorkingDays: input.productDefaultWorkingDays,
      })
      return transaction(pool, async (client) => {
        const workOrderResult = await client.query<{
          id: string
          item_id: string
          status: string
        }>(
          `SELECT id, item_id, status FROM manufacturing.work_orders
           WHERE organization_id = $1 AND lower(job_card_number) = lower($2)
           FOR UPDATE`,
          [input.organizationId, jobCardNumber]
        )
        const workOrder = workOrderResult.rows[0]
        if (!workOrder) throw new Error("Job card was not found.")
        if (["Cancelled", "Rejected"].includes(workOrder.status)) {
          throw new Error(
            `${workOrder.status} Work Order lines cannot change delivery targets.`
          )
        }

        const productPatch = targets.productDefaultWorkingDays === null
          ? {}
          : { deliveryTargetWorkingDaysAfterRm: targets.productDefaultWorkingDays }
        const overridePatch = targets.jobCardOverrideWorkingDays === null
          ? {}
          : { deliveryTargetWorkingDaysAfterRmOverride: targets.jobCardOverrideWorkingDays }
        await client.query(
          `UPDATE catalog.items
           SET source_payload = (COALESCE(source_payload, '{}'::jsonb)
                 - 'deliveryTargetWorkingDaysAfterRm') || $1::jsonb,
             updated_by_user_id = $2, updated_at = now(),
             row_version = row_version + 1
           WHERE id = $3`,
          [productPatch, input.actorUserId ?? null, workOrder.item_id]
        )
        await client.query(
          `UPDATE manufacturing.work_orders
           SET source_payload = (COALESCE(source_payload, '{}'::jsonb)
                 - 'deliveryTargetWorkingDaysAfterRmOverride') || $1::jsonb,
             updated_by_user_id = $2, updated_at = now(),
             row_version = row_version + 1
           WHERE id = $3`,
          [overridePatch, input.actorUserId ?? null, workOrder.id]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { jobCardNumber, ...targets }
      })
    },

    async readJobCardWorkspace(input: {
      jobCardNumber: string
      organizationId: string
      productionFloorCode?: string
      revisionReference?: string
    }) {
      const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
      const revisions = await readJobCardRevisions(pool, { ...input,
        jobCardNumber: requiredText(input.jobCardNumber, "Job card"), productionFloorCode: floorCode })
      const selectedReference = input.revisionReference === "all" ? input.jobCardNumber
        : input.revisionReference || input.jobCardNumber
      const revision = revisions.find(row => row.jobCardNumber.toLowerCase() === selectedReference.toLowerCase())
      if (!revision) throw new Error("Job Card revision was not found in this Production Unit.")
      const jobCardNumber = revision.jobCardNumber
      const revisionHistory = input.revisionReference === "all"
        ? await readJobCardRevisionHistory(pool, input.organizationId, floorCode, revisions) : []
      const workOrderResult = await pool.query<Record<string, unknown>>(
        `
          SELECT work_order.id, work_order.job_card_number AS "jobCardNumber",
            work_order.work_order_number AS "workOrderNumber",
            work_order.ordered_quantity AS "orderedQuantity",
            work_order.completed_quantity AS "completedQuantity",
            work_order.order_date AS "orderDate", work_order.due_date AS "dueDate",
            work_order.status, work_order.source_payload AS "workOrderSource",
            item.id AS "itemId", item.uid AS "partCode",
            item.description, item.production_type AS "productionType",
            item.weight_100_pcs AS "weight100Pieces",
            item.pieces_per_kg AS "piecesPerKg",
            item.casting,
            material.name AS "materialGrade", rod.name AS "rodType",
            item.rod_size AS "rodSize", item.source_payload AS "itemSource",
            route_change.to_route_option_id AS "changedRouteOptionId",
            selection.route_option_id AS "selectedRouteOptionId",
            selection.selected_at AS "routeSelectedAt",
            selection.reason AS "routeSelectionReason",
            current_route.id AS "currentRouteOptionId",
            final_setup.setup_number::text AS "finalSetupNumber"
          FROM manufacturing.work_orders work_order
          JOIN catalog.items item ON item.id = work_order.item_id
          LEFT JOIN catalog.material_grades material ON material.id = item.material_grade_id
          LEFT JOIN catalog.rod_types rod ON rod.id = item.rod_type_id
          LEFT JOIN LATERAL (
            SELECT to_route_option_id
            FROM manufacturing.route_change_events
            WHERE work_order_id = work_order.id AND reversed_at IS NULL
            ORDER BY occurred_at DESC, id DESC LIMIT 1
          ) route_change ON true
          LEFT JOIN LATERAL (
            SELECT route_option_id, selected_at, reason
            FROM manufacturing.route_selections
            WHERE work_order_id = work_order.id AND reversed_at IS NULL
            ORDER BY selected_at DESC LIMIT 1
          ) selection ON true
          ${finalSetupJoinSql("work_order", "$3")}
          WHERE work_order.organization_id = $1
            AND lower(work_order.job_card_number) = lower($2)
          LIMIT 1
        `,
        [input.organizationId, jobCardNumber, floorCode]
      )
      const jobCard = workOrderResult.rows[0]
      if (!jobCard) throw new Error("Job card was not found.")
      const blankPieceWeightGrams = Number(jobCard.casting ?? 0)
      const casting = calculateCasting(
        blankPieceWeightGrams,
        Number(jobCard.weight100Pieces ?? 0)
      )

      const routesResult = await pool.query<Record<string, unknown>>(
        `
          SELECT route.id, route.route_code AS "routeCode", route.name,
            route.revision, route.active, floor.code AS "productionFloorCode",
            route.source_payload AS "sourcePayload"
          FROM manufacturing.route_options route
          JOIN manufacturing.production_floors floor
            ON floor.id = route.production_floor_id
          WHERE route.organization_id = $1 AND route.item_id = $2
            AND floor.code = $3 AND (route.work_order_id IS NULL OR route.work_order_id = $4)
          ORDER BY route.active DESC, route.revision DESC, route.route_code
        `,
        [input.organizationId, jobCard.itemId, floorCode, jobCard.id]
      )
      const changedRouteId = String(jobCard.changedRouteOptionId ?? "")
      const explicitRouteId = changedRouteId || String(jobCard.selectedRouteOptionId ?? "")
      const selectedRoute = routesResult.rows.find((route) => route.id === jobCard.currentRouteOptionId)

      const [setupsResult, sessionsResult, legacyEntriesResult, eventsResult, workflowResult, plannerMovementsResult, receiptsResult, setupTimingsResult, snapshotResult, qualityRecordsResult, materialMovementWaits] = await Promise.all([
        pool.query<Record<string, unknown>>(
          `
            SELECT setup.id, setup.setup_number::text AS "setupNumber",
              setup.sequence, setup.operation_code AS "operationCode",
              setup.operation_name AS "operationName", setup.active,
              machine_type.name AS "machineType",
              setup.source_payload AS "sourcePayload",
              cycle.cycle_time_seconds AS "cycleTimeSeconds",
              cycle.pieces_per_cycle AS "piecesPerCycle",
              cycle.setup_time_minutes AS "setupTimeMinutes",
              cycle.source_payload AS "cycleSource",
              COALESCE(tooling.rows, '[]'::jsonb) AS tooling,
              COALESCE(parameters.rows, '[]'::jsonb) AS "qualityParameters"
            FROM manufacturing.operation_setups setup
            LEFT JOIN catalog.machine_types machine_type
              ON machine_type.id = setup.machine_type_id
            LEFT JOIN LATERAL (
              SELECT standard.cycle_time_seconds, standard.pieces_per_cycle,
                standard.setup_time_minutes, standard.source_payload
              FROM manufacturing.operation_cycle_standards standard
              WHERE standard.operation_setup_id = setup.id
              ORDER BY standard.effective_from DESC NULLS LAST,
                standard.updated_at DESC LIMIT 1
            ) cycle ON true
            LEFT JOIN LATERAL (
              SELECT jsonb_agg(jsonb_build_object(
                'toolCode', tool.tool_code, 'description', tool.description,
                'quantity', tool.quantity, 'sourcePayload', tool.source_payload
              ) ORDER BY tool.tool_code) AS rows
              FROM manufacturing.operation_tooling tool
              WHERE tool.operation_setup_id = setup.id AND tool.active
                AND tool.tool_code IS NOT NULL
            ) tooling ON true
            LEFT JOIN LATERAL (
              SELECT jsonb_agg(jsonb_build_object(
                'parameterCode', parameter.parameter_code,
                'name', parameter.name, 'dataType', parameter.data_type,
                'unit', parameter.unit, 'lowerLimit', parameter.lower_limit,
                'upperLimit', parameter.upper_limit,
                'nominalValue', parameter.nominal_value,
                'sourcePayload', parameter.source_payload
              ) ORDER BY parameter.sequence, parameter.parameter_code) AS rows
              FROM quality.parameter_definitions parameter
              WHERE parameter.operation_setup_id = setup.id AND parameter.active
            ) parameters ON true
            WHERE setup.route_option_id = $1::uuid
            ORDER BY setup.sequence, setup.setup_number
          `,
          [selectedRoute?.id ?? null]
        ),
        pool.query<Record<string, unknown>>(
          `SELECT summary.*, item.uid AS part_code, session.source_payload AS "sessionPayload",
             session.closed_recorded_at AS "closeRecordedAt",
             COALESCE(downtime.intervals, '[]'::jsonb) AS "downtimeIntervals"
           FROM reporting.production_session_summary summary
           JOIN manufacturing.production_sessions session ON session.id = summary.id
           JOIN manufacturing.work_orders work_order ON work_order.id = session.work_order_id
           JOIN catalog.items item ON item.id = work_order.item_id
           LEFT JOIN LATERAL (
             SELECT jsonb_agg(jsonb_build_object(
               'startedAt', event.started_at, 'endedAt', event.ended_at
             )) AS intervals
             FROM manufacturing.production_session_downtime_events event
             WHERE event.production_session_id = summary.id
               AND event.reversed_at IS NULL
               AND summary.status = 'open'
           ) downtime ON true
           WHERE summary.organization_id = $1 AND summary.production_floor_code = $2
             AND lower(summary.job_card_number) = lower($3)
           ORDER BY summary.started_at DESC`,
          [input.organizationId, floorCode, jobCardNumber]
        ),
        pool.query<Record<string, unknown>>(
          `SELECT entry.id, entry.production_date AS "productionDate",
              entry.shift, entry.quantity_good AS "goodPieces",
              entry.quantity_rejected AS "rejectedPieces",
              entry.started_at AS "startedAt", entry.completed_at AS "endedAt",
              entry.recorded_at AS "recordedAt",
              machine.machine_number AS "machineNumber",
              setup.setup_number::text AS "setupNumber",
              employee.employee_code AS "operatorCode",
              employee.name AS "operatorName", actor.name AS "enteredByName",
              route.route_code AS "optionNumber"
           FROM manufacturing.production_entries entry
           LEFT JOIN manufacturing.production_sessions session
             ON session.production_entry_id = entry.id AND session.reversed_at IS NULL
           LEFT JOIN manufacturing.route_options route ON route.id = entry.route_option_id
           LEFT JOIN manufacturing.production_floors route_floor
             ON route_floor.id = route.production_floor_id
           LEFT JOIN manufacturing.operation_setups setup
             ON setup.id = entry.operation_setup_id
           LEFT JOIN catalog.machines machine ON machine.id = entry.machine_id
           LEFT JOIN manufacturing.production_floors machine_floor
             ON machine_floor.id = machine.production_floor_id
           LEFT JOIN workforce.employees employee ON employee.id = entry.operator_employee_id
           LEFT JOIN identity.users actor ON actor.id = entry.recorded_by_user_id
           WHERE entry.organization_id = $1 AND entry.work_order_id = $2
             AND entry.reversed_at IS NULL AND session.id IS NULL
             AND (route_floor.code = $3 OR machine_floor.code = $3)
           ORDER BY entry.production_date DESC, entry.recorded_at DESC`,
          [input.organizationId, jobCard.id, floorCode]
        ),
        pool.query<Record<string, unknown>>(
          `SELECT production_session_id AS "sessionId",
              session_reference AS "sessionReference", event_type AS "eventType",
              event_time AS "eventTime", started_at AS "startedAt",
              ended_at AS "endedAt",
              COALESCE(duration_minutes, CASE WHEN event_type = 'downtime_started'
                THEN GREATEST(floor(extract(epoch FROM (now() - started_at)) / 60), 0)::integer
                ELSE NULL END) AS "durationMinutes",
              reason_code AS "reasonCode", reason_name AS "reasonName",
              quantity, entered_by_name AS "enteredByName",
              entered_role AS "enteredRole", setup_number AS "setupNumber",
              machine_number AS "machineNumber", operator_code AS "operatorCode",
              NULL::text AS "rejectionTypeName", NULL::text AS "rejectionReasonName",
              NULL::text AS "defectName", recorded_at AS "recordedAt"
           FROM reporting.production_event_log
           WHERE organization_id = $1 AND production_floor_code = $2
             AND lower(job_card_number) = lower($3)
             AND event_type <> 'rejection'
           UNION ALL
           SELECT session.id, session.session_reference, 'rejection',
             rejection.recorded_at, rejection.recorded_at, NULL::timestamptz,
             NULL::integer, rejection.reason_code,
             concat_ws(' · ', rejection.type_name, rejection.reason_name, rejection.remark_name),
             rejection.quantity, actor.name, rejection.entered_role,
             session.setup_number_snapshot, session.machine_number_snapshot,
             session.operator_code_snapshot,
             rejection.type_name, rejection.remark_name, rejection.reason_name,
             rejection.recorded_at
           FROM manufacturing.production_session_rejection_events rejection
           JOIN manufacturing.production_sessions session ON session.id = rejection.production_session_id
           JOIN catalog.machines machine ON machine.id = session.machine_id
           JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
           LEFT JOIN identity.users actor ON actor.id = rejection.entered_by_user_id
           WHERE session.organization_id = $1 AND floor.code = $2
             AND lower(session.job_card_number_snapshot) = lower($3)
             AND session.reversed_at IS NULL AND rejection.reversed_at IS NULL
           ORDER BY "eventTime" DESC`,
          [input.organizationId, floorCode, jobCardNumber]
        ),
        pool.query<Record<string, unknown>>(
          `
            SELECT event_type AS "eventType", event_time AS "eventTime",
              recorded_at AS "recordedAt",
              "setupNumber", "machineNumber", "enteredByName", detail
            FROM (
              SELECT 'shop_floor_stage'::text AS event_type,
                event.occurred_at AS event_time, event.recorded_at,
                setup.setup_number::text AS "setupNumber",
                machine.machine_number AS "machineNumber",
                actor.name AS "enteredByName",
                concat_ws(' · ', event.from_stage, event.to_stage, event.reason) AS detail
              FROM manufacturing.shop_floor_stage_events event
              JOIN manufacturing.shop_floor_setup_state state
                ON state.id = event.setup_state_id
              JOIN manufacturing.operation_setups setup
                ON setup.id = state.operation_setup_id
              LEFT JOIN catalog.machines machine ON machine.id = event.machine_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE state.work_order_id = $1 AND event.reversed_at IS NULL
              UNION ALL
              SELECT 'setup_completed', event.completed_at, event.completed_at,
                setup.setup_number::text, machine.machine_number,
                actor.name, COALESCE(event.notes, 'Setup completed')
              FROM manufacturing.setup_completion_events event
              JOIN manufacturing.operation_setups setup ON setup.id = event.operation_setup_id
              LEFT JOIN catalog.machines machine ON machine.id = event.machine_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE event.work_order_id = $1 AND event.reversed_at IS NULL
              UNION ALL
              SELECT 'dispatch_' || event.decision, event.occurred_at, event.occurred_at,
                NULL::text, NULL::text, actor.name,
                CASE WHEN event.quantity IS NULL
                  THEN COALESCE(event.reason, 'Dispatch decision')
                  ELSE concat_ws(' · ',
                    trim(trailing '.' from trim(trailing '0' from event.quantity::text)) || ' pcs',
                    NULLIF(event.reason, ''))
                END
              FROM manufacturing.dispatch_approval_events event
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE event.work_order_id = $1 AND event.reversed_at IS NULL
              UNION ALL
              SELECT 'production_card_' || event.event_type, event.event_at, event.event_at,
                setup.setup_number::text, machine.machine_number,
                actor.name,
                COALESCE(
                  event.details->>'remarks', event.details->>'remark',
                  event.details->>'reason', event.event_type
                )
              FROM manufacturing.production_card_events event
              JOIN manufacturing.production_cards card
                ON card.id = event.production_card_id
              LEFT JOIN manufacturing.operation_setups setup
                ON setup.id = event.operation_setup_id
              LEFT JOIN catalog.machines machine ON machine.id = event.machine_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE card.work_order_id = $1 AND event.reversed_at IS NULL
            ) workflow
            ORDER BY event_time DESC
          `,
          [jobCard.id]
        ),
        pool.query<Record<string, unknown>>(
          `
            WITH movement_events AS (
              SELECT event.id::text AS "decisionId",
                'machine_shift'::text AS "actionType",
                event.occurred_at AS "eventTime",
                setup.setup_number::text AS "setupNumber",
                source_machine.machine_number AS "fromMachineNumber",
                target_machine.machine_number AS "toMachineNumber",
                event.reason, COALESCE(actor.name, event.legacy_actor) AS "recordedByName",
                COALESCE(detail.details, '{}'::jsonb) AS evidence,
                event.work_order_id AS "workOrderId",
                event.operation_setup_id AS "operationSetupId"
              FROM manufacturing.plan_override_events event
              LEFT JOIN manufacturing.operation_setups setup
                ON setup.id = event.operation_setup_id
              LEFT JOIN catalog.machines source_machine
                ON source_machine.id = event.source_machine_id
              LEFT JOIN catalog.machines target_machine
                ON target_machine.id = event.target_machine_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              LEFT JOIN LATERAL (
                SELECT event_detail.details
                FROM manufacturing.plan_override_event_details event_detail
                WHERE event_detail.plan_override_event_id = event.id
                  AND event_detail.related_work_order_id = event.work_order_id
                  AND event_detail.detail_type = 'interrupted-setup'
                  AND (event.operation_setup_id IS NULL
                    OR event_detail.related_setup_id = event.operation_setup_id)
                ORDER BY event_detail.sequence
                LIMIT 1
              ) detail ON true
              WHERE event.organization_id = $1
                AND event.work_order_id = $2
                AND event.reversed_at IS NULL

              UNION ALL

              SELECT event.id::text,
                CASE WHEN detail.detail_type = 'interrupted-setup'
                  THEN 'machine_shift_interruption'
                  ELSE 'queue_replanned' END,
                event.occurred_at, setup.setup_number::text,
                COALESCE(detail.details->>'machineNumber', source_machine.machine_number),
                CASE WHEN detail.detail_type = 'interrupted-setup' THEN NULL
                  ELSE detail.details->>'targetMachineNumber' END,
                event.reason, COALESCE(actor.name, event.legacy_actor), detail.details,
                detail.related_work_order_id, detail.related_setup_id
              FROM manufacturing.plan_override_event_details detail
              JOIN manufacturing.plan_override_events event
                ON event.id = detail.plan_override_event_id
              LEFT JOIN manufacturing.operation_setups setup
                ON setup.id = detail.related_setup_id
              LEFT JOIN catalog.machines source_machine
                ON source_machine.id = event.source_machine_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE event.organization_id = $1
                AND detail.related_work_order_id = $2
                AND event.reversed_at IS NULL
                AND NOT (event.work_order_id = $2
                  AND detail.detail_type = 'interrupted-setup')

              UNION ALL

              SELECT event.id::text,
                CASE WHEN event.source_payload->>'rescheduleAction' = 'delay'
                  THEN 'machine_delayed'
                  WHEN detail.impact_type = 'interrupted-setup'
                  THEN 'machine_unavailable' ELSE 'queue_replanned' END,
                event.occurred_at, setup.setup_number::text,
                machine.machine_number,
                detail.evidence->>'targetMachineNumber',
                event.reason, COALESCE(actor.name, event.legacy_actor), detail.evidence,
                detail.work_order_id, detail.operation_setup_id
              FROM manufacturing.machine_constraint_event_details detail
              JOIN manufacturing.machine_constraint_events event
                ON event.id = detail.machine_constraint_event_id
              JOIN catalog.machines machine ON machine.id = event.machine_id
              LEFT JOIN manufacturing.operation_setups setup
                ON setup.id = detail.operation_setup_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              WHERE event.organization_id = $1
                AND detail.work_order_id = $2
                AND event.reversed_at IS NULL

              UNION ALL

              SELECT event.id::text,
                CASE WHEN detail.blocker_code = 'interrupted-setup'
                  THEN 'priority_interruption'
                  WHEN detail.blocker_code LIKE 'queue-before-setup-%'
                  THEN 'queue_replanned'
                  ELSE 'priority_changed' END,
                event.occurred_at, setup.setup_number::text,
                interruption.evidence->>'machineNumber', NULL::text,
                event.reason, COALESCE(actor.name, event.legacy_actor),
                COALESCE(interruption.evidence, '{}'::jsonb),
                detail.work_order_id, detail.operation_setup_id
              FROM manufacturing.planner_priority_event_details detail
              JOIN manufacturing.planner_priority_events event
                ON event.id = detail.planner_priority_event_id
              LEFT JOIN manufacturing.operation_setups setup
                ON setup.id = detail.operation_setup_id
              LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
              LEFT JOIN LATERAL (
                SELECT value AS evidence
                FROM jsonb_array_elements(
                  COALESCE(event.source_payload->'interruptedSetups', '[]'::jsonb)
                ) interruption(value)
                WHERE lower(value->>'jobCardNumber') = lower($3)
                  AND (detail.operation_setup_id IS NULL
                    OR value->>'setupNumber' = setup.setup_number::text)
                LIMIT 1
              ) interruption ON true
              WHERE event.organization_id = $1
                AND detail.work_order_id = $2
                AND event.reversed_at IS NULL
            )
            SELECT movement.*,
              COALESCE(settlement."sessionReferences", ARRAY[]::text[])
                AS "settlementSessionReferences",
              settlement."settledAt"::text AS "settlementSettledAt",
              COALESCE(settlement."settledGoodPieces", 0)::text
                AS "settlementGoodPieces"
            FROM movement_events movement
            LEFT JOIN LATERAL (
              SELECT array_agg(session.session_reference ORDER BY session.started_at)
                  AS "sessionReferences",
                max(session.ended_at) AS "settledAt",
                sum(session.quantity_good) AS "settledGoodPieces"
              FROM manufacturing.production_sessions session
              JOIN catalog.machines session_machine ON session_machine.id = session.machine_id
              WHERE session.organization_id = $1
                AND session.work_order_id = movement."workOrderId"
                AND session.operation_setup_id = movement."operationSetupId"
                AND lower(session_machine.machine_number)
                  = lower(movement."fromMachineNumber")
                AND movement."actionType" IN (
                  'machine_shift', 'machine_shift_interruption',
                  'machine_unavailable', 'priority_interruption'
                )
                AND session.status = 'closed'
                AND session.reversed_at IS NULL
                AND session.ended_at <= movement."eventTime"
            ) settlement ON true
            ORDER BY movement."eventTime" DESC, movement."decisionId"
          `,
          [input.organizationId, jobCard.id, jobCardNumber]
        ),
        pool.query<Record<string, unknown>>(
          `SELECT receipt_number AS "receiptNumber", received_on AS "receivedOn",
              quantity_kg AS "quantityKg", remaining_quantity_kg AS "remainingQuantityKg",
              heat_number AS "heatNumber", supplier_name AS "supplierName",
              source_payload->>'rmLocation' AS "rmLocation",
              source_payload AS "sourcePayload", created_at AS "recordedAt"
           FROM manufacturing.raw_material_receipts
           WHERE organization_id = $1 AND lower(job_card_number) = lower($2)
             AND reversed_at IS NULL
           ORDER BY received_on, created_at`,
          [input.organizationId, jobCardNumber]
        ),
        pool.query<Record<string, unknown>>(
          `
            SELECT setup.id AS "setupId", setup.setup_number::text AS "setupNumber",
              setup.operation_code AS "operationCode",
              setup.operation_name AS "operationName",
              cycle.setup_time_minutes AS "targetSetupMinutes",
              COALESCE(stage."settingStartedAt", checklist."settingStartedAt") AS "settingStartedAt",
              stage."settingCompletedAt",
              stage."qualityApprovedAt", production."productionStartedAt"
            FROM manufacturing.operation_setups setup
            LEFT JOIN LATERAL (
              SELECT standard.setup_time_minutes
              FROM manufacturing.operation_cycle_standards standard
              WHERE standard.operation_setup_id = setup.id
              ORDER BY standard.effective_from DESC NULLS LAST,
                standard.updated_at DESC LIMIT 1
            ) cycle ON true
            LEFT JOIN LATERAL (
              SELECT
                min(event.occurred_at) FILTER (WHERE event.to_stage = 'presetting')
                  AS "settingStartedAt",
                min(event.occurred_at) FILTER (WHERE event.to_stage = 'setting')
                  AS "settingCompletedAt",
                min(event.occurred_at) FILTER (WHERE event.to_stage = 'quality_approval')
                  AS "qualityApprovedAt"
              FROM manufacturing.shop_floor_setup_state state
              JOIN manufacturing.shop_floor_stage_events event
                ON event.setup_state_id = state.id AND event.reversed_at IS NULL
              WHERE state.work_order_id = $2 AND state.operation_setup_id = setup.id
            ) stage ON true
            LEFT JOIN LATERAL (
              SELECT min(session.started_at) AS "settingStartedAt"
              FROM quality.setup_checklist_sessions session
              WHERE session.work_order_id = $2
                AND session.operation_setup_id = setup.id
                AND session.reversed_at IS NULL
            ) checklist ON true
            LEFT JOIN LATERAL (
              SELECT min(session.started_at) AS "productionStartedAt"
              FROM manufacturing.production_sessions session
              WHERE session.work_order_id = $2
                AND session.operation_setup_id = setup.id
                AND session.reversed_at IS NULL
            ) production ON true
            WHERE setup.route_option_id = $1::uuid
            ORDER BY setup.sequence, setup.setup_number
          `,
          [selectedRoute?.id ?? null, jobCard.id]
        ),
        pool.query<{ payload: Record<string, unknown> }>(
          `WITH latest AS (
             SELECT payload FROM derived.dashboard_floor_read_models
             WHERE organization_id = $1 AND production_floor_code = $2
               AND publication_version = (
                 SELECT version FROM derived.dashboard_read_model_heads
                 WHERE organization_id = $1 ORDER BY version DESC LIMIT 1
               )
             ORDER BY publication_version DESC LIMIT 1
           ), control AS (
             SELECT payload->'productionControl' AS data FROM latest
           )
           SELECT jsonb_build_object(
             'machinePlanDetailRows', COALESCE((
               SELECT jsonb_agg(row) FROM jsonb_array_elements(data->'machinePlanDetailRows') row
               WHERE lower(COALESCE(row->>'jcNo', row->>'jobCardNumber', row->>'JobCardNo', row->>'jobCard')) = lower($3)
             ), '[]'::jsonb),
             'productionDashboardRows', COALESCE((
               SELECT jsonb_agg(row) FROM jsonb_array_elements(data->'productionDashboardRows') row
               WHERE lower(COALESCE(row->>'jcNo', row->>'jobCardNumber', row->>'JobCardNo', row->>'jobCard')) = lower($3)
             ), '[]'::jsonb),
             'planningCalendar', data->'planningCalendar'
           ) AS payload FROM control`,
          [input.organizationId, floorCode, jobCardNumber]
        ),
        pool.query<Record<string, unknown>>(
          `SELECT 'first_piece' AS kind, inspection.id::text AS id,
              COALESCE(inspection.source_payload->>'reportId',
                inspection.source_payload->'payload'->>'reportId', inspection.check_key) AS "reportKey",
              inspection.inspected_at AS "checkedAt", inspection.status,
              setup.setup_number::text AS "setupNumber", route.route_code AS "routeCode",
              machine.machine_number AS "machineNumber",
              COALESCE(inspector.name, inspection.legacy_inspector) AS "checkedBy",
              COALESCE(inspection.recorded_at, inspection.inspected_at) AS "recordedAt"
           FROM quality.first_piece_inspections inspection
           JOIN manufacturing.operation_setups setup ON setup.id = inspection.operation_setup_id
           JOIN manufacturing.route_options route ON route.id = setup.route_option_id
           JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
           LEFT JOIN catalog.machines machine ON machine.id = inspection.machine_id
           LEFT JOIN identity.users inspector ON inspector.id = inspection.inspector_user_id
           WHERE inspection.organization_id = $1 AND inspection.work_order_id = $2
             AND floor.code = $3 AND inspection.reversed_at IS NULL
           UNION ALL
           SELECT 'hourly', check_row.id::text, check_row.check_key,
              check_row.checked_at, check_row.status, setup.setup_number::text,
              route.route_code, machine.machine_number,
              COALESCE(checker.name, check_row.legacy_checker),
              COALESCE(check_row.recorded_at, check_row.checked_at)
           FROM quality.hourly_checks check_row
           JOIN manufacturing.operation_setups setup ON setup.id = check_row.operation_setup_id
           JOIN manufacturing.route_options route ON route.id = setup.route_option_id
           JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
           LEFT JOIN catalog.machines machine ON machine.id = check_row.machine_id
           LEFT JOIN identity.users checker ON checker.id = check_row.checker_user_id
           WHERE check_row.organization_id = $1 AND check_row.work_order_id = $2
             AND floor.code = $3 AND check_row.reversed_at IS NULL
           ORDER BY "checkedAt" DESC, id DESC`,
          [input.organizationId, jobCard.id, floorCode]
        ),
        readMaterialMovementWaits(pool, input.organizationId, floorCode, jobCardNumber),
      ])

      const productionControl = objectRecord(snapshotResult.rows[0]?.payload)
      const matchesJobCard = (row: Record<string, unknown>) =>
        payloadText(row, "jcNo", "jobCardNumber", "JobCardNo", "jobCard").toLowerCase()
          === jobCardNumber.toLowerCase()
      const planRows = objectRows(productionControl.machinePlanDetailRows)
        .filter(matchesJobCard)
      const dashboardSummary = objectRows(productionControl.productionDashboardRows)
        .find(matchesJobCard) ?? null
      const planningCalendar = objectRecord(productionControl.planningCalendar)
      const holidayDates = Array.isArray(planningCalendar.holidayDates)
        ? planningCalendar.holidayDates.map(String)
        : []
      const workingDates = Array.isArray(planningCalendar.workingDates)
        ? planningCalendar.workingDates.map(String)
        : []
      const workOrderSource = objectRecord(jobCard.workOrderSource)
      const itemSource = objectRecord(jobCard.itemSource)
      const deliveryTarget = normalizeDeliveryTargets({
        jobCardOverrideWorkingDays: optionalWorkingDays(
          workOrderSource.deliveryTargetWorkingDaysAfterRmOverride
        ),
        productDefaultWorkingDays: optionalWorkingDays(
          itemSource.deliveryTargetWorkingDaysAfterRm
        ),
      })
      const material = rawMaterialSummary(
        receiptsResult.rows,
        readRequiredRawMaterialKg(workOrderSource.requiredRmKg)
      )
      const [materialBalance] = await readJobCardMaterialBalances(pool, input.organizationId, undefined, String(jobCard.id))
      const setupTimings = setupTimingsResult.rows.map((row) => ({
        ...row,
        ...buildSetupTiming({
          productionStartedAt: row.productionStartedAt
            ? String(row.productionStartedAt)
            : null,
          qualityApprovedAt: row.qualityApprovedAt
            ? String(row.qualityApprovedAt)
            : null,
          settingCompletedAt: row.settingCompletedAt
            ? String(row.settingCompletedAt)
            : null,
          settingStartedAt: row.settingStartedAt
            ? String(row.settingStartedAt)
            : null,
          targetSetupMinutes: row.targetSetupMinutes == null
            ? null
            : Number(row.targetSetupMinutes),
        }),
      }))
      const plannerMovements = plannerMovementsResult.rows.map((row) => {
        const evidence = objectRecord(row.evidence)
        const actionType = normalizePlannerMovementActionType(row.actionType)
        const hasSessionSettlement = [
          "machine_shift",
          "machine_shift_interruption",
          "machine_unavailable",
          "priority_interruption",
        ].includes(actionType)
        const evidenceReferences = Array.isArray(evidence.sessionReferences)
          ? evidence.sessionReferences.map(String).filter(Boolean)
          : []
        const settlementReferences = Array.isArray(row.settlementSessionReferences)
          ? row.settlementSessionReferences.map(String).filter(Boolean)
          : []
        return buildPlannerMovementRecord({
          actionType,
          activeSessionReference: evidence.openSessionReference
            ? String(evidence.openSessionReference)
            : null,
          decisionId: String(row.decisionId ?? ""),
          downtimeOpen: evidence.hasOpenDowntime === true,
          eventTime: String(row.eventTime ?? ""),
          fromMachineNumber: row.fromMachineNumber
            ? String(row.fromMachineNumber)
            : null,
          reason: row.reason ? String(row.reason) : null,
          recordedByName: row.recordedByName
            ? String(row.recordedByName)
            : null,
          sessionReferences: hasSessionSettlement
            ? evidenceReferences.length
              ? evidenceReferences
              : settlementReferences
            : [],
          settledAt: hasSessionSettlement && evidence.settledAt
            ? String(evidence.settledAt)
            : hasSessionSettlement && row.settlementSettledAt
              ? String(row.settlementSettledAt)
              : null,
          settledGoodPieces: hasSessionSettlement
            ? Number(evidence.finishedQuantity ?? row.settlementGoodPieces ?? 0)
            : 0,
          setupNumber: row.setupNumber ? String(row.setupNumber) : null,
          toMachineNumber: row.toMachineNumber
            ? String(row.toMachineNumber)
            : null,
        })
      })
      const openSessionsNeedCurrentBreaks = sessionsResult.rows.some((row) =>
        row.status === "open" && savedBreaks(objectRecord(row.sessionPayload)) === null
      )
      let currentBreaks: ProductionBreak[] = []
      if (openSessionsNeedCurrentBreaks) {
        const client = await pool.connect()
        try {
          currentBreaks = await readProductionBreaks(client, input.organizationId, floorCode)
        } finally {
          client.release()
        }
      }
      const now = new Date()
      const sessions = sessionsResult.rows.map((row): Record<string, unknown> => {
        const { sessionPayload, downtimeIntervals: events, ...session } = row
        if (row.status !== "open") {
          return {
            ...session,
            downtime_minutes: closedSessionDowntimeMinutes(
              Number(row.downtime_minutes ?? 0), objectRecord(sessionPayload)
            ),
          }
        }
        const startedAt = new Date(String(row.started_at))
        const timing = productionSessionTiming({
          breaks: savedBreaks(objectRecord(sessionPayload)) ?? currentBreaks,
          cycleTimeSeconds: Number(row.cycle_time_seconds),
          downtime: downtimeIntervals(events, now),
          downtimeMinutes: Number(row.downtime_minutes),
          endedAt: now,
          startedAt,
        })
        return {
          ...session,
          downtime_minutes: timing.downtimeMinutes,
          runtime_minutes: timing.runtimeMinutes,
        }
      })
      const sessionRows = sessions.map((row) => ({
        ...row,
        downtimeMinutes: Number(row.downtime_minutes ?? 0),
        endedAt: row.ended_at ? String(row.ended_at) : null,
        goodPieces: Number(row.quantity_good ?? 0),
        rejectedPieces: Number(row.quantity_rejected ?? 0),
        runtimeMinutes: Number(row.runtime_minutes ?? 0),
        setupNumber: String(row.setup_number ?? ""),
        startedAt: row.started_at ? String(row.started_at) : null,
        totalPieces: Number(row.total_pieces ?? 0),
      }))
      const legacySessionRows = legacyEntriesResult.rows.map((row) => ({
        downtimeMinutes: 0,
        endedAt: row.endedAt || row.recordedAt
          ? String(row.endedAt ?? row.recordedAt)
          : null,
        goodPieces: Number(row.goodPieces ?? 0),
        rejectedPieces: Number(row.rejectedPieces ?? 0),
        runtimeMinutes: 0,
        setupNumber: String(row.setupNumber ?? ""),
        startedAt: row.startedAt || row.productionDate || row.recordedAt
          ? String(row.startedAt ?? row.productionDate ?? row.recordedAt)
          : null,
        totalPieces: Number(row.goodPieces ?? 0) + Number(row.rejectedPieces ?? 0),
      }))
      const standardizedPlans = planRows.map((row) => ({
        plannedProductionEndDate: payloadText(row, "plannedProductionEndDate", "productionEndDate"),
        plannedProductionStartDate: payloadText(row, "plannedProductionStartDate", "productionStartDate"),
        setupNumber: payloadText(row, "setupNo", "setupNumber"),
      }))
      const analyticsSummary = buildJobCardAnalytics({
        downtimeEvents: eventsResult.rows
          .filter((row) => ["downtime", "downtime_started"].includes(String(row.eventType)))
          .map((row) => ({
            durationMinutes: Number(row.durationMinutes ?? 0),
            reasonCode: String(row.reasonCode ?? ""),
            reasonName: String(row.reasonName ?? ""),
            setupNumber: String(row.setupNumber ?? ""),
          })),
        finalSetupNumber: typeof jobCard.finalSetupNumber === "string" ? jobCard.finalSetupNumber : null,
        firstSetupNumber: setupsResult.rows.length
          ? String(setupsResult.rows[0]?.setupNumber ?? "") || null
          : null,
        orderedQuantity: Number(jobCard.orderedQuantity ?? 0),
        planRows: standardizedPlans,
        setupNumbers: setupsResult.rows.map((row) => String(row.setupNumber)),
        sessions: [...sessionRows, ...legacySessionRows],
      })
      const materialYield = buildMaterialYield({
        actualGoodPieces: analyticsSummary.actualGoodPieces,
        actualProducedPieces: analyticsSummary.materialOutputPieces,
        blankPieceWeightGrams,
        orderedQuantity: Number(jobCard.orderedQuantity ?? 0),
        receivedKg: material.receivedKg,
        rejectedPieces: analyticsSummary.rejectedPieces,
        remainingKg: material.remainingKg,
      })
      const delivery = buildDeliveryPerformance({
        actualOrProjectedDate: payloadText(
          dashboardSummary ?? {},
          "dispatchedDate",
          "currentProbableDispatchDate"
        ),
        asOfDate: new Date().toISOString(),
        holidayDates,
        workingDates,
        rawMaterialCompleteDate: material.rawMaterialCompleteDate,
        targetWorkingDays: deliveryTarget.effectiveWorkingDays,
      })
      const analytics = {
        ...analyticsSummary,
        plannedEndDate: payloadText(dashboardSummary ?? {}, "currentProbableDispatchDate") || null,
        plannedEndWorkingHours: typeof dashboardSummary?.currentProbableDispatchWorkingHours === "number"
          ? dashboardSummary.currentProbableDispatchWorkingHours : null,
        delivery,
        deliveryTarget,
        legacyEntryCount: legacyEntriesResult.rows.length,
        material: {
          ...material,
          ...materialYield,
          rejectedKg: materialBalance?.rejectedKg ?? 0,
          usableKg: materialBalance?.usableKg ?? material.receivedKg,
          pendingKg: materialBalance?.pendingKg ?? null,
          receiptSufficient: materialBalance?.receiptSufficient ?? false,
          shortAccepted: materialBalance?.shortAccepted ?? false,
          acceptance: materialBalance?.acceptance ?? null,
        },
        sessionCount: sessionsResult.rows.length,
        setupTimings,
      }
      const legacyEntryEvents = legacyEntriesResult.rows.map((row) => ({
        detail: `Production entry · ${Number(row.rejectedPieces ?? 0)} rejected`,
        enteredByName: row.enteredByName,
        eventTime: row.endedAt ?? row.recordedAt,
        recordedAt: row.recordedAt,
        eventType: "production_entry",
        machineNumber: row.machineNumber,
        operatorCode: row.operatorCode,
        quantity: Number(row.goodPieces ?? 0) + Number(row.rejectedPieces ?? 0),
        setupNumber: row.setupNumber,
      }))
      const plannerMovementEvents = plannerMovements.map((movement) => ({
        detail: [
          movement.actionLabel,
          movement.fromMachineNumber && movement.toMachineNumber
            ? `${movement.fromMachineNumber} → ${movement.toMachineNumber}`
            : movement.fromMachineNumber,
          movement.reason,
          movement.sessionReferences.length
            ? `Settled by ${movement.sessionReferences.join(", ")}`
            : movement.downtimeOpen && movement.activeSessionReference
              ? `Downtime open on ${movement.activeSessionReference}`
              : null,
        ].filter(Boolean).join(" · "),
        enteredByName: movement.recordedByName,
        eventTime: movement.eventTime,
        recordedAt: movement.eventTime,
        eventType: `planner_${movement.actionType}`,
        machineNumber: movement.toMachineNumber ?? movement.fromMachineNumber,
        quantity: movement.settledGoodPieces || null,
        setupNumber: movement.setupNumber,
      }))
      const eventLog = [
        ...eventsResult.rows,
        ...legacyEntryEvents,
        ...workflowResult.rows,
        ...plannerMovementEvents,
      ].sort((left, right) =>
        eventTimeMs(right.eventTime) - eventTimeMs(left.eventTime)
      )

      return {
        analytics,
        rootJobCardNumber: revision.rootJobCardNumber,
        selectedRevisionReference: jobCardNumber,
        revisions,
        revisionHistory,
        dashboardSummary,
        events: eventLog,
        jobCard: {
          ...jobCard,
          id: String(jobCard.id),
          casting: casting > 0 ? String(casting) : null,
          effectiveRouteSource: changedRouteId && selectedRoute?.id === changedRouteId
            ? "route_change"
            : explicitRouteId && selectedRoute?.id === explicitRouteId
              ? "planner_selected"
            : selectedRoute
              ? "single_active_route"
              : "planner_required",
        },
        legacyProductionEntries: legacyEntriesResult.rows,
        planRows,
        plannerMovements,
        productionFloorCode: floorCode,
        qualityRecords: qualityRecordsResult.rows,
        rawMaterialReceipts: receiptsResult.rows,
        materialMovementWaits,
        routes: routesResult.rows.map((route) => ({
          ...route,
          selected: route.id === selectedRoute?.id,
        })),
        sessions,
        setups: setupsResult.rows,
        setupTimings,
      }
    },

    async readProductionSessionState(input: {
      organizationId: string
      productionFloorCode?: string
      sessionId?: string
      startDate?: string
      endDate?: string
      status?: "closed" | "open"
      efficiencyFlagsOnly?: boolean
      limit?: number
      offset?: number
      includeEvents?: boolean
      unfinished?: boolean
      knownSourceRevision?: string | null
      identity?: readonly string[]
    }) {
      return transaction(pool, async client => {
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        const floor = normalizeProductionFloorCode(input.productionFloorCode)
        const clock = await client.query<{ bucket: string | null }>(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM manufacturing.production_sessions session
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
            WHERE session.organization_id = $1 AND floor.code = $2
              AND session.status = 'open' AND session.reversed_at IS NULL
              AND NOT $3::boolean)
            THEN floor(extract(epoch FROM transaction_timestamp()) / 60)::text END AS bucket`,
          [input.organizationId, floor, input.efficiencyFlagsOnly ?? false])
        const sourceRevision = await readDashboardSourceRevision(client, input.organizationId, floor,
          ["sessions", "productionEntries", "employee", "machine_master", "route", "work_order", "production_break_schedule"], {
            sessionId: input.sessionId, startDate: input.startDate, endDate: input.endDate,
            status: input.status, efficiencyFlagsOnly: input.efficiencyFlagsOnly,
            limit: input.limit, offset: input.offset, unfinished: input.unfinished,
            includeEvents: input.includeEvents, grants: input.identity, minute: clock.rows[0]!.bucket,
          })
        if (input.knownSourceRevision === sourceRevision)
          return { productionFloorCode: floor, sourceRevision, notModified: true, rows: null, events: null }
        const sessions = await this.readProductionSessions(input, client)
        const events = input.includeEvents ? await this.readProductionSessionEvents(input, client) : null
        const employeeRevision = await readDashboardSourceRevision(client, input.organizationId, floor, ["employee"])
        return { ...sessions, sourceRevision, employeeRevision, notModified: false, events: events?.rows ?? null }
      })
    },

    async readAccidentStoreOptions(organizationId: string) {
      const [units, consumables] = await Promise.all([
        pool.query<{
          assetCode: string
          assetName: string
          holderName: string | null
          status: string
          storeCode: string
          typeCode: string
        }>(
          `SELECT asset.asset_code AS "assetCode", item.type_code AS "typeCode",
             item.asset_name AS "assetName", asset.status,
             asset.current_holder_name AS "holderName", accountable.code AS "storeCode"
           FROM store.assets asset
           JOIN store.item_types item ON item.id = asset.item_type_id
           JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
           WHERE asset.organization_id = $1 AND item.active
             AND asset.status NOT IN ('LOST', 'SCRAPPED')
           ORDER BY asset.asset_code`,
          [organizationId]
        ),
        pool.query<{
          assetName: string
          id: string
          typeCode: string
          unit: string
        }>(
          `SELECT id, type_code AS "typeCode", asset_name AS "assetName", unit
           FROM store.item_types
           WHERE organization_id = $1 AND active AND tracking_mode = 'CONSUMABLE'
           ORDER BY type_code`,
          [organizationId]
        ),
      ])
      return { units: units.rows, consumables: consumables.rows }
    },

    async readProductionSessions(input: {
      efficiencyFlagsOnly?: boolean
      endDate?: string
      limit?: number
      offset?: number
      organizationId: string
      productionFloorCode?: string
      sessionId?: string
      startDate?: string
      status?: "closed" | "open"
      // With startDate: also keep older sessions the floor still acts on.
      unfinished?: boolean
      // Matches reference, machine, job card, part or operator.
      search?: string
    }, queryClient?: PoolClient) {
      const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? 500), 1), 500)
      const offset = Math.max(Math.trunc(input.offset ?? 0), 0)
      const result = await (queryClient ?? pool).query<Record<string, unknown>>(
        `
          SELECT session.id, session.row_version AS "rowVersion",
            session.session_reference AS "sessionReference",
            session.daily_sequence AS "dailySequence",
            session.status,
            session.production_date::text AS "productionDate",
            session.shift,
            session.measurement_method AS "measurementMethod",
            session.status = 'closed'
              AND session.measurement_method = 'weight'
              AND session.gross_weight_kg IS NULL AS "outputPending",
            session.started_at AS "startedAt",
            session.ended_at AS "endedAt",
            session.end_reason AS "endReason",
            session.start_count AS "startCount",
            session.end_count AS "endCount",
            session.carried_from_session_id AS "carriedFromSessionId",
            session.gross_weight_kg AS "grossWeightKg",
            session.crate_count AS "crateCount",
            session.crate_weight_kg AS "crateWeightKg",
            session.net_weight_kg AS "netWeightKg",
            session.piece_weight_grams AS "pieceWeightGrams",
            session.cycle_time_seconds AS "cycleTimeSeconds",
            session.total_pieces AS "totalPieces",
            session.quantity_good AS "goodPieces",
            session.quantity_rejected AS "rejectedPieces",
            session.source_payload AS "sessionPayload",
            session.work_order_id AS "workOrderId",
            session.operation_setup_id AS "operationSetupId",
            target.pieces AS "targetPieces",
            session.source_payload->'efficiencyFlagReview' AS "efficiencyFlagReview",
            session.job_card_number_snapshot AS "jobCardNumber",
            item.uid AS "partCode",
            session.option_number_snapshot AS "optionNumber",
            session.setup_number_snapshot AS "setupNumber",
            session.machine_number_snapshot AS "machineNumber",
            session.operator_code_snapshot AS "operatorCode",
            session.operator_name_snapshot AS "operatorName",
            starter.name AS "startedByName",
            session.started_by_role AS "startedByRole",
            closer.name AS "closedByName",
            session.closed_by_role AS "closedByRole",
            GREATEST(
              floor(extract(epoch FROM (COALESCE(session.ended_at, now()) - session.started_at)) / 60),
              0
            )::integer AS "elapsedMinutes",
            GREATEST(
              floor(extract(epoch FROM (COALESCE(session.ended_at, now()) - session.started_at)) / 60)
                - COALESCE(downtime.minutes, 0),
              0
            )::integer AS "runtimeMinutes",
            COALESCE(downtime.minutes, 0) AS "downtimeMinutes",
            COALESCE(downtime.has_open, false) AS "hasOpenDowntime",
            COALESCE(
              downtime.has_open_breakdown, false
            ) AS "hasOpenBreakdownDowntime",
            COALESCE(downtime.rows, '[]'::jsonb) AS "downtimeEvents",
            COALESCE(rejection.rows, '[]'::jsonb) AS "rejectionEvents"
          FROM manufacturing.production_sessions session
          JOIN manufacturing.work_orders work_order
            ON work_order.id = session.work_order_id
          JOIN catalog.items item ON item.id = work_order.item_id
          JOIN manufacturing.route_options route
            ON route.id = session.route_option_id
          JOIN manufacturing.operation_setups setup
            ON setup.id = session.operation_setup_id
          JOIN catalog.machines machine ON machine.id = session.machine_id
          JOIN manufacturing.production_floors floor
            ON floor.id = machine.production_floor_id
          JOIN workforce.employees employee
            ON employee.id = session.operator_employee_id
          LEFT JOIN identity.users starter
            ON starter.id = session.started_by_user_id
          LEFT JOIN identity.users closer
            ON closer.id = session.closed_by_user_id
          LEFT JOIN manufacturing.production_entries production_entry
            ON production_entry.id = session.production_entry_id
          LEFT JOIN LATERAL (
            SELECT COALESCE(sum(COALESCE(
                event.duration_minutes,
                GREATEST(
                  floor(extract(epoch FROM (now() - event.started_at)) / 60),
                  0
                )::integer
              )), 0) AS minutes,
              COALESCE(bool_or(event.ended_at IS NULL), false) AS has_open,
              COALESCE(bool_or(
                event.ended_at IS NULL
                AND NULLIF(
                  event.source_payload->>'maintenanceTaskKey', ''
                ) IS NOT NULL
              ), false) AS has_open_breakdown,
              jsonb_agg(jsonb_build_object(
                'id', event.id,
                'reasonCode', event.reason_code,
                'reasonName', event.reason_name,
                'startedAt', event.started_at,
                'endedAt', event.ended_at,
                'durationMinutes', event.duration_minutes,
                'updatedAt', event.updated_at,
                'endOutcome', event.end_outcome,
                'carryResolvedAt', event.carry_forward_resolved_at,
                'breakdownLinked', NULLIF(
                  event.source_payload->>'maintenanceTaskKey', ''
                ) IS NOT NULL,
                'accident', event.source_payload->'accident',
                'enteredRole', event.entered_role,
                'isOpen', event.ended_at IS NULL
              ) ORDER BY event.started_at) AS rows
            FROM manufacturing.production_session_downtime_events event
            WHERE event.production_session_id = session.id
              AND event.reversed_at IS NULL
          ) downtime ON true
          CROSS JOIN LATERAL (
            SELECT CASE
              WHEN production_entry.source_payload ? 'targetQty'
                THEN (production_entry.source_payload->>'targetQty')::bigint
              WHEN session.cycle_time_seconds > 0 THEN floor(
                GREATEST(
                  floor(extract(epoch FROM (COALESCE(session.ended_at, now()) - session.started_at)) / 60)
                    - COALESCE(downtime.minutes, 0),
                  0
                ) * 60 / session.cycle_time_seconds
              )::bigint
              ELSE 0
            END AS pieces
          ) target
          LEFT JOIN LATERAL (
            SELECT jsonb_agg(jsonb_build_object(
              'id', event.id,
              'quantity', event.quantity,
              'typeCode', event.type_code,
              'typeName', event.type_name,
              'reasonCode', event.reason_code,
              'reasonName', event.reason_name,
              'remarkCode', event.remark_code,
              'remarkName', event.remark_name,
              'recordedAt', event.recorded_at
            ) ORDER BY event.recorded_at) AS rows
            FROM manufacturing.production_session_rejection_events event
            WHERE event.production_session_id = session.id
              AND event.reversed_at IS NULL
          ) rejection ON true
          WHERE session.organization_id = $1 AND floor.code = $2
            AND session.reversed_at IS NULL
            AND ($3::uuid IS NULL OR session.id = $3::uuid)
            AND ($4::date IS NULL OR session.production_date >= $4::date OR ($10::boolean AND (
              session.status = 'open'
              OR (session.measurement_method = 'weight' AND session.gross_weight_kg IS NULL)
              -- Latest closed session per machine seeds the next start count.
              OR (session.status = 'closed' AND NOT EXISTS (
                SELECT 1 FROM manufacturing.production_sessions later
                WHERE later.machine_id = session.machine_id AND later.status = 'closed'
                  AND later.reversed_at IS NULL AND later.ended_at > session.ended_at))
              -- Unresolved carried downtime plus the machine's later sessions.
              OR EXISTS (
                SELECT 1 FROM manufacturing.production_session_downtime_events carried
                JOIN manufacturing.production_sessions carried_session
                  ON carried_session.id = carried.production_session_id
                WHERE carried_session.machine_id = session.machine_id
                  AND carried_session.reversed_at IS NULL AND carried.reversed_at IS NULL
                  AND carried.end_outcome = 'shift_end_unresolved'
                  AND carried.carry_forward_resolved_at IS NULL
                  AND carried_session.started_at <= session.started_at)
            )))
            AND ($5::date IS NULL OR session.production_date <= $5::date)
            AND ($6::text IS NULL OR session.status = $6)
            AND (NOT $9::boolean OR (
              session.status = 'closed'
              AND NOT (session.measurement_method = 'weight' AND session.gross_weight_kg IS NULL)
              AND target.pieces > 0 AND session.total_pieces > target.pieces
              AND NULLIF(btrim(session.source_payload->'efficiencyFlagReview'->>'comment'), '') IS NULL
            ))
            AND ($11::text IS NULL OR concat_ws(' ', session.session_reference,
              session.machine_number_snapshot, session.job_card_number_snapshot, item.uid,
              session.operator_code_snapshot, session.operator_name_snapshot) ILIKE '%' || $11 || '%')
          ORDER BY session.started_at DESC, machine.machine_number, session.id
          LIMIT $7 OFFSET $8
        `,
        [
          input.organizationId,
          floorCode,
          input.sessionId || null,
          input.startDate || null,
          input.endDate || null,
          input.status || null,
          limit,
          offset,
          input.efficiencyFlagsOnly ?? false,
          input.unfinished ?? false,
          input.search?.trim() || null,
        ]
      )
      const numericKeys = [
        "startCount",
        "endCount",
        "grossWeightKg",
        "crateCount",
        "crateWeightKg",
        "netWeightKg",
        "pieceWeightGrams",
        "cycleTimeSeconds",
        "totalPieces",
        "goodPieces",
        "rejectedPieces",
        "targetPieces",
        "downtimeMinutes",
        "elapsedMinutes",
        "runtimeMinutes",
      ] as const
      let currentBreaks: ProductionBreak[] = []
      {
        const client = queryClient ?? await pool.connect()
        try {
          currentBreaks = await readProductionBreaks(
            client, input.organizationId, floorCode
          )
        } finally {
          if (!queryClient) client.release()
        }
      }
      const releaseBlocks = await readMaterialReleaseBlocks(queryClient ?? pool, input.organizationId,
        [...new Map(result.rows.map(row => [`${row.workOrderId}|${row.operationSetupId}`,
          { workOrderId: String(row.workOrderId), setupId: String(row.operationSetupId) }])).values()])
      const now = new Date()
      return {
        limit,
        offset,
        productionFloorCode: floorCode,
        breakSchedule: currentBreaks,
        rows: result.rows.map((row) => {
          const { sessionPayload, workOrderId, operationSetupId, ...mapped } = row
          mapped.materialReleaseBlockedReason = releaseBlocks.get(`${workOrderId}|${operationSetupId}`) ?? null
          for (const key of numericKeys) {
            mapped[key] = row[key] === null ? null : Number(row[key] ?? 0)
          }
          const payload = objectRecord(sessionPayload)
          if (payload.weighings) mapped.weighings = payload.weighings
          if (payload.cycleBasis === "weight_batch") {
            mapped.cycleBasis = "weight_batch"
            mapped.batchWeightKg = Number(payload.batchWeightKg)
            mapped.batchTimeMinutes = Number(payload.batchTimeMinutes)
          }
          if (row.status === "closed") {
            mapped.breakMinutes = Number(payload.breakMinutes ?? 0)
            mapped.downtimeMinutes = closedSessionDowntimeMinutes(
              Number(row.downtimeMinutes), payload
            )
            if (payload.runtimeMinutes !== undefined) {
              mapped.runtimeMinutes = Number(payload.runtimeMinutes)
            }
          } else {
            const startedAt = new Date(String(row.startedAt))
            const timing = productionSessionTiming({
              breaks: savedBreaks(payload) ?? currentBreaks,
              cycleTimeSeconds: Number(row.cycleTimeSeconds),
              downtime: downtimeIntervals(row.downtimeEvents, now),
              downtimeMinutes: Number(row.downtimeMinutes),
              endedAt: now,
              startedAt,
            })
            mapped.breakMinutes = timing.breakMinutes
            mapped.downtimeMinutes = timing.downtimeMinutes
            mapped.elapsedMinutes = timing.elapsedMinutes
            mapped.runtimeMinutes = timing.runtimeMinutes
            Object.assign(mapped, productionSessionShiftTarget({
              productionDate: String(row.productionDate).slice(0, 10),
              productionFloorCode: floorCode,
              shift: String(row.shift),
              startedAt,
              cycleTimeSeconds: Number(row.cycleTimeSeconds),
              breaks: savedBreaks(payload) ?? currentBreaks,
              downtime: downtimeIntervals(row.downtimeEvents, now),
            }))
          }
          return mapped
        }),
      }
    },

    async readProductionSessionEvents(input: {
      endDate?: string
      limit?: number
      offset?: number
      organizationId: string
      productionFloorCode?: string
      sessionId?: string
      startDate?: string
    }, queryClient?: PoolClient) {
      const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? 250), 1), 500)
      const offset = Math.max(Math.trunc(input.offset ?? 0), 0)
      const result = await (queryClient ?? pool).query<Record<string, unknown>>(
        `
          WITH events AS (
            SELECT organization_id, production_floor_code,
              production_session_id AS "sessionId",
              session_reference AS "sessionReference",
              production_date AS "productionDate", shift,
              machine_number AS "machineNumber",
              job_card_number AS "jobCardNumber",
              part_code AS "partCode",
              option_number AS "optionNumber",
              setup_number AS "setupNumber",
              operator_code AS "operatorCode",
              operator_name AS "operatorName",
              event_type AS "eventType", event_time AS "eventTime",
              started_at AS "startedAt", ended_at AS "endedAt",
              duration_minutes AS "durationMinutes",
              reason_code AS "reasonCode", reason_name AS "reasonName",
              quantity, entered_by_name AS "enteredByName",
              entered_role AS "enteredRole", recorded_at AS "recordedAt"
            FROM reporting.production_event_log

            UNION ALL

            SELECT session.organization_id, floor.code,
              session.id, session.session_reference, session.production_date,
              session.shift, session.machine_number_snapshot,
              session.job_card_number_snapshot, session.part_code_snapshot,
              session.option_number_snapshot, session.setup_number_snapshot,
              session.operator_code_snapshot, session.operator_name_snapshot,
              CASE WHEN correction.source_table = 'production_session_reversal' THEN 'session_deleted'
                WHEN correction.source_table = 'production_session_efficiency_flag'
                THEN 'efficiency_flag_closed' ELSE 'session_correction' END,
              correction.occurred_at,
              correction.occurred_at, NULL::timestamptz, NULL::integer,
              correction.metadata->>'correctionType', correction.reason,
              NULL::integer, actor.name,
              COALESCE(correction.metadata->>'enteredRole', 'correction'),
              correction.occurred_at
            FROM audit.events correction
            JOIN manufacturing.production_sessions session
              ON session.id = correction.target_id
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor
              ON floor.id = machine.production_floor_id
            LEFT JOIN identity.users actor ON actor.id = correction.actor_user_id
            WHERE correction.target_schema = 'manufacturing'
              AND correction.target_table = 'production_sessions'
              AND correction.event_type LIKE 'production.session.%'
              AND correction.source_table IN ('production_session_correction', 'production_session_efficiency_flag', 'production_session_reversal')
              AND (session.reversed_at IS NULL OR correction.source_table = 'production_session_reversal')

            UNION ALL

            SELECT session.organization_id, floor.code,
              session.id, session.session_reference, session.production_date,
              session.shift, session.machine_number_snapshot,
              session.job_card_number_snapshot, session.part_code_snapshot,
              session.option_number_snapshot, session.setup_number_snapshot,
              session.operator_code_snapshot, session.operator_name_snapshot,
              'downtime_correction', correction.occurred_at,
              correction.occurred_at, NULL::timestamptz, NULL::integer,
              correction.metadata->>'action',
              concat(correction.reason, ' · Previous: ',
                correction.before_state->>'reason_name', ' (',
                to_char((correction.before_state->>'started_at')::timestamptz
                  AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI'), '–',
                to_char((correction.before_state->>'ended_at')::timestamptz
                  AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI'), ' IST)'),
              NULL::integer, actor.name, 'correction', correction.occurred_at
            FROM audit.events correction
            JOIN manufacturing.production_session_downtime_events downtime
              ON downtime.id = correction.target_id
            JOIN manufacturing.production_sessions session
              ON session.id = downtime.production_session_id
            JOIN catalog.machines machine ON machine.id = session.machine_id
            JOIN manufacturing.production_floors floor
              ON floor.id = machine.production_floor_id
            LEFT JOIN identity.users actor ON actor.id = correction.actor_user_id
            WHERE correction.target_schema = 'manufacturing'
              AND correction.target_table = 'production_session_downtime_events'
              AND correction.event_type = 'production.session.downtime_corrected'
              AND session.reversed_at IS NULL
          )
          SELECT "sessionId", "sessionReference", "productionDate", shift,
            "machineNumber", "jobCardNumber",
            COALESCE((SELECT item.uid FROM manufacturing.production_sessions session
              JOIN manufacturing.work_orders work_order ON work_order.id = session.work_order_id
              JOIN catalog.items item ON item.id = work_order.item_id
              WHERE session.id = events."sessionId" AND session.organization_id = $1), "partCode") AS "partCode",
            "optionNumber",
            "setupNumber", "operatorCode", "operatorName", "eventType",
            "eventTime", "startedAt", "endedAt", "durationMinutes",
            "reasonCode", "reasonName", quantity, "enteredByName",
            "enteredRole", "recordedAt"
          FROM events
          WHERE organization_id = $1 AND production_floor_code = $2
            AND ($3::uuid IS NULL OR "sessionId" = $3::uuid)
            AND ($4::date IS NULL OR "productionDate" >= $4::date)
            AND ($5::date IS NULL OR "productionDate" <= $5::date)
          ORDER BY "eventTime" DESC, "recordedAt" DESC
          LIMIT $6 OFFSET $7
        `,
        [
          input.organizationId,
          floorCode,
          input.sessionId || null,
          input.startDate || null,
          input.endDate || null,
          limit,
          offset,
        ]
      )
      return { limit, offset, productionFloorCode: floorCode, rows: result.rows }
    },

    async upsertProductionCard(input: {
      actorUserId?: string | null
      cardNumber: string
      jobCardNumber: string
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
    }) {
      return transaction(pool, async (client) => {
        const cardNumber = requiredText(input.cardNumber, "Production card")
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.productionFloorCode
        )
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('production.card'), hashtext(lower($1)))",
          [cardNumber]
        )
        const existing = await client.query<{
          id: string
          source_payload: Record<string, unknown> | null
        }>(
          `
            SELECT id, source_payload FROM manufacturing.production_cards
            WHERE organization_id = $1 AND lower(card_number) = lower($2)
            FOR UPDATE
          `,
          [input.organizationId, cardNumber]
        )
        const payload = mergeProductionCardPayload(
          existing.rows[0]?.source_payload ?? {},
          input.payload
        )
        const card = existing.rows[0]
          ? await client.query<{ id: string }>(
              `
                UPDATE manufacturing.production_cards
                SET work_order_id = $1, route_option_id = $2,
                  issued_on = COALESCE(migration.try_date($3), issued_on),
                  source_payload = $4, updated_by_user_id = $5,
                  updated_at = now(), row_version = row_version + 1
                WHERE id = $6
                RETURNING id
              `,
              [
                workOrder.work_order_id,
                workOrder.route_option_id,
                String(payload.prodDate ?? ""),
                payload,
                input.actorUserId ?? null,
                existing.rows[0].id,
              ]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO manufacturing.production_cards (
                  organization_id, card_number, work_order_id,
                  route_option_id, status, issued_on, created_by_user_id,
                  updated_by_user_id, source_system, source_table,
                  source_id, source_payload
                )
                VALUES ($1, $2, $3, $4, 'Open',
                  COALESCE(migration.try_date($5), current_date), $6, $6,
                  'mrm-dashboard', 'production_card', $7, $8)
                RETURNING id
              `,
              [
                input.organizationId,
                cardNumber,
                workOrder.work_order_id,
                workOrder.route_option_id,
                String(payload.prodDate ?? ""),
                input.actorUserId ?? null,
                randomUUID(),
                payload,
              ]
            )
        const setupId = await operationSetupForCode(
          client,
          workOrder.route_option_id,
          String(payload.setupNo ?? "")
        )
        const machineId = await machineIdFor(
          client,
          input.organizationId,
          String(payload.machine ?? ""),
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        await client.query(
          `
            INSERT INTO manufacturing.production_card_events (
              organization_id, production_card_id, event_type,
              operation_setup_id, machine_id, actor_user_id, details,
              source_system, source_table, source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7,
              'mrm-dashboard', 'production_card_event', $8, $7)
          `,
          [
            input.organizationId,
            card.rows[0]!.id,
            String(payload.cardEntryKind || "production"),
            setupId,
            machineId,
            input.actorUserId ?? null,
            payload,
            randomUUID(),
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return card.rows[0]!
      })
    },

    async recordProductionEntry(input: {
      actorUserId?: string | null
      jobCardNumber: string
      machineNumber?: string | null
      operationSetupCode?: string | null
      operatorCode?: string | null
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
      requiredProductionFloorCode?: ProductionFloorCode
      productionDate: string
      quantityGood: number
      quantityRejected: number
      shift?: string | null
      sourceId?: string
    }) {
      return transaction(pool, async (client) => {
        if (input.quantityGood < 0 || input.quantityRejected < 0) {
          throw new Error("Production quantities cannot be negative.")
        }
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.productionFloorCode
        )
        if (input.requiredProductionFloorCode && productionFloorCodeForRecord({ sourcePayload: workOrder.source_payload }) !== input.requiredProductionFloorCode) {
          throw new ProductionUnitAccessError("This Job Card belongs to another Production Unit.")
        }
        const setupId = await operationSetupForCode(
          client,
          workOrder.route_option_id,
          input.operationSetupCode
        )
        const machineId = await machineIdFor(
          client,
          input.organizationId,
          input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        if (setupId && machineId) {
          await assertEarlyDownstreamWip(client, {
            workOrderId: workOrder.work_order_id,
            operationSetupId: setupId,
            machineId,
            requestedTotalPieces: input.quantityGood + input.quantityRejected,
          })
        }
        const employeeId = await employeeIdFor(
          client,
          input.organizationId,
          input.operatorCode
        )
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.production_entries (
              organization_id, work_order_id, route_option_id,
              operation_setup_id, machine_id, operator_employee_id,
              production_date, shift, quantity_good, quantity_rejected,
              started_at, completed_at, recorded_by_user_id,
              source_system, source_table, source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6,
              COALESCE(migration.try_date($7), current_date), $8, $9, $10,
              migration.try_timestamptz($11), migration.try_timestamptz($12),
              $13, 'mrm-dashboard', 'production_entry', $14, $15)
            ON CONFLICT (source_system, source_table, source_id)
            DO UPDATE SET source_payload = EXCLUDED.source_payload
            RETURNING id
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            workOrder.route_option_id,
            setupId,
            machineId,
            employeeId,
            input.productionDate,
            input.shift?.trim() || null,
            input.quantityGood,
            input.quantityRejected,
            String(input.payload.startTime ?? ""),
            String(input.payload.endTime ?? ""),
            input.actorUserId ?? null,
            input.sourceId?.trim() || randomUUID(),
            input.payload,
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return result.rows[0]!
      })
    },

    async recordShopFloorStage(input: {
      actorUserId?: string | null
      jobCardNumber: string
      machineNumber: string
      operationSetupCode: string
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
      stage: string
    }) {
      return transaction(pool, async (client) => {
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.productionFloorCode
        )
        if (!workOrder.route_option_id) {
          throw new Error("Select a route before saving shop-floor status.")
        }
        const setupId = await operationSetupForCode(
          client,
          workOrder.route_option_id,
          input.operationSetupCode
        )
        if (!setupId) throw new Error("Shop-floor setup is required.")
        const machineId = await machineIdFor(
          client,
          input.organizationId,
          input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        if (!machineId) throw new Error("Shop-floor machine is required.")
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.machine-setup-checklist'), hashtext($1))",
          [machineId]
        )
        const stage = canonicalStage(input.stage)
        if (stage === "resetting") {
          return sendBackForResetting(client, { ...input, workOrderId: workOrder.work_order_id,
            routeOptionId: workOrder.route_option_id, setupId, machineId })
        }
        if (stage === "item_complete") await assertMaterialCompletion(client, input.organizationId, workOrder.work_order_id)
        if (stageIsActive(stage)) await assertSetupMaterialWait(client, input.organizationId, workOrder.work_order_id, setupId, machineId)
        if (stage === "operator_started" || stage === "trial_pieces") {
          await assertEarlyDownstreamWip(client, {
            workOrderId: workOrder.work_order_id,
            operationSetupId: setupId,
            machineId,
          })
        }
        if (stage === "presetting") {
          throw new ShopFloorConflictError("Use Setting only. Refresh the task and complete Setting.")
        }
        if (stage === "raw_material_at_machine" && !String(input.payload.remark ?? "").trim()) {
          const completedAt = new Date(String(input.payload.completedAt ?? ""))
          const lateMinutes = await lateMaterialMovementMinutes(client, {
            workOrderId: workOrder.work_order_id, operationSetupId: setupId, machineId,
            floor: normalizeProductionFloorCode(input.productionFloorCode),
            at: Number.isNaN(completedAt.getTime()) ? new Date() : completedAt,
          })
          if (lateMinutes) {
            throw new ShopFloorConflictError(
              `RM is reaching the machine ${Math.floor(lateMinutes / 60)}h ${lateMinutes % 60}m after it was ready (limit ${materialMovementLimitMinutes} min). Type the reason for the delay in Remark and save again.`
            )
          }
        }
        if (["setting", "quality_approval", "trial_pieces", "trial_approval", "operator_started"].includes(stage)) {
          await assertToolingAvailable(client, { organizationId: input.organizationId,
            setupId, workOrderId: workOrder.work_order_id, machineId,
            floorCode: normalizeProductionFloorCode(input.productionFloorCode) })
        }
        const active = stageIsActive(stage)
        if (!active) {
          const openSession = await client.query<{ id: string }>(
            `
              SELECT id FROM manufacturing.production_sessions
              WHERE work_order_id = $1 AND (operation_setup_id = $2 OR operation_setup_id IS NULL)
                AND machine_id = $3 AND status = 'open'
                AND reversed_at IS NULL
              LIMIT 1
              FOR UPDATE
            `,
            [workOrder.work_order_id, setupId, machineId]
          )
          if (openSession.rows[0]) {
            throw new Error(
              "Close the production session with Item Complete before finishing the setup."
            )
          }
        }
        const current = await client.query<{
          id: string
          machine_id: string | null
          stage: string
          active: boolean
          updated_at: string
          stage_at: string | null
          tool_pieces: Record<string, string> | null
        }>(
          `
            SELECT id, machine_id, stage, active, updated_at::text AS updated_at,
              source_payload->>'completedAt' AS stage_at,
              source_payload->'toolPieces' AS tool_pieces
            FROM manufacturing.shop_floor_setup_state
            WHERE work_order_id = $1 AND route_option_id = $2
              AND operation_setup_id = $3
            ORDER BY (machine_id IS NOT DISTINCT FROM $4::uuid) DESC, updated_at DESC, id
            FOR UPDATE
          `,
          [workOrder.work_order_id, workOrder.route_option_id, setupId, machineId]
        )
        const existingOnMachine = current.rows.find((row) => row.machine_id === machineId)
        // Conventional units: Quality approval -> 20 pieces -> Quality approval of the 20 pieces -> Start machine.
        // A screen opened before this change could still offer Start machine straight after Quality approval.
        const stageOnMachine = existingOnMachine?.active ? existingOnMachine.stage : ""
        if (stage === "trial_pieces" || stage === "trial_approval") {
          const before = stage === "trial_pieces" ? "quality_approval" : "trial_pieces"
          if (!floorHasTrialPieces(normalizeProductionFloorCode(input.productionFloorCode)) || stageOnMachine !== before) {
            throw new ShopFloorConflictError(stage === "trial_pieces"
              ? "The 20 pieces can be recorded only after Quality approval. Refresh the tasks."
              : "Only 20 pieces waiting for Quality can be approved. Refresh the tasks.")
          }
        }
        if (stage === "operator_started" && String(input.payload.role ?? "").toLowerCase() !== "planner"
          && floorHasTrialPieces(normalizeProductionFloorCode(input.productionFloorCode))
          && ["quality_approval", "trial_pieces"].includes(stageOnMachine)
          && !(stageOnMachine === "quality_approval"
            && approvedBeforeTrialPieces(existingOnMachine?.stage_at || existingOnMachine?.updated_at))) {
          throw new ShopFloorConflictError(stageOnMachine === "quality_approval"
            ? "Produce 20 pieces and get them approved by Quality before starting the machine. Refresh the tasks."
            : "Quality must approve the 20 pieces before starting the machine. Refresh the tasks.")
        }
        const checklistContext = {
          organizationId: input.organizationId,
          productionFloorCode: normalizeProductionFloorCode(input.productionFloorCode),
          machineId,
          workOrderId: workOrder.work_order_id,
          operationSetupId: setupId,
        }
        if (stage === "setting") {
          const template = await resolveSetupChecklistTemplate(client, checklistContext)
          if (!template?.templateId) {
            throw new Error("Assign an active Setting checklist to this machine before Setting Done.")
          }
          if (!template.pinnedAt) {
            throw new Error("Record RM at machine before completing Setting.")
          }
          const checklist = await client.query<{ id: string; started_at: Date }>(
            // A setup sent back to planning and brought to the same machine again keeps its old checklist. Its time
            // restarts when the material came back only if it was away over 1 hour or was already set before it left;
            // a planner move undone within minutes must not hide real setting time.
            `SELECT session.id, GREATEST(session.started_at, (
               SELECT max(back.occurred_at) FROM manufacturing.shop_floor_stage_events back
               WHERE back.setup_state_id = $6 AND back.machine_id = $3 AND back.reversed_at IS NULL
                 AND back.to_stage = 'raw_material_at_machine'
                 AND (back.from_stage IS NULL OR back.from_stage = 'planned')
                 AND (back.occurred_at - interval '1 hour' > (
                     SELECT max(away.occurred_at) FROM manufacturing.shop_floor_stage_events away
                     WHERE away.setup_state_id = back.setup_state_id AND away.reversed_at IS NULL
                       AND away.to_stage = 'planned' AND away.from_stage IS DISTINCT FROM 'planned'
                       AND away.occurred_at <= back.occurred_at)
                   OR EXISTS (SELECT 1 FROM manufacturing.shop_floor_stage_events done
                     WHERE done.setup_state_id = back.setup_state_id AND done.reversed_at IS NULL
                       AND done.to_stage = 'setting' AND NOT ${settingSentBackSql("done")}
                       AND done.occurred_at BETWEEN session.started_at AND back.occurred_at)))) AS started_at
             FROM quality.setup_checklist_sessions session
             WHERE session.work_order_id = $1 AND session.operation_setup_id = $2
               AND session.machine_id = $3 AND session.reversed_at IS NULL
               AND session.template_id = $4 AND lower(session.session_key) = lower($5)
             ORDER BY session.started_at DESC LIMIT 1 FOR UPDATE OF session`,
            [workOrder.work_order_id, setupId, machineId, template.templateId, template.sessionKey,
              existingOnMachine?.id ?? null]
          )
          if (!checklist.rows[0]) throw new Error("Complete the required Setting checklist before Setting Done.")
          await assertSettingChecklistComplete(client, template.templateId, checklist.rows[0].id)
          // Setup time runs from opening the checklist (or the material coming back) to Setting Done. Over ideal + 10% needs a reason in Remark.
          const doneAt = new Date(String(input.payload.completedAt ?? ""))
          const settingEnd = Number.isNaN(doneAt.getTime()) ? Date.now() : doneAt.getTime()
          // Sent back by Quality for re-setting: the fix counts in the setup time, the time it sat with
          // Quality before the send-back does not.
          const sentBackRows = existingOnMachine ? (await client.query<{
            at: Date; by: string | null; note: string | null; settingDoneAt: string | null; qualityMinutes: string | null
          }>(`SELECT event.occurred_at AS at, event.legacy_actor AS by, NULLIF(btrim(event.reason), '') AS note,
               event.source_payload->>'settingDoneAt' AS "settingDoneAt",
               COALESCE(event.source_payload->>'outsideSettingMinutes', event.source_payload->>'qualityMinutes') AS "qualityMinutes"
             FROM manufacturing.shop_floor_stage_events event
             WHERE event.setup_state_id = $1 AND event.to_stage = 'resetting' AND event.reversed_at IS NULL
               AND event.occurred_at > $2 AND event.occurred_at <= to_timestamp($3 / 1000.0)
             ORDER BY event.occurred_at`,
            [existingOnMachine.id, checklist.rows[0].started_at, settingEnd])).rows : []
          const sentBack = sentBackRows.map((row, index) => {
            const fixedAt = index + 1 < sentBackRows.length
              ? Date.parse(String(sentBackRows[index + 1]!.settingDoneAt)) : settingEnd
            return { at: row.at.toISOString(), by: row.by, note: row.note,
              fixMinutes: Math.max(0, Math.round(((Number.isNaN(fixedAt) ? settingEnd : fixedAt) - row.at.getTime()) / 60_000)) }
          })
          const sentBackMinutes = sentBackRows.reduce((sum, row) => sum + (Number(row.qualityMinutes) || 0), 0)
          const settingMinutes = Math.max(0, Math.round((settingEnd - checklist.rows[0].started_at.getTime()) / 60_000) - sentBackMinutes)
          const ideal = await client.query<{ minutes: string | null }>(
            `SELECT NULLIF(standard.setup_time_minutes, 0) AS minutes FROM manufacturing.operation_cycle_standards standard
             WHERE standard.operation_setup_id = $1
             ORDER BY standard.effective_from DESC NULLS LAST, standard.updated_at DESC LIMIT 1`, [setupId])
          const idealSetupMinutes = Number(ideal.rows[0]?.minutes ?? 0) || idealSetupDefaultMinutes
          const overIdeal = settingMinutes > idealSetupMinutes * (1 + idealSetupAllowance)
          // Not asked when the same machinist was setting up other machines for at least half of the extra time.
          const busy = overIdeal ? await client.query<{ minutes: string }>(
            `SELECT ${busyElsewhereMinutesSql({ org: "$1::uuid", machine: "$2::uuid", machinist: "$3::text",
              from: "$4::timestamptz", to: "$5::timestamptz" })} AS minutes`,
            [input.organizationId, machineId, String(input.payload.doneBy ?? ""), checklist.rows[0].started_at,
              new Date(settingEnd)]) : null
          const busyElsewhereMinutes = Math.round(Number(busy?.rows[0]?.minutes ?? 0))
          Object.assign(input.payload, { settingMinutes, idealSetupMinutes, busyElsewhereMinutes },
            sentBack.length ? { sentBack, sentBackMinutes } : {})
          if (overIdeal && !busyElsewhereExcuses(settingMinutes, idealSetupMinutes, busyElsewhereMinutes)
            && !String(input.payload.remark ?? "").trim()) {
            const time = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`
            throw new ShopFloorConflictError(
              `This setup took ${time(settingMinutes)}, more than the ideal setup time of ${time(idealSetupMinutes)}. Type the reason for the delay in Remark and save again.`
            )
          }
        }
        if (stage === "quality_approval" || stage === "trial_approval") {
          // Approval wait runs from Setting Done (or the 20 pieces) on this machine to now; over the allowed time needs a reason in Remark.
          const requestStage = stage === "trial_approval" ? "trial_pieces" : "setting"
          const approvedAt = new Date(String(input.payload.completedAt ?? ""))
          const at = Number.isNaN(approvedAt.getTime()) ? new Date() : approvedAt
          const wait = await client.query<{ settingAt: Date | null; busy: string; idealMinutes: string | null; sentBack: string | null }>(
            `WITH setting AS (
               SELECT max(event.occurred_at) AS at FROM manufacturing.shop_floor_stage_events event
               JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
               WHERE state.work_order_id = $1 AND state.operation_setup_id = $2
                 AND COALESCE(event.machine_id, state.machine_id) = $3
                 AND event.to_stage = $7 AND event.from_stage IS DISTINCT FROM event.to_stage
                 AND event.reversed_at IS NULL AND event.occurred_at <= $5)
             SELECT setting.at AS "settingAt", (
               -- Waits before a send-back for re-setting in this round (since RM at machine or the last such approval) count to Quality too.
               SELECT sum((event.source_payload->>'qualityMinutes')::numeric) FROM manufacturing.shop_floor_stage_events event
               JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
               WHERE state.work_order_id = $1 AND state.operation_setup_id = $2
                 AND COALESCE(event.machine_id, state.machine_id) = $3
                 AND event.to_stage = 'resetting' AND event.from_stage = $7
                 AND event.reversed_at IS NULL AND event.occurred_at <= setting.at
                 AND event.occurred_at > COALESCE((SELECT max(rm.occurred_at) FROM manufacturing.shop_floor_stage_events rm
                   WHERE rm.setup_state_id = state.id AND rm.reversed_at IS NULL
                     AND rm.to_stage IN ('raw_material_at_machine', 'planned', 'item_complete', $8)
                     AND rm.occurred_at < setting.at), '-infinity'::timestamptz)
             )::text AS "sentBack", (
               SELECT standard.quality_approval_minutes FROM manufacturing.operation_cycle_standards standard
               WHERE standard.operation_setup_id = $2
               ORDER BY standard.effective_from DESC NULLS LAST, standard.updated_at DESC LIMIT 1
             )::text AS "idealMinutes", (
               SELECT count(DISTINCT event.machine_id) FROM manufacturing.shop_floor_stage_events event
               WHERE event.organization_id = $4 AND event.to_stage IN ('quality_approval', 'trial_approval')
                 AND event.from_stage IS DISTINCT FROM event.to_stage AND event.reversed_at IS NULL
                 AND event.machine_id IS DISTINCT FROM $3 AND event.occurred_at > setting.at AND event.occurred_at <= $5
                 AND NULLIF(btrim($6), '') IS NOT NULL AND lower(btrim(event.legacy_actor)) = lower(btrim($6))
             )::text AS busy
             FROM setting`,
            [workOrder.work_order_id, setupId, machineId, input.organizationId, at, String(input.payload.doneBy ?? ""),
              requestStage, stage])
          const settingAt = wait.rows[0]?.settingAt
          if (settingAt) {
            const approvalWaitMinutes = Math.max(0, Math.round((at.getTime() - settingAt.getTime()) / 60_000))
              + Math.round(Number(wait.rows[0]?.sentBack ?? 0))
            const approvalBusyMachines = Number(wait.rows[0]?.busy ?? 0)
            // The item's ideal approval time from the process route, else the standard 45 min.
            const approvalIdealMinutes = Math.round(Number(wait.rows[0]?.idealMinutes ?? 0)) || qualityApprovalStandardMinutes
            const approvalAllowedMinutes = Math.round(approvalIdealMinutes * (1 + qualityApprovalAllowance))
              + qualityApprovalPerBusyMinutes * approvalBusyMachines
            Object.assign(input.payload, { approvalWaitMinutes, approvalAllowedMinutes, approvalBusyMachines, approvalIdealMinutes })
            if (approvalWaitMinutes > approvalAllowedMinutes && !String(input.payload.remark ?? "").trim()) {
              const time = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`
              throw new ShopFloorConflictError(
                `Quality approval is ${time(approvalWaitMinutes)} after ${stage === "trial_approval" ? "the 20 pieces were produced" : "Setting Done"}${wait.rows[0]?.sentBack ? " (including the wait before sending back for re-setting)" : ""}, more than the allowed ${time(approvalAllowedMinutes)}${approvalBusyMachines ? ` (includes extra time for ${approvalBusyMachines} other machine${approvalBusyMachines === 1 ? "" : "s"} approved meanwhile)` : ""}. Type the reason for the delay in Remark and save again.`
              )
            }
          }
        }
        const earlierStageOnSameMachine = Boolean(existingOnMachine &&
          (stageRanks.get(existingOnMachine.stage) ?? -1) > (stageRanks.get(stage) ?? -1))
        const claimingMachine = active && !earlierStageOnSameMachine
        // Released planner assignments remain history, not machine ownership.
        const otherMachineState = current.rows.find((row) => row.active && row.machine_id && row.machine_id !== machineId)
        const assignmentMode = claimingMachine && !existingOnMachine?.active && otherMachineState?.machine_id
          ? await plannerAssignmentMode(client, {
            fromMachineId: otherMachineState.machine_id,
            operationSetupId: setupId,
            releasedAt: existingOnMachine?.updated_at,
            targetMachineId: machineId,
            workOrderId: workOrder.work_order_id,
          }) : null
        if (claimingMachine && otherMachineState && !existingOnMachine?.active && !assignmentMode) {
          throw new ShopFloorConflictError(
            "This setup is already locked to another machine. Use the planner machine switch before moving it."
          )
        }
        const stateToUpdate = existingOnMachine
          ?? (assignmentMode === "move" ? otherMachineState : undefined)
        // A task left behind on a machine the setup moved away from must not
        // reopen the setup there after it finished elsewhere.
        if (claimingMachine && !stateToUpdate && current.rows.some((row) => row.stage === "item_complete")) {
          const plannedHere = await client.query(
            `SELECT 1 FROM manufacturing.plan_override_events
             WHERE work_order_id = $1 AND (operation_setup_id = $2 OR operation_setup_id IS NULL)
               AND target_machine_id = $3 AND reversed_at IS NULL
             LIMIT 1`,
            [workOrder.work_order_id, setupId, machineId]
          )
          if (!plannedHere.rows[0]) {
            throw new ShopFloorConflictError(
              `This setup is already Item Complete on another machine, so it cannot restart on ${input.machineNumber}. Refresh the tasks.`
            )
          }
        }
        if (claimingMachine) {
          const occupied = await client.query<{
            id: string
            job_card_number: string
            setup_number: number
          }>(
            `
              SELECT state.id, work_order.job_card_number, setup.setup_number
              FROM manufacturing.shop_floor_setup_state state
              JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
              JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
              WHERE state.machine_id = $1 AND state.active
                AND state.id IS DISTINCT FROM $2::uuid
              FOR UPDATE OF state
            `,
            [machineId, stateToUpdate?.id ?? null]
          )
          if (occupied.rows[0]) {
            throw new ShopFloorConflictError(
              `${input.machineNumber} is still assigned to Job Card ${occupied.rows[0].job_card_number}, Setup ${occupied.rows[0].setup_number}. Complete the previous item or ask the Planner to release the machine. Shift Ends does not complete a setup.`
            )
          }
        }
        const sourcePayload = {
          ...input.payload,
          // The tool pieces named at Setting done stay with the setup through its later stages.
          toolPieces: input.payload.toolPieces
            ?? (existingOnMachine?.active ? existingOnMachine.tool_pieces : null) ?? undefined,
          jobCardNumber: input.jobCardNumber,
          machineNumber: input.machineNumber,
          operationSetupCode: input.operationSetupCode,
          stage,
        }
        // Keep later setup progress while retaining this earlier task as an event.
        const state = earlierStageOnSameMachine && existingOnMachine
          ? { rows: [{ id: existingOnMachine.id }] }
          : stateToUpdate
          ? await client.query<{ id: string }>(
              `
                UPDATE manufacturing.shop_floor_setup_state
                SET machine_id = $1, stage = $2, active = $3,
                  started_at = COALESCE(started_at, now()),
                  completed_at = CASE WHEN $3 THEN NULL ELSE now() END,
                  updated_by_user_id = $4, source_payload = $5,
                  updated_at = now(), row_version = row_version + 1
                WHERE id = $6 RETURNING id
              `,
              [
                machineId,
                stage,
                active,
                input.actorUserId ?? null,
                sourcePayload,
                stateToUpdate.id,
              ]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO manufacturing.shop_floor_setup_state (
                  organization_id, work_order_id, route_option_id,
                  operation_setup_id, machine_id, stage, active, started_at,
                  completed_at, created_by_user_id, updated_by_user_id,
                  source_system, source_table, source_id, source_payload
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, now(),
                  CASE WHEN $7 THEN NULL ELSE now() END, $8, $8,
                  'mrm-dashboard', 'shop_floor_status', $9, $10)
                RETURNING id
              `,
              [
                input.organizationId,
                workOrder.work_order_id,
                workOrder.route_option_id,
                setupId,
                machineId,
                stage,
                active,
                input.actorUserId ?? null,
                randomUUID(),
                sourcePayload,
              ]
            )
        if (stage === "raw_material_at_machine" && !earlierStageOnSameMachine) {
          await pinSetupChecklistTemplate(client, {
            ...checklistContext,
            setupStateId: state.rows[0]!.id,
            reset: Boolean(stateToUpdate && stateToUpdate.machine_id !== machineId),
          })
        }
        const checklistSelection = await resolveSetupChecklistTemplate(client, checklistContext)
        const stagePayload = {
          ...sourcePayload,
          ...(checklistSelection ? {
            setupChecklistSessionKey: checklistSelection.sessionKey,
            setupChecklistCode: checklistSelection.templateCode,
          } : {}),
        }
        if (!earlierStageOnSameMachine) {
          await client.query("UPDATE manufacturing.shop_floor_setup_state SET source_payload = $1 WHERE id = $2",
            [stagePayload, state.rows[0]!.id])
        }
        await client.query(
          `
            INSERT INTO manufacturing.shop_floor_stage_events (
              organization_id, setup_state_id, from_stage, to_stage,
              machine_id, occurred_at, actor_user_id, legacy_actor, reason,
              source_system, source_table, source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5,
              COALESCE(migration.try_timestamptz($6), now()), $7, $8, $9,
              'mrm-dashboard', 'shop_floor_status', $10, $11)
          `,
          [
            input.organizationId,
            state.rows[0]!.id,
            stateToUpdate?.stage ?? null,
            stage,
            machineId,
            String(input.payload.completedAt ?? ""),
            input.actorUserId ?? null,
            String(input.payload.doneBy || input.payload.worker || "") || null,
            String(input.payload.remark || "") || null,
            randomUUID(),
            stagePayload,
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: state.rows[0]!.id, ok: true }
      })
    },

    async recordDispatchApproval(input: {
      actorUserId?: string | null
      approvedBy: string
      jobCardNumber: string
      organizationId: string
      productionFloorCode?: string
      quantity: number
      remark?: string | null
    }) {
      return transaction(pool, async (client) => {
        if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
          throw new Error("Dispatch quantity must be a positive whole number of pieces.")
        }
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.productionFloorCode
        )
        const floorCode = normalizeProductionFloorCode(input.productionFloorCode)
        const finalSetup = await client.query<DispatchSetup>(
          `SELECT setup.id, setup.route_option_id, setup.setup_number,
             setup.operation_name, setup.source_payload
           FROM manufacturing.route_options route
           JOIN manufacturing.production_floors floor
             ON floor.id = route.production_floor_id
           JOIN manufacturing.operation_setups setup
             ON setup.route_option_id = route.id AND setup.active
           WHERE route.id = $1 AND route.organization_id = $2
             AND route.active AND floor.code = $3
           ORDER BY setup.sequence DESC, setup.setup_number DESC
           LIMIT 1`,
          [workOrder.route_option_id, input.organizationId, floorCode]
        )
        if (!finalSetup.rows[0]) {
          throw new Error("Select a route with a final setup before dispatching finished good.")
        }
        const goodPieces = await finishedGoodPieces(client, input.organizationId, workOrder.work_order_id, finalSetup.rows[0])
        const dispatched = await client.query<{
          legacy_dispatch: boolean
          shipped_pieces: string
        }>(
          `SELECT COALESCE(bool_or(quantity IS NULL), false) AS legacy_dispatch,
             COALESCE(sum(quantity), 0)::text AS shipped_pieces
           FROM manufacturing.dispatch_approval_events
           WHERE organization_id = $1 AND work_order_id = $2
             AND decision = 'approved' AND reversed_at IS NULL`,
          [input.organizationId, workOrder.work_order_id]
        )
        if (dispatched.rows[0]?.legacy_dispatch) {
          throw new Error("This Job Card is already dispatched.")
        }
        const shippedPieces = Number(dispatched.rows[0]?.shipped_pieces ?? 0)
        const availablePieces = goodPieces - shippedPieces
        if (availablePieces < 0) {
          throw new Error("Recorded finished good is below the quantity already dispatched. Correct the production or dispatch history before dispatching more.")
        }
        if (input.quantity > availablePieces) {
          throw new Error(`Only ${availablePieces} recorded finished good pieces remain available for dispatch.`)
        }
        const sourcePayload = { ...input, decision: "approved" }
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.dispatch_approval_events (
              organization_id, work_order_id, decision, quantity, reason,
              actor_user_id, legacy_actor, source_system, source_table,
              source_id, source_payload
            )
            VALUES ($1, $2, 'approved', $3, $4, $5, $6,
              'mrm-dashboard', 'dispatchApprovals', $7, $8)
            RETURNING id
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            input.quantity,
            input.remark?.trim() || null,
            input.actorUserId ?? null,
            requiredText(input.approvedBy, "Approved by"),
            randomUUID(),
            sourcePayload,
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: result.rows[0]!.id, ok: true, remainingAvailablePieces: availablePieces - input.quantity }
      })
    },

    async closeProductionSessionEfficiencyFlag(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: string
      sessionId: string
      expectedRowVersion: number
      comment: string
    }) {
      const comment = requiredText(input.comment, "Closure comment")
      const floor = normalizeProductionFloorCode(input.productionFloorCode)
      return transaction(pool, async (client) => {
        const locked = await client.query<{ snapshot: Record<string, unknown> }>(
          `SELECT to_jsonb(session) AS snapshot
           FROM manufacturing.production_sessions session
           JOIN catalog.machines machine ON machine.id = session.machine_id
           JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
           WHERE session.id = $1 AND session.organization_id = $2 AND floor.code = $3
             AND session.reversed_at IS NULL
           FOR UPDATE OF session`,
          [input.sessionId, input.organizationId, floor]
        )
        const current = (await this.readProductionSessions({
          organizationId: input.organizationId, productionFloorCode: floor,
          sessionId: input.sessionId, efficiencyFlagsOnly: true,
        }, client)).rows[0]
        if (!locked.rows[0] || !current || Number(current.rowVersion) !== input.expectedRowVersion) {
          throw new ShopFloorConflictError("Session flag changed. Refresh the flags before closing it.")
        }
        const review = {
          comment, closedAt: new Date().toISOString(), closedByUserId: input.actorUserId ?? null,
          totalPieces: Number(current.totalPieces), targetPieces: Number(current.targetPieces),
          efficiency: productionSessionEfficiency({
            totalPieces: Number(current.totalPieces), targetPieces: Number(current.targetPieces),
          }),
        }
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(
          `UPDATE manufacturing.production_sessions
           SET source_payload = source_payload || jsonb_build_object('efficiencyFlagReview', $1::jsonb),
             updated_at = now(), row_version = row_version + 1
           WHERE id = $2 RETURNING to_jsonb(production_sessions) AS snapshot`,
          [JSON.stringify(review), input.sessionId]
        )
        await client.query(
          `INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, before_state, after_state, metadata,
             source_system, source_table, source_id)
           VALUES ($1, 'production.session.efficiency_flag_closed', 'manufacturing', 'production_sessions',
             $2, $3, $4, $5, $6, '{"enteredRole":"planner"}',
             'mrm-dashboard', 'production_session_efficiency_flag', $7)`,
          [input.organizationId, input.sessionId, input.actorUserId ?? null, comment,
            locked.rows[0].snapshot, updated.rows[0]!.snapshot, randomUUID()]
        )
        return { id: input.sessionId, ok: true }
      })
    },

    async readRawMaterialReviews(input: { organizationId: string; productionFloorCode: string }) {
      const [rows, materialFlowReviews] = await Promise.all([
        readJobCardMaterialBalances(pool, input.organizationId, input.productionFloorCode),
        readMaterialFlowReviews(pool, input.organizationId, input.productionFloorCode),
      ])
      return { rows: rows.filter(row => row.receivedKg > 0 && row.requiredKg !== null && !row.receiptSufficient), materialFlowReviews }
    },

    async acceptShortRawMaterial(input: {
      organizationId: string; actorUserId?: string | null; productionFloorCode: string
      jobCardNumber: string; expectedRowVersion: number; reason: string
    }) {
      const reason = requiredText(input.reason, "Acceptance reason")
      return transaction(pool, async client => {
        const order = await workOrderContext(client, input.organizationId, input.jobCardNumber, input.productionFloorCode)
        const [material] = await readJobCardMaterialBalances(client, input.organizationId, input.productionFloorCode, order.work_order_id)
        if (!material || material.rowVersion !== input.expectedRowVersion) throw new ShopFloorConflictError("Job Card changed. Refresh and review the current RM balance.")
        if (material.requiredKg === null) throw new ShopFloorConflictError("Enter Required RM (kg) in the Work Order before accepting short RM.")
        if (material.receiptSufficient) throw new ShopFloorConflictError("RM is already within the 5% shortage allowance. Refresh the RM balance.")
        const acceptance = { requiredKg: material.requiredKg, usableKg: material.usableKg,
          acceptedAt: new Date().toISOString(), acceptedBy: input.actorUserId ?? null, reason }
        await client.query(`UPDATE manufacturing.work_orders
          SET source_payload = COALESCE(source_payload, '{}'::jsonb) || jsonb_build_object('rmShortAcceptance', $1::jsonb),
            updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1 WHERE id = $3`,
        [JSON.stringify(acceptance), input.actorUserId ?? null, order.work_order_id])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.rm_short.accepted', 'manufacturing', 'work_orders', $2, $3, $4, $5, $6,
            jsonb_build_object('productionFloorCode', $8::text), 'mrm-dashboard', 'rm_short_acceptance', $7)`,
        [input.organizationId, order.work_order_id, input.actorUserId ?? null, reason, material, acceptance, randomUUID(),
          input.productionFloorCode])
        await queueDashboardRefresh(client, input.organizationId)
        return { ok: true, jobCardNumber: input.jobCardNumber }
      })
    },

    readFinishedShort(input: { organizationId: string; floor: string | null; oldest: string }) {
      return readFinishedShortJobCards(pool, input)
    },

    readToolingShortages(input: { organizationId: string; floor: ProductionFloorCode }) {
      return readToolingShortages(pool, input)
    },

    orderToolInHouse(input: Parameters<typeof orderToolInHouse>[1]) {
      return transaction(pool, client => orderToolInHouse(client, input))
    },

    orderOwnPieceInHouse(input: Parameters<typeof orderOwnPieceInHouse>[1]) {
      return transaction(pool, client => orderOwnPieceInHouse(client, input))
    },

    confirmToolMade(input: Parameters<typeof confirmToolMade>[2]) {
      return transaction(pool, client => confirmToolMade(pool, client, input))
    },

    cancelInHouseTool(input: Parameters<typeof cancelInHouseTool>[1]) {
      return transaction(pool, client => cancelInHouseTool(client, input))
    },

    /** Planner's reason for a Job Card that finished with fewer good pieces than ordered. */
    async saveFinishedShortReason(input: {
      organizationId: string; actorUserId?: string | null; productionFloorCode: string
      jobCardNumber: string; reason: string
    }) {
      const reason = requiredText(input.reason, "Reason")
      return transaction(pool, async client => {
        const order = await workOrderContext(client, input.organizationId, input.jobCardNumber, input.productionFloorCode)
        const saved = { reason, by: input.actorUserId ?? null, at: new Date().toISOString() }
        const before = await client.query<{ value: unknown }>(`SELECT source_payload->'finishedShortReason' AS value
          FROM manufacturing.work_orders WHERE id = $1 FOR UPDATE`, [order.work_order_id])
        await client.query(`UPDATE manufacturing.work_orders
          SET source_payload = COALESCE(source_payload, '{}'::jsonb) || jsonb_build_object('finishedShortReason', $1::jsonb),
            updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1 WHERE id = $3`,
        [JSON.stringify(saved), input.actorUserId ?? null, order.work_order_id])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.finished_short.reason', 'manufacturing', 'work_orders', $2, $3, $4, $5, $6,
            jsonb_build_object('productionFloorCode', $8::text), 'mrm-dashboard', 'finished_short_reason', $7)`,
        [input.organizationId, order.work_order_id, input.actorUserId ?? null, reason,
          JSON.stringify(before.rows[0]?.value ?? null), JSON.stringify(saved), randomUUID(), input.productionFloorCode])
        return { ok: true, jobCardNumber: input.jobCardNumber }
      })
    },

    async readReleasableSetups(input: { organizationId: string; productionFloorCode: string }) {
      const result = await pool.query<{
        id: string; rowVersion: string; jobCardNumber: string; partCode: string
        optionNumber: string; setupNumber: number; machineNumber: string; openSessionId: string | null
        releaseBlockedReason: string | null
      }>(`SELECT state.id, state.row_version::text AS "rowVersion", work_order.job_card_number AS "jobCardNumber",
          item.uid AS "partCode", route.route_code AS "optionNumber", setup.setup_number AS "setupNumber",
          machine.machine_number AS "machineNumber", session.id AS "openSessionId",
          CASE WHEN work_order.source_payload->>'isRework' = 'true' AND NOT EXISTS (
            SELECT 1 FROM manufacturing.operation_setups previous
            WHERE previous.route_option_id = setup.route_option_id AND previous.active AND previous.sequence < setup.sequence
          ) THEN $3::text END AS "releaseBlockedReason"
        FROM manufacturing.shop_floor_setup_state state
        JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
        JOIN catalog.items item ON item.id = work_order.item_id
        JOIN manufacturing.route_options route ON route.id = state.route_option_id
        JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
        JOIN catalog.machines machine ON machine.id = state.machine_id
        JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
        LEFT JOIN manufacturing.production_sessions session ON session.work_order_id = state.work_order_id
          AND session.operation_setup_id = state.operation_setup_id AND session.machine_id = state.machine_id
          AND session.status = 'open' AND session.reversed_at IS NULL
        WHERE state.organization_id = $1 AND floor.code = $2 AND state.active
          AND state.stage <> 'item_complete' AND work_order.status NOT IN ('Cancelled', 'Rejected')
        ORDER BY work_order.job_card_number, setup.sequence, machine.machine_number`, [input.organizationId, input.productionFloorCode, firstReworkReleaseBlockedReason])
      return { rows: result.rows }
    },

    async releaseSetupAwaitingMaterial(input: {
      organizationId: string; actorUserId?: string | null; productionFloorCode: string
      setupStateId: string; expectedRowVersion: number; reason: string
    }) {
      const reason = requiredText(input.reason, "Release reason")
      return transaction(pool, async client => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('production.session'), hashtext(state.machine_id::text))
          FROM manufacturing.shop_floor_setup_state state WHERE state.id = $1 AND state.organization_id = $2`, [input.setupStateId, input.organizationId])
        const released = await releaseSetupAwaitingMaterialInTransaction(client, { ...input, reason })
        await queueDashboardRefresh(client, input.organizationId)
        return released
      })
    },

    async readCompletedSetups(input: {
      organizationId: string
      productionFloorCode: string
      setupStateId?: string
    }, executor: Pick<PoolClient, "query"> = pool) {
      const result = await executor.query<{
        id: string; rowVersion: string; jobCardNumber: string; partCode: string
        optionNumber: string; setupNumber: number; machineNumber: string; completedAt: Date
        workOrderId: string; finalSetup: DispatchSetup; dispatchedPieces: string
        orderedQuantity: string; finalSetupComplete: boolean
      }>(`SELECT state.id, state.row_version::text AS "rowVersion",
          work_order.job_card_number AS "jobCardNumber", item.uid AS "partCode",
          route.route_code AS "optionNumber", setup.setup_number AS "setupNumber",
          machine.machine_number AS "machineNumber", state.completed_at AS "completedAt",
          work_order.id AS "workOrderId", to_jsonb(final_setup) AS "finalSetup",
          dispatch.pieces::text AS "dispatchedPieces",
          work_order.ordered_quantity::text AS "orderedQuantity",
          state.operation_setup_id = final_setup.id AND NOT EXISTS (
            SELECT 1 FROM manufacturing.shop_floor_setup_state unfinished
            WHERE unfinished.work_order_id = work_order.id
              AND unfinished.operation_setup_id = final_setup.id
              AND unfinished.active AND unfinished.stage <> 'item_complete'
          ) AS "finalSetupComplete"
        FROM manufacturing.shop_floor_setup_state state
        JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
        JOIN catalog.items item ON item.id = work_order.item_id
        JOIN manufacturing.route_options route ON route.id = state.route_option_id
        JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
        JOIN catalog.machines machine ON machine.id = state.machine_id
        JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
        JOIN LATERAL (
          SELECT id, route_option_id, setup_number, operation_name, source_payload
          FROM manufacturing.operation_setups
          WHERE route_option_id = route.id AND active
          ORDER BY sequence DESC, setup_number DESC LIMIT 1
        ) final_setup ON true
        LEFT JOIN LATERAL (
          SELECT COALESCE(bool_or(quantity IS NULL), false) AS legacy_terminal,
            COALESCE(sum(quantity), 0) AS pieces
          FROM manufacturing.dispatch_approval_events
          WHERE work_order_id = work_order.id AND decision = 'approved' AND reversed_at IS NULL
        ) dispatch ON true
        WHERE state.organization_id = $1 AND floor.code = $2
          AND state.stage = 'item_complete' AND NOT state.active
          AND ($3::uuid IS NULL OR state.id = $3)
          AND work_order.status NOT IN ('Cancelled', 'Rejected') AND NOT dispatch.legacy_terminal
          AND NOT EXISTS (
            SELECT 1 FROM manufacturing.operation_setups later
            WHERE later.route_option_id = route.id AND later.active AND later.sequence > setup.sequence
              AND (EXISTS (
                SELECT 1 FROM manufacturing.shop_floor_setup_state completed
                WHERE completed.work_order_id = work_order.id AND completed.operation_setup_id = later.id
                  AND completed.stage = 'item_complete'
              ) OR EXISTS (
                SELECT 1 FROM manufacturing.setup_completion_events completed
                WHERE completed.work_order_id = work_order.id AND completed.operation_setup_id = later.id
                  AND completed.reversed_at IS NULL
                  AND NOT EXISTS (
                    SELECT 1 FROM manufacturing.shop_floor_setup_state current_state
                    WHERE current_state.work_order_id = work_order.id
                      AND current_state.operation_setup_id = later.id
                      AND (completed.machine_id IS NULL OR current_state.machine_id = completed.machine_id)
                  )
              ))
          )
        ORDER BY state.completed_at DESC, state.id`,
        [input.organizationId, normalizeProductionFloorCode(input.productionFloorCode), input.setupStateId ?? null])
      const finishedBySetup = new Map<string, Promise<number>>()
      const rows = await Promise.all(result.rows.map(async ({ workOrderId, finalSetup, dispatchedPieces,
        orderedQuantity, finalSetupComplete, ...row }) => {
        const shipped = Number(dispatchedPieces)
        // A short order with every finished piece shipped can still need more finished pieces.
        if (finalSetupComplete && shipped > 0 && shipped >= Number(orderedQuantity)) {
          const key = `${workOrderId}:${finalSetup.id}`
          let finished = finishedBySetup.get(key)
          if (!finished) {
            finished = finishedGoodPieces(executor, input.organizationId, workOrderId, finalSetup)
            finishedBySetup.set(key, finished)
          }
          if (shipped === await finished) return null
        }
        return row
      }))
      return { rows: rows.filter(row => row !== null) }
    },

    async reopenSetup(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode: string
      setupStateId: string
      expectedRowVersion: number
      reason: string
    }) {
      const reason = requiredText(input.reason, "Reopen reason")
      return transaction(pool, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('production.session'), hashtext(state.machine_id::text))
          FROM manufacturing.shop_floor_setup_state state
          WHERE state.id = $1 AND state.organization_id = $2`, [input.setupStateId, input.organizationId])
        const result = await client.query<{
          id: string; machine_id: string; work_order_id: string; operation_setup_id: string
          route_option_id: string
          row_version: string; stage: string; active: boolean; completed_at: Date | null
          source_payload: Record<string, unknown>; snapshot: Record<string, unknown>
          context: Record<string, unknown>
        }>(`SELECT state.*, to_jsonb(state) AS snapshot,
            jsonb_build_object('jcNo', work_order.job_card_number, 'partCode', item.uid,
              'setupNo', setup.setup_number::text, 'optionNumber', route.route_code,
              'machine', machine.machine_number, 'productionFloorCode', floor.code) AS context
          FROM manufacturing.shop_floor_setup_state state
          JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
          JOIN catalog.items item ON item.id = work_order.item_id
          JOIN manufacturing.route_options route ON route.id = state.route_option_id
          JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
          JOIN catalog.machines machine ON machine.id = state.machine_id
          JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
          WHERE state.id = $1 AND state.organization_id = $2 AND floor.code = $3
          FOR UPDATE OF state, work_order`,
          [input.setupStateId, input.organizationId, normalizeProductionFloorCode(input.productionFloorCode)])
        const state = result.rows[0]
        if (!state || state.stage !== "item_complete" || state.active ||
          Number(state.row_version) !== input.expectedRowVersion) {
          throw new ShopFloorConflictError("Setup changed. Refresh the completed setups before reopening.")
        }
        const workOrder = await workOrderContext(client, input.organizationId, String(state.context.jcNo), input.productionFloorCode)
        if (workOrder.route_option_id !== state.route_option_id) {
          throw new ShopFloorConflictError("This setup belongs to an earlier route. Review the current route before reopening.")
        }
        const eligible = await this.readCompletedSetups(input, client)
        if (!eligible.rows.length) {
          throw new ShopFloorConflictError("This setup cannot reopen after final dispatch or while a later setup is complete. Refresh the completed setups.")
        }
        const open = await client.query(`SELECT id FROM manufacturing.production_sessions
          WHERE work_order_id = $1 AND operation_setup_id = $2 AND machine_id = $3
            AND status = 'open' AND reversed_at IS NULL LIMIT 1`,
          [state.work_order_id, state.operation_setup_id, state.machine_id])
        if (open.rows[0]) throw new ShopFloorConflictError("Close the open production session before reopening this setup.")
        // Keep the closed session consistent when its completion was the mistake.
        const sessionId = typeof state.source_payload.sessionId === "string" ? state.source_payload.sessionId : ""
        if (sessionId) {
          const session = await client.query<{
            id: string; production_entry_id: string; end_reason: string
            source_payload: Record<string, unknown>; snapshot: Record<string, unknown>
          }>(`SELECT session.id, session.production_entry_id, session.end_reason,
              session.source_payload, to_jsonb(session) AS snapshot
            FROM manufacturing.production_sessions session
            WHERE session.id = $1 AND session.organization_id = $2
              AND session.work_order_id = $3 AND session.operation_setup_id = $4
              AND session.machine_id = $5 AND session.status = 'closed' AND session.reversed_at IS NULL
            FOR UPDATE`, [sessionId, input.organizationId, state.work_order_id, state.operation_setup_id, state.machine_id])
          const current = session.rows[0]
          if (current?.end_reason === "item_complete") {
            const payload = { ...current.source_payload, endReason: "manual_stop", correctionReason: reason, correctedAt: new Date().toISOString() }
            await client.query(`UPDATE manufacturing.production_entries SET source_payload = $1 WHERE id = $2`, [payload, current.production_entry_id])
            const corrected = await client.query<{ snapshot: Record<string, unknown> }>(`UPDATE manufacturing.production_sessions
              SET end_reason = 'manual_stop', source_payload = $1, updated_at = now(), row_version = row_version + 1
              WHERE id = $2 RETURNING to_jsonb(production_sessions) AS snapshot`, [payload, current.id])
            await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
              target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
              VALUES ($1, 'production.session.corrected', 'manufacturing', 'production_sessions', $2, $3, $4, $5, $6,
                '{"correctionType":"setup_reopen"}', 'mrm-dashboard', 'production_session_correction', $7)`,
              [input.organizationId, current.id, input.actorUserId ?? null, reason, current.snapshot, corrected.rows[0]!.snapshot, randomUUID()])
          }
        }
        await client.query(`UPDATE manufacturing.shop_floor_stage_events
          SET reversed_at = now(), reason = concat_ws(' · ', reason, $1::text)
          WHERE setup_state_id = $2 AND to_stage = 'item_complete' AND reversed_at IS NULL
            AND occurred_at = $3`, [reason, state.id, state.completed_at])
        await client.query(`UPDATE manufacturing.setup_completion_events
          SET reversed_at = now(), notes = concat_ws(' · ', notes, $1::text)
          WHERE work_order_id = $2 AND operation_setup_id = $3 AND machine_id = $4
            AND completed_at = $5 AND reversed_at IS NULL`,
          [reason, state.work_order_id, state.operation_setup_id, state.machine_id, state.completed_at])
        const payload = { ...state.context, stage: "planned", actionType: "Reopen Setup",
          reason, reopenedAt: new Date().toISOString(), completedAt: null }
        const updated = await client.query<{ snapshot: Record<string, unknown> }>(`UPDATE manufacturing.shop_floor_setup_state
          SET stage = 'planned', active = false, completed_at = NULL, source_payload = $1,
            setup_checklist_template_id = NULL, setup_checklist_pinned_at = NULL,
            setup_checklist_legacy_session = false,
            updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
          WHERE id = $3 RETURNING to_jsonb(shop_floor_setup_state) AS snapshot`, [payload, input.actorUserId ?? null, state.id])
        await client.query(`INSERT INTO manufacturing.shop_floor_stage_events (organization_id, setup_state_id,
          from_stage, to_stage, machine_id, actor_user_id, reason, source_system, source_table, source_id, source_payload)
          VALUES ($1, $2, 'item_complete', 'planned', $3, $4, $5, 'mrm-dashboard', 'shop_floor_status', $6, $7)`,
          [input.organizationId, state.id, state.machine_id, input.actorUserId ?? null, reason, randomUUID(), payload])
        await client.query(`INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
          target_id, actor_user_id, reason, before_state, after_state, metadata, source_system, source_table, source_id)
          VALUES ($1, 'production.setup.reopened', 'manufacturing', 'shop_floor_setup_state', $2, $3, $4, $5, $6,
            '{"returnedStage":"planned"}', 'mrm-dashboard', 'setup_reopen', $7)`,
          [input.organizationId, state.id, input.actorUserId ?? null, reason, state.snapshot, updated.rows[0]!.snapshot, randomUUID()])
        await queueDashboardRefresh(client, input.organizationId)
        return { id: state.id, stage: "planned" as const }
      })
    },

    async recordSetupCompletion(input: {
      actorUserId?: string | null
      completedBy: string
      jobCardNumber: string
      machineNumber?: string | null
      operationSetupCode?: string | null
      organizationId: string
      productionFloorCode?: string
      remark?: string | null
    }) {
      return transaction(pool, async (client) => {
        const workOrder = await workOrderContext(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.productionFloorCode
        )
        if (!workOrder.route_option_id) {
          throw new Error("Select a route before completing a setup.")
        }
        await assertMaterialCompletion(client, input.organizationId, workOrder.work_order_id)
        let setupId = await operationSetupForCode(
          client,
          workOrder.route_option_id,
          input.operationSetupCode
        )
        let machineId = await machineIdFor(
          client,
          input.organizationId,
          input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const state = await client.query<{
          id: string
          machine_id: string | null
          operation_setup_id: string
          stage: string
        }>(
          `
            SELECT id, machine_id, operation_setup_id, stage
            FROM manufacturing.shop_floor_setup_state
            WHERE work_order_id = $1 AND route_option_id = $2
              AND ($3::uuid IS NULL OR operation_setup_id = $3)
              AND ($4::uuid IS NULL OR machine_id = $4)
              AND active
            ORDER BY updated_at DESC
            LIMIT 1
            FOR UPDATE
          `,
          [workOrder.work_order_id, workOrder.route_option_id, setupId, machineId]
        )
        if (!setupId) setupId = state.rows[0]?.operation_setup_id ?? null
        if (!machineId) machineId = state.rows[0]?.machine_id ?? null
        if (!setupId) throw new Error("Setup completion target was not found.")
        if (machineId) {
          const openSession = await client.query<{ id: string }>(
            `
              SELECT id FROM manufacturing.production_sessions
              WHERE work_order_id = $1 AND (operation_setup_id = $2 OR operation_setup_id IS NULL)
                AND machine_id = $3 AND status = 'open'
                AND reversed_at IS NULL
              LIMIT 1
              FOR UPDATE
            `,
            [workOrder.work_order_id, setupId, machineId]
          )
          if (openSession.rows[0]) {
            throw new Error(
              "Close the production session with Item Complete before finishing the setup."
            )
          }
        }
        const sourcePayload = {
          actorUserId: input.actorUserId ?? null,
          completedBy: input.completedBy,
          jobCardNumber: input.jobCardNumber,
          machineNumber: input.machineNumber ?? null,
          operationSetupCode: input.operationSetupCode ?? null,
          organizationId: input.organizationId,
          remark: input.remark ?? null,
        }
        const completion = await client.query<{ id: string }>(
          `
            INSERT INTO manufacturing.setup_completion_events (
              organization_id, work_order_id, operation_setup_id,
              machine_id, completed_at, actor_user_id, legacy_actor, notes,
              source_system, source_table, source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, now(), $5, $6, $7,
              'mrm-dashboard', 'setupCompletions', $8, $9)
            RETURNING id
          `,
          [
            input.organizationId,
            workOrder.work_order_id,
            setupId,
            machineId,
            input.actorUserId ?? null,
            requiredText(input.completedBy, "Completed by"),
            input.remark?.trim() || null,
            randomUUID(),
            sourcePayload,
          ]
        )
        if (state.rows[0]) {
          await client.query(
            `
              UPDATE manufacturing.shop_floor_setup_state
              SET stage = 'item_complete', active = false,
                completed_at = now(), updated_by_user_id = $1,
                source_payload = $2, updated_at = now(),
                row_version = row_version + 1
              WHERE id = $3
            `,
            [input.actorUserId ?? null, sourcePayload, state.rows[0].id]
          )
          await client.query(
            `
              INSERT INTO manufacturing.shop_floor_stage_events (
                organization_id, setup_state_id, from_stage, to_stage,
                machine_id, actor_user_id, legacy_actor, reason,
                source_system, source_table, source_id, source_payload
              )
              VALUES ($1, $2, $3, 'item_complete', $4, $5, $6, $7,
                'mrm-dashboard', 'setupCompletions', $8, $9)
            `,
            [
              input.organizationId,
              state.rows[0].id,
              state.rows[0].stage,
              machineId,
              input.actorUserId ?? null,
              input.completedBy,
              input.remark?.trim() || null,
              randomUUID(),
              sourcePayload,
            ]
          )
        }
        await queueDashboardRefresh(client, input.organizationId)
        return { id: completion.rows[0]!.id, ok: true }
      })
    },

    async reverseProductionEntry(input: {
      actorUserId?: string | null
      productionEntryId: string
      reason: string
    }) {
      return transaction(pool, async (client) => {
        const current = await client.query<{
          organization_id: string
          source_payload: unknown
        }>(
          `
            SELECT organization_id, source_payload
            FROM manufacturing.production_entries
            WHERE id = $1 AND reversed_at IS NULL
            FOR UPDATE
          `,
          [input.productionEntryId]
        )
        if (!current.rows[0]) {
          throw new Error("Active production entry was not found.")
        }
        const reason = requiredText(input.reason, "Reversal reason")
        await client.query(
          `
            UPDATE manufacturing.production_entries
            SET reversed_at = now(), reversal_reason = $1
            WHERE id = $2
          `,
          [reason, input.productionEntryId]
        )
        await client.query(
          `
            INSERT INTO audit.events (
              organization_id, event_type, target_schema, target_table,
              target_id, actor_user_id, reason, before_state, after_state,
              source_system, source_table, source_id
            )
            VALUES ($1, 'production.entry.reversed', 'manufacturing',
              'production_entries', $2, $3, $4, $5,
              jsonb_build_object('reversed', true),
              'mrm-dashboard', 'production_entry_reversal', $6)
          `,
          [
            current.rows[0].organization_id,
            input.productionEntryId,
            input.actorUserId ?? null,
            reason,
            current.rows[0].source_payload,
            randomUUID(),
          ]
        )
        await queueDashboardRefresh(client, current.rows[0].organization_id)
        return { id: input.productionEntryId, ok: true }
      })
    },
  }
}
