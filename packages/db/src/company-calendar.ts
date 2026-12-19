import type { Pool, PoolClient } from "pg"

import { randomUUID } from "node:crypto"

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
        await audit(client, organization, "recruitment.company_calendar.day_changed", input.actorUserId,
          { day, kind: input.kind, name: input.name })
      })
    },
    close,
  }
}
