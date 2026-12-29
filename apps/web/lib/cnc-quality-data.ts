import "server-only"

import {
  createProductionShopFloorRepository,
  repositoryPool,
} from "@workspace/db"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

import { readAuthEnvironment } from "./auth/auth"
import type {
  CncDashboardData,
  CncDashboardFilters,
  CncQualityApproval,
  CncQualityRequest,
  CncQualityWorkload,
  CncSetupWorkload,
} from "./cnc-dashboard"
import { formatIstDateTime } from "./date-time"
import { shiftWindows, unitShiftAt } from "./dashboard-units"

type QueueEvent = Omit<CncQualityRequest, "at"> & {
  at: Date
  stage: string
  user: string | null
  settingStartedAt: Date | null
  reason: string | null
  allowedMinutes: string | null
  // Saved at Setting Done / Quality approved: these already add or leave out the time before a send-back.
  recordedMinutes: string | null
}

export function loadCncQualityWorkload(
  filters: CncDashboardFilters,
  floors: readonly ProductionFloorCode[]
): Promise<CncQualityWorkload> {
  return readUnitsWorkload(filters, "quality", floors)
}

export function loadCncSetupWorkload(
  filters: CncDashboardFilters,
  floors: readonly ProductionFloorCode[]
): Promise<CncSetupWorkload> {
  return readUnitsWorkload(filters, "setup", floors)
}

/** Each unit keeps its own shift windows, so read units apart and add them up. */
async function readUnitsWorkload(
  filters: CncDashboardFilters,
  kind: "setup" | "quality",
  floors: readonly ProductionFloorCode[]
): Promise<CncSetupWorkload> {
  const units = await Promise.all(
    floors.map((floor) => readWorkload(filters, kind, floor))
  )
  return {
    carryIn: units.reduce((sum, unit) => sum + unit.carryIn, 0),
    received: units.reduce((sum, unit) => sum + unit.received, 0),
    moved: units.reduce((sum, unit) => sum + unit.moved, 0),
    pending: units.flatMap((unit) => unit.pending),
    approvals: units.flatMap((unit) => unit.approvals),
    receipts: units.flatMap((unit) => unit.receipts),
    endAt: units.reduce(
      (latest, unit) => (unit.endAt > latest ? unit.endAt : latest),
      units[0]?.endAt ?? new Date().toISOString()
    ),
  }
}

async function readWorkload(
  filters: CncDashboardFilters,
  kind: "setup" | "quality",
  floor: ProductionFloorCode
): Promise<CncSetupWorkload> {
  const setupWork = kind === "setup"
  const requestStages = setupWork
    ? ["raw_material_at_machine", "presetting"]
    : ["setting", "trial_pieces"]
  // Conventional units: the 20 pieces are a second Quality request with their own approval.
  const completionStages = setupWork
    ? ["setting"]
    : ["quality_approval", "trial_approval"]
  const windows = shiftWindows(floor, filters)
  const start = new Date(windows[0]?.[0] ?? Date.now())
  const end = new Date(Math.min(Date.now(), windows.at(-1)?.[1] ?? 0))
  if (end <= start)
    return {
      carryIn: 0,
      received: 0,
      pending: [],
      approvals: [],
      moved: 0,
      receipts: [],
      endAt: start.toISOString(),
    }

  const options = { connectionString: readAuthEnvironment().connectionString }
  const repository = createProductionShopFloorRepository(options)
  const { pool, close } = repositoryPool(options)
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const { rows } = await pool.query<QueueEvent>(
      `
      WITH cnc_events AS NOT MATERIALIZED (
        SELECT event.id AS event_id, event.setup_state_id, event.occurred_at,
          event.to_stage, event.actor_user_id, event.legacy_actor, machine.machine_number, machine.id AS machine_id,
          NULLIF(btrim(event.reason), '') AS reason, event.source_payload->>'approvalAllowedMinutes' AS allowed_minutes,
          event.source_payload->>CASE WHEN event.to_stage = 'setting' THEN 'settingMinutes' ELSE 'approvalWaitMinutes' END AS recorded_minutes
        FROM manufacturing.shop_floor_stage_events event
        JOIN manufacturing.shop_floor_setup_state setup_state ON setup_state.id = event.setup_state_id
        JOIN catalog.machines machine ON machine.id = COALESCE(event.machine_id, setup_state.machine_id)
        JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
        WHERE event.organization_id = $1 AND floor.code = $6
          AND event.reversed_at IS NULL AND event.from_stage IS DISTINCT FROM event.to_stage
      ),
      prior AS (
        SELECT DISTINCT ON (setup_state_id) *
        FROM cnc_events
        WHERE occurred_at < $2
        ORDER BY setup_state_id, occurred_at DESC, event_id DESC
      ),
      timeline AS (
        SELECT * FROM prior WHERE to_stage = ANY($4::text[])
        UNION ALL
        SELECT * FROM cnc_events WHERE occurred_at >= $2 AND occurred_at < $3
      )
      SELECT timeline.setup_state_id AS id, timeline.occurred_at AS at,
        timeline.to_stage AS stage, timeline.machine_number AS machine,
        work.job_card_number AS job, item.uid AS part, setup.setup_number::text AS setup,
        COALESCE(NULLIF(timeline.legacy_actor, ''), actor.name) AS "user",
        COALESCE(start_event.at, checklist.at) AS "settingStartedAt",
        timeline.reason, timeline.allowed_minutes AS "allowedMinutes", timeline.recorded_minutes AS "recordedMinutes"
      FROM timeline
      JOIN manufacturing.shop_floor_setup_state setup_state ON setup_state.id = timeline.setup_state_id
      JOIN manufacturing.work_orders work ON work.id = setup_state.work_order_id
      JOIN manufacturing.operation_setups setup ON setup.id = setup_state.operation_setup_id
      JOIN catalog.items item ON item.id = work.item_id
      LEFT JOIN identity.users actor ON actor.id = timeline.actor_user_id
      LEFT JOIN LATERAL (
        SELECT max(event.occurred_at) AS at FROM manufacturing.shop_floor_stage_events event
        WHERE $5::boolean AND timeline.to_stage = 'setting' AND event.setup_state_id = setup_state.id
          AND event.reversed_at IS NULL AND event.occurred_at < timeline.occurred_at
          AND event.to_stage IN ('setting', 'planned', 'item_complete', 'raw_material_at_machine')
      ) boundary ON true
      LEFT JOIN LATERAL (
        SELECT max(event.occurred_at) AS at FROM manufacturing.shop_floor_stage_events event
        WHERE $5::boolean AND timeline.to_stage = 'setting' AND event.setup_state_id = setup_state.id
          AND event.reversed_at IS NULL AND event.to_stage = 'presetting'
          AND event.occurred_at > COALESCE(boundary.at, '-infinity'::timestamptz)
          AND event.occurred_at <= timeline.occurred_at
      ) start_event ON true
      LEFT JOIN LATERAL (
        SELECT max(session.started_at) AS at FROM quality.setup_checklist_sessions session
        WHERE $5::boolean AND timeline.to_stage = 'setting'
          AND session.work_order_id = work.id AND session.operation_setup_id = setup.id
          AND session.machine_id = timeline.machine_id AND session.reversed_at IS NULL
          AND session.started_at >= COALESCE(boundary.at, '-infinity'::timestamptz)
          AND session.started_at <= timeline.occurred_at
      ) checklist ON true
      ORDER BY timeline.occurred_at, timeline.event_id
    `,
      // A setup sent back for re-setting is waiting for the machinist again.
      [organizationId, start, end, setupWork ? [...requestStages, "resetting"] : requestStages, setupWork, floor]
    )

    const pending = new Map<string, CncQualityRequest>()
    const approvals: CncQualityApproval[] = []
    const receipts: CncQualityRequest[] = []
    let carryIn = 0
    let received = 0
    let moved = 0
    // Quality: a setup sent back and set again is the same request, counted once (user 2026-12-27).
    const sentBack = new Set<string>()
    const pendingStage = new Map<string, string>()
    for (const {
      at,
      stage,
      user,
      settingStartedAt,
      reason,
      allowedMinutes,
      recordedMinutes,
      ...details
    } of rows) {
      const request = pending.get(details.id)
      const event = { ...details, at: at.toISOString() }
      const selected =
        at >= start &&
        (filters.shift === "all" ||
          unitShiftAt(floor, at)?.shift === filters.shift)
      if (stage === "resetting") {
        // Quality sent it back: for setup work that Setting Done no longer counts and the setup waits
        // again; for Quality the wait ends here and restarts at the next Setting Done.
        if (setupWork) {
          for (let index = approvals.length - 1; index >= 0; index--) {
            if (approvals[index]!.id !== details.id) continue
            approvals.splice(index, 1)
            break
          }
          if (!request) pending.set(details.id, event)
        } else {
          // The same step comes again after the re-setting; sent back from the 20 pieces, the first approval is a new request.
          sentBack.add(`${details.id}|${pendingStage.get(details.id)}`)
          pending.delete(details.id)
        }
        continue
      }
      if (requestStages.includes(stage)) {
        if (!request) {
          pending.set(details.id, event)
          pendingStage.set(details.id, stage)
          if (!sentBack.delete(`${details.id}|${stage}`)) {
            if (at < start) carryIn++
            if (selected) {
              received++
              receipts.push(event)
            }
          }
        }
      } else {
        pending.delete(details.id)
        if (setupWork && request && stage === "planned" && selected) moved++
        if (completionStages.includes(stage) && selected) {
          const startedAt = setupWork
            ? settingStartedAt?.toISOString()
            : request?.at
          approvals.push({
            ...event,
            user: user ?? "Unrecorded",
            requestedAt: request?.at ?? null,
            waitMinutes: recordedMinutes !== null && Number.isFinite(Number(recordedMinutes))
              ? Number(recordedMinutes)
              : startedAt
                ? (at.getTime() - Date.parse(startedAt)) / 60_000
                : null,
            ...(setupWork
              ? {}
              : {
                  allowedMinutes:
                    allowedMinutes === null ? null : Number(allowedMinutes),
                  remark: reason,
                }),
          })
        }
      }
    }
    if (!setupWork) fillAllowedMinutes(approvals)
    return {
      carryIn,
      received,
      approvals,
      moved,
      receipts,
      pending: [...pending.values()],
      endAt: end.toISOString(),
    }
  } finally {
    await Promise.all([repository.close(), close()])
  }
}

// Agreed 2026-12-22, same rule as Quality approved in the app (packages/db material-movement-waits).
const approvalStandardMinutes = 45
const approvalPerBusyMinutes = 15

/** Approvals saved before the rule have no stored allowance: 45 min + 10% + 15 per other machine the same inspector approved during the wait. */
function fillAllowedMinutes(approvals: CncQualityApproval[]) {
  for (const approval of approvals) {
    if (approval.allowedMinutes != null || !approval.requestedAt) continue
    const from = Date.parse(approval.requestedAt)
    const to = Date.parse(approval.at)
    const busy = new Set(
      approvals
        .filter(
          (other) =>
            other.user === approval.user &&
            other.machine !== approval.machine &&
            Date.parse(other.at) > from &&
            Date.parse(other.at) <= to
        )
        .map(({ machine }) => machine)
    ).size
    approval.allowedMinutes =
      Math.round(approvalStandardMinutes * 1.1) + approvalPerBusyMinutes * busy
  }
}

export function averageApprovalWait(approvals: readonly CncQualityApproval[]) {
  const waits = approvals.flatMap(({ waitMinutes }) =>
    waitMinutes === null ? [] : [waitMinutes]
  )
  return waits.length
    ? Math.round(
        (waits.reduce((total, wait) => total + wait, 0) / waits.length) * 10
      ) / 10
    : null
}

export function setupWorkloadCards(
  workload: CncSetupWorkload
): Pick<CncDashboardData, "values" | "charts" | "tables"> {
  const shared = qualityWorkloadCards(workload)
  const recorded = workload.approvals.flatMap(({ waitMinutes }) =>
    waitMinutes === null ? [] : [waitMinutes]
  )
  return {
    values: {
      // Setups the machinist set or still has waiting; ones the planner took back before setting are not machinist work (user 2026-12-26).
      "cnc-setup-workload": workload.approvals.length + workload.pending.length,
      "cnc-setups-completed": workload.approvals.length,
      "cnc-setup-pending": workload.pending.length,
      "cnc-setup-avg-minutes": averageApprovalWait(workload.approvals),
      "cnc-setup-recorded-minutes": recorded.length
        ? Math.round(recorded.reduce((a, b) => a + b, 0) * 10) / 10
        : null,
    },
    charts: {
      "cnc-setup-duration": shared.charts["cnc-qc-wait"],
      "cnc-settings-by-user": shared.charts["cnc-qc-by-user"],
    },
    tables: {
      "cnc-setup-queue": shared.tables?.["cnc-qc-queue"],
      "cnc-setup-log": {
        columns: [
          "Recorded at",
          "Machine",
          "Job card",
          "Part",
          "Setup",
          "Event",
          "User",
          "Recorded setup min",
        ],
        rows: [
          ...workload.receipts.map(({ at, machine, job, part, setup }) => [
            formatIstDateTime(at),
            machine,
            job,
            part,
            setup,
            "Received",
            "—",
            "—",
          ]),
          ...workload.approvals.map(
            ({ at, machine, job, part, setup, user, waitMinutes }) => [
              formatIstDateTime(at),
              machine,
              job,
              part,
              setup,
              "Completed",
              user,
              waitMinutes === null ? "—" : Math.round(waitMinutes * 10) / 10,
            ]
          ),
        ],
      },
    },
  }
}

export function qualityWorkloadCards(
  workload: CncQualityWorkload
): Pick<CncDashboardData, "values" | "charts" | "tables"> {
  const counts = new Map<string, number>()
  const machineWaits = new Map<string, CncQualityApproval[]>()
  for (const approval of workload.approvals) {
    counts.set(approval.user, (counts.get(approval.user) ?? 0) + 1)
    const rows = machineWaits.get(approval.machine) ?? []
    rows.push(approval)
    machineWaits.set(approval.machine, rows)
  }
  return {
    values: {
      "cnc-qc-requests": workload.received,
      "cnc-qc-completed": workload.approvals.length,
      "cnc-qc-pending": workload.pending.length,
      "cnc-qc-average-wait": averageApprovalWait(workload.approvals),
    },
    charts: {
      "cnc-qc-by-user": [...counts]
        .sort((a, b) => b[1] - a[1])
        .map(([label, value]) => ({ label, value })),
      "cnc-qc-wait": [...machineWaits].flatMap(([label, rows]) => {
        const value = averageApprovalWait(rows)
        return value === null ? [] : [{ label, value }]
      }),
    },
    tables: {
      "cnc-qc-queue": {
        columns: ["Machine", "Job card", "Part", "Setup", "Requested at"],
        rows: workload.pending.map(({ machine, job, part, setup, at }) => [
          machine,
          job,
          part,
          setup,
          formatIstDateTime(at),
        ]),
      },
      "cnc-qc-log": {
        columns: [
          "Approved at",
          "Machine",
          "Job card",
          "Part",
          "Setup",
          "User",
          "Wait (min)",
        ],
        rows: workload.approvals.map(
          ({ at, machine, job, part, setup, user, waitMinutes }) => [
            formatIstDateTime(at),
            machine,
            job,
            part,
            setup,
            user,
            waitMinutes === null ? "—" : Math.round(waitMinutes * 10) / 10,
          ]
        ),
      },
    },
  }
}
