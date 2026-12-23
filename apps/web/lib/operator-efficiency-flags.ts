import "server-only"

import { createProductionShopFloorRepository } from "@workspace/db"
import {
  afterTrainingCheck,
  createOperatorEfficiencyFlagRepository,
  operatorEfficiencyFlags,
  operatorFlagPeriod,
  operatorFlagRule,
  type OperatorFlag,
  type OperatorFlagAction,
  type OperatorFlagPeriod,
  type OperatorFlagSnapshot,
} from "@workspace/db/operator-efficiency-flags"
import type { LateMaterialMovementSummary } from "@workspace/db/material-movement-waits"
import {
  productionShiftAt,
  productionShiftEndInstant,
} from "@workspace/db/production-session-domain"

import { readAuthEnvironment } from "./auth/auth"
import { istDateValue } from "./date-time"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

// Each unit keeps its own half-month flags (CNC's under "cnc", Forging's under "forging", ...).
export const operatorFlagFloor = (unit: ProductionFloorCode) => unit

/** Step 1 give training → training done (3-shift check) → step 2 give warning → warning given. */
export type OperatorFlagStage = "train" | "trained" | "warn" | "warned"

export type OperatorFlagCard = OperatorFlag & {
  stage: OperatorFlagStage
  training: OperatorFlagAction | null
  warning: OperatorFlagAction | null
  // Efficiency over the shifts worked after training (done once 3 shifts are finished).
  check: { shifts: number; efficiency: number | null; done: boolean } | null
  // Trained in an earlier half-month and flagged again now.
  flaggedAgain: boolean
}

export type OperatorFlagsView = {
  period: OperatorFlagPeriod
  floor: OperatorFlagSnapshot["floor"]
  rmLate: LateMaterialMovementSummary
  cards: OperatorFlagCard[]
  unit: ProductionFloorCode
}

const day = 86_400_000
const latest = <T>(rows: T[], match: (row: T) => boolean) =>
  rows.filter(match).at(-1) ?? null
const shiftDate = (now: Date, unit: ProductionFloorCode = "cnc") =>
  productionShiftAt(unit, now)?.productionDate ?? istDateValue(now)
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * day)
    .toISOString()
    .slice(0, 10)

export function currentOperatorFlagPeriod(now = new Date()) {
  return operatorFlagPeriod(shiftDate(now))
}

type Repositories = {
  sessions: ReturnType<typeof createProductionShopFloorRepository>
  organizationId: string
  unit: ProductionFloorCode
}

async function readSessions(
  { sessions, organizationId, unit }: Repositories,
  startDate: string,
  endDate: string
) {
  const rows: Record<string, unknown>[] = []
  for (let offset = 0; ; offset += 500) {
    const page = await sessions.readProductionSessions({
      organizationId,
      productionFloorCode: unit,
      startDate,
      endDate,
      limit: 500,
      offset,
    })
    rows.push(...page.rows)
    if (page.rows.length < 500) break
  }
  return rows
}

/** The latest finished half-month's flags (worked out once, then unchanged until the next 1st/15th) and each operator's step. */
export async function loadOperatorFlags(
  unit: ProductionFloorCode = "cnc",
  now = new Date()
): Promise<OperatorFlagsView> {
  const floorCode = operatorFlagFloor(unit)
  const options = { connectionString: readAuthEnvironment().connectionString }
  const sessions = createProductionShopFloorRepository(options)
  const flags = createOperatorEfficiencyFlagRepository(options)
  try {
    const organizationId = await sessions.organizationIdForCode("MRMPL")
    const repositories = { sessions, organizationId, unit }
    const period = currentOperatorFlagPeriod(now)
    const key = {
      organizationId,
      floorCode,
      periodFrom: period.from,
    }
    const lateRm = () =>
      flags.lateMaterialMovements({
        organizationId,
        floorCode,
        period,
      })
    let saved = await flags.readSnapshot(key)
    if (!saved) {
      await flags.saveSnapshot({
        organizationId,
        floorCode,
        snapshot: {
          ...operatorEfficiencyFlags(
            await readSessions(repositories, period.from, period.to),
            period
          ),
          rmLate: await lateRm(),
        },
      })
      saved = await flags.readSnapshot(key)
    }
    if (!saved) throw new Error("Operator efficiency flags were not saved.")
    const snapshot = saved.snapshot
    // Snapshots saved before late RM was added: work it out for the same dates.
    const rmLate = snapshot.rmLate ?? (await lateRm())
    const actions = await flags.readActions({
      organizationId,
      floorCode,
      operatorCodes: snapshot.flags.map(({ code }) => code),
    })
    const cards = snapshot.flags.map((flag) => {
      const own = actions.filter(
        ({ operatorCode }) => operatorCode === flag.code
      )
      const training = latest(own, ({ kind }) => kind === "training")
      const warning = latest(own, ({ kind }) => kind === "warning")
      const stored = training
        ? latest(
            own,
            ({ kind, recordedAt }) =>
              kind === "check" && recordedAt > training.recordedAt
          )
        : null
      return {
        flag,
        training,
        warning:
          warning && (!training || warning.actionDate >= training.actionDate)
            ? warning
            : null,
        check: stored
          ? {
              shifts: stored.shiftsChecked ?? 0,
              efficiency: stored.efficiency,
              done: true,
            }
          : null,
      }
    })
    // Trainings still waiting for their 3 shifts: check them against the sessions since.
    const today = shiftDate(now, unit)
    const pending = cards.filter(
      ({ training, warning, check }) =>
        training &&
        !warning &&
        !check &&
        training.actionDate >= addDays(today, -45)
    )
    if (pending.length) {
      const from = addDays(
        pending.map(({ training }) => training!.actionDate).sort()[0]!,
        1
      )
      const rows =
        from <= today ? await readSessions(repositories, from, today) : []
      const shiftEnded = (productionDate: string, shift: string) =>
        productionShiftEndInstant({
          productionDate,
          productionFloorCode: unit,
          shift,
        }) <= now
      for (const card of pending) {
        card.check = afterTrainingCheck(
          rows,
          card.flag.code,
          card.training!.actionDate,
          shiftEnded
        )
        if (card.check.done)
          await flags.addAction({
            organizationId,
            floorCode,
            periodFrom: card.training!.periodFrom,
            operatorCode: card.flag.code,
            kind: "check",
            actionDate: today,
            efficiency: card.check.efficiency,
            shiftsChecked: card.check.shifts,
          })
      }
    }
    return {
      period,
      floor: snapshot.floor,
      rmLate,
      unit,
      cards: cards.map(({ flag, training, warning, check }) => {
        const stillLow =
          check?.done && (check.efficiency ?? 0) < operatorFlagRule.lowEff
        // A 3-shift check older than 45 days that never finished counts as done.
        const stale =
          !check && training && training.actionDate < addDays(today, -45)
        const flaggedAgain = Boolean(
          training &&
          training.periodFrom < period.from &&
          ((check?.done && !stillLow) || stale)
        )
        const stage: OperatorFlagStage = warning
          ? "warned"
          : !training
            ? "train"
            : stillLow || flaggedAgain
              ? "warn"
              : "trained"
        return { ...flag, stage, training, warning, check, flaggedAgain }
      }),
    }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
