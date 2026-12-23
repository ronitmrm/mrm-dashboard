import { NextResponse, type NextRequest } from "next/server"
import { createOperatorEfficiencyFlagRepository } from "@workspace/db/operator-efficiency-flags"
import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"

import { isAppOrigin } from "@/lib/app-origin"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { productionFloorPageCapability } from "@/lib/auth/production-floor-capabilities"
import {
  currentOperatorFlagPeriod,
  loadOperatorFlags,
  operatorFlagFloor,
} from "@/lib/operator-efficiency-flags"
import {
  DashboardReadError,
  withDashboardReadRepository,
} from "@/lib/postgres-dashboard-read-server"

// Same people who see Operator-wise efficiency on that unit's Shop Floor dashboard.
const capability = (unit: ProductionFloorCode) =>
  productionFloorPageCapability(unit, "productionSessionsTab")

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
        const { periodFrom, operatorCode, kind, date } = body ?? {}
        // Steps go on the half-month on show now; an older one stays as it was.
        if (periodFrom !== currentOperatorFlagPeriod().from)
          throw new DashboardReadError(
            409,
            "A new half-month has started. Reload the page."
          )
        if (kind !== "training" && kind !== "warning")
          throw new DashboardReadError(400, "Invalid step.")
        if (typeof operatorCode !== "string" || !operatorCode.trim())
          throw new DashboardReadError(400, "Select an operator.")
        if (
          typeof date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          Number.isNaN(Date.parse(date))
        )
          throw new DashboardReadError(400, "Pick a date.")
        const view = await loadOperatorFlags(unit)
        const card = view.cards.find(({ code }) => code === operatorCode)
        if (!card)
          throw new DashboardReadError(
            404,
            "This operator is not flagged in this half-month."
          )
        const allowed =
          kind === "training" ? card.stage === "train" : card.stage === "warn"
        if (!allowed)
          throw new DashboardReadError(
            409,
            "This step was already recorded. Reload the page."
          )
        if (
          kind === "warning" &&
          card.training &&
          date < card.training.actionDate
        )
          throw new DashboardReadError(
            400,
            "The warning date cannot be before the training date."
          )
        const repository = createOperatorEfficiencyFlagRepository({
          connectionString: readAuthEnvironment().connectionString,
        })
        try {
          await repository.addAction({
            organizationId,
            floorCode: operatorFlagFloor(unit),
            periodFrom,
            operatorCode,
            kind,
            actionDate: date,
            givenBy: text(
              body.givenBy,
              kind === "training" ? "Trainer" : "Given by",
              true
            ),
            topic: text(
              body.topic,
              kind === "training" ? "Training on" : "Type",
              true
            ),
            place: text(body.place, "Machine / part", false),
            notes: text(
              body.notes,
              kind === "training" ? "Notes" : "Reason",
              false,
              1000
            ),
            actorUserId,
          })
        } finally {
          await repository.close()
        }
        return NextResponse.json({ view: await loadOperatorFlags(unit) })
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
