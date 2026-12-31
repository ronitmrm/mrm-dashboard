import "server-only"

import {
  createMaterialSampleRepository,
  createStoreChallanRepository,
  type MaterialSampleMovementType,
} from "@workspace/db"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

import type { SampleMovementLine } from "@/components/iso-document/sample-movement-record"
import {
  materialSamplePageAccess,
  materialSampleUpdatePermission,
} from "@/lib/auth/material-sample-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDateTime } from "@/lib/date-time"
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

type Movement = Awaited<
  ReturnType<ReturnType<typeof createMaterialSampleRepository>["listMovements"]>
>[number]

/** One line per sample on a challan, holding its receipts; new samples and corrections as they are. */
export function sampleMovementLines(movements: Movement[]): SampleMovementLine[] {
  const day = (movement: Movement) => formatIstDateTime(movement.createdAt).split(",")[0]!
  return movements.filter(({ type }) => type !== "RECEIVED_BACK").map((movement) => {
    const givenOut = movement.type === "GIVEN_OUT"
    const receipts = givenOut
      ? movements.filter((other) => other.type === "RECEIVED_BACK" &&
          other.challanId === movement.challanId && other.sampleId === movement.sampleId)
      : []
    const received = receipts.reduce((sum, receipt) => sum + receipt.quantity, 0)
    const quantity = givenOut ? -movement.quantity : movement.quantity
    return {
      by: movement.by ?? "—",
      challan: movement.challanId ? { id: movement.challanId, number: movement.challanNumber! } : null,
      date: day(movement),
      id: movement.id,
      location: movement.location,
      partyName: movement.partyName,
      pending: givenOut ? quantity - received : 0,
      quantity,
      receipts: receipts.map((receipt) => ({
        id: receipt.id,
        text: [
          `${receipt.quantity} on ${day(receipt)}`,
          receipt.partyChallanNumber && `challan ${receipt.partyChallanNumber}`,
          receipt.remark,
          receipt.by,
        ].filter(Boolean).join(" · "),
      })),
      remark: [
        movement.remark,
        !givenOut && movement.partyChallanNumber && `Their challan ${movement.partyChallanNumber}`,
      ].filter(Boolean).join(" · "),
      sample: [movement.code, movement.description === "-" ? "" : movement.description].filter(Boolean).join(" "),
      sampleId: movement.sampleId,
      status: !givenOut
        ? { label: sampleMovementLabels[movement.type], tone: "neutral" }
        : received === quantity
          ? { label: "Received Back", tone: "positive" }
          : sampleChallanStatus({ given: quantity, received }),
    }
  })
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
