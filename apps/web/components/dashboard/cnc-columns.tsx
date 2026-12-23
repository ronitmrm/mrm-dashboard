import type { ReactNode } from "react"

import { cn } from "@workspace/ui/lib/utils"

const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 })
  .format
const tint = "rounded-xl border bg-[#eef3e5] dark:bg-primary/10"
const subheading = "text-xs text-muted-foreground"

/** Column chart used on the CNC department pages and for the same charts pinned to My Dashboard. */
export function CncColumns({
  groups,
  comparison,
  unit = "pcs",
  actualLabel = "Actual",
  minimumMaximum = 1,
  palette,
}: {
  groups: { label: string; actual: number; capacity?: number }[]
  comparison?: boolean
  unit?: "pcs" | "%" | "hr"
  actualLabel?: string
  minimumMaximum?: number
  /** Alternate groups between the primary and capacity greens. */
  palette?: boolean
}) {
  if (!groups.length)
    return (
      <p className="text-sm text-muted-foreground">
        No recorded values in this selection.
      </p>
    )
  const max = Math.max(
    minimumMaximum,
    ...groups.flatMap(({ actual, capacity }) => [actual, capacity ?? 0])
  )
  return (
    <div className="grid gap-3">
      {comparison ? (
        <div className="flex justify-end gap-4 text-xs text-muted-foreground">
          <span>
            <i className="mr-1 inline-block size-2 rounded-sm bg-primary" />
            Actual
          </span>
          <span>
            <i className="mr-1 inline-block size-2 rounded-sm bg-[#b8d446]" />
            Session capacity
          </span>
        </div>
      ) : null}
      <div className="flex gap-3 overflow-x-auto pt-5 pb-2">
        {groups.map(({ label, actual, capacity }, index) => {
          const shade = palette && index % 2 ? "#b8d446" : undefined
          return (
            <div
              key={label}
              className={cn(
                "grid flex-1 gap-1 text-center",
                comparison ? "min-w-28" : "min-w-[72px]"
              )}
            >
              <div className="flex h-36 items-end justify-center gap-1.5 border-b border-border px-1">
                <div
                  className="relative w-full max-w-12 rounded-t-sm bg-primary"
                  style={{
                    height: `${(100 * actual) / max}%`,
                    backgroundColor: shade,
                  }}
                  title={`${actualLabel}: ${number(actual)} ${unit}`}
                >
                  <span
                    className="absolute inset-x-0 bottom-full mb-1 text-xs font-medium text-primary"
                    style={{ color: shade && "var(--foreground)" }}
                  >
                    {number(actual)}
                    {{ pcs: "", "%": "%", hr: " hr" }[unit]}
                  </span>
                </div>
                {capacity !== undefined ? (
                  <div
                    className="relative w-full max-w-12 rounded-t-sm bg-[#b8d446]"
                    style={{ height: `${(100 * capacity) / max}%` }}
                    title={`Capacity: ${number(capacity)} pcs`}
                  >
                    <span className="absolute inset-x-0 bottom-full mb-1 text-xs font-medium text-foreground">
                      {number(capacity)}
                    </span>
                  </div>
                ) : null}
              </div>
              <span className={subheading}>{label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function CncCounts({ values }: { values: [ReactNode, string][] }) {
  return (
    <div className={cn(tint, "flex flex-wrap gap-x-6 gap-y-2 px-5 py-4")}>
      {values.map(([value, label]) => (
        <span className={subheading} key={label}>
          <strong className="mr-1.5 text-2xl font-semibold text-primary">
            {value}
          </strong>
          {label}
        </span>
      ))}
    </div>
  )
}

/** "Session-based capacity vs actual": actual and capacity columns per day, then the totals. */
export function CncCapacityChart({
  rows,
}: {
  rows: { label: string; value: number }[]
}) {
  const groups = rows
    .filter((row) => row.label.endsWith(" · Actual"))
    .map((row) => {
      const label = row.label.replace(" · Actual", "")
      return {
        label,
        actual: row.value,
        capacity: rows.find(
          (candidate) => candidate.label === `${label} · Session capacity`
        )?.value,
      }
    })
  const actual = groups.reduce((sum, row) => sum + row.actual, 0)
  const capacity = groups.reduce((sum, row) => sum + (row.capacity ?? 0), 0)
  return (
    <>
      <CncColumns groups={groups} comparison />
      <CncCounts
        values={[
          [number(actual), "actual pieces"],
          [capacity ? number(capacity) : "—", "session capacity"],
          [
            capacity ? `${((actual / capacity) * 100).toFixed(1)}%` : "—",
            "actual / capacity",
          ],
        ]}
      />
    </>
  )
}

/** "Machine category-wise efficiency" detail: one card per machine category, lowest efficiency first. */
export function CncCategoryEfficiency({
  rows,
}: {
  rows?: (number | string)[][]
}) {
  if (!rows?.length) return null
  const categories = rows
    .map(
      ([label, machines, produced, rejected, , worked, earned, percent]) => ({
        label: String(label),
        machines: Number(machines),
        produced: Number(produced),
        rejected: Number(rejected),
        worked: Number(worked),
        earned: Number(earned),
        // Same rounded figure as the chart above.
        efficiency: Number.parseFloat(String(percent)) || 0,
      })
    )
    .sort((a, b) => a.efficiency - b.efficiency)
  return (
    <div className="grid gap-2">
      <p className={subheading}>Each category, lowest efficiency first</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {categories.map((row) => {
          const tone =
            row.efficiency < 70
              ? "text-[#b45309]"
              : row.efficiency >= 100
                ? "text-[#5f7d0f]"
                : "text-primary"
          const bar =
            row.efficiency < 70
              ? "bg-[#d97706]"
              : row.efficiency >= 100
                ? "bg-[#b8d446]"
                : "bg-primary"
          return (
            <div
              className="grid gap-2 rounded-xl border bg-card px-4 py-3"
              key={row.label}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{row.label}</span>
                <strong className={cn("text-2xl font-semibold", tone)}>
                  {row.efficiency.toFixed(1)}%
                </strong>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full bg-muted"
                title={`${row.efficiency.toFixed(1)}% of standard time`}
              >
                <div
                  className={cn("h-full rounded-full", bar)}
                  style={{ width: `${Math.min(100, row.efficiency)}%` }}
                />
              </div>
              <p className={subheading}>
                {row.machines} {row.machines === 1 ? "machine" : "machines"} ·{" "}
                {number(row.produced)} pcs · {number(row.rejected)} rejected
              </p>
              <p className={subheading}>
                {number(row.earned)} h earned of {number(row.worked)} h worked
              </p>
            </div>
          )
        })}
      </div>
    </div>
  )
}
