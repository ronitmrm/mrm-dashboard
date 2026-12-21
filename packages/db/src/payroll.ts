import type { Pool, PoolClient } from "pg"

import { randomUUID } from "node:crypto"

import { repositoryPool, withTransaction, type RepositoryPoolOptions } from "./postgres-runtime"

/** Columns HR uploads each month, after Emp Code, Emp Name and User Type. Labels match the sheet headings. */
export const salarySheetColumns = [
  { key: "workingDays", label: "Working Days", kind: "days" },
  { key: "weeklyOff", label: "Weekly Off", kind: "days" },
  { key: "publicHoliday", label: "Public Holiday", kind: "days" },
  { key: "presentDays", label: "Present Days", kind: "days" },
  { key: "absentDays", label: "Absent", kind: "days" },
  { key: "paidLeave", label: "Paid Leave", kind: "days" },
  { key: "totalPayDays", label: "Total Pay Days", kind: "days" },
  { key: "overTime", label: "Over Time", kind: "hours" },
  { key: "extraHours", label: "Extra Hours", kind: "hours" },
  { key: "grossSalary", label: "Gross Salary", kind: "rate" },
  { key: "overtimeAmount", label: "Overtime Amount", kind: "earning" },
  { key: "extraHoursAmount", label: "Extra Hours Amount", kind: "earning" },
  { key: "leaveEncashment", label: "Leave Encashment", kind: "earning" },
  { key: "travelExpenses", label: "Travel Expenses", kind: "earning" },
  { key: "grossEarning", label: "Gross Earning", kind: "total" },
  { key: "pf", label: "PF", kind: "deduction" },
  { key: "esic", label: "ESIC", kind: "deduction" },
  { key: "professionalTax", label: "Professional Tax", kind: "deduction" },
  { key: "lwf", label: "LWF", kind: "deduction" },
  { key: "lateEntryDeduction", label: "Late Entry Deduction", kind: "deduction" },
  { key: "earlyLeaveDeduction", label: "Early Leave Deduction", kind: "deduction" },
  { key: "otherDeduction", label: "Other Deduction", kind: "deduction" },
  { key: "advanceDeduction", label: "Advance Deduction", kind: "deduction" },
  { key: "loanDeduction", label: "Loan Deduction", kind: "deduction" },
  { key: "mealDeduction", label: "Meal Deduction", kind: "deduction" },
  { key: "penalty", label: "Penalty", kind: "deduction" },
  { key: "totalDeduction", label: "Total Ded.", kind: "total" },
  { key: "netPay", label: "Net Pay", kind: "total" },
  { key: "employerPf", label: "Employer PF", kind: "employer" },
  { key: "employerEsic", label: "Employer ESIC", kind: "employer" },
] as const

type SalarySheetColumn = (typeof salarySheetColumns)[number]
export type SalaryFigureKey = SalarySheetColumn["key"]
export type SalaryFigures = {
  [Column in SalarySheetColumn as Column["key"]]: Column["kind"] extends "hours" ? string : number
}

export const salaryUserTypes = ["Employee", "Worker"] as const
export type SalaryUserType = (typeof salaryUserTypes)[number]
export type SalaryMonthStatus = "DRAFT" | "FINAL"

export type SalaryMonth = {
  month: string
  status: SalaryMonthStatus
  fileName: string
  slipCount: number
  uploadedAt: string
  uploadedBy: string | null
  finalizedAt: string | null
  finalizedBy: string | null
}

export type SalarySlipInput = {
  employeeCode: string
  employeeName: string
  department: string | null
  designation: string | null
  userType: SalaryUserType
  figures: SalaryFigures
  bonus: number
  bonusNote: string
}

export type SalarySlip = SalarySlipInput & {
  id: string
  month: string
  status: SalaryMonthStatus
}

/** Company costs HR sets for CTC, per April–March year. */
export type CtcRates = {
  mealPricePerPlate: number
  mealCostPerPlate: number
  uniformYearly: number
  accommodationMonthly: number
  leaveEncashmentDays: number
  tripYearly: number
}

/** PF basic = Gross Salary, at most this. */
export type PfBasicCap = { basicCap: number }

/** Company PF costs as % of PF basic. */
export type PfPercentages = { employerPfPercent: number; edliPercent: number; adminPercent: number }

export type SavedYearRow<T> = T & { yearStart: number; updatedAt: string; updatedBy: string | null }
export type SavedCtcRates = SavedYearRow<CtcRates>

/** Everything HR sets for CTC, each saved per April–March year. */
export type CtcSettings = {
  rates: SavedCtcRates[]
  basicCaps: SavedYearRow<PfBasicCap>[]
  pfPercentages: SavedYearRow<PfPercentages>[]
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/

function monthDate(month: string) {
  if (!monthPattern.test(month)) throw new Error("Choose a valid salary month.")
  return `${month}-01`
}

const slipColumns = `slip.id, to_char(slip.month, 'YYYY-MM') AS month, slip.employee_code AS "employeeCode",
  slip.employee_name AS "employeeName", slip.department, slip.designation, slip.user_type AS "userType",
  slip.figures, slip.bonus::float8 AS bonus, slip.bonus_note AS "bonusNote", salary_month.status`

export function createPayrollRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)
  async function audit(client: Pool | PoolClient, organizationId: string, eventType: string, month: string, actorUserId: string | null, metadata: object) {
    await client.query(
      `INSERT INTO audit.events (
         organization_id, event_type, target_schema, target_table, target_id,
         actor_user_id, metadata, source_system, source_table, source_id
       ) VALUES ($1, $2, 'recruitment', 'salary_months', NULL, $3, $4::jsonb,
         'mrm-dashboard', 'salary_months', $5)`,
      [organizationId, eventType, actorUserId, JSON.stringify({ month, ...metadata }), randomUUID()]
    )
  }
  return {
    async listMonths(organizationId: string) {
      const result = await pool.query<SalaryMonth>(
        `SELECT to_char(salary_month.month, 'YYYY-MM') AS month, salary_month.status,
           salary_month.file_name AS "fileName",
           (SELECT count(*)::int FROM recruitment.salary_slips slip
             WHERE slip.organization_id = salary_month.organization_id AND slip.month = salary_month.month) AS "slipCount",
           salary_month.uploaded_at::text AS "uploadedAt", COALESCE(uploader.name, uploader.email) AS "uploadedBy",
           salary_month.finalized_at::text AS "finalizedAt", COALESCE(finalizer.name, finalizer.email) AS "finalizedBy"
         FROM recruitment.salary_months salary_month
         LEFT JOIN identity.users uploader ON uploader.id = salary_month.uploaded_by
         LEFT JOIN identity.users finalizer ON finalizer.id = salary_month.finalized_by
         WHERE salary_month.organization_id = $1
         ORDER BY salary_month.month DESC`,
        [organizationId]
      )
      return result.rows
    },
    /** Slips between two months (inclusive), optionally for one employee or Final months only. */
    async listSlips(organizationId: string, filter: { fromMonth: string; toMonth: string; employeeCode?: string; finalOnly?: boolean }) {
      const result = await pool.query<SalarySlip>(
        `SELECT ${slipColumns}
         FROM recruitment.salary_slips slip
         JOIN recruitment.salary_months salary_month
           ON salary_month.organization_id = slip.organization_id AND salary_month.month = slip.month
         WHERE slip.organization_id = $1 AND slip.month BETWEEN $2::date AND $3::date
           AND ($4::text IS NULL OR slip.employee_code = $4)
           AND (NOT $5 OR salary_month.status = 'FINAL')
         ORDER BY slip.month DESC, slip.employee_code`,
        [organizationId, monthDate(filter.fromMonth), monthDate(filter.toMonth), filter.employeeCode ?? null, filter.finalOnly ?? false]
      )
      return result.rows
    },
    async getSlip(organizationId: string, slipId: string) {
      if (!/^[0-9a-f-]{36}$/i.test(slipId)) return null
      const result = await pool.query<SalarySlip>(
        `SELECT ${slipColumns}
         FROM recruitment.salary_slips slip
         JOIN recruitment.salary_months salary_month
           ON salary_month.organization_id = slip.organization_id AND salary_month.month = slip.month
         WHERE slip.organization_id = $1 AND slip.id = $2`,
        [organizationId, slipId]
      )
      return result.rows[0] ?? null
    },
    /** Replaces every slip of a Draft (or new) month. A Final month must be reopened first. */
    async replaceMonth(input: { organizationId: string; month: string; fileName: string; actorUserId: string | null; slips: SalarySlipInput[] }) {
      const month = monthDate(input.month)
      await withTransaction(pool, async (client) => {
        const existing = await client.query<{ status: SalaryMonthStatus }>(
          `SELECT status FROM recruitment.salary_months WHERE organization_id = $1 AND month = $2 FOR UPDATE`,
          [input.organizationId, month]
        )
        if (existing.rows[0]?.status === "FINAL") throw new Error("This month is Final. Reopen it before uploading again.")
        await client.query(
          `INSERT INTO recruitment.salary_months (organization_id, month, file_name, uploaded_by, uploaded_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (organization_id, month)
           DO UPDATE SET file_name = EXCLUDED.file_name, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`,
          [input.organizationId, month, input.fileName.slice(0, 255), input.actorUserId]
        )
        await client.query(`DELETE FROM recruitment.salary_slips WHERE organization_id = $1 AND month = $2`, [input.organizationId, month])
        await client.query(
          `INSERT INTO recruitment.salary_slips (organization_id, month, employee_code, employee_name, department,
             designation, user_type, figures, net_pay, bonus, bonus_note)
           SELECT $1, $2::date, slip."employeeCode", slip."employeeName", slip.department, slip.designation,
             slip."userType", slip.figures, (slip.figures->>'netPay')::numeric, slip.bonus, slip."bonusNote"
           FROM jsonb_to_recordset($3::jsonb) AS slip("employeeCode" text, "employeeName" text, department text,
             designation text, "userType" text, figures jsonb, bonus numeric, "bonusNote" text)`,
          [input.organizationId, month, JSON.stringify(input.slips)]
        )
        await audit(client, input.organizationId, "recruitment.salary.month_uploaded", input.month, input.actorUserId,
          { fileName: input.fileName, slips: input.slips.length })
      })
    },
    async setMonthStatus(input: { organizationId: string; month: string; status: SalaryMonthStatus; actorUserId: string | null }) {
      const month = monthDate(input.month)
      await withTransaction(pool, async (client) => {
        const updated = await client.query(
          `UPDATE recruitment.salary_months
           SET status = $3,
             finalized_by = CASE WHEN $3 = 'FINAL' THEN $4::uuid END,
             finalized_at = CASE WHEN $3 = 'FINAL' THEN now() END
           WHERE organization_id = $1 AND month = $2 AND status <> $3`,
          [input.organizationId, month, input.status, input.actorUserId]
        )
        if (!updated.rowCount) throw new Error(`This month is not uploaded or is already ${input.status === "FINAL" ? "Final" : "open"}.`)
        await audit(client, input.organizationId,
          input.status === "FINAL" ? "recruitment.salary.month_finalized" : "recruitment.salary.month_reopened",
          input.month, input.actorUserId, {})
      })
    },
    /** Saved CTC rates, PF basic caps and PF percentages, latest year first. */
    async listCtcSettings(organizationId: string): Promise<CtcSettings> {
      const yearRows = async <T>(table: string, columns: string) => (await pool.query<SavedYearRow<T>>(
        `SELECT saved.year_start::int AS "yearStart", ${columns}, saved.updated_at::text AS "updatedAt",
           COALESCE(updater.name, updater.email) AS "updatedBy"
         FROM recruitment.${table} saved
         LEFT JOIN identity.users updater ON updater.id = saved.updated_by
         WHERE saved.organization_id = $1
         ORDER BY saved.year_start DESC`,
        [organizationId]
      )).rows
      const [rates, basicCaps, pfPercentages] = await Promise.all([
        yearRows<CtcRates>("ctc_rates", `saved.meal_price_per_plate::float8 AS "mealPricePerPlate",
           saved.meal_cost_per_plate::float8 AS "mealCostPerPlate", saved.uniform_yearly::float8 AS "uniformYearly",
           saved.accommodation_monthly::float8 AS "accommodationMonthly",
           saved.leave_encashment_days::float8 AS "leaveEncashmentDays", saved.trip_yearly::float8 AS "tripYearly"`),
        yearRows<PfBasicCap>("pf_basic_caps", `saved.basic_cap::float8 AS "basicCap"`),
        yearRows<PfPercentages>("pf_percentages", `saved.employer_pf_percent::float8 AS "employerPfPercent",
           saved.edli_percent::float8 AS "edliPercent", saved.admin_percent::float8 AS "adminPercent"`),
      ])
      return { rates, basicCaps, pfPercentages }
    },
    async saveCtcRates(input: { organizationId: string; yearStart: number; rates: CtcRates; actorUserId: string | null }) {
      const { rates } = input
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO recruitment.ctc_rates (organization_id, year_start, meal_price_per_plate, meal_cost_per_plate,
             uniform_yearly, accommodation_monthly, leave_encashment_days, trip_yearly, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
           ON CONFLICT (organization_id, year_start) DO UPDATE SET
             meal_price_per_plate = EXCLUDED.meal_price_per_plate, meal_cost_per_plate = EXCLUDED.meal_cost_per_plate,
             uniform_yearly = EXCLUDED.uniform_yearly, accommodation_monthly = EXCLUDED.accommodation_monthly,
             leave_encashment_days = EXCLUDED.leave_encashment_days, trip_yearly = EXCLUDED.trip_yearly,
             updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [input.organizationId, input.yearStart, rates.mealPricePerPlate, rates.mealCostPerPlate,
            rates.uniformYearly, rates.accommodationMonthly, rates.leaveEncashmentDays, rates.tripYearly, input.actorUserId]
        )
        await audit(client, input.organizationId, "recruitment.salary.ctc_rates_saved", `${input.yearStart}-04`, input.actorUserId, rates)
      })
    },
    async savePfBasicCap(input: { organizationId: string; yearStart: number; rates: PfBasicCap; actorUserId: string | null }) {
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO recruitment.pf_basic_caps (organization_id, year_start, basic_cap, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (organization_id, year_start) DO UPDATE SET
             basic_cap = EXCLUDED.basic_cap, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [input.organizationId, input.yearStart, input.rates.basicCap, input.actorUserId]
        )
        await audit(client, input.organizationId, "recruitment.salary.pf_basic_cap_saved", `${input.yearStart}-04`, input.actorUserId, input.rates)
      })
    },
    async savePfPercentages(input: { organizationId: string; yearStart: number; rates: PfPercentages; actorUserId: string | null }) {
      const { rates } = input
      await withTransaction(pool, async (client) => {
        await client.query(
          `INSERT INTO recruitment.pf_percentages (organization_id, year_start, employer_pf_percent, edli_percent, admin_percent, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (organization_id, year_start) DO UPDATE SET
             employer_pf_percent = EXCLUDED.employer_pf_percent, edli_percent = EXCLUDED.edli_percent,
             admin_percent = EXCLUDED.admin_percent, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [input.organizationId, input.yearStart, rates.employerPfPercent, rates.edliPercent, rates.adminPercent, input.actorUserId]
        )
        await audit(client, input.organizationId, "recruitment.salary.pf_percentages_saved", `${input.yearStart}-04`, input.actorUserId, rates)
      })
    },
    async employeeCodeForUser(organizationId: string, userId: string) {
      const result = await pool.query<{ employee_code: string }>(
        `SELECT btrim(employee_code) AS employee_code FROM identity.employee_links
         WHERE organization_id = $1 AND user_id = $2`,
        [organizationId, userId]
      )
      return result.rows[0]?.employee_code ?? null
    },
    close,
  }
}
