import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

/** The sender on every challan. */
export const CHALLAN_SENDER = "Mayank Raw Mint Pvt. Ltd."

export function challanHref(challanId: string) {
  return `/store/challans/${encodeURIComponent(challanId)}`
}

export function challanStatus(challan: {
  finishedAt: Date | null
  itemCount: number
  receivedCount: number
}): { label: string; tone: SemanticTone } {
  if (challan.receivedCount === challan.itemCount) return { label: "Completed", tone: "positive" }
  if (challan.receivedCount) return { label: "Partly Received", tone: "warning" }
  return challan.finishedAt
    ? { label: "Sent", tone: "information" }
    : { label: "Not Finished", tone: "warning" }
}
