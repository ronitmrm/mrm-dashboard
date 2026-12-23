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
