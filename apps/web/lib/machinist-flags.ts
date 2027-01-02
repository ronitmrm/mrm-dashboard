import "server-only"

import { createProductionShopFloorRepository } from "@workspace/db"
import {
  machinistFlags,
  machinistStopSetups,
  type MachinistFlag,
  type MachinistFlagSnapshot,
  type MachinistStopSetup,
} from "@workspace/db/machinist-flags"
import {
  createOperatorEfficiencyFlagRepository,
  type OperatorFlagAction,
  type OperatorFlagPeriod,
} from "@workspace/db/operator-efficiency-flags"

import { readAuthEnvironment } from "./auth/auth"
import { currentOperatorFlagPeriod } from "./operator-efficiency-flags"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

// Kept next to the operator flags, under its own key.
export const machinistFlagFloor = (unit: ProductionFloorCode) =>
  `${unit}-machinist`

export type MachinistFlagCard = MachinistFlag & {
  training: OperatorFlagAction | null
}

export type MachinistFlagsView = {
  period: OperatorFlagPeriod
  setups: number
  machinists: MachinistFlagSnapshot["machinists"]
  cards: MachinistFlagCard[]
  stopSetups: MachinistStopSetup[]
  unit: ProductionFloorCode
}

/** The latest finished half-month's machinist flags (saved once, unchanged until the next 1st/15th) and their training. */
export async function loadMachinistFlags(
  unit: ProductionFloorCode = "cnc",
  now = new Date()
): Promise<MachinistFlagsView> {
  const floorCode = machinistFlagFloor(unit)
  const options = { connectionString: readAuthEnvironment().connectionString }
  const sessions = createProductionShopFloorRepository(options)
  const flags = createOperatorEfficiencyFlagRepository(options)
  try {
    const organizationId = await sessions.organizationIdForCode("MRMPL")
    const period = currentOperatorFlagPeriod(now)
    const key = {
      organizationId,
      floorCode,
      periodFrom: period.from,
    }
    let saved = await flags.readSnapshot<MachinistFlagSnapshot>(key)
    if (!saved) {
      await flags.saveSnapshot({
        organizationId,
        floorCode,
        snapshot: machinistFlags(
          await flags.machinistSetups({
            organizationId,
            floorCode: unit,
            period,
          }),
          period
        ),
      })
      saved = await flags.readSnapshot<MachinistFlagSnapshot>(key)
    }
    if (!saved) throw new Error("Machinist flags were not saved.")
    const { snapshot } = saved
    const actions = await flags.readActions({
      organizationId,
      floorCode,
      operatorCodes: snapshot.flags.map(({ code }) => code),
    })
    return {
      period,
      unit,
      setups: snapshot.setups,
      machinists: snapshot.machinists,
      // Snapshots saved before the re-setting report: the stops are past events, so read them again.
      stopSetups:
        // Older snapshots also hold setups with one or two stops, which are not a re-setting.
        snapshot.stopSetups?.filter(({ resetting }) => resetting) ??
        machinistStopSetups(
          await flags.machinistSetups({
            organizationId,
            floorCode: unit,
            period,
          })
        ),
      cards: snapshot.flags.map((flag) => {
        const issues = flag.issues.filter(
          ({ resetting, checklistLate }) => resetting || checklistLate
        )
        return {
          ...flag,
          issues,
          issueCount: issues.length,
          // Latest training for this half-month (a later one replaces an edited entry).
          training:
            actions
              .filter(
                ({ operatorCode, periodFrom, kind }) =>
                  operatorCode === flag.code &&
                  periodFrom === period.from &&
                  kind === "training"
              )
              .at(-1) ?? null,
        }
      }),
    }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
