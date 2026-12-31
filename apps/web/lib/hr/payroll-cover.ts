import type { createEmployeeDataRepository, groupEmployeeTerms, RecruitmentEmployeeAssignmentRow } from "@workspace/db"

import { groupBy, ctcSwitches, termForMonth, yearStartOf, type CtcSwitches } from "./payroll-rules"
import { pfEsicCheckFor } from "./pf-esic"

type Term = ReturnType<typeof groupEmployeeTerms<RecruitmentEmployeeAssignmentRow>>[number]

/** Each employee's PF/ESIC switch for a month: HR's answer in HR Tasks, else Employee Data of the term covering the month. */
export async function ctcSwitchesForMonth(input: {
  employeeData: ReturnType<typeof createEmployeeDataRepository>; organizationId: string; terms: Term[]; month: string
}) {
  const chosen = [...groupBy(input.terms, (term) => term.employeeCode.trim())]
    .flatMap(([code, terms]) => {
      const term = termForMonth(terms, input.month)
      return term ? [{ code, term }] : []
    })
  const details = new Map((await input.employeeData.listDetails(input.organizationId, chosen.map(({ term }) => term.anchorId)))
    .map((record) => [record.assignmentId, record.term]))
  const checks = groupBy(await input.employeeData.listPfEsicChecks(input.organizationId), (check) => check.employeeCode)
  return new Map<string, CtcSwitches>(chosen.map(({ code, term }) => [code, pfEsicCheckFor(checks.get(code) ?? [], yearStartOf(input.month)) ?? ctcSwitches(
    details.get(term.anchorId) ?? { pfStatus: "", esicStatus: "" },
    term.assignments.at(-1)?.designation ?? null,
  )]))
}
