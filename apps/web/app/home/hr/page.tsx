import Link from "next/link"
import { notFound } from "next/navigation"
import { Download } from "lucide-react"
import { createUserDashboardRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"

import { HrDashboard } from "@/components/dashboard/hr-dashboard"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import {
  hrDashboardFilters,
  hrDashboardHref,
  hrDashboardRequiredHref,
} from "@/lib/hr-dashboard"
import { loadHrDashboard } from "@/lib/hr-dashboard-data"

export default async function HrDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const session = await requireAuthenticatedSession(hrDashboardHref)
  const access = await getUnifiedNavigationAccess(session.user.id)
  if (!access.hrHrefs.includes(hrDashboardRequiredHref)) notFound()
  const filters = hrDashboardFilters(await searchParams)
  const repository = createUserDashboardRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const [data, saved] = await Promise.all([
      loadHrDashboard(filters, access.hrHrefs),
      repository.load(session.user.id),
    ])
    return (
      <div className="w-full min-w-0">
        <HrDashboard
          actions={
            <div className="flex flex-wrap items-center gap-2.5">
              <Button asChild className="h-[42px] rounded-lg" variant="outline">
                <Link href="/home">My Dashboard</Link>
              </Button>
              <Button asChild className="h-[42px] rounded-lg px-4">
                <a
                  href={`${hrDashboardHref}/export.csv?${new URLSearchParams(filters)}`}
                >
                  <Download aria-hidden="true" /> Export HR summary
                </a>
              </Button>
            </div>
          }
          data={data}
          filters={filters}
          pinnedIds={new Set(saved ?? [])}
        />
      </div>
    )
  } finally {
    await repository.close()
  }
}
