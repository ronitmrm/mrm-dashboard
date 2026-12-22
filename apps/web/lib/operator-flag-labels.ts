import type { OperatorFlagPeriod } from "@workspace/db/operator-efficiency-flags"

export const flagDay = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
const day = flagDay

export function operatorFlagTitle(period: OperatorFlagPeriod) {
  return `Low-efficiency operators · ${day(period.from)} – ${day(period.to)}`
}

export function operatorFlagSubtitle(period: OperatorFlagPeriod) {
  return `Updated on ${day(period.refreshedOn)} · next update on ${day(period.nextRefresh)} · stays the same in between`
}
