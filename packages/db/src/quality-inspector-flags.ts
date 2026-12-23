import type { PoolClient } from "pg"

import { productionShiftAt } from "./production-session-domain"

type QueryClient = Pick<PoolClient, "query">

/** One first-piece approval, with its wait from Setting Done and the time allowed. */
export type QualityInspectorApproval = {
  user: string; machine: string; job: string; part: string; setup: string
  requestedAt: string | null; at: string; waitMinutes: number | null; allowedMinutes: number | null; remark: string | null
}

/** One hourly check: who did it, and the readings outside the drawing limits. */
export type QualityHourlyCheck = {
  at: string; inspector: string; machine: string; part: string; setup: string; passed: boolean
  outOfLimit: { parameter: string; value: number; lower: number | null; upper: number | null }[]
}

export type QualityLateApproval = Omit<QualityInspectorApproval, "user">

export type QualityInspectorRow = {
  name: string
  approvals: number
  /** Middle wait of their approvals, in minutes. */
  usualWait: number | null
  longestWait: number | null
  late: QualityLateApproval[]
  hourlyChecks: number
  /** Shifts they worked (any approval or hourly check). */
  shifts: number
  outOfLimitPassed: (QualityHourlyCheck["outOfLimit"][number] & { at: string; machine: string; part: string; setup: string })[]
}

const isLate = ({ waitMinutes, allowedMinutes }: QualityInspectorApproval) =>
  waitMinutes !== null && allowedMinutes !== null && Math.round(waitMinutes) > allowedMinutes

/** Same table as the CNC flags page's "All QC inspectors": approvals, usual / longest wait, late approvals, hourly checks, out-of-limit readings passed. */
export function qualityInspectorRows(floor: string, approvals: QualityInspectorApproval[], checks: QualityHourlyCheck[]): QualityInspectorRow[] {
  const shiftKey = (at: string) => {
    const shift = productionShiftAt(floor, new Date(at))
    return shift ? `${shift.productionDate}|${shift.shift}` : at.slice(0, 10)
  }
  const names = [...new Set([...approvals.map(({ user }) => user), ...checks.map(({ inspector }) => inspector)])]
  return names.map((name): QualityInspectorRow => {
    const mine = approvals.filter(({ user }) => user === name)
    const myChecks = checks.filter(({ inspector }) => inspector === name)
    const waits = mine.flatMap(({ waitMinutes }) => (waitMinutes === null ? [] : [Math.round(waitMinutes)])).sort((a, b) => a - b)
    return {
      name,
      approvals: mine.length,
      usualWait: waits.length ? waits[Math.floor(waits.length / 2)]! : null,
      longestWait: waits.length ? waits.at(-1)! : null,
      late: mine.filter(isLate).sort((a, b) => (b.waitMinutes ?? 0) - (a.waitMinutes ?? 0)).map(({ user: _user, ...approval }) => approval),
      hourlyChecks: myChecks.length,
      shifts: new Set([...mine.map(({ at }) => shiftKey(at)), ...myChecks.map(({ at }) => shiftKey(at))]).size,
      outOfLimitPassed: myChecks.filter(({ passed }) => passed)
        .flatMap(({ at, machine, part, setup, outOfLimit }) => outOfLimit.map((reading) => ({ ...reading, at, machine, part, setup }))),
    }
  }).sort((a, b) => b.late.length - a.late.length || b.approvals - a.approvals || a.name.localeCompare(b.name))
}

/** Hourly checks on the unit's machines in [from, to), with readings outside their limits. */
export async function readQualityHourlyChecks(client: QueryClient, input: { organizationId: string; from: Date; to: Date; floor: string }) {
  const { rows } = await client.query<Omit<QualityHourlyCheck, "at"> & { at: Date }>(
    `SELECT hc.checked_at AS at, machine.machine_number AS machine, item.uid AS part, setup.setup_number::text AS setup,
       COALESCE(checker.name, legacy_user.name, NULLIF(btrim(hc.source_payload->>'checkedBy'), ''),
         NULLIF(btrim(hc.source_payload->>'doneBy'), ''),
         CASE WHEN hc.legacy_checker ~* '^[0-9a-f-]{36}$' THEN NULL ELSE NULLIF(btrim(hc.legacy_checker), '') END,
         'Unrecorded') AS inspector,
       lower(hc.status) IN ('ok', 'approved', 'pass', 'passed') AS passed,
       COALESCE(outside.list, '[]'::json) AS "outOfLimit"
     FROM quality.hourly_checks hc
     JOIN catalog.machines machine ON machine.id = hc.machine_id
     JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id AND floor.code = $4
     JOIN manufacturing.work_orders work ON work.id = hc.work_order_id
     JOIN catalog.items item ON item.id = work.item_id
     JOIN manufacturing.operation_setups setup ON setup.id = hc.operation_setup_id
     LEFT JOIN identity.users checker ON checker.id = hc.checker_user_id
     LEFT JOIN identity.users legacy_user ON lower(legacy_user.id::text) = lower(hc.legacy_checker)
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object('parameter', reading.parameter, 'value', reading.value,
           'lower', reading.lower, 'upper', reading.upper) ORDER BY reading.sequence) AS list
       FROM (
         SELECT r.sequence, COALESCE(r.parameter_snapshot->>'name', p.name) AS parameter,
           COALESCE(r.numeric_value, CASE WHEN btrim(r.text_value) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN btrim(r.text_value)::numeric END) AS value,
           COALESCE((r.parameter_snapshot->>'lower_limit')::numeric, p.lower_limit) AS lower,
           COALESCE((r.parameter_snapshot->>'upper_limit')::numeric, p.upper_limit) AS upper
         FROM quality.hourly_check_readings r
         JOIN quality.parameter_definitions p ON p.id = r.parameter_definition_id
         WHERE r.hourly_check_id = hc.id
       ) reading
       WHERE reading.value < reading.lower OR reading.value > reading.upper
     ) outside ON true
     WHERE hc.organization_id = $1 AND hc.reversed_at IS NULL AND hc.checked_at >= $2 AND hc.checked_at < $3
     ORDER BY hc.checked_at`,
    [input.organizationId, input.from, input.to, input.floor])
  return rows.map((row): QualityHourlyCheck => ({
    ...row,
    at: row.at.toISOString(),
    outOfLimit: row.outOfLimit.map((reading) => ({
      ...reading,
      value: Number(reading.value),
      lower: reading.lower === null ? null : Number(reading.lower),
      upper: reading.upper === null ? null : Number(reading.upper),
    })),
  }))
}
