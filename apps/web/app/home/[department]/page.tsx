import Link from "next/link"
import { notFound } from "next/navigation"
import { Download } from "lucide-react"
import { createUserDashboardRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"

import { CncQualityDashboard } from "@/components/dashboard/cnc-quality-dashboard"
import { CncReferenceDashboard } from "@/components/dashboard/cnc-reference-dashboard"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import {
  cncCardInScope,
  cncDashboardDepartments,
  cncDashboardIncludes,
  type CncDashboardDepartment,
  isCncDashboardCard,
} from "@/lib/cnc-dashboard"
import { cncDashboardFilters } from "@/lib/cnc-dashboard-data"
import { loadCncDashboard } from "@/lib/cnc-department-data"
import { loadFinishedShort } from "@/lib/finished-short"
import { loadMachinistFlags } from "@/lib/machinist-flags"
import { loadOperatorFlags } from "@/lib/operator-efficiency-flags"
import { loadQualityRejectionFlags } from "@/lib/quality-rejection-flags"
import {
  availablePersonalDashboardWidgets,
  dashboardFloorScope,
  dashboardUnits,
  resolvePersonalDashboardSelection,
} from "@/lib/personal-dashboard"

export default async function DepartmentDashboard({
  params,
  searchParams,
}: {
  params: Promise<{ department: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ department }, query] = await Promise.all([params, searchParams])
  if (!Object.hasOwn(cncDashboardDepartments, department)) notFound()
  const departmentId = department as CncDashboardDepartment
  const href = `/home/${department}`
  const session = await requireAuthenticatedSession(href)
  const access = await getUnifiedNavigationAccess(session.user.id)
  const available = availablePersonalDashboardWidgets(access)
  const units = dashboardUnits(access)
  const filters = cncDashboardFilters(query, units)
  const scope = dashboardFloorScope(access, filters.unit)
  const departmentCards = available.flatMap(({ id }) =>
    isCncDashboardCard(id) && cncDashboardIncludes(departmentId, id) ? [id] : []
  )
  if (!departmentCards.length) notFound()
  // A unit may grant fewer pages than another; its other cards stay hidden.
  const cards = departmentCards.filter((id) => cncCardInScope(scope, id))
  // The half-month task lists belong to one unit; none for "All units".
  const flagUnit = filters.unit === "all" ? null : filters.unit

  const repository = createUserDashboardRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const [saved, data, operatorFlags, machinistFlags, rejectionFlags, finishedShort] = await Promise.all([
      repository.load(session.user.id),
      filters.from <= filters.to
        ? loadCncDashboard(
            filters,
            cards,
            scope,
            department === "quality" || department === "machinist"
          )
        : null,
      // Half-month low-efficiency flags sit at the bottom of Shop Floor.
      flagUnit &&
      department === "shop-floor" &&
      cards.includes("cnc-floor-operator-detail")
        ? loadOperatorFlags(flagUnit).catch((error: unknown) => {
            // The rest of the page still shows if the flags cannot load.
            console.error("Operator efficiency flags failed to load", error)
            return null
          })
        : null,
      // Half-month machinist training flags sit at the bottom of Machinist.
      flagUnit &&
      department === "machinist" &&
      cards.includes("cnc-settings-by-user")
        ? loadMachinistFlags(flagUnit).catch((error: unknown) => {
            console.error("Machinist flags failed to load", error)
            return null
          })
        : null,
      // Half-month bad shifts and repeating setups sit at the bottom of Quality.
      flagUnit &&
      department === "quality" &&
      cards.includes("cnc-rejection-log")
        ? loadQualityRejectionFlags(flagUnit).catch((error: unknown) => {
            console.error("Quality rejection flags failed to load", error)
            return null
          })
        : null,
      // Job Cards finished short sit at the top of Planning.
      department === "planning"
        ? loadFinishedShort(flagUnit).catch((error: unknown) => {
            console.error("Finished short Job Cards failed to load", error)
            return null
          })
        : null,
    ])
    const pinned = new Set(
      resolvePersonalDashboardSelection(saved, available).map(({ id }) => id)
    )
    const exportLabel = {
      production: "Export selected production",
      quality: "Export quality summary",
      machinist: "Export setup work",
      "shop-floor": "Export shop-floor tasks",
      maintenance: "Export maintenance summary",
      planning: "Export priority log",
    }[departmentId]
    const actions = (
      <div className="flex flex-wrap items-center gap-2.5">
        <Button asChild variant="outline" className="h-[42px] rounded-lg">
          <Link href={`/home?${new URLSearchParams(filters)}`}>
            My Dashboard
          </Link>
        </Button>
        {data ? (
          <Button asChild className="h-[42px] rounded-lg px-4">
            <a href={`${href}/export.csv?${new URLSearchParams(filters)}`}>
              <Download aria-hidden="true" /> {exportLabel}
            </a>
          </Button>
        ) : null}
      </div>
    )
    const props = {
      actions,
      availableIds: new Set(cards),
      data,
      filters,
      units,
      pinnedIds: pinned,
    }
    return (
      <div className="w-full min-w-0">
        {departmentId === "quality" ? (
          <CncQualityDashboard rejectionFlags={rejectionFlags} {...props} />
        ) : (
          <CncReferenceDashboard
            department={departmentId}
            operatorFlags={operatorFlags}
            machinistFlags={machinistFlags}
            finishedShort={finishedShort}
            {...props}
          />
        )}
      </div>
    )
  } finally {
    await repository.close()
  }
}
