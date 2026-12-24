import type { PoolClient } from "pg"
import { settingSentBackSql } from "./material-movement-waits"

type QueryClient = Pick<PoolClient, "query">

// Same rule as the CNC flags page (Machinist "Training" tab): a machinist needs training when
// one of their setups had 3+ "Machine Setting" (DC063) stops in the 24 h after Setting Done,
// or the checklist was opened only when the setup was done (5 min or less) on 5+ setups.
export const machinistFlagRule = { resetStops: 3, resetHours: 24, lateSetups: 5, lateMinutes: 5, trustedMaxMinutes: 720 }

export type MachinistStop = {
  at: string; minutes: number; recordedBy: string | null; operator: string | null
  // Who re-set the machine and what the issue was, as asked when the stop is closed. Older stops have neither:
  // resetBy is then whoever closed the stop in the app (resetByAsked false). Rejects = QC rejections in that shift.
  resetBy?: string | null; resetByAsked?: boolean; issue?: string | null; rejects?: string | null
}

/** Quality sent the setup back for re-setting while approving: when, by whom, their note, and how long the fix took. */
export type MachinistSentBack = { at: string; by: string | null; note: string | null; fixMinutes: number }

export type MachinistSetup = {
  code: string | null; name: string | null; machine: string; part: string; setup: string; settingDone: string
  // Checklist opened → Setting Done in clock minutes (null when no checklist was opened before it),
  // less the time it sat with Quality before a send-back for re-setting.
  checklistMinutes: number | null
  stops: MachinistStop[]
  sentBack?: MachinistSentBack[]
}

export type MachinistIssueSetup = Omit<MachinistSetup, "code" | "name"> & { resetting: boolean; checklistLate: boolean }

export type MachinistSummary = {
  code: string; name: string; setups: number; resetting: number; checklistLate: number
  usualMinutes: number | null; issueCount: number; flagged: boolean; why: string[]
}

export type MachinistFlag = MachinistSummary & { issues: MachinistIssueSetup[] }

/** Re-setting report row: a setup with "Machine Setting" stops after Setting Done, and who did the main setting. */
export type MachinistStopSetup = Omit<MachinistSetup, "code" | "checklistMinutes"> & { resetting: boolean }

export type MachinistFlagSnapshot = {
  period: { from: string; to: string }
  setups: number
  machinists: MachinistSummary[]
  flags: MachinistFlag[]
  stopSetups?: MachinistStopSetup[]
}

/** Every setup with a "Machine Setting" stop or a Quality send-back, most stops (then longest stopped) first. */
export function machinistStopSetups(setups: MachinistSetup[]): MachinistStopSetup[] {
  const total = (setup: MachinistSetup) => setup.stops.reduce((sum, stop) => sum + stop.minutes, 0)
  return setups.filter((setup) => setup.stops.length || setup.sentBack?.length)
    .sort((a, b) => b.stops.length - a.stops.length || total(b) - total(a))
    .map(({ name, machine, part, setup, settingDone, stops, sentBack }) => ({
      name, machine, part, setup, settingDone, stops, sentBack: sentBack ?? [],
      resetting: stops.length >= machinistFlagRule.resetStops }))
}

/** Every Setting Done on the unit's machines in [from, to), with the checklist time and the DC063 stops after it. */
export async function readMachinistSetups(client: QueryClient, input: { organizationId: string; from: Date; to: Date; floor: string }) {
  const { rows } = await client.query<Omit<MachinistSetup, "settingDone"> & { settingDone: Date }>(
    `WITH cnc AS (
       SELECT machine.id, machine.machine_number FROM catalog.machines machine
       JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id AND floor.code = $4
     ), setting AS (
       SELECT event.id, event.occurred_at, event.actor_user_id, event.source_payload,
         state.work_order_id, state.operation_setup_id, COALESCE(event.machine_id, state.machine_id) AS machine_id
       FROM manufacturing.shop_floor_stage_events event
       JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
       WHERE event.organization_id = $1 AND event.reversed_at IS NULL
         AND event.from_stage IS DISTINCT FROM event.to_stage AND event.to_stage = 'setting'
         AND NOT ${settingSentBackSql("event")}
         AND event.occurred_at >= $2 AND event.occurred_at < $3::timestamptz + interval '24 hours'
     )
     SELECT NULLIF(setting.source_payload->>'doneByEmployeeCode', '') AS code,
       COALESCE(actor.name, setting.source_payload->>'doneBy') AS name,
       cnc.machine_number AS machine, item.uid AS part, setup.setup_number::text AS setup,
       setting.occurred_at AS "settingDone",
       (round(extract(epoch FROM setting.occurred_at - checklist.started_at) / 60)
         - COALESCE((setting.source_payload->>'sentBackMinutes')::numeric, 0))::int AS "checklistMinutes",
       COALESCE(stops.list, '[]'::json) AS stops,
       COALESCE(setting.source_payload->'sentBack', '[]'::jsonb) AS "sentBack"
     FROM setting
     JOIN cnc ON cnc.id = setting.machine_id
     JOIN manufacturing.operation_setups setup ON setup.id = setting.operation_setup_id
     JOIN manufacturing.work_orders work_order ON work_order.id = setting.work_order_id
     JOIN catalog.items item ON item.id = work_order.item_id
     LEFT JOIN identity.users actor ON actor.id = setting.actor_user_id
     LEFT JOIN LATERAL (
       SELECT max(checklist.started_at) AS started_at FROM quality.setup_checklist_sessions checklist
       WHERE checklist.reversed_at IS NULL AND checklist.work_order_id = setting.work_order_id
         AND checklist.operation_setup_id = setting.operation_setup_id AND checklist.started_at <= setting.occurred_at
     ) checklist ON true
     -- 24 clock hours, cut early by the next Setting Done or the first session of another job on that machine.
     CROSS JOIN LATERAL (
       SELECT LEAST(setting.occurred_at + interval '24 hours',
         (SELECT min(next.occurred_at) FROM setting next
          WHERE next.machine_id = setting.machine_id AND next.occurred_at > setting.occurred_at
            AND (next.work_order_id, next.operation_setup_id) <> (setting.work_order_id, setting.operation_setup_id)),
         (SELECT min(session.started_at) FROM manufacturing.production_sessions session
          WHERE session.machine_id = setting.machine_id AND session.reversed_at IS NULL
            AND session.started_at > setting.occurred_at AND session.started_at < setting.occurred_at + interval '24 hours'
            AND (session.work_order_id, session.operation_setup_id)
              IS DISTINCT FROM (setting.work_order_id, setting.operation_setup_id))) AS ends_at
     ) cutoff
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object('at', stop.started_at, 'minutes', floor(COALESCE(stop.duration_minutes, 0))::int,
           'recordedBy', entered.name,
           'operator', NULLIF(trim(concat_ws(' ', session.operator_code_snapshot, session.operator_name_snapshot)), ''),
           'resetBy', COALESCE(NULLIF(stop.source_payload#>>'{settingFix,resetByName}', ''), ender.name, entered.name),
           'resetByAsked', NULLIF(stop.source_payload#>>'{settingFix,resetByName}', '') IS NOT NULL,
           'issue', NULLIF(btrim(stop.source_payload#>>'{settingFix,issue}'), ''),
           'rejects', (SELECT string_agg(rejected.reason_name || ' × ' || rejected.quantity, ', ' ORDER BY rejected.quantity DESC)
             FROM (SELECT rejection.reason_name, sum(rejection.quantity) AS quantity
               FROM manufacturing.production_sessions shift_session
               JOIN manufacturing.production_session_rejection_events rejection
                 ON rejection.production_session_id = shift_session.id AND rejection.reversed_at IS NULL
               WHERE shift_session.machine_id = session.machine_id AND shift_session.reversed_at IS NULL
                 AND shift_session.production_date = session.production_date AND shift_session.shift = session.shift
               GROUP BY rejection.reason_name) rejected))
         ORDER BY stop.started_at) AS list
       FROM manufacturing.production_sessions session
       JOIN manufacturing.production_session_downtime_events stop
         ON stop.production_session_id = session.id AND stop.reversed_at IS NULL
       LEFT JOIN identity.users entered ON entered.id = stop.entered_by_user_id
       LEFT JOIN identity.users ender ON ender.id = stop.ended_by_user_id
       WHERE session.machine_id = setting.machine_id AND session.reversed_at IS NULL AND stop.reason_code = 'DC063'
         AND stop.started_at >= setting.occurred_at AND stop.started_at < cutoff.ends_at
     ) stops ON true
     WHERE setting.occurred_at < $3
     ORDER BY code, setting.occurred_at`,
    [input.organizationId, input.from, input.to, input.floor])
  return rows.map((row): MachinistSetup => ({ ...row, settingDone: row.settingDone.toISOString() }))
}

export function machinistFlags(setups: MachinistSetup[], period: { from: string; to: string }): MachinistFlagSnapshot {
  const rule = machinistFlagRule
  const people = new Map<string, { code: string; name: string; setups: MachinistIssueSetup[] }>()
  // Some Setting Done entries carry only the name: file them under that person's code when it is known.
  const codeByName = new Map(setups.flatMap(({ code, name }) => (code && name ? [[name, code] as const] : [])))
  for (const { code, name, ...setup } of setups) {
    const key = code ?? (name && codeByName.get(name)) ?? `name:${name ?? "Not recorded"}`
    const person = people.get(key) ?? { code: key, name: name || code || "Not recorded", setups: [] }
    people.set(key, person)
    person.setups.push({ ...setup, resetting: setup.stops.length >= rule.resetStops,
      // No checklist before Setting Done counts as late too, as on the flags page.
      checklistLate: setup.checklistMinutes === null || setup.checklistMinutes <= rule.lateMinutes })
  }
  const flags: MachinistFlag[] = []
  const machinists: MachinistSummary[] = []
  for (const person of people.values()) {
    const resetting = person.setups.filter((setup) => setup.resetting).length
    const checklistLate = person.setups.filter((setup) => setup.checklistLate).length
    const trusted = person.setups
      .filter((setup) => !setup.checklistLate && setup.checklistMinutes! <= rule.trustedMaxMinutes)
      .map((setup) => setup.checklistMinutes!)
      .sort((a, b) => a - b)
    const issues = person.setups.filter((setup) => setup.stops.length || setup.checklistLate)
    const why = [
      resetting && `Re-setting on ${resetting} setup${resetting > 1 ? "s" : ""} (${rule.resetStops}+ "Machine Setting" stops within ${rule.resetHours} h)`,
      checklistLate >= rule.lateSetups && `Checklist filled after the setup on ${checklistLate} setups`,
    ].filter((line): line is string => Boolean(line))
    const summary: MachinistSummary = { code: person.code, name: person.name, setups: person.setups.length, resetting,
      checklistLate, usualMinutes: trusted.length ? trusted[trusted.length >> 1]! : null, issueCount: issues.length,
      flagged: why.length > 0, why }
    machinists.push(summary)
    if (summary.flagged) flags.push({ ...summary, issues })
  }
  flags.sort((a, b) => b.why.length - a.why.length || b.issueCount - a.issueCount)
  machinists.sort((a, b) => b.issueCount / b.setups - a.issueCount / a.setups)
  return { period: { from: period.from, to: period.to }, setups: setups.length, machinists, flags,
    stopSetups: machinistStopSetups(setups) }
}
