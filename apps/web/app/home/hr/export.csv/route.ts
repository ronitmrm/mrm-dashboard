import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import { cncDashboardCsv } from "@/lib/cnc-dashboard-export"
import {
  hrDashboardCards,
  hrDashboardFilters,
  hrDashboardHref,
  hrDashboardRequiredHref,
} from "@/lib/hr-dashboard"
import { loadHrDashboard } from "@/lib/hr-dashboard-data"

export async function GET(request: Request) {
  const session = await requireAuthenticatedSession(hrDashboardHref)
  const access = await getUnifiedNavigationAccess(session.user.id)
  if (!access.hrHrefs.includes(hrDashboardRequiredHref))
    return new Response(null, { status: 404 })
  const filters = hrDashboardFilters(
    Object.fromEntries(new URL(request.url).searchParams)
  )
  if (filters.from > filters.to)
    return new Response("Choose a valid date range.", { status: 400 })
  const data = await loadHrDashboard(filters)
  const title = (id: keyof typeof hrDashboardCards) => hrDashboardCards[id][0]
  const { tables, vacancies } = data
  return cncDashboardCsv(
    [
      [
        "HR summary",
        filters.from,
        filters.to,
        filters.department === "all" ? "All departments" : filters.department,
      ],
      [],
      ["Indicator", "Recorded value"],
      [title("hr-dashboard-active"), data.active],
      [title("hr-dashboard-recorded"), data.recorded],
      [title("hr-dashboard-joined"), data.joined],
      [title("hr-dashboard-left"), data.left],
      ["Vacancies completed", vacancies.filled],
      [title("hr-dashboard-on-target"), vacancies.onTarget],
      [title("hr-dashboard-probation"), data.probation.due],
      [title("hr-dashboard-vacancies"), vacancies.open],
      [],
      [title("hr-dashboard-monthly")],
      ["Month", "Joined", "Left"],
      ...data.monthly.map((row) => [row.label, row.joined, row.left]),
      ...(
        [
          ["hr-dashboard-departments", tables.departments],
          ["hr-dashboard-joined", tables.joined],
          ["hr-dashboard-left", tables.left],
          ["hr-dashboard-on-target", tables.onTarget],
          ["hr-dashboard-vacancies", tables.open],
          ["hr-dashboard-probation", tables.probation],
        ] as const
      ).flatMap(([id, { columns, rows }]) => [[], [title(id)], columns, ...rows]),
    ],
    `hr-${filters.from}-${filters.to}.csv`
  )
}
