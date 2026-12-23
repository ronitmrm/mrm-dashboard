import type { ProductionFloorCode } from "@workspace/db/production-floors"

import {
  cncDashboardCards,
  cncDashboardDepartments,
  type CncDashboardCardId,
  type CncDashboardData,
  type CncDashboardDepartment,
  type CncDashboardFilters,
} from "@/lib/cnc-dashboard"
import { CncDashboardCard } from "./cnc-dashboard-cards"
import { CncQualityDashboard } from "./cnc-quality-dashboard"
import { CncReferenceDashboard } from "./cnc-reference-dashboard"

export type CncPinnedDepartments = Partial<
  Record<CncDashboardDepartment, CncDashboardCardId[]>
>

/** A card pinned to My Dashboard, drawn with the same section as on its department page. */
export function CncPinnedSection({
  id,
  data,
  filters,
  units,
  departments,
  href,
}: {
  id: CncDashboardCardId
  data: CncDashboardData | null
  filters: CncDashboardFilters
  units: readonly ProductionFloorCode[]
  departments: CncPinnedDepartments
  href: string
}) {
  const home = cncDashboardCards[id][1]
  const order = (Object.keys(departments) as CncDashboardDepartment[])
    .filter((department) => departments[department]?.includes(id))
    .sort(
      (a, b) =>
        Number(cncDashboardDepartments[b] === home) -
        Number(cncDashboardDepartments[a] === home)
    )
  for (const department of order) {
    const shared = {
      data,
      filters,
      units,
      availableIds: new Set(departments[department]),
      pinnedIds: new Set<string>([id]),
      only: id,
      recordsHref: href,
    }
    // Called directly (both are hook-free) to fall back when the page has no such section.
    const section =
      department === "quality"
        ? CncQualityDashboard(shared)
        : CncReferenceDashboard({ ...shared, department })
    if (section) return section
  }
  return <CncDashboardCard data={data} href={href} id={id} />
}
