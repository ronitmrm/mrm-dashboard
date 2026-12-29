import "server-only"

import { createRecruitmentRepository } from "@workspace/db"

import { readAuthEnvironment } from "./auth/auth"
import { hrDashboardData, type HrDashboardFilters } from "./hr-dashboard"

export async function loadHrDashboard(filters: HrDashboardFilters) {
  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const [assignments, vacancies, posts] = await Promise.all([
      repository.listEmployeeAssignments(organizationId),
      repository.listHrVacancies(organizationId),
      repository.listVacantPosts(organizationId),
    ])
    return hrDashboardData(assignments, vacancies, posts, filters)
  } finally {
    await repository.close()
  }
}
