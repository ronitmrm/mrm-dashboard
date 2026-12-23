import { NextResponse, type NextRequest } from "next/server"
import { createOperatorEfficiencyFlagRepository } from "@workspace/db/operator-efficiency-flags"
import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"

import { isAppOrigin } from "@/lib/app-origin"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import { loadMachinistFlags, machinistFlagFloor } from "@/lib/machinist-flags"
import { currentOperatorFlagPeriod } from "@/lib/operator-efficiency-flags"
import {
  DashboardReadError,
  withDashboardReadRepository,
} from "@/lib/postgres-dashboard-read-server"

// Same people who see that unit's Machinist dashboard setup cards.
const capability = (unit: ProductionFloorCode) =>
  productionFloorPageCapability(unit, "machinistTasksTab")

/** The unit whose half-month flags are on show (?unit=…, CNC when missing). */
function flagUnit(request: NextRequest): ProductionFloorCode {
  const unit = request.nextUrl.searchParams.get("unit") ?? "cnc"
  const floor = productionFloors.find(({ code }) => code === unit)
  if (!floor) throw new DashboardReadError(400, "Unknown unit.")
  return floor.code
}

const text = (value: unknown, label: string, required: boolean, max = 200) => {
  const trimmed = typeof value === "string" ? value.trim() : ""
  if (required && !trimmed)
    throw new DashboardReadError(400, `Fill in ${label}.`)
  if (trimmed.length > max)
    throw new DashboardReadError(400, `${label} is too long.`)
  return trimmed || null
}

/** Records (or re-records) training for a machinist flagged in the half-month on show. */
export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin")
    if (origin && !isAppOrigin(origin, request))
      throw new DashboardReadError(403, "Use this action from the application.")
    const unit = flagUnit(request)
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
          throw new DashboardReadError(400, "Invalid entry.")
        }
        const { periodFrom, machinistCode, date } = body ?? {}
        if (periodFrom !== currentOperatorFlagPeriod().from)
          throw new DashboardReadError(
            409,
            "A new half-month has started. Reload the page."
          )
        if (typeof machinistCode !== "string" || !machinistCode.trim())
          throw new DashboardReadError(400, "Select a machinist.")
        if (
          typeof date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          Number.isNaN(Date.parse(date))
        )
          throw new DashboardReadError(400, "Pick a date.")
        const repository = createOperatorEfficiencyFlagRepository({
          connectionString: readAuthEnvironment().connectionString,
        })
        try {
          const saved = await repository.addAction({
            organizationId,
            floorCode: machinistFlagFloor(unit),
            periodFrom,
            operatorCode: machinistCode,
            kind: "training",
            actionDate: date,
            givenBy: text(body.givenBy, "Trainer", true),
            topic: text(body.topic, "Training on", true),
            place: text(body.place, "Machines / parts", false),
            notes: text(body.notes, "Why", false, 1000),
            actorUserId,
          })
          if (!saved)
            throw new DashboardReadError(
              404,
              "This machinist is not flagged in this half-month."
            )
        } finally {
          await repository.close()
        }
        return NextResponse.json({ view: await loadMachinistFlags(unit) })
      },
      capability(unit),
      unit
    )
  } catch (error) {
    return error instanceof DashboardReadError
      ? NextResponse.json({ error: error.message }, { status: error.status })
      : NextResponse.json(
          { error: "Unable to save. Try again." },
          { status: 500 }
        )
  }
}
