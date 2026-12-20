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
} as const

export type CompanyCalendarKind = keyof typeof companyCalendarKinds

export type CompanyCalendarDayInput = {
  day: string
  kind: CompanyCalendarKind
  name: string
}

export type CompanyCalendarDay = CompanyCalendarDayInput & {
  updatedAt: string
  updatedBy: string | null
  changedAt: string | null
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/

function checkDay(day: string) {
  if (!isoDate.test(day)) throw new Error("Choose a valid date.")
  return day
}

/**
 * The Company Calendar is the only place to set off days. For a year it covers,
 * rewrite the production Planning Calendar from it: every off day closes the
 * factory, and every Friday that is not off becomes a Working Friday (the planner
 * treats Friday as closed by default). A year with no Company Calendar keeps the
 * planner's default Friday off.
 */
async function syncPlanningCalendar(client: PoolClient, organization: string, year: number, actorUserId: string | null) {
  await client.query(
    `DELETE FROM manufacturing.planning_calendar_exceptions
     WHERE organization_id = $1 AND exception_date >= make_date($2::int, 1, 1) AND exception_date < make_date($2::int + 1, 1, 1)`,
    [organization, year]
  )
  await client.query(
    `WITH days AS (
       SELECT calendar.day::date AS day,
         COALESCE(entry.kind IN ('WEEKLY_OFF', 'HOLIDAY', 'VACATION'), false) AS off,
         COALESCE(NULLIF(entry.name, ''), CASE entry.kind WHEN 'WEEKLY_OFF' THEN 'Weekly Off'
           WHEN 'HOLIDAY' THEN 'Holiday' WHEN 'VACATION' THEN 'Vacation' ELSE 'Working Day' END) AS name
       FROM generate_series(make_date($2::int, 1, 1), make_date($2::int, 12, 31), interval '1 day') AS calendar(day)
       LEFT JOIN recruitment.company_calendar_days entry
         ON entry.organization_id = $1 AND entry.day = calendar.day::date
       WHERE EXISTS (SELECT 1 FROM recruitment.company_calendar_days covered
         WHERE covered.organization_id = $1 AND extract(year FROM covered.day) = $2::int)
     )
     INSERT INTO manufacturing.planning_calendar_exceptions (
       organization_id, exception_date, exception_type, name, working_minutes,
       created_by_user_id, updated_by_user_id, source_system, source_table, source_id, source_payload
     )
     SELECT $1, day, 'calendar', name, CASE WHEN off THEN 0 END, $3, $3,
       'mrm-dashboard', 'planning_holiday', gen_random_uuid()::text,
       jsonb_build_object('date', day::text, 'dayType', CASE WHEN off THEN 'Holiday' ELSE 'Working Friday' END,
         'reason', name, 'remark', 'From Company Calendar')
     FROM days
     WHERE off OR extract(isodow FROM day) = 5`,
    [organization, year, actorUserId]
  )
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
        `SELECT to_char(entry.day, 'YYYY-MM-DD') AS day, entry.kind, entry.name,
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
      await withTransaction(pool, async (client) => {
        const organization = await organizationId(client)
        await client.query(
          `DELETE FROM recruitment.company_calendar_days WHERE organization_id = $1 AND extract(year FROM day) = $2`,
          [organization, input.year]
        )
        await client.query(
          `INSERT INTO recruitment.company_calendar_days (organization_id, day, kind, name, updated_by)
           SELECT $1, entry.day, entry.kind, entry.name, $3
           FROM jsonb_to_recordset($2::jsonb) AS entry(day date, kind text, name text)`,
          [organization, JSON.stringify(input.days), input.actorUserId]
        )
        await syncPlanningCalendar(client, organization, input.year, input.actorUserId)
        await audit(client, organization, "recruitment.company_calendar.year_uploaded", input.actorUserId,
          { year: input.year, fileName: input.fileName, days: input.days.length })
      })
    },
    /** Adds or changes one day; kind null removes it (normal working day). */
    async changeDay(input: { day: string; kind: CompanyCalendarKind | null; name: string; actorUserId: string | null }) {
      const day = checkDay(input.day)
      await withTransaction(pool, async (client) => {
        const organization = await organizationId(client)
        if (input.kind) {
          await client.query(
            `INSERT INTO recruitment.company_calendar_days (organization_id, day, kind, name, updated_by, changed_at)
             VALUES ($1, $2, $3, $4, $5, now())
             ON CONFLICT (organization_id, day) DO UPDATE SET kind = EXCLUDED.kind, name = EXCLUDED.name,
               updated_by = EXCLUDED.updated_by, updated_at = now(), changed_at = now()`,
            [organization, day, input.kind, input.name, input.actorUserId]
          )
        } else {
          const removed = await client.query(
            `DELETE FROM recruitment.company_calendar_days WHERE organization_id = $1 AND day = $2`,
            [organization, day]
          )
          if (!removed.rowCount) throw new Error("That date is not on the calendar.")
        }
        await syncPlanningCalendar(client, organization, Number(day.slice(0, 4)), input.actorUserId)
        await audit(client, organization, "recruitment.company_calendar.day_changed", input.actorUserId,
          { day, kind: input.kind, name: input.name })
      })
    },
    close,
  }
}
