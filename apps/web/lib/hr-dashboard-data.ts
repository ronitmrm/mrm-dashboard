import "server-only"

import { createPayrollRepository, createRecruitmentRepository } from "@workspace/db"

import { readAuthEnvironment } from "./auth/auth"
import { ctcInputsForYear, edliAndAdmin, NO_CTC_SETTINGS, yearStartOf } from "./hr/payroll-rules"
import {
  hrDashboardData,
  hrDashboardSalaryHref,
  type HrDashboardFilters,
} from "./hr-dashboard"

/** `hrHrefs` are the HR pages the person may open; salary figures are read only with Salary. */
export async function loadHrDashboard(
  filters: HrDashboardFilters,
  hrHrefs: readonly string[]
) {
  const connectionString = readAuthEnvironment().connectionString
  const repository = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const salaryAllowed = hrHrefs.includes(hrDashboardSalaryHref)
    const [
      assignments,
      vacancies,
      posts,
      withoutHiring,
      notJoined,
      genders,
      salaryTotals,
      settings,
    ] = await Promise.all([
      repository.listEmployeeAssignments(organizationId),
      repository.listHrVacancies(organizationId),
      repository.listVacantPosts(organizationId),
      repository.listPostsWithoutHiring(organizationId),
      repository.listSelectedNotJoined(organizationId),
      repository.listEmployeeGenders(organizationId),
      salaryAllowed ? repository.listSalaryTotals(organizationId) : null,
      salaryAllowed ? payroll.listCtcSettings(organizationId) : NO_CTC_SETTINGS,
    ])
    const salary = salaryTotals?.map((row) => {
      const { edli, admin } = edliAndAdmin(row.employerPf, ctcInputsForYear(settings, yearStartOf(row.month)))
      return { ...row, edliAndAdmin: edli + admin }
    }) ?? null
    return hrDashboardData(
      { assignments, vacancies, posts, withoutHiring, notJoined, genders, salary },
      filters
    )
  } finally {
    await Promise.all([repository.close(), payroll.close()])
  }
}
