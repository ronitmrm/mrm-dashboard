import type { Pool, PoolClient } from "pg"

import { randomUUID } from "node:crypto"

import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { repositoryPool, withTransaction, type RepositoryPoolOptions } from "./postgres-runtime"

/** Day types on the company calendar. Days not listed are normal working days. */
export const companyCalendarKinds = {
  WEEKLY_OFF: "Weekly Off",
  HOLIDAY: "Holiday",
  VACATION: "Vacation",
  WORKING_DAY: "Working Day",
  PART_DAY: "Part Day",
} as const

export type CompanyCalendarKind = keyof typeof companyCalendarKinds

const offKinds = new Set<CompanyCalendarKind>(["WEEKLY_OFF", "HOLIDAY", "VACATION"])

/**
 * Shifts a Part Day can turn off or cut short, in minutes from midnight of the
 * production date (same times as productionShiftEndInstant). A/B/C run in CNC;
 * General runs in every other unit.
 */
export const companyCalendarShifts = {
  A: { label: "Shift A", hours: "6 AM–2 PM", start: 360, end: 840 },
  B: { label: "Shift B", hours: "2 PM–10 PM", start: 840, end: 1320 },
  C: { label: "Shift C (night)", hours: "10 PM–6 AM", start: 1320, end: 1800 },
  General: { label: "General shift", hours: "8:30 AM–8 PM", start: 510, end: 1200 },
} as const

export type CompanyCalendarShift = keyof typeof companyCalendarShifts

export type CompanyCalendarDayInput = {
  day: string
  kind: CompanyCalendarKind
  name: string
  /** Part Day only: shifts that are off. */
  shiftsOff: CompanyCalendarShift[]
  /** Part Day only: "HH:MM" India time when all work stops that day. */
  workStopsAt: string | null
}

export type CompanyCalendarDay = CompanyCalendarDayInput & {
  updatedAt: string
  updatedBy: string | null
  changedAt: string | null
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/
const clockTime = /^([01]\d|2[0-3]):[0-5]\d$/

function checkDay(day: string) {
  if (!isoDate.test(day)) throw new Error("Choose a valid date.")
  return day
}

/** Clears Part Day details on other day types; a Part Day needs shifts off or a stop time. */
export function normalizedCompanyCalendarDay(input: CompanyCalendarDayInput): CompanyCalendarDayInput {
  if (input.kind !== "PART_DAY") return { ...input, shiftsOff: [], workStopsAt: null }
  const shiftsOff = [...new Set(input.shiftsOff)].filter((shift) => shift in companyCalendarShifts)
  const workStopsAt = input.workStopsAt?.trim() || null
  if (workStopsAt && !clockTime.test(workStopsAt)) throw new Error("Work stops at must be a time like 21:00.")
  if (!shiftsOff.length && !workStopsAt) throw new Error("For a Part Day, choose the shifts that are off or the time work stops.")
  return { ...input, shiftsOff, workStopsAt }
}

/** Short readable summary of a Part Day, e.g. "Shift C (night) off · work stops at 9:00 PM". */
export function companyCalendarPartDaySummary(day: Pick<CompanyCalendarDayInput, "shiftsOff" | "workStopsAt">) {
  const parts = day.shiftsOff.length ? [`${day.shiftsOff.map((shift) => companyCalendarShifts[shift].label).join(", ")} off`] : []
  if (day.workStopsAt) {
    const [hour, minute] = day.workStopsAt.split(":").map(Number) as [number, number]
    parts.push(`work stops at ${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`)
  }
  return parts.join(" · ")
}

type PlannerCalendarRow = { day: string; type: string; name: string; minutes: number | null; payload: Record<string, unknown> }

/**
 * Production Planning Calendar rows for one year of the Company Calendar: every
 * off day closes the factory, every Friday that is not off becomes a Working Friday
 * (the planner treats Friday as closed by default), and a Part Day closes or
 * shortens the shifts it affects.
 */
function plannerCalendarRows(year: number, days: CompanyCalendarDayInput[]) {
  const byDay = new Map(days.map((entry) => [entry.day, entry]))
  const rows: PlannerCalendarRow[] = []
  for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10)
    const entry = byDay.get(day)
    const name = entry?.name || (entry ? companyCalendarKinds[entry.kind] : "Working Day")
    const base = { date: day, reason: name, remark: "From Company Calendar" }
    if (entry && offKinds.has(entry.kind)) {
      rows.push({ day, type: "calendar", name, minutes: 0, payload: { ...base, dayType: "Holiday" } })
      continue
    }
    if (new Date(time).getUTCDay() === 5)
      rows.push({ day, type: "calendar", name, minutes: null, payload: { ...base, dayType: "Working Friday" } })
    if (entry?.kind !== "PART_DAY") continue
    const [hour, minute] = (entry.workStopsAt ?? "").split(":").map(Number)
    const stop = entry.workStopsAt ? hour! * 60 + minute! : null
    for (const [shift, { start, end }] of Object.entries(companyCalendarShifts)) {
      const shiftBase = { ...base, calendarScope: "factory", shift }
      const type = `calendar:factory:${shift}`
      if (entry.shiftsOff.includes(shift as CompanyCalendarShift) || (stop !== null && stop <= start))
        rows.push({ day, type, name, minutes: 0, payload: { ...shiftBase, dayType: "Holiday" } })
      else if (stop !== null && stop < end)
        rows.push({ day, type, name, minutes: stop - start, payload: {
          ...shiftBase, dayType: "Short Shift", endsAt: entry.workStopsAt, openFraction: (stop - start) / (end - start),
        } })
    }
  }
  return rows
}

const dayColumns = `to_char(entry.day, 'YYYY-MM-DD') AS day, entry.kind, entry.name,
  entry.shifts_off AS "shiftsOff", to_char(entry.work_stops_at, 'HH24:MI') AS "workStopsAt"`

/**
 * The Company Calendar is the only place to set off days. For a year it covers,
 * rewrite the production Planning Calendar from it. A year with no Company
 * Calendar keeps the planner's default Friday off.
 */
async function syncPlanningCalendar(client: PoolClient, organization: string, year: number, actorUserId: string | null) {
  await client.query(
    `DELETE FROM manufacturing.planning_calendar_exceptions
     WHERE organization_id = $1 AND exception_date >= make_date($2::int, 1, 1) AND exception_date < make_date($2::int + 1, 1, 1)`,
    [organization, year]
  )
  const days = (await client.query<CompanyCalendarDayInput>(
    `SELECT ${dayColumns} FROM recruitment.company_calendar_days entry
     WHERE entry.organization_id = $1 AND extract(year FROM entry.day) = $2::int`,
    [organization, year]
  )).rows
  if (days.length) {
    await client.query(
      `INSERT INTO manufacturing.planning_calendar_exceptions (
         organization_id, exception_date, exception_type, name, working_minutes,
         created_by_user_id, updated_by_user_id, source_system, source_table, source_id, source_payload
       )
       SELECT $1, row.day, row.type, row.name, row.minutes, $3, $3,
         'mrm-dashboard', 'planning_holiday', gen_random_uuid()::text, row.payload
       FROM jsonb_to_recordset($2::jsonb) AS row(day date, type text, name text, minutes integer, payload jsonb)`,
      [organization, JSON.stringify(plannerCalendarRows(year, days)), actorUserId]
    )
  }
  await queueDashboardRefresh(client, organization)
}

export function createCompanyCalendarRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)
  async function organizationId(client: Pool | PoolClient = pool) {
    const result = await client.query<{ id: string }>("SELECT id FROM core.organizations WHERE lower(code) = 'mrmpl'")
    if (!result.rows[0]) throw new Error("Organization was not found.")
    return result.rows[0].id
  }
  async function audit(client: PoolClient, organization: string, eventType: string, actorUserId: string | null, metadata: object) {
    await client.query(
      `INSERT INTO audit.events (
         organization_id, event_type, target_schema, target_table, target_id,
         actor_user_id, metadata, source_system, source_table, source_id
       ) VALUES ($1, $2, 'recruitment', 'company_calendar_days', NULL, $3, $4::jsonb,
         'mrm-dashboard', 'company_calendar_days', $5)`,
      [organization, eventType, actorUserId, JSON.stringify(metadata), randomUUID()]
    )
  }
  return {
    async listYears() {
      const result = await pool.query<{ year: number }>(
        `SELECT DISTINCT extract(year FROM day)::int AS year FROM recruitment.company_calendar_days
         WHERE organization_id = $1 ORDER BY year`,
        [await organizationId()]
      )
      return result.rows.map(({ year }) => year)
    },
    async listDays(year: number) {
      const result = await pool.query<CompanyCalendarDay>(
        `SELECT ${dayColumns},
           entry.updated_at::text AS "updatedAt", COALESCE(editor.name, editor.email) AS "updatedBy",
           entry.changed_at::text AS "changedAt"
         FROM recruitment.company_calendar_days entry
         LEFT JOIN identity.users editor ON editor.id = entry.updated_by
         WHERE entry.organization_id = $1 AND extract(year FROM entry.day) = $2
         ORDER BY entry.day`,
        [await organizationId(), year]
      )
      return result.rows
    },
    /** Replaces every day of one year with the uploaded list. */
    async replaceYear(input: { year: number; fileName: string; actorUserId: string | null; days: CompanyCalendarDayInput[] }) {
      const days = input.days.map(normalizedCompanyCalendarDay)
      await withTransaction(pool, async (client) => {
        const organization = await organizationId(client)
        await client.query(
          `DELETE FROM recruitment.company_calendar_days WHERE organization_id = $1 AND extract(year FROM day) = $2`,
          [organization, input.year]
        )
        await client.query(
          `INSERT INTO recruitment.company_calendar_days (organization_id, day, kind, name, shifts_off, work_stops_at, updated_by)
           SELECT $1, entry.day, entry.kind, entry.name, entry."shiftsOff", entry."workStopsAt", $3
           FROM jsonb_to_recordset($2::jsonb) AS entry(day date, kind text, name text, "shiftsOff" text[], "workStopsAt" time)`,
          [organization, JSON.stringify(days), input.actorUserId]
        )
        await syncPlanningCalendar(client, organization, input.year, input.actorUserId)
        await audit(client, organization, "recruitment.company_calendar.year_uploaded", input.actorUserId,
          { year: input.year, fileName: input.fileName, days: days.length })
      })
    },
    /** Adds or changes one day; null removes it (normal working day). */
    async changeDay(input: { day: string; entry: Omit<CompanyCalendarDayInput, "day"> | null; actorUserId: string | null }) {
      const day = checkDay(input.day)
      const entry = input.entry && normalizedCompanyCalendarDay({ ...input.entry, day })
      await withTransaction(pool, async (client) => {
        const organization = await organizationId(client)
        if (entry) {
          await client.query(
            `INSERT INTO recruitment.company_calendar_days
               (organization_id, day, kind, name, shifts_off, work_stops_at, updated_by, changed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, now())
             ON CONFLICT (organization_id, day) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name,
               shifts_off = EXCLUDED.shifts_off, work_stops_at = EXCLUDED.work_stops_at,
               updated_by = EXCLUDED.updated_by, updated_at = now(), changed_at = now()`,
            [organization, day, entry.kind, entry.name, entry.shiftsOff, entry.workStopsAt, input.actorUserId]
          )
        } else {
          const removed = await client.query(
            `DELETE FROM recruitment.company_calendar_days WHERE organization_id = $1 AND day = $2`,
            [organization, day]
          )
          if (!removed.rowCount) throw new Error("That date is not on the calendar.")
        }
        await syncPlanningCalendar(client, organization, Number(day.slice(0, 4)), input.actorUserId)
        await audit(client, organization, "recruitment.company_calendar.day_changed", input.actorUserId, { day, ...entry })
      })
    },
    close,
  }
}
