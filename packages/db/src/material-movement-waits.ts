import type { Pool, PoolClient } from "pg"
import { productionBreakMinutes, type ProductionBreak } from "./production-breaks"
import { withTransaction } from "./postgres-runtime"

type QueryClient = Pick<PoolClient, "query">
type MovementCalendar = { holidayDates: string[]; workingDates: string[]; breaks: ProductionBreak[] }

// The durable publication event runs this with a fresh snapshot, after the plan commits.
export async function syncMaterialMovementWaits(pool: Pool, organizationId: string) {
  await withTransaction(pool, async client => {
    // Canonical arrivals/occupation end a wait even if a whole cycle happened
    // between publications. No stage writer or planning snapshot owns these times.
    await client.query(`WITH ended AS (
      SELECT DISTINCT ON (wait.id) wait.id, event.occurred_at
      FROM manufacturing.material_movement_waits wait
      JOIN manufacturing.shop_floor_stage_events event ON event.organization_id = $1
        AND event.machine_id = wait.machine_id AND event.occurred_at >= wait.ready_at
        AND event.to_stage NOT IN ('planned', 'item_complete')
      WHERE wait.organization_id = $1 AND wait.ended_at IS NULL
      ORDER BY wait.id, event.occurred_at, event.id
    ) UPDATE manufacturing.material_movement_waits wait SET ended_at = ended.occurred_at
      FROM ended WHERE wait.id = ended.id`, [organizationId])
    await client.query(`
    WITH floor AS MATERIALIZED (
      -- Payloads are tens of MB: read each once here, not once per plan row.
      SELECT production_floor_code, payload #> '{productionControl,planningCalendar}' AS calendar,
        payload #> '{productionControl,machinePlanDetailRows}' AS plan_rows
      FROM derived.dashboard_floor_read_models
      WHERE organization_id = $1 AND publication_version = (
        SELECT max(version) FROM derived.dashboard_read_model_heads WHERE organization_id = $1)
    ), planned AS MATERIALIZED (
      SELECT DISTINCT ON (machine.id) work_order.id AS work_order_id, setup.id AS setup_id,
        machine.id AS machine_id, floor.production_floor_code, plan.row,
        NOT EXISTS (SELECT 1 FROM manufacturing.operation_setups previous
          WHERE previous.route_option_id = route.id AND previous.sequence < setup.sequence AND previous.active) AS first_setup,
        floor.calendar,
        COALESCE(schedule.breaks, '[]'::jsonb) AS breaks
      FROM floor
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(floor.plan_rows, '[]'::jsonb)) plan(row)
      JOIN manufacturing.work_orders work_order ON work_order.organization_id = $1
        AND lower(work_order.job_card_number) = lower(plan.row->>'jcNo')
        AND work_order.status NOT IN ('Cancelled', 'Rejected')
      JOIN manufacturing.route_options route ON route.item_id = work_order.item_id
        AND route.route_code = plan.row->>'optionNumber'
        AND (route.work_order_id IS NULL OR route.work_order_id = work_order.id)
      JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id
        AND setup.setup_number::text = COALESCE(NULLIF(plan.row->>'routeSetupNo', ''), plan.row->>'setupNo')
      JOIN catalog.machines machine ON machine.organization_id = $1
        AND lower(machine.machine_number) = lower(plan.row->>'machine')
      JOIN manufacturing.production_floors unit ON unit.id = machine.production_floor_id
        AND unit.code = floor.production_floor_code
      LEFT JOIN manufacturing.production_break_schedules schedule
        ON schedule.organization_id = $1 AND schedule.production_floor_id = unit.id
      WHERE route.production_floor_id = unit.id
        AND COALESCE(plan.row->>'shopFloorStage', '') IN ('', 'planned')
        AND COALESCE(plan.row->>'runningStatus', '') <> 'Complete'
        AND COALESCE(migration.try_numeric(plan.row->>'pendingGoodQty'), 0) > 0
      ORDER BY machine.id,
        migration.try_date(COALESCE(plan.row->>'plannedProductionStartDate', plan.row->>'setupPlannedDate')),
        setup.setup_number, plan.row->>'partCode'
    ), ready AS MATERIALIZED (
      SELECT * FROM planned
      WHERE row->>'shopFloorTaskReady' = 'true'
        AND (first_setup AND COALESCE((SELECT sum(receipt.quantity_kg) FROM manufacturing.raw_material_receipts receipt
          WHERE receipt.organization_id = $1 AND lower(receipt.job_card_number) = lower(row->>'jcNo')
            AND receipt.reversed_at IS NULL), 0)
          > COALESCE((SELECT sum(rejected_kg) FROM manufacturing.raw_material_rejection_events
            WHERE work_order_id = planned.work_order_id), 0)
          OR NOT first_setup AND COALESCE(migration.try_numeric(row->>'physicalWipQty'), 0) > 0)
        AND NOT EXISTS (SELECT 1 FROM manufacturing.shop_floor_setup_state state
          WHERE state.machine_id = planned.machine_id AND state.active AND state.stage <> 'planned')
        AND NOT EXISTS (SELECT 1 FROM manufacturing.production_sessions session
          WHERE session.machine_id = planned.machine_id AND session.status = 'open' AND session.reversed_at IS NULL)
    ), closed AS (
      UPDATE manufacturing.material_movement_waits wait
      SET ended_at = GREATEST(ready_at, $2::timestamptz)
      WHERE wait.organization_id = $1 AND wait.ended_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM ready WHERE ready.work_order_id = wait.work_order_id
          AND ready.setup_id = wait.operation_setup_id AND ready.machine_id = wait.machine_id)
      RETURNING id
    )
    INSERT INTO manufacturing.material_movement_waits
      (organization_id, work_order_id, operation_setup_id, machine_id, ready_at, calendar)
    SELECT $1, work_order_id, setup_id, machine_id, $2::timestamptz, jsonb_build_object(
      'holidayDates', COALESCE(calendar->'holidayDates', '[]'::jsonb),
      'workingDates', COALESCE(calendar->'workingDates', '[]'::jsonb), 'breaks', breaks)
    FROM ready ON CONFLICT (work_order_id, operation_setup_id, machine_id)
      WHERE ended_at IS NULL DO NOTHING`, [organizationId, new Date().toISOString()])
  })
}

export function materialMovementWorkingMinutes(start: Date, end: Date, floor: string, calendar: MovementCalendar) {
  const minute = 60_000
  const day = 1440 * minute
  const offset = 330 * minute
  const opens = floor === "cnc" ? 360 : 510
  const closes = floor === "cnc" ? 1800 : 1200
  const first = Math.floor((start.getTime() + offset - opens * minute) / day)
  const last = Math.floor((end.getTime() + offset - opens * minute) / day)
  let minutes = 0
  for (let index = first; index <= last; index++) {
    const date = new Date(index * day).toISOString().slice(0, 10)
    if (calendar.holidayDates.includes(date)
      || (new Date(index * day).getUTCDay() === 5 && !calendar.workingDates.includes(date))) continue
    const startedAt = new Date(Math.max(start.getTime(), index * day - offset + opens * minute))
    const endedAt = new Date(Math.min(end.getTime(), index * day - offset + closes * minute))
    if (endedAt <= startedAt) continue
    minutes += (endedAt.getTime() - startedAt.getTime()) / minute
      - productionBreakMinutes({ startedAt, endedAt, breaks: calendar.breaks, downtime: [] }).breakMinutes
  }
  return Math.max(0, Math.floor(minutes))
}

export const materialMovementLimitMinutes = 30

// A move to the machine after the limit needs a reason the floor review can read.
export async function lateMaterialMovementMinutes(client: QueryClient, input: {
  workOrderId: string; operationSetupId: string; machineId: string; floor: string; at: Date
}) {
  const wait = await client.query<{ ready_at: Date; calendar: MovementCalendar }>(`SELECT ready_at, calendar
    FROM manufacturing.material_movement_waits
    WHERE work_order_id = $1 AND operation_setup_id = $2 AND machine_id = $3 AND ended_at IS NULL`,
  [input.workOrderId, input.operationSetupId, input.machineId])
  const row = wait.rows[0]
  if (!row || input.at < row.ready_at) return 0
  const minutes = materialMovementWorkingMinutes(row.ready_at, input.at, input.floor, row.calendar)
  return minutes > materialMovementLimitMinutes ? minutes : 0
}

export async function readMaterialMovementWaits(client: QueryClient, organizationId: string,
  floor: string, jobCardNumber: string) {
  const result = await client.query<{
    id: string; jobCardNumber: string; partCode: string; setupNumber: number; optionNumber: string
    machineNumber: string; readyAt: Date; endedAt: Date | null; outcome: string | null
    recordedBy: string | null; reason: string | null; recordedAt: Date | null; calendar: MovementCalendar
  }>(`SELECT wait.id, work_order.job_card_number AS "jobCardNumber", item.uid AS "partCode",
      setup.setup_number AS "setupNumber", route.route_code AS "optionNumber",
      machine.machine_number AS "machineNumber", wait.ready_at AS "readyAt",
      COALESCE(event.occurred_at, wait.ended_at) AS "endedAt",
      CASE WHEN event.reversed_at IS NOT NULL THEN 'corrected'
        WHEN event.work_order_id = wait.work_order_id AND event.operation_setup_id = wait.operation_setup_id
          THEN CASE WHEN event.to_stage = 'raw_material_at_machine' THEN 'arrived' ELSE 'unrecorded' END
        WHEN event.id IS NULL AND wait.ended_at IS NULL AND EXISTS (
          SELECT 1 FROM manufacturing.shop_floor_setup_state state
          WHERE state.machine_id = wait.machine_id AND state.active AND state.stage <> 'planned') THEN 'unrecorded'
        WHEN event.id IS NOT NULL OR wait.ended_at IS NOT NULL THEN 'blocked' END AS outcome,
      COALESCE(NULLIF(event.legacy_actor, ''), actor.name) AS "recordedBy", event.reason,
      COALESCE(event.recorded_at, event.occurred_at) AS "recordedAt",
      wait.calendar
    FROM manufacturing.material_movement_waits wait
    JOIN manufacturing.work_orders work_order ON work_order.id = wait.work_order_id
    JOIN catalog.items item ON item.id = work_order.item_id
    JOIN manufacturing.operation_setups setup ON setup.id = wait.operation_setup_id
    JOIN manufacturing.route_options route ON route.id = setup.route_option_id
    JOIN catalog.machines machine ON machine.id = wait.machine_id
    JOIN manufacturing.production_floors unit ON unit.id = machine.production_floor_id
    LEFT JOIN LATERAL (
      SELECT stage_event.*, state.work_order_id, state.operation_setup_id
      FROM manufacturing.shop_floor_stage_events stage_event
      JOIN manufacturing.shop_floor_setup_state state ON state.id = stage_event.setup_state_id
      WHERE stage_event.organization_id = $1 AND stage_event.machine_id = wait.machine_id
        AND stage_event.to_stage NOT IN ('planned', 'item_complete')
        AND stage_event.occurred_at >= wait.ready_at
        AND (wait.ended_at IS NULL OR stage_event.occurred_at <= wait.ended_at)
      ORDER BY stage_event.occurred_at, stage_event.id LIMIT 1
    ) event ON true
    LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
    WHERE wait.organization_id = $1 AND unit.code = $2
      AND lower(work_order.job_card_number) = lower($3)
    ORDER BY wait.ready_at DESC`, [organizationId, floor, jobCardNumber])
  const now = new Date()
  return result.rows.map(({ calendar, readyAt, endedAt, recordedAt, ...row }) => ({ ...row,
    readyAt: readyAt.toISOString(), endedAt: endedAt?.toISOString() ?? null,
    recordedAt: recordedAt?.toISOString() ?? null,
    workingMinutes: row.outcome === "corrected" || row.outcome === "unrecorded" || (endedAt && endedAt < readyAt) ? null
      : materialMovementWorkingMinutes(readyAt, endedAt ?? now, floor, calendar) }))
}

/** One RM move that took over the limit (machines under breakdown are left out). */
export type LateMaterialMovement = {
  machine: string; jobCard: string; part: string; setup: number; readyAt: string; endedAt: string | null
  minutes: number; markedBy: string | null; reason: string | null
}
export type LateMaterialMovementSummary = {
  moves: number; onTime: number; usualMinutes: number | null; late: LateMaterialMovement[]
}

// Same rule as the CNC flags page (FLOOR.RMWAIT): waits that became ready in [from, to); a wait ends at the first
// stage event on that machine. Moves marked later than the limit, plus waits still open at `to`, are late.
export async function readLateMaterialMovements(client: QueryClient, input: {
  organizationId: string; floor: string; from: Date; to: Date
}): Promise<LateMaterialMovementSummary> {
  const { rows } = await client.query<{
    machine: string; jobCard: string; part: string; setup: number; readyAt: Date; endedAt: Date | null
    outcome: string; markedBy: string | null; reason: string | null; down: boolean; calendar: MovementCalendar
  }>(`SELECT machine.machine_number AS machine, work_order.job_card_number AS "jobCard", item.uid AS part,
      setup.setup_number AS setup, wait.ready_at AS "readyAt", COALESCE(event.occurred_at, wait.ended_at) AS "endedAt",
      CASE WHEN event.reversed_at IS NOT NULL THEN 'corrected'
        WHEN event.work_order_id = wait.work_order_id AND event.operation_setup_id = wait.operation_setup_id
          THEN CASE WHEN event.to_stage = 'raw_material_at_machine' THEN 'arrived' ELSE 'unrecorded' END
        WHEN event.id IS NULL AND wait.stored_ended_at IS NULL AND EXISTS (
          SELECT 1 FROM manufacturing.shop_floor_setup_state state
          WHERE state.machine_id = wait.machine_id AND state.active AND state.stage <> 'planned'
            AND state.created_at < $4) THEN 'unrecorded'
        WHEN event.id IS NOT NULL OR wait.ended_at IS NOT NULL THEN 'blocked'
        ELSE 'open' END AS outcome,
      COALESCE(NULLIF(event.legacy_actor, ''), actor.name) AS "markedBy", NULLIF(btrim(event.reason), '') AS reason,
      EXISTS (SELECT 1 FROM maintenance.tasks task
        JOIN maintenance.machine_schedules schedule ON schedule.id = task.machine_schedule_id
        WHERE schedule.machine_id = wait.machine_id AND task.task_type = 'Breakdown'
          AND COALESCE(task.started_at, (task.source_payload->>'reportedAt')::timestamptz, task.created_at)
            < COALESCE(event.occurred_at, wait.ended_at, $4)
          AND COALESCE(task.completed_at, 'infinity') > wait.ready_at) AS down,
      wait.calendar
    FROM manufacturing.material_movement_waits stored
    -- Anything at or after the window end is not seen yet.
    CROSS JOIN LATERAL (SELECT stored.organization_id, stored.work_order_id, stored.operation_setup_id,
      stored.machine_id, stored.ready_at, stored.calendar, stored.ended_at AS stored_ended_at,
      CASE WHEN stored.ended_at < $4 THEN stored.ended_at END AS ended_at) wait
    JOIN manufacturing.work_orders work_order ON work_order.id = wait.work_order_id
    JOIN catalog.items item ON item.id = work_order.item_id
    JOIN manufacturing.operation_setups setup ON setup.id = wait.operation_setup_id
    JOIN catalog.machines machine ON machine.id = wait.machine_id
    JOIN manufacturing.production_floors unit ON unit.id = machine.production_floor_id AND unit.code = $2
    LEFT JOIN LATERAL (
      SELECT stage_event.*, state.work_order_id, state.operation_setup_id
      FROM manufacturing.shop_floor_stage_events stage_event
      JOIN manufacturing.shop_floor_setup_state state ON state.id = stage_event.setup_state_id
      WHERE stage_event.organization_id = $1 AND stage_event.machine_id = wait.machine_id
        AND stage_event.to_stage NOT IN ('planned', 'item_complete')
        AND stage_event.occurred_at >= wait.ready_at AND stage_event.occurred_at < $4
        AND (wait.ended_at IS NULL OR stage_event.occurred_at <= wait.ended_at)
      ORDER BY stage_event.occurred_at, stage_event.id LIMIT 1
    ) event ON true
    LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
    WHERE wait.organization_id = $1 AND wait.ready_at >= $3 AND wait.ready_at < $4`,
  [input.organizationId, input.floor, input.from, input.to])
  const measured = rows.flatMap(row => row.outcome === "arrived" || row.outcome === "open"
    ? [{ ...row, minutes: materialMovementWorkingMinutes(row.readyAt, row.endedAt ?? input.to, input.floor, row.calendar) }] : [])
  const arrived = measured.filter(row => row.outcome === "arrived").map(row => row.minutes).sort((a, b) => a - b)
  const mid = (arrived.length - 1) / 2
  return {
    moves: arrived.length,
    onTime: arrived.filter(minutes => minutes <= materialMovementLimitMinutes).length,
    usualMinutes: arrived.length ? Math.round((arrived[Math.floor(mid)]! + arrived[Math.ceil(mid)]!) / 2) : null,
    late: measured.filter(row => !row.down && row.minutes > materialMovementLimitMinutes)
      .sort((a, b) => b.minutes - a.minutes || a.readyAt.getTime() - b.readyAt.getTime())
      .map(row => ({ machine: row.machine, jobCard: row.jobCard, part: row.part, setup: row.setup,
        readyAt: row.readyAt.toISOString(), endedAt: row.endedAt?.toISOString() ?? null, minutes: row.minutes,
        markedBy: row.markedBy, reason: row.reason })),
  }
}

/** A setup whose start came long after its RM reached the machine. */
export type SetupStartWait = {
  floor: string; machine: string; jobCard: string; part: string; setup: number; rmAt: string; startedAt: string
  minutes: number; rmBy: string | null; settingBy: string | null
}
export const setupStartLimitMinutes = 120

// Same rule as the CNC flags page (MACH.RMIDLE): each "RM at machine" event in [from, to) runs, in working minutes,
// to the setup start (checklist start phase or Pre-setting). Machines under breakdown are left out.
export async function readSetupStartWaits(client: QueryClient, input: {
  organizationId: string; floors: string[]; from: Date; to: Date; now: Date
}): Promise<SetupStartWait[]> {
  const { rows } = await client.query<{
    floor: string; machine: string; jobCard: string; part: string; setup: number; rmAt: Date; rmBy: string | null
    nextStage: string | null; nextAt: Date | null; nextBy: string | null; checklistAt: Date | null
    presettingAt: Date | null; beforeRm: boolean; calendar: MovementCalendar | null; downs: [string, string | null][] | null
  }>(`SELECT unit.code AS floor, machine.machine_number AS machine, work_order.job_card_number AS "jobCard",
      item.uid AS part, setup.setup_number AS setup, rm.occurred_at AS "rmAt",
      COALESCE(NULLIF(rm.legacy_actor, ''), rm_user.name, rm.source_payload->>'doneBy') AS "rmBy",
      next.to_stage AS "nextStage", next.occurred_at AS "nextAt",
      COALESCE(NULLIF(next.source_payload->>'doneBy', ''), NULLIF(next.legacy_actor, ''), next_user.name) AS "nextBy",
      checklist.started_at AS "checklistAt", presetting.occurred_at AS "presettingAt", before_rm.found AS "beforeRm",
      (SELECT wait.calendar FROM manufacturing.material_movement_waits wait
        JOIN catalog.machines wait_machine ON wait_machine.id = wait.machine_id
        WHERE wait_machine.production_floor_id = machine.production_floor_id AND wait.ready_at <= rm.occurred_at
        ORDER BY wait.ready_at DESC LIMIT 1) AS calendar,
      (SELECT json_agg(json_build_array(COALESCE(task.started_at, (task.source_payload->>'reportedAt')::timestamptz, task.created_at), task.completed_at))
        FROM maintenance.tasks task JOIN maintenance.machine_schedules schedule ON schedule.id = task.machine_schedule_id
        WHERE schedule.machine_id = rm.machine_id AND task.task_type = 'Breakdown'
          AND COALESCE(task.completed_at, 'infinity') > rm.occurred_at
          AND COALESCE(task.started_at, (task.source_payload->>'reportedAt')::timestamptz, task.created_at) < $5) AS downs
    FROM manufacturing.shop_floor_stage_events rm
    JOIN manufacturing.shop_floor_setup_state state ON state.id = rm.setup_state_id
    JOIN catalog.machines machine ON machine.id = rm.machine_id
    JOIN manufacturing.production_floors unit ON unit.id = machine.production_floor_id AND unit.code = ANY($2::text[])
    JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
    JOIN catalog.items item ON item.id = work_order.item_id
    JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
    LEFT JOIN identity.users rm_user ON rm_user.id = rm.actor_user_id
    LEFT JOIN LATERAL (
      SELECT event.* FROM manufacturing.shop_floor_stage_events event
      WHERE event.setup_state_id = rm.setup_state_id AND event.reversed_at IS NULL
        AND event.to_stage NOT IN ('raw_material_at_machine', 'presetting')
        AND event.occurred_at > rm.occurred_at AND event.occurred_at < $5
      ORDER BY event.occurred_at, event.id LIMIT 1) next ON true
    LEFT JOIN identity.users next_user ON next_user.id = next.actor_user_id
    LEFT JOIN LATERAL (
      SELECT event.occurred_at FROM manufacturing.shop_floor_stage_events event
      WHERE event.setup_state_id = rm.setup_state_id AND event.reversed_at IS NULL AND event.to_stage = 'presetting'
        AND event.occurred_at > rm.occurred_at AND event.occurred_at < COALESCE(next.occurred_at, $5)
      ORDER BY event.occurred_at LIMIT 1) presetting ON true
    -- A checklist with its start phase saved is the setup start; one filled only at the end is not.
    LEFT JOIN LATERAL (
      SELECT session.started_at FROM quality.setup_checklist_sessions session
      WHERE session.work_order_id = state.work_order_id AND session.operation_setup_id = state.operation_setup_id
        AND session.machine_id = rm.machine_id AND session.reversed_at IS NULL
        AND COALESCE(session.source_payload->>'startedAt', '') <> ''
        AND session.started_at >= rm.occurred_at AND session.started_at < COALESCE(next.occurred_at, $5)
      ORDER BY session.started_at LIMIT 1) checklist ON true
    LEFT JOIN LATERAL (
      SELECT true AS found FROM quality.setup_checklist_sessions session
      WHERE next.to_stage = 'setting' AND session.session_key = next.source_payload->>'setupChecklistSessionKey'
        AND session.reversed_at IS NULL AND COALESCE(session.source_payload->>'startedAt', '') <> ''
        AND session.started_at < rm.occurred_at LIMIT 1) before_rm ON true
    WHERE rm.organization_id = $1 AND rm.to_stage = 'raw_material_at_machine' AND rm.reversed_at IS NULL
      AND rm.occurred_at >= $3 AND rm.occurred_at < $4
    ORDER BY rm.occurred_at`,
  [input.organizationId, input.floors, input.from, input.to, input.now])
  const noCalendar: MovementCalendar = { holidayDates: [], workingDates: [], breaks: [] }
  return rows.flatMap(row => {
    // Setting started before the RM was marked, or no start was recorded: not a measurable wait.
    const starts = [row.checklistAt, row.presettingAt].filter((at): at is Date => at !== null)
    if (row.beforeRm || !starts.length) return []
    const startedAt = new Date(Math.min(...starts.map(at => at.getTime())))
    const down = (row.downs ?? []).some(([start, end]) => Date.parse(start) < startedAt.getTime()
      && (end === null || Date.parse(end) > row.rmAt.getTime()))
    if (down) return []
    return [{ floor: row.floor, machine: row.machine, jobCard: row.jobCard, part: row.part, setup: row.setup,
      rmAt: row.rmAt.toISOString(), startedAt: startedAt.toISOString(),
      minutes: materialMovementWorkingMinutes(row.rmAt, startedAt, row.floor, row.calendar ?? noCalendar),
      rmBy: row.rmBy, settingBy: row.nextStage === "setting" ? row.nextBy : null }]
  })
}

// Agreed with the floor (2026-12-22, standard raised to 45 min on 2026-12-23, +10% on 2026-12-24):
// Quality approval within the item's approval time (Cycle Time; 45 min when blank) + 10% of Setting
// Done, plus 15 min for each other machine the same inspector approved meanwhile. Later needs a reason.
export const qualityApprovalStandardMinutes = 45
export const qualityApprovalPerBusyMinutes = 15
export const qualityApprovalAllowance = 0.1

// Agreed with the floor: 2 h when the item has no ideal setup time; a reason is needed above ideal + 10%.
export const idealSetupDefaultMinutes = 120
export const idealSetupAllowance = 0.1

/** SQL: this Setting Done event was sent back by Quality for re-setting, so the later Setting Done is the real one. */
export function settingSentBackSql(event: string) {
  return `EXISTS (SELECT 1 FROM manufacturing.shop_floor_stage_events sent_back
    WHERE sent_back.setup_state_id = ${event}.setup_state_id AND sent_back.to_stage = 'resetting'
      AND sent_back.reversed_at IS NULL AND sent_back.source_payload->>'settingEventId' = ${event}.id::text)`
}

/** Over ideal is excused when the machinist spent at least half of the extra time setting up other machines. */
export function busyElsewhereExcuses(minutes: number, idealMinutes: number, busyMinutes: number) {
  return Math.min(minutes, busyMinutes) >= (minutes - idealMinutes) / 2
}

/**
 * Minutes between `from` and `to` the same machinist spent setting up other machines:
 * from opening that machine's checklist to its Setting Done (still open → `to`).
 * Arguments are SQL expressions so the same rule runs at Setting Done and in the dashboard list.
 */
export function busyElsewhereMinutesSql(e: { org: string; machine: string; machinist: string; from: string; to: string }) {
  return `(SELECT COALESCE(sum(GREATEST(0, extract(epoch FROM
        LEAST(${e.to}, COALESCE(other_done.at, ${e.to})) - GREATEST(${e.from}, other.started_at)) / 60)), 0)
      FROM quality.setup_checklist_sessions other
      LEFT JOIN LATERAL (SELECT other_event.occurred_at AS at,
          COALESCE(NULLIF(other_event.source_payload->>'doneBy', ''), other_event.legacy_actor) AS by
        FROM manufacturing.shop_floor_stage_events other_event
        JOIN manufacturing.shop_floor_setup_state other_state ON other_state.id = other_event.setup_state_id
        WHERE other_state.work_order_id = other.work_order_id AND other_state.operation_setup_id = other.operation_setup_id
          AND other_event.to_stage = 'setting' AND other_event.from_stage IS DISTINCT FROM other_event.to_stage
          AND other_event.reversed_at IS NULL AND other_event.occurred_at >= other.started_at
        ORDER BY other_event.occurred_at LIMIT 1) other_done ON true
      WHERE other.organization_id = ${e.org} AND other.reversed_at IS NULL
        AND other.machine_id IS DISTINCT FROM ${e.machine}
        AND other.started_at < ${e.to} AND COALESCE(other_done.at, ${e.to}) > ${e.from}
        AND NULLIF(btrim(${e.machinist}), '') IS NOT NULL
        AND lower(btrim(${e.machinist})) IN (lower(btrim(other.legacy_completer)), lower(btrim(other_done.by))))`
}

/** A Setting Done that took longer than the setup's ideal time + 10%, with the reason given in Remark. */
export type SetupOverIdeal = {
  floor: string; machine: string; jobCard: string; part: string; setup: number; doneAt: string
  minutes: number; idealMinutes: number; machinist: string | null; reason: string | null
}

export async function readSetupsOverIdeal(client: QueryClient, input: {
  organizationId: string; floors: string[]; from: Date; to: Date
}): Promise<SetupOverIdeal[]> {
  const { rows } = await client.query<{
    floor: string; machine: string; jobCard: string; part: string; setup: number; doneAt: Date
    minutes: string | null; idealMinutes: string | null; recorded: boolean; machinist: string | null; reason: string | null
    busyMinutes: string
  }>(`SELECT unit.code AS floor, machine.machine_number AS machine, work_order.job_card_number AS "jobCard",
      item.uid AS part, setup.setup_number AS setup, event.occurred_at AS "doneAt",
      COALESCE(event.source_payload->>'settingMinutes',
        round(extract(epoch FROM event.occurred_at - checklist.started_at) / 60)::text) AS minutes,
      COALESCE(event.source_payload->>'idealSetupMinutes', ideal.minutes::text) AS "idealMinutes",
      event.source_payload ? 'settingMinutes' AS recorded,
      COALESCE(NULLIF(event.source_payload->>'doneBy', ''), NULLIF(event.legacy_actor, ''), actor.name) AS machinist,
      NULLIF(btrim(event.reason), '') AS reason,
      ${busyElsewhereMinutesSql({ org: "event.organization_id", machine: "machine.id",
        machinist: "COALESCE(NULLIF(event.source_payload->>'doneBy', ''), NULLIF(event.legacy_actor, ''), actor.name)",
        from: "COALESCE(event.occurred_at - make_interval(mins => (event.source_payload->>'settingMinutes')::int), checklist.started_at)",
        to: "event.occurred_at" })} AS "busyMinutes"
    FROM manufacturing.shop_floor_stage_events event
    JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
    JOIN catalog.machines machine ON machine.id = COALESCE(event.machine_id, state.machine_id)
    JOIN manufacturing.production_floors unit ON unit.id = machine.production_floor_id AND unit.code = ANY($2::text[])
    JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
    JOIN catalog.items item ON item.id = work_order.item_id
    JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
    LEFT JOIN identity.users actor ON actor.id = event.actor_user_id
    LEFT JOIN LATERAL (SELECT NULLIF(standard.setup_time_minutes, 0) AS minutes
      FROM manufacturing.operation_cycle_standards standard WHERE standard.operation_setup_id = setup.id
      ORDER BY standard.effective_from DESC NULLS LAST, standard.updated_at DESC LIMIT 1) ideal ON true
    -- Setting Done saved before the reason rule: setup start = last checklist opened for this setup.
    LEFT JOIN LATERAL (SELECT max(session.started_at) AS started_at FROM quality.setup_checklist_sessions session
      WHERE session.reversed_at IS NULL AND session.work_order_id = state.work_order_id
        AND session.operation_setup_id = state.operation_setup_id AND session.started_at <= event.occurred_at) checklist ON true
    WHERE event.organization_id = $1 AND event.to_stage = 'setting' AND event.reversed_at IS NULL
      AND event.from_stage IS DISTINCT FROM event.to_stage AND NOT ${settingSentBackSql("event")}
      AND event.occurred_at >= $3 AND event.occurred_at < $4
    ORDER BY event.occurred_at`, [input.organizationId, input.floors, input.from, input.to])
  return rows.flatMap(row => {
    const minutes = Number(row.minutes)
    const idealMinutes = Number(row.idealMinutes) || idealSetupDefaultMinutes
    // Older entries: only trust times the flags page trusts (checklist opened before the end, under 12 h).
    if (row.minutes === null || !row.recorded && (minutes <= 5 || minutes > 720)) return []
    if (minutes <= idealMinutes * (1 + idealSetupAllowance)) return []
    // Setting up other machines for at least half of the extra time: not asked, not listed.
    if (busyElsewhereExcuses(minutes, idealMinutes, Number(row.busyMinutes))) return []
    return [{ floor: row.floor, machine: row.machine, jobCard: row.jobCard, part: row.part, setup: row.setup,
      doneAt: row.doneAt.toISOString(), minutes, idealMinutes, machinist: row.machinist, reason: row.reason }]
  })
}
