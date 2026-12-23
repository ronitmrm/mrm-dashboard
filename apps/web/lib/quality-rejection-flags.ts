import "server-only"

import { createProductionShopFloorRepository } from "@workspace/db"
import {
  createOperatorEfficiencyFlagRepository,
  type OperatorFlagPeriod,
} from "@workspace/db/operator-efficiency-flags"
import {
  qualityRejectionFlags,
  type QualityRejectionSnapshot,
} from "@workspace/db/quality-rejection-flags"

import { readAuthEnvironment } from "./auth/auth"
import { currentOperatorFlagPeriod } from "./operator-efficiency-flags"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

// Kept next to the operator flags, under its own key.
export const qualityRejectionFlagFloor = (unit: ProductionFloorCode) =>
  `${unit}-quality-rejections`

export type QualityRejectionView = QualityRejectionSnapshot & {
  period: OperatorFlagPeriod
  unit: ProductionFloorCode
}

/** The latest finished half-month's bad shifts and repeating setups (saved once, unchanged until the next 1st/15th). */
export async function loadQualityRejectionFlags(
  unit: ProductionFloorCode = "cnc",
  now = new Date()
): Promise<QualityRejectionView> {
  const floorCode = qualityRejectionFlagFloor(unit)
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
    let saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    if (!saved) {
      await flags.saveSnapshot({
        organizationId,
        floorCode,
        snapshot: qualityRejectionFlags(
          await flags.qualityRejections({
            organizationId,
            floorCode: unit,
            period,
          }),
          period,
          // Other units: General shift, plus Night overtime when it ran.
          unit === "cnc" ? undefined : ["General", "Night"]
        ),
      })
      saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    }
    if (!saved) throw new Error("Quality rejection flags were not saved.")
    return { ...saved.snapshot, period, unit }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
