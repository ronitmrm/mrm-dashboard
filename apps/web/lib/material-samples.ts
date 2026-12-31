import "server-only"

import {
  createMaterialSampleRepository,
  createStoreChallanRepository,
  type MaterialSampleMovementType,
} from "@workspace/db"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

import {
  materialSamplePageAccess,
  materialSampleUpdatePermission,
} from "@/lib/auth/material-sample-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { rawMaterialSampleList } from "@/lib/iso-documents"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

const base = rawMaterialSampleList.href

export const sampleGiveOutHref = `${base}/give-out`
export const sampleMovementHref = `${base}/movement`
export const sampleChallanHref = (challanId: string) => `${base}/challans/${encodeURIComponent(challanId)}`

export const sampleMovementLabels: Record<MaterialSampleMovementType, string> = {
  CORRECTION: "Correction",
  GIVEN_OUT: "Given Out",
  NEW: "New Sample",
  OPENING: "Opening",
  RECEIVED_BACK: "Received Back",
}

export function sampleChallanStatus(challan: { given: number; received: number }): {
  label: string
  tone: SemanticTone
} {
  if (challan.received === challan.given) return { label: "Completed", tone: "positive" }
  return challan.received
    ? { label: "Partly Received", tone: "warning" }
    : { label: "Given Out", tone: "information" }
}

/** Checks the permission and opens the list. */
export async function openMaterialSamples(need: "read" | "update" = "read") {
  const session = await requireCapability(
    need === "read" ? materialSamplePageAccess.readPermissionKey : materialSampleUpdatePermission,
    base
  )
  const pool = getWebPostgresPool()
  const [organizationId, granted] = await Promise.all([
    createStoreChallanRepository({ pool }).organizationIdForCode("MRMPL"),
    listGrantedCapabilities(session.user.id, [materialSampleUpdatePermission]),
  ])
  return {
    actorUserId: session.user.id,
    canUpdate: granted.includes(materialSampleUpdatePermission),
    samples: createMaterialSampleRepository({ organizationId, pool }),
  }
}
