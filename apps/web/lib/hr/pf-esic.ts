import type { LatestSalary, PfEsicCheck } from "@workspace/db"

import { ctcSwitches, FIRST_CTC_MONTH, yearStartOf, type CtcSwitches } from "./payroll-rules"

/** Joined on or after this day: HR sets PF and ESIC right after joining. Everyone else is first asked in the 2027-28 year. */
const NEW_JOINER_TASK_FROM = "2026-12-31"

type Term = {
  employeeCode: string; joinedOn: string | null; endedOn: string | null; anchorId: string
  assignments: { employeeName: string; department: string | null; designation: string | null }[]
}

export type PfEsicRow = {
  employeeCode: string; employeeName: string; department: string | null; designation: string | null
  joinedOn: string | null; salary: { month: string; grossSalary: number } | null
  /** Filled in for HR to confirm; null when nothing is known yet and HR must choose. */
  chosen: CtcSwitches | null
  checkedOn: string | null; checkedBy: string | null
}

/** The newest answer that applies to a year. */
export const pfEsicCheckFor = (checks: readonly PfEsicCheck[], yearStart: number) =>
  checks.filter((check) => check.yearStart <= yearStart).sort((left, right) => right.yearStart - left.yearStart)[0]

/**
 * Everyone working today, split into those HR must set for this April–March year and the rest.
 * New joiners (and rejoiners) are asked at once; everyone is asked again once that year's April salary is uploaded.
 */
export function pfEsicTasks(input: {
  terms: readonly Term[]; checks: readonly PfEsicCheck[]; salaries: readonly LatestSalary[]
  details: ReadonlyMap<string, { pfStatus: string; esicStatus: string }>; today: string
}) {
  const yearStart = yearStartOf(input.today.slice(0, 7))
  const salaries = new Map(input.salaries.map((salary) => [salary.employeeCode, salary]))
  const pending: PfEsicRow[] = []
  const rest: PfEsicRow[] = []
  for (const term of input.terms) {
    if (term.endedOn && term.endedOn < input.today) continue
    const last = pfEsicCheckFor(input.checks.filter((check) => check.employeeCode === term.employeeCode), yearStart)
    const checked = last?.yearStart === yearStart && !(term.joinedOn && term.joinedOn > last.checkedOn)
    const salary = salaries.get(term.employeeCode)
    const newJoiner = Boolean(term.joinedOn && term.joinedOn >= NEW_JOINER_TASK_FROM && yearStartOf(term.joinedOn.slice(0, 7)) === yearStart)
    const aprilUploaded = `${yearStart}-04` >= FIRST_CTC_MONTH && Boolean(salary && salary.month >= `${yearStart}-04`)
    const isPending = !checked && (newJoiner || aprilUploaded)
    const post = term.assignments.at(-1)
    ;(isPending ? pending : rest).push({
      employeeCode: term.employeeCode, employeeName: post?.employeeName ?? "", department: post?.department ?? null, designation: post?.designation ?? null,
      joinedOn: term.joinedOn, salary: salary ? { month: salary.month, grossSalary: salary.grossSalary } : null,
      chosen: last && !(newJoiner && isPending) ? { pf: last.pf, esic: last.esic }
        : !isPending ? ctcSwitches(input.details.get(term.anchorId) ?? { pfStatus: "", esicStatus: "" }, post?.designation ?? null)
          : aprilUploaded && salary ? { pf: salary.pf > 0, esic: salary.esic > 0 } : null,
      checkedOn: checked ? last.checkedOn : null, checkedBy: checked ? last.checkedBy : null,
    })
  }
  const byCode = (left: PfEsicRow, right: PfEsicRow) => left.employeeCode.localeCompare(right.employeeCode, "en", { numeric: true })
  return { yearStart, pending: pending.sort(byCode), rest: rest.sort(byCode) }
}
