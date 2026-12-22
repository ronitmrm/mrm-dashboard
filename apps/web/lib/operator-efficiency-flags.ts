import "server-only"

import { createProductionShopFloorRepository } from "@workspace/db"
import {
  createOperatorEfficiencyFlagRepository,
  operatorEfficiencyFlags,
  operatorFlagPeriod,
  type OperatorFlagPeriod,
  type OperatorFlagReason,
  type OperatorFlagSnapshot,
} from "@workspace/db/operator-efficiency-flags"
import { productionShiftAt } from "@workspace/db/production-session-domain"

import { readAuthEnvironment } from "./auth/auth"
import { istDateValue } from "./date-time"

export const operatorFlagFloor = "cnc"

export type OperatorFlagsView = {
  period: OperatorFlagPeriod
  snapshot: OperatorFlagSnapshot
  reasons: OperatorFlagReason[]
}

export function currentOperatorFlagPeriod(now = new Date()) {
  return operatorFlagPeriod(
    productionShiftAt(operatorFlagFloor, now)?.productionDate ??
      istDateValue(now)
  )
}

/** The latest finished half-month's flags. Worked out once, then read back unchanged until the next 1st/15th. */
export async function loadOperatorFlags(): Promise<OperatorFlagsView> {
  const options = { connectionString: readAuthEnvironment().connectionString }
  const sessions = createProductionShopFloorRepository(options)
  const flags = createOperatorEfficiencyFlagRepository(options)
  try {
    const organizationId = await sessions.organizationIdForCode("MRMPL")
    const period = currentOperatorFlagPeriod()
    const key = {
      organizationId,
      floorCode: operatorFlagFloor,
      periodFrom: period.from,
    }
    let saved = await flags.readSnapshot(key)
    if (!saved) {
      const rows: Record<string, unknown>[] = []
      for (let offset = 0; ; offset += 500) {
        const page = await sessions.readProductionSessions({
          organizationId,
          productionFloorCode: operatorFlagFloor,
          startDate: period.from,
          endDate: period.to,
          limit: 500,
          offset,
        })
        rows.push(...page.rows)
        if (page.rows.length < 500) break
      }
      await flags.saveSnapshot({
        organizationId,
        floorCode: operatorFlagFloor,
        snapshot: operatorEfficiencyFlags(rows, period),
      })
      saved = await flags.readSnapshot(key)
    }
    if (!saved) throw new Error("Operator efficiency flags were not saved.")
    return {
      period,
      snapshot: saved.snapshot,
      reasons: await flags.readReasons(key),
    }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
