import "server-only"

import { createRecruitmentRepository } from "@workspace/db"

import { readAuthEnvironment } from "./auth/auth"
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
  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const [
      assignments,
      vacancies,
      posts,
      withoutHiring,
      notJoined,
      genders,
      salary,
    ] = await Promise.all([
      repository.listEmployeeAssignments(organizationId),
      repository.listHrVacancies(organizationId),
      repository.listVacantPosts(organizationId),
      repository.listPostsWithoutHiring(organizationId),
      repository.listSelectedNotJoined(organizationId),
      repository.listEmployeeGenders(organizationId),
      hrHrefs.includes(hrDashboardSalaryHref)
        ? repository.listSalaryTotals(organizationId)
        : null,
    ])
    return hrDashboardData(
      { assignments, vacancies, posts, withoutHiring, notJoined, genders, salary },
      filters
    )
  } finally {
    await repository.close()
  }
}
