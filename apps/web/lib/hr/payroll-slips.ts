import type { groupEmployeeTerms, RecruitmentEmployeeAssignmentRow, SalarySlip, SalarySlipInput } from "@workspace/db"

import { assessBonus, groupBy, isBonusPayMonth, termForMonth } from "./payroll-rules"
import type { SalarySheetRow } from "./payroll-sheet"

type Term = ReturnType<typeof groupEmployeeTerms<RecruitmentEmployeeAssignmentRow>>[number]

/**
 * Turns one month's sheet rows into slips: names and posts come from Employee Master,
 * and the yearly bonus is added in March or in a staff member's leaving month.
 * `earlierSlips` are the same bonus year's slips before this month.
 */
export function buildMonthSlips(input: { month: string; rows: SalarySheetRow[]; terms: Term[]; earlierSlips: SalarySlip[] }) {
  const termsByCode = groupBy(input.terms, (term) => term.employeeCode.trim())
  const unknown = input.rows.filter((row) => !termsByCode.has(row.employeeCode))
  if (unknown.length) {
    throw new Error(`These Emp Codes are not in Employee Master: ${unknown.map((row) => `${row.employeeCode} (row ${row.rowNumber})`).join(", ")}.`)
  }
  const earlierByCode = groupBy(input.earlierSlips.filter((slip) => slip.month < input.month), (slip) => slip.employeeCode)
  return input.rows.map((row): SalarySlipInput => {
    const term = termForMonth(termsByCode.get(row.employeeCode)!, input.month)
    const assignment = term?.assignments.at(-1)
    const slip = {
      employeeCode: row.employeeCode,
      employeeName: assignment?.employeeName ?? row.employeeName,
      department: assignment?.department ?? null,
      designation: assignment?.designation ?? null,
      userType: row.userType,
      figures: row.figures,
      bonus: 0,
      bonusNote: "",
    }
    if (!isBonusPayMonth(row.userType, term, input.month)) return slip
    const assessed = assessBonus({
      userType: row.userType, term, month: input.month,
      slips: [...(earlierByCode.get(row.employeeCode) ?? []), row],
    })
    return { ...slip, bonus: assessed.amount, bonusNote: assessed.eligible ? assessed.reason : `No bonus: ${assessed.reason}` }
  })
}
