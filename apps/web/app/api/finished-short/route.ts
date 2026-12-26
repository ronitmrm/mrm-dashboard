import { NextResponse, type NextRequest } from "next/server"
import { parseProductionFloorCode } from "@workspace/db/production-floors"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import { loadFinishedShort } from "@/lib/finished-short"
import { DashboardReadError, withDashboardReadRepository } from "@/lib/postgres-dashboard-read-server"

/** Job Cards finished short for one unit: the planner's FG Short list in Planning Control. */
export async function GET(request: NextRequest) {
  try {
    const floor = parseProductionFloorCode(request.nextUrl.searchParams.get("floor"))
    if (!floor) throw new DashboardReadError(400, "Select a valid production unit.")
    return await withDashboardReadRepository(request, async () => {
      const { rows, repeats } = await loadFinishedShort(floor)
      return NextResponse.json({ rows, repeats }, { headers: { "Cache-Control": "no-store" } })
    }, productionFloorPageCapability(floor, "planningControlTab"), floor)
  } catch (error) {
    return error instanceof DashboardReadError
      ? NextResponse.json({ error: error.message }, { status: error.status })
      : NextResponse.json({ error: "Could not load the FG short list." }, { status: 500 })
  }
}
