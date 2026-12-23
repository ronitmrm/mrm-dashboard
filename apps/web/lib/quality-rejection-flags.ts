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

// Kept next to the operator flags, under its own key.
export const qualityRejectionFlagFloor = "cnc-quality-rejections"

export type QualityRejectionView = QualityRejectionSnapshot & {
  period: OperatorFlagPeriod
}

/** The latest finished half-month's bad shifts and repeating setups (saved once, unchanged until the next 1st/15th). */
export async function loadQualityRejectionFlags(
  now = new Date()
): Promise<QualityRejectionView> {
  const options = { connectionString: readAuthEnvironment().connectionString }
  const sessions = createProductionShopFloorRepository(options)
  const flags = createOperatorEfficiencyFlagRepository(options)
  try {
    const organizationId = await sessions.organizationIdForCode("MRMPL")
    const period = currentOperatorFlagPeriod(now)
    const key = {
      organizationId,
      floorCode: qualityRejectionFlagFloor,
      periodFrom: period.from,
    }
    let saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    if (!saved) {
      await flags.saveSnapshot({
        organizationId,
        floorCode: qualityRejectionFlagFloor,
        snapshot: qualityRejectionFlags(
          await flags.qualityRejections({ organizationId, period }),
          period
        ),
      })
      saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    }
    if (!saved) throw new Error("Quality rejection flags were not saved.")
    return { ...saved.snapshot, period }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
