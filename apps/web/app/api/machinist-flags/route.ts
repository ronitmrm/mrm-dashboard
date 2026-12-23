import { NextResponse, type NextRequest } from "next/server"
import { createOperatorEfficiencyFlagRepository } from "@workspace/db/operator-efficiency-flags"

import { isAppOrigin } from "@/lib/app-origin"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import { loadMachinistFlags, machinistFlagFloor } from "@/lib/machinist-flags"
import { currentOperatorFlagPeriod } from "@/lib/operator-efficiency-flags"
import {
  DashboardReadError,
  withDashboardReadRepository,
} from "@/lib/postgres-dashboard-read-server"

// Same people who see the Machinist dashboard's setup cards.
const capability = productionFloorPageCapability("cnc", "machinistTasksTab")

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
            floorCode: machinistFlagFloor,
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
        return NextResponse.json({ view: await loadMachinistFlags() })
      },
      capability,
      "cnc"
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
