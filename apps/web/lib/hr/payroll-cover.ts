import type { createEmployeeDataRepository, groupEmployeeTerms, RecruitmentEmployeeAssignmentRow } from "@workspace/db"

import { groupBy, statutoryCover, termForMonth, type StatutoryCover } from "./payroll-rules"

type Term = ReturnType<typeof groupEmployeeTerms<RecruitmentEmployeeAssignmentRow>>[number]

/** Each employee's PF/ESIC switch for the employment term covering a month. */
export async function statutoryCoverForMonth(input: {
  employeeData: ReturnType<typeof createEmployeeDataRepository>; organizationId: string; terms: Term[]; month: string
}) {
  const chosen = [...groupBy(input.terms, (term) => term.employeeCode.trim())]
    .flatMap(([code, terms]) => {
      const term = termForMonth(terms, input.month)
      return term ? [{ code, term }] : []
    })
  const details = new Map((await input.employeeData.listDetails(input.organizationId, chosen.map(({ term }) => term.anchorId)))
    .map((record) => [record.assignmentId, record.term]))
  return new Map<string, StatutoryCover>(chosen.map(({ code, term }) => [code, statutoryCover(
    details.get(term.anchorId) ?? { pfStatus: "", esicStatus: "" },
    term.assignments.at(-1)?.designation ?? null,
  )]))
}
