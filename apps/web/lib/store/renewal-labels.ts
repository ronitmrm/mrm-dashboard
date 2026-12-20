import type { RenewalStatus } from "@workspace/db"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

export const renewalSteps: Record<RenewalStatus, { label: string; next: string; tone: SemanticTone }> = {
  REQUESTED: { label: "Requested", next: "Design & Engineering: first sample check", tone: "warning" },
  REJECTED: { label: "Rejected", next: "Not suitable for renewal. Die is used as it is.", tone: "danger" },
  APPROVED: { label: "Approved", next: "Store: send to supplier", tone: "information" },
  AT_VENDOR: { label: "At Supplier", next: "Store: receive back from supplier", tone: "information" },
  RETURNED: { label: "Back from Supplier", next: "Design & Engineering: final sample check", tone: "warning" },
  PASSED: { label: "Final Check OK", next: "Store: complete renewal", tone: "information" },
  COMPLETED: { label: "Completed", next: "Done", tone: "positive" },
  CANCELLED: { label: "Cancelled", next: "Cancelled", tone: "inactive" },
}

/** Completed renewals wait for the supplier bill, which the store enters later. */
export function renewalNextStep(request: { status: RenewalStatus; cost: string | null }) {
  return request.status === "COMPLETED" && request.cost === null
    ? "Store: enter cost and supplier bill"
    : renewalSteps[request.status].next
}

export function renewalHref(requestId: string) {
  return `/store/renewals/${encodeURIComponent(requestId)}`
}

/** Columns of the bulk Renewal Parameter Checks upload. */
export const renewalPointColumns = [
  "Asset Code", "Parameter", "Spec", "Instrument", "Tol +", "Tol -", "Input", "Remark",
] as const
