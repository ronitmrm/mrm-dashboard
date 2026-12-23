import type { PoolClient } from "pg"

import type { QualityInspectorRow } from "./quality-inspector-flags"

type QueryClient = Pick<PoolClient, "query">

// Same rules as the CNC flags page ("Quality Control" → "Rejections" tab, agreed 2026-12-22):
// - a shift is bad when its rejection rate is 1.5× the half-month's normal rate or more;
//   it lists the few problems (up to 5) that caused 70% of that shift's rejects;
// - a COMPLETED setup is flagged when it had rejections on 2 of every 3 days it ran (whole run);
//   a 1-day setup only when its order is over 100 pcs and more than 1% of the pieces made were rejected;
//   the 5 with the most pieces rejected are shown.
export const qualityRejectionRule = {
  badShift: 1.5, causeShare: 0.7, maxCauses: 5, topSetups: 5, repeatDays: 2 / 3, oneDayMinOrder: 100, oneDayMaxPct: 1,
}

/** One rejection event, dated by the session's production day and shift (when the parts were made). */
export type QualityRejection = {
  date: string; shift: string; machine: string; part: string; setup: number; defect: string; cause: string; pieces: number
}

/** Pieces made (good + rejected) per production day and shift. */
export type QualityShiftOutput = { date: string; shift: string; made: number }

/** A setup (work order + operation setup) completed in the half-month, with every rejection of its whole run. */
export type QualityCompletedSetup = {
  jobCard: string; part: string; setup: number; machines: string[]; started: string; completedAt: string
  runDays: number; rejectDays: number; made: number; orderQuantity: number; rejected: number
  rejections: Omit<QualityRejection, "part" | "setup">[]
}

export type QualityRejectionData = {
  rejections: QualityRejection[]
  output: QualityShiftOutput[]
  /** Completed setups with at least one rejection. */
  setups: QualityCompletedSetup[]
  completedSetups: number
}

export type QualityBadShift = {
  date: string; shift: string; rejected: number; made: number; timesNormal: number
  causes: { machine: string; part: string; setup: number; defect: string; causes: string[]; pieces: number; repeating: boolean }[]
  share: number
}

export type QualityRepeatingSetup = QualityCompletedSetup & { key: string; defect: string; cause: string }

export type QualityRejectionSnapshot = {
  period: { from: string; to: string }
  rejected: number
  made: number
  shifts: { shift: string; rejected: number; made: number }[]
  badShifts: QualityBadShift[]
  setups: QualityRepeatingSetup[]
  meetingRule: number
  completedWithRejections: number
  completedSetups: number
  doubleEntries: (QualityRejection & { times: number })[]
  /** Reasons given across all rejections, most pieces first. */
  causes: { cause: string; pieces: number }[]
  /** "All QC inspectors" for the half-month (snapshots saved before 2026-12-23 have none). */
  inspectors?: QualityInspectorRow[]
  /** Saved with the half-month like the other flags; one entry per repeating setup. */
  flags: { code: string }[]
}

const setupKey = (setup: { jobCard: string; part: string; setup: number }) => `${setup.jobCard}|${setup.part}|${setup.setup}`

function topBy<T>(rows: T[], label: (row: T) => string, pieces: (row: T) => number) {
  const groups = new Map<string, number>()
  for (const row of rows) groups.set(label(row), (groups.get(label(row)) ?? 0) + pieces(row))
  return [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export function repeatsRejection(setup: QualityCompletedSetup) {
  const rule = qualityRejectionRule
  if (setup.rejected <= 0) return false
  if (setup.runDays > 1) return setup.rejectDays >= Math.ceil(setup.runDays * rule.repeatDays)
  return setup.orderQuantity > rule.oneDayMinOrder && setup.made > 0 && (setup.rejected / setup.made) * 100 > rule.oneDayMaxPct
}

export function qualityRejectionFlags(data: QualityRejectionData, period: { from: string; to: string },
  shiftNames: readonly string[] = ["A", "B", "C"]): QualityRejectionSnapshot {
  const rule = qualityRejectionRule
  const sum = (rows: { pieces: number }[]) => rows.reduce((total, row) => total + row.pieces, 0)
  const rejected = sum(data.rejections)
  const made = data.output.reduce((total, row) => total + row.made, 0)
  const normal = made ? rejected / made : 0
  const meeting = data.setups.filter(repeatsRejection)
  const setups = meeting
    .map((setup) => ({ ...setup, key: setupKey(setup),
      defect: topBy(setup.rejections, (row) => row.defect, (row) => row.pieces)[0]?.[0] ?? "—",
      cause: topBy(setup.rejections, (row) => row.cause, (row) => row.pieces)[0]?.[0] ?? "—" }))
    .sort((a, b) => b.rejected - a.rejected).slice(0, rule.topSetups)
  const repeating = new Set(setups.map(({ part, setup }) => `${part}|${setup}`))
  const badShifts = data.output.flatMap(({ date, shift, made: shiftMade }) => {
    const rows = data.rejections.filter((row) => row.date === date && row.shift === shift)
    const shiftRejected = sum(rows)
    const rate = shiftMade ? shiftRejected / shiftMade : 0
    if (!normal || rate < normal * rule.badShift) return []
    const groups = new Map<string, QualityBadShift["causes"][number]>()
    for (const row of rows) {
      const key = `${row.machine}|${row.part}|${row.setup}|${row.defect}`
      const group = groups.get(key) ?? { machine: row.machine, part: row.part, setup: row.setup, defect: row.defect,
        causes: [], pieces: 0, repeating: repeating.has(`${row.part}|${row.setup}`) }
      group.pieces += row.pieces
      if (!group.causes.includes(row.cause)) group.causes.push(row.cause)
      groups.set(key, group)
    }
    // The few problems that caused most of the shift's rejects (up to 70%, at most 5).
    let running = 0
    const causes = [...groups.values()].sort((a, b) => b.pieces - a.pieces)
      .filter((group) => (running += group.pieces) - group.pieces < shiftRejected * rule.causeShare).slice(0, rule.maxCauses)
    return [{ date, shift, rejected: shiftRejected, made: shiftMade, timesNormal: rate / normal, causes,
      share: shiftRejected ? sum(causes) / shiftRejected : 0 }]
  }).sort((a, b) => b.timesNormal - a.timesNormal)
  const entries = new Map<string, QualityRejection & { times: number }>()
  for (const row of data.rejections) {
    const key = [row.date, row.shift, row.machine, row.part, row.setup, row.defect, row.cause, row.pieces].join("|")
    const entry = entries.get(key) ?? { ...row, times: 0 }
    entry.times++
    entries.set(key, entry)
  }
  return {
    period: { from: period.from, to: period.to },
    rejected, made,
    shifts: shiftNames.map((shift) => ({ shift,
      rejected: sum(data.rejections.filter((row) => row.shift === shift)),
      made: data.output.filter((row) => row.shift === shift).reduce((total, row) => total + row.made, 0) }))
      .filter(({ rejected, made }) => rejected || made),
    badShifts, setups,
    meetingRule: meeting.length,
    completedWithRejections: data.setups.length,
    completedSetups: data.completedSetups,
    doubleEntries: [...entries.values()].filter(({ times }) => times > 1),
    causes: topBy(data.rejections, (row) => row.cause, (row) => row.pieces).slice(0, 5).map(([cause, pieces]) => ({ cause, pieces })),
    flags: setups.map(({ key }) => ({ code: key })),
  }
}

const cnc = `cnc AS (
  SELECT machine.id, machine.machine_number FROM catalog.machines machine
  JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id AND floor.code = $4
  WHERE machine.organization_id = $1)`

/**
 * The unit's rejections and output for sessions started in [from, to), and the setups completed in [from, to):
 * an item-complete session, nothing still open, and good pieces at least the order quantity
 * (item complete alone is not enough: some setups are closed short of the order).
 */
export async function readQualityRejections(client: QueryClient, input: { organizationId: string; from: Date; to: Date; floor: string }): Promise<QualityRejectionData> {
  const params = [input.organizationId, input.from, input.to, input.floor]
  const window = await client.query<{ rejections: QualityRejection[] | null; output: QualityShiftOutput[] | null }>(
    `WITH ${cnc},
     s AS (
       SELECT session.id, session.production_date, session.shift, cnc.machine_number, item.uid, setup.setup_number,
         session.total_pieces, session.started_at
       FROM manufacturing.production_sessions session
       JOIN cnc ON cnc.id = session.machine_id
       JOIN manufacturing.operation_setups setup ON setup.id = session.operation_setup_id
       JOIN manufacturing.work_orders work_order ON work_order.id = session.work_order_id
       JOIN catalog.items item ON item.id = work_order.item_id
       WHERE session.organization_id = $1 AND session.reversed_at IS NULL
         AND session.started_at >= $2 AND session.started_at < $3)
     SELECT
       (SELECT json_agg(json_build_object('date', s.production_date, 'shift', s.shift, 'machine', s.machine_number,
          'part', s.uid, 'setup', s.setup_number, 'defect', COALESCE(event.reason_name, 'Unclassified'),
          'cause', COALESCE(event.remark_name, 'Unclassified'), 'pieces', event.quantity)
          ORDER BY s.started_at, s.machine_number, event.recorded_at)
        FROM manufacturing.production_session_rejection_events event JOIN s ON s.id = event.production_session_id
        WHERE event.reversed_at IS NULL) AS rejections,
       (SELECT json_agg(json_build_object('date', production_date, 'shift', shift, 'made', made) ORDER BY production_date, shift)
        FROM (SELECT production_date, shift, sum(total_pieces)::bigint AS made FROM s GROUP BY 1, 2) output) AS output`,
    params)
  const done = await client.query<{ completed: number; setups: QualityCompletedSetup[] | null }>(
    `WITH ${cnc},
     s AS (
       SELECT session.id, session.work_order_id, session.operation_setup_id, session.production_date, session.shift,
         cnc.machine_number, session.total_pieces, session.quantity_good, session.end_reason, session.started_at, session.ended_at
       FROM manufacturing.production_sessions session JOIN cnc ON cnc.id = session.machine_id
       WHERE session.organization_id = $1 AND session.reversed_at IS NULL),
     k AS (
       SELECT work_order_id, operation_setup_id, max(ended_at) FILTER (WHERE end_reason = 'item_complete') AS completed_at,
         sum(COALESCE(quantity_good, 0)) AS good, count(*) FILTER (WHERE ended_at IS NULL) AS open_sessions
       FROM s GROUP BY 1, 2),
     c AS (
       SELECT k.*, work_order.ordered_quantity, work_order.job_card_number, item.uid, setup.setup_number
       FROM k JOIN manufacturing.work_orders work_order ON work_order.id = k.work_order_id
       JOIN catalog.items item ON item.id = work_order.item_id
       JOIN manufacturing.operation_setups setup ON setup.id = k.operation_setup_id
       WHERE k.completed_at >= $2 AND k.completed_at < $3 AND k.open_sessions = 0 AND k.good >= work_order.ordered_quantity),
     r AS (
       SELECT s.work_order_id, s.operation_setup_id, s.production_date, s.shift, s.machine_number, s.started_at,
         event.reason_name, event.remark_name, event.quantity, event.recorded_at
       FROM manufacturing.production_session_rejection_events event JOIN s ON s.id = event.production_session_id
       JOIN c USING (work_order_id, operation_setup_id) WHERE event.reversed_at IS NULL)
     SELECT (SELECT count(*)::int FROM c) AS completed,
       (SELECT json_agg(json_build_object(
          'jobCard', c.job_card_number, 'part', c.uid, 'setup', c.setup_number,
          'machines', (SELECT json_agg(DISTINCT machine_number ORDER BY machine_number) FROM s
            WHERE s.work_order_id = c.work_order_id AND s.operation_setup_id = c.operation_setup_id),
          'started', (SELECT min(production_date) FROM s WHERE s.work_order_id = c.work_order_id AND s.operation_setup_id = c.operation_setup_id),
          'completedAt', c.completed_at,
          'runDays', (SELECT count(DISTINCT production_date) FROM s WHERE s.work_order_id = c.work_order_id AND s.operation_setup_id = c.operation_setup_id),
          'rejectDays', (SELECT count(DISTINCT production_date) FROM r WHERE r.work_order_id = c.work_order_id AND r.operation_setup_id = c.operation_setup_id),
          'made', (SELECT COALESCE(sum(total_pieces), 0) FROM s WHERE s.work_order_id = c.work_order_id AND s.operation_setup_id = c.operation_setup_id),
          'orderQuantity', c.ordered_quantity,
          'rejected', (SELECT sum(quantity) FROM r WHERE r.work_order_id = c.work_order_id AND r.operation_setup_id = c.operation_setup_id),
          'rejections', (SELECT json_agg(json_build_object('date', production_date, 'shift', shift, 'machine', machine_number,
              'defect', COALESCE(reason_name, 'Unclassified'), 'cause', COALESCE(remark_name, 'Unclassified'), 'pieces', quantity)
              ORDER BY started_at, machine_number, recorded_at)
            FROM r WHERE r.work_order_id = c.work_order_id AND r.operation_setup_id = c.operation_setup_id)))
        FROM c WHERE EXISTS (SELECT 1 FROM r WHERE r.work_order_id = c.work_order_id AND r.operation_setup_id = c.operation_setup_id)) AS setups`,
    params)
  const toNumber = <T extends Record<string, unknown>>(row: T, keys: (keyof T)[]) =>
    Object.assign(row, Object.fromEntries(keys.map((key) => [key, Number(row[key] ?? 0)])))
  return {
    rejections: (window.rows[0]?.rejections ?? []).map((row) => toNumber(row, ["pieces", "setup"])),
    output: (window.rows[0]?.output ?? []).map((row) => toNumber(row, ["made"])),
    setups: (done.rows[0]?.setups ?? []).map((setup) => ({
      ...toNumber(setup, ["setup", "runDays", "rejectDays", "made", "orderQuantity", "rejected"]),
      completedAt: new Date(setup.completedAt).toISOString(),
      rejections: (setup.rejections ?? []).map((row) => toNumber(row, ["pieces"])),
    })),
    completedSetups: Number(done.rows[0]?.completed ?? 0),
  }
}
