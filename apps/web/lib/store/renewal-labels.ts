import type { RenewalKind, RenewalStatus } from "@workspace/db"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

type Step = { label: string; next: string; tone: SemanticTone }

const renewalSteps: Record<RenewalStatus, Step> = {
  REQUESTED: { label: "Requested", next: "Design & Engineering: first sample check", tone: "warning" },
  REJECTED: { label: "Rejected", next: "Not suitable for renewal. Die is used as it is.", tone: "danger" },
  APPROVED: { label: "Approved", next: "Store: send to supplier", tone: "information" },
  AT_VENDOR: { label: "At Supplier", next: "Store: receive back from supplier", tone: "information" },
  RETURNED: { label: "Back from Supplier", next: "Design & Engineering: final sample check", tone: "warning" },
  PASSED: { label: "Final Check OK", next: "Store: complete renewal", tone: "information" },
  COMPLETED: { label: "Completed", next: "Done", tone: "positive" },
  CANCELLED: { label: "Cancelled", next: "Cancelled", tone: "inactive" },
  SAMPLING: { label: "Waiting for Sample", next: "Design & Engineering: sample check", tone: "warning" },
  SAMPLE_FAILED: { label: "Sample Not OK", next: "Store: send to supplier for correction", tone: "danger" },
}

/** The same steps where they read differently for a new unit waiting for approval. */
const newUnitSteps: Partial<Record<RenewalStatus, Step>> = {
  REQUESTED: { label: "To Send for Sample", next: "Store: send to a store, department or vendor to make samples", tone: "warning" },
  COMPLETED: { label: "Approved", next: "Done", tone: "positive" },
}

export const renewalKindLabels: Record<RenewalKind, string> = { NEW: "New", RENEWAL: "Renewal" }

/** An approved renewal needs its PO before the die leaves for the first time. */
export function renewalPoPending(request: {
  kind: RenewalKind; status: RenewalStatus; trips: number; purchaseOrderNumber: string | null
}) {
  return request.kind === "RENEWAL" && request.status === "APPROVED" && !request.trips && !request.purchaseOrderNumber
}

export function renewalStep(
  request: Parameters<typeof renewalPoPending>[0] & { deviation: boolean }
): Step {
  if (renewalPoPending(request))
    return { label: "PO Pending", next: "Design & Engineering: make renewal PO", tone: "warning" }
  const step = (request.kind === "NEW" ? newUnitSteps[request.status] : undefined) ?? renewalSteps[request.status]
  return request.deviation ? { ...step, label: "Approved with Deviation", tone: "warning" } : step
}

/** The purchase bill of a new unit is entered at receipt, so only renewals wait for one. */
export function renewalBillPending(request: { kind: RenewalKind; status: RenewalStatus; billNumber: string | null }) {
  return request.kind === "RENEWAL" && request.status === "COMPLETED" && request.billNumber === null
}

/** Completed renewals wait for the supplier bill, which the store enters later. */
export function renewalNextStep(request: Parameters<typeof renewalStep>[0] & { billNumber: string | null }) {
  return renewalBillPending(request)
    ? "Store: enter supplier bill"
    : renewalStep(request).next
}

export function renewalHref(requestId: string) {
  return `/store/renewals/${encodeURIComponent(requestId)}`
}

/** Columns of the bulk Renewal Parameter Checks upload. */
export const renewalPointColumns = [
  "Asset Code", "Parameter", "Spec", "Instrument", "Tol +", "Tol -", "Input", "Remark",
] as const
