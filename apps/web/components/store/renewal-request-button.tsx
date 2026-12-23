import Link from "next/link"
import { createStoreRenewalRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"

import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalHref } from "@/lib/store/renewal-labels"

/** Opens the Unit ID's renewal in progress, or raises a new one for its store team. */
export async function RenewalRequestButton({ assetCode, userId }: { assetCode: string; userId: string }) {
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  const state = await renewals.assetRenewalState(await renewals.organizationIdForCode("MRMPL"), assetCode)
  if (!state) return null
  const access = await readRenewalAccess(userId, state.storeCode)
  if (state.openRequestId && access.canView) {
    return <Button asChild size="sm" variant="outline"><Link href={renewalHref(state.openRequestId)}>{state.assetStatus === "SAMPLE_CHECK" ? "Sample Check Pending" : "Renewal in Progress"}</Link></Button>
  }
  if (state.openRequestId || !access.canHandle) return null
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={`/store/renewals/new?unit=${encodeURIComponent(assetCode)}`}>Request Renewal</Link>
    </Button>
  )
}
