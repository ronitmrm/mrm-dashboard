import "server-only"

import { createProductionShopFloorRepository } from "@workspace/db"
import { finishedShortView } from "@workspace/db/finished-short"
import type { ProductionFloorCode } from "@workspace/db/production-floors"

import { readAuthEnvironment } from "./auth/auth"

export const finishedShortDays = 30

export type FinishedShortView = ReturnType<typeof finishedShortView> & { since: string }

export const finishedShortSince = (now = new Date(), days = finishedShortDays) =>
  new Date(now.getTime() + 5.5 * 3_600_000 - days * 86_400_000)
    .toISOString()
    .slice(0, 10)

/**
 * Job Cards finished short (more than 10 pcs) in the last 30 days, plus older ones
 * still waiting for a reason, and the items short 2 or more times in 12 months.
 */
export async function loadFinishedShort(
  unit: ProductionFloorCode | null,
  now = new Date()
): Promise<FinishedShortView> {
  const repository = createProductionShopFloorRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const organizationId = await repository.organizationIdForCode("MRMPL")
  const since = finishedShortSince(now)
  const rows = await repository.readFinishedShort({
    organizationId,
    floor: unit,
    oldest: finishedShortSince(now, 365),
  })
  return { since, ...finishedShortView(rows, since) }
}
