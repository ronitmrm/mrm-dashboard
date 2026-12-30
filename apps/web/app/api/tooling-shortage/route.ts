import { NextResponse, type NextRequest } from "next/server"
import { createProductionShopFloorRepository } from "@workspace/db"
import { parseProductionFloorCode } from "@workspace/db/production-floors"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import { DashboardReadError, withDashboardReadRepository } from "@/lib/postgres-dashboard-read-server"

/** Tools that open Job Cards of one unit need and the unit has no usable piece of, and its open in-house orders. */
export async function GET(request: NextRequest) {
  try {
    const floor = parseProductionFloorCode(request.nextUrl.searchParams.get("floor"))
    if (!floor) throw new DashboardReadError(400, "Select a valid production unit.")
    return await withDashboardReadRepository(request, async () => {
      const repository = createProductionShopFloorRepository({ connectionString: readAuthEnvironment().connectionString })
      const tools = await repository.readToolingShortages({
        organizationId: await repository.organizationIdForCode("MRMPL"), floor,
      })
      return NextResponse.json(tools, { headers: { "Cache-Control": "no-store" } })
    }, productionFloorPageCapability(floor, "planningControlTab"), floor)
  } catch (error) {
    return error instanceof DashboardReadError
      ? NextResponse.json({ error: error.message }, { status: error.status })
      : NextResponse.json({ error: "Could not load the missing tools." }, { status: 500 })
  }
}
