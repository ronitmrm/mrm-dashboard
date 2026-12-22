import { NextResponse, type NextRequest } from "next/server"
import { createOperatorEfficiencyFlagRepository } from "@workspace/db/operator-efficiency-flags"

import { isAppOrigin } from "@/lib/app-origin"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import {
  currentOperatorFlagPeriod,
  operatorFlagFloor,
} from "@/lib/operator-efficiency-flags"
import {
  DashboardReadError,
  withDashboardReadRepository,
} from "@/lib/postgres-dashboard-read-server"

// Same people who see Operator-wise efficiency on the Shop Floor dashboard.
const capability = productionFloorPageCapability(
  operatorFlagFloor,
  "productionSessionsTab"
)

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin")
    if (origin && !isAppOrigin(origin, request))
      throw new DashboardReadError(403, "Use this action from the application.")
    return await withDashboardReadRepository(
      request,
      async ({ organizationId, actorUserId }) => {
        const raw = await request.text()
        if (raw.length > 8192)
          throw new DashboardReadError(413, "Request is too large.")
        let body: Record<string, unknown>
        try {
          body = JSON.parse(raw)
        } catch {
          throw new DashboardReadError(400, "Invalid reason.")
        }
        const { periodFrom, operatorCode, reason } = body ?? {}
        // Reasons go on the period on show now; an older half-month stays as it was.
        if (periodFrom !== currentOperatorFlagPeriod().from)
          throw new DashboardReadError(
            409,
            "A new half-month has started. Reload the page."
          )
        if (typeof operatorCode !== "string" || !operatorCode.trim())
          throw new DashboardReadError(400, "Select an operator.")
        if (
          typeof reason !== "string" ||
          !reason.trim() ||
          reason.trim().length > 1000
        )
          throw new DashboardReadError(
            400,
            "Type a reason (up to 1000 characters)."
          )
        const repository = createOperatorEfficiencyFlagRepository({
          connectionString: readAuthEnvironment().connectionString,
        })
        try {
          const key = {
            organizationId,
            floorCode: operatorFlagFloor,
            periodFrom,
          }
          const saved = await repository.saveReason({
            ...key,
            operatorCode,
            reason: reason.trim(),
            actorUserId,
          })
          if (!saved)
            throw new DashboardReadError(
              404,
              "This operator is not flagged in this half-month."
            )
          return NextResponse.json({
            reasons: await repository.readReasons(key),
          })
        } finally {
          await repository.close()
        }
      },
      capability,
      operatorFlagFloor
    )
  } catch (error) {
    return error instanceof DashboardReadError
      ? NextResponse.json({ error: error.message }, { status: error.status })
      : NextResponse.json(
          { error: "Unable to save the reason. Try again." },
          { status: 500 }
        )
  }
}
