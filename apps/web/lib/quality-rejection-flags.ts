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
import {
  qualityInspectorRows,
  type QualityInspectorRow,
} from "@workspace/db/quality-inspector-flags"

import { readAuthEnvironment } from "./auth/auth"
import { loadCncQualityWorkload } from "./cnc-quality-data"
import { currentOperatorFlagPeriod } from "./operator-efficiency-flags"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

// Kept next to the operator flags, under its own key.
export const qualityRejectionFlagFloor = (unit: ProductionFloorCode) =>
  `${unit}-quality-rejections`

export type QualityRejectionView = QualityRejectionSnapshot & {
  period: OperatorFlagPeriod
  unit: ProductionFloorCode
  inspectors: QualityInspectorRow[]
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
    // "All QC inspectors": approvals (same waits and allowance as the Quality page) and hourly checks.
    const inspectors = async () => {
      const [workload, checks] = await Promise.all([
        loadCncQualityWorkload(
          { from: period.from, to: period.to, shift: "all", unit },
          [unit]
        ),
        flags.qualityHourlyChecks({ organizationId, floorCode: unit, period }),
      ])
      return qualityInspectorRows(
        unit,
        workload.approvals.map((approval) => ({
          user: approval.user,
          machine: approval.machine,
          job: approval.job,
          part: approval.part,
          setup: approval.setup,
          requestedAt: approval.requestedAt,
          at: approval.at,
          waitMinutes: approval.waitMinutes,
          allowedMinutes: approval.allowedMinutes ?? null,
          remark: approval.remark ?? null,
        })),
        checks
      )
    }
    let saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    if (!saved) {
      await flags.saveSnapshot({
        organizationId,
        floorCode,
        snapshot: {
          ...qualityRejectionFlags(
            await flags.qualityRejections({
              organizationId,
              floorCode: unit,
              period,
            }),
            period,
            // Other units: General shift, plus Night overtime when it ran.
            unit === "cnc" ? undefined : ["General", "Night"]
          ),
          inspectors: await inspectors(),
        },
      })
      saved = await flags.readSnapshot<QualityRejectionSnapshot>(key)
    }
    if (!saved) throw new Error("Quality rejection flags were not saved.")
    // Snapshots saved before the inspector table: the approvals are past events, so read them now.
    return {
      ...saved.snapshot,
      period,
      unit,
      inspectors: saved.snapshot.inspectors ?? (await inspectors()),
    }
  } finally {
    await Promise.all([sessions.close(), flags.close()])
  }
}
