import { groupEmployeeTerms, type RecruitmentEmployeeAssignmentRow, type SalarySlip, type SalarySlipInput, type SalaryUserType } from "@workspace/db"

import { assessBonus, groupBy, isBonusPayMonth, leftWithinSixMonths, moveDate, termForMonth, type CtcSwitches } from "./payroll-rules"
import type { SalarySheetRow } from "./payroll-sheet"

type Term = ReturnType<typeof groupEmployeeTerms<RecruitmentEmployeeAssignmentRow>>[number]

/**
 * Employment terms for salary: a resigned person's last working day counts even while their post is not yet refilled.
 * HR often records the relieving date, the day after; a term ending on the 1st therefore ends with the month before.
 */
export const salaryTerms = (assignments: readonly RecruitmentEmployeeAssignmentRow[]) =>
  groupEmployeeTerms(assignments.map((assignment) => ({ ...assignment, endedOn: assignment.endedOn ?? assignment.plannedEndOn })))
    .map((term) => {
      if (!term.endedOn?.endsWith("-01") || term.joinedOn === term.endedOn) return term
      const endedOn = moveDate(term.endedOn, -1)
      return { ...term, endedOn, assignments: term.assignments.map((assignment) => assignment.endedOn === term.endedOn ? { ...assignment, endedOn } : assignment) }
    })

const leftWithoutProcessBy = (term: Term | null, month: string) => Boolean(term?.endedOn && term.endedOn <= `${month}-31` &&
  term.assignments.some((assignment) => assignment.endedOn === term.endedOn && assignment.exitType === "Left Without Process"))

/** First month that counts for the bonus: the rejoining month after someone last left without a right to it, else every month. */
function bonusCountsFrom(terms: readonly Term[], month: string, userType: SalaryUserType) {
  const lastLeft = terms.filter((term) => leftWithoutProcessBy(term, month) || (userType === "Employee" && leftWithinSixMonths(term, month))).map((term) => term.endedOn!).sort().at(-1)
  if (!lastLeft) return ""
  return terms.flatMap((term) => term.joinedOn && term.joinedOn >= lastLeft ? [term.joinedOn.slice(0, 7)] : []).sort()[0] ?? ""
}

/**
 * Turns one month's sheet rows into slips: names and posts come from Employee Master
 * (from the sheet for months before the joining date saved there),
 * and the yearly bonus is added in March or in a staff member's leaving month.
 * A bonus HR already paid in the sheet is kept as it is; no other is added that month.
 * `earlierSlips` are the same bonus year's slips before this month.
 * Rows with PF or ESIC for someone switched off in Employee Data are refused.
 */
export function buildMonthSlips(input: {
  month: string; rows: SalarySheetRow[]; terms: Term[]; earlierSlips: SalarySlip[]; cover: Map<string, CtcSwitches>
}) {
  const termsByCode = groupBy(input.terms, (term) => term.employeeCode.trim())
  const unknown = input.rows.filter((row) => !termsByCode.has(row.employeeCode))
  if (unknown.length) {
    throw new Error(`These Emp Codes are not in Employee Master: ${unknown.map((row) => `${row.employeeCode} (row ${row.rowNumber})`).join(", ")}.`)
  }
  const coverProblems = input.rows.flatMap((row) => {
    const cover = input.cover.get(row.employeeCode)
    const off = [
      ...(cover && !cover.pf && (row.figures.pf || row.figures.employerPf) ? ["PF"] : []),
      ...(cover && !cover.esic && (row.figures.esic || row.figures.employerEsic) ? ["ESIC"] : []),
    ]
    return off.length ? [`Row ${row.rowNumber} (Emp Code ${row.employeeCode}): ${off.join(" and ")} ${off.length > 1 ? "are" : "is"} Off in Employee Data but the Excel has ${off.join("/")} amounts`] : []
  })
  if (coverProblems.length) {
    throw new Error(`${coverProblems.join(". ")}. Remove the amounts, or switch ${coverProblems.length === 1 ? "it" : "them"} On in Employee Data.`)
  }
  const earlierByCode = groupBy(input.earlierSlips.filter((slip) => slip.month < input.month), (slip) => slip.employeeCode)
  return input.rows.map((row): SalarySlipInput => {
    const terms = termsByCode.get(row.employeeCode)!
    const term = termForMonth(terms, input.month)
    const assignment = term?.assignments.at(-1)
    const slip = {
      employeeCode: row.employeeCode,
      employeeName: assignment?.employeeName ?? row.employeeName,
      department: assignment ? assignment.department ?? null : row.department ?? null,
      designation: assignment ? assignment.designation ?? null : row.designation ?? null,
      userType: row.userType,
      figures: { ...row.figures, details: { ...row.figures.details, joinedOn: term?.joinedOn ?? null } },
      bonus: 0,
      bonusNote: "",
    }
    if (row.paidBonus) return { ...slip, bonus: row.paidBonus, bonusNote: "Bonus from the salary Excel" }
    if (!isBonusPayMonth(row.userType, term, input.month)) return slip
    const countsFrom = bonusCountsFrom(terms, input.month, row.userType)
    const earlier = (earlierByCode.get(row.employeeCode) ?? []).filter((slip) => slip.month >= countsFrom)
    // A bonus covers every month of the year up to the month it was paid in.
    const paidThrough = earlier.filter((slip) => slip.bonus > 0).map((slip) => slip.month).sort().at(-1) ?? ""
    const assessed = assessBonus({
      userType: row.userType, term, month: input.month, leftWithoutProcess: leftWithoutProcessBy(term, input.month),
      slips: [...earlier.map((slip) => ({ figures: slip.figures, bonusPaid: slip.month <= paidThrough })), row],
    })
    return { ...slip, bonus: assessed.amount, bonusNote: assessed.eligible ? assessed.reason : `No bonus: ${assessed.reason}` }
  })
}
