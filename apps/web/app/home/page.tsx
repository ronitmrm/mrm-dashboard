import { createUserDashboardRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import { PersonalDashboard } from "@/components/personal-dashboard"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import {
  cncCardInScope,
  cncDashboardDepartments,
  cncDashboardIncludes,
  isCncDashboardCard,
  type CncDashboardCardId,
  type CncDashboardDepartment,
} from "@/lib/cnc-dashboard"
import { cncDashboardFilters } from "@/lib/cnc-dashboard-data"
import { loadCncDashboard } from "@/lib/cnc-department-data"
import { hrDashboardFilters, isHrDashboardCard } from "@/lib/hr-dashboard"
import { loadHrDashboard } from "@/lib/hr-dashboard-data"
import {
  availableDashboardMetricIds,
  dashboardMetricCatalog,
  dashboardMetricIdsForWidgets,
  resolveDashboardAnalyticsConfiguration,
} from "@/lib/dashboard-analytics"
import {
  dashboardMetricValues,
  loadPersonalDashboardMetrics,
} from "@/lib/personal-dashboard-data"
import {
  availablePersonalDashboardWidgets,
  dashboardFloorScope,
  dashboardUnits,
  resolvePersonalDashboardSelection,
} from "@/lib/personal-dashboard"

import { savePersonalDashboard } from "./actions"

export const dynamic = "force-dynamic"

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await requireAuthenticatedSession("/home")
  const repository = createUserDashboardRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  let access
  let savedWidgetIds: string[] | null
  let savedAnalytics: unknown
  try {
    ;[access, savedWidgetIds, savedAnalytics] = await Promise.all([
      getUnifiedNavigationAccess(session.user.id),
      repository.load(session.user.id),
      repository.loadAnalytics(session.user.id),
    ])
  } finally {
    await repository.close()
  }
  if (access.selfServiceOnly) redirect("/account/salary")
  const availableWidgets = availablePersonalDashboardWidgets(access)
  const selectedWidgets = resolvePersonalDashboardSelection(
    savedWidgetIds,
    availableWidgets
  )
  const availableMetricIds = availableDashboardMetricIds(
    availableWidgets.map(({ id }) => id)
  )
  const analytics = resolveDashboardAnalyticsConfiguration(
    savedAnalytics,
    availableMetricIds
  )
  const analyticsSourceWidgetIds = new Set(
    dashboardMetricIdsForWidgets(analytics.widgets).map(
      (metricId) => dashboardMetricCatalog[metricId].sourceWidgetId
    )
  )
  const dataWidgets = availableWidgets.filter(
    (widget) =>
      selectedWidgets.some(({ id }) => id === widget.id) ||
      analyticsSourceWidgetIds.has(widget.id)
  )
  const query = await searchParams
  const units = dashboardUnits(access)
  const cncFilters = cncDashboardFilters(query, units)
  const cncCardIds = selectedWidgets
    .map(({ id }) => id)
    .filter(isCncDashboardCard)
  // Pinned cards are drawn as on their department pages, so load what those pages load.
  const cncScope = dashboardFloorScope(access, cncFilters.unit)
  const cncDepartments: Partial<
    Record<CncDashboardDepartment, CncDashboardCardId[]>
  > = {}
  for (const department of Object.keys(
    cncDashboardDepartments
  ) as CncDashboardDepartment[]) {
    if (!cncCardIds.some((id) => cncDashboardIncludes(department, id))) continue
    cncDepartments[department] = availableWidgets.flatMap(({ id }) =>
      isCncDashboardCard(id) &&
      cncDashboardIncludes(department, id) &&
      cncCardInScope(cncScope, id)
        ? [id]
        : []
    )
  }
  const cncLoadIds = [
    ...new Set([...cncCardIds, ...Object.values(cncDepartments).flat()]),
  ]
  // Pinned HR cards show the current month for all departments, as the HR page opens.
  const hrFilters = hrDashboardFilters({})
  const [metrics, cncData, hrData] = await Promise.all([
    loadPersonalDashboardMetrics(dataWidgets),
    cncCardIds.length && cncFilters.from <= cncFilters.to
      ? loadCncDashboard(
          cncFilters,
          cncLoadIds,
          cncScope,
          "quality" in cncDepartments || "machinist" in cncDepartments
        )
      : null,
    selectedWidgets.some(({ id }) => isHrDashboardCard(id))
      ? loadHrDashboard(hrFilters, access.hrHrefs)
      : null,
  ])
  const metricValues = dashboardMetricValues(metrics)

  return (
    <div className="grid gap-6">
      <PersonalDashboard
        analytics={analytics}
        availableWidgets={availableWidgets}
        availableMetricIds={availableMetricIds}
        cncData={cncData}
        cncDepartments={cncDepartments}
        cncFilters={cncFilters}
        hr={hrData ? { data: hrData, filters: hrFilters } : null}
        units={units}
        metrics={metrics}
        metricValues={metricValues}
        onSave={savePersonalDashboard}
        saved={query.saved === "1"}
        selectedWidgetIds={selectedWidgets.map(({ id }) => id)}
        userName={session.user.name}
      />
    </div>
  )
}
