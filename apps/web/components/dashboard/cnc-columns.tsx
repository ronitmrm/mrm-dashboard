import type { ReactNode } from "react"

import { cn } from "@workspace/ui/lib/utils"

import { formatIstDateTime } from "@/lib/date-time"

import { ReferenceTable } from "./cnc-reference-controls"

const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 })
  .format
const tint = "rounded-xl border bg-[#eef3e5] dark:bg-primary/10"
const subheading = "text-xs text-muted-foreground"

const popupId = (label: string) =>
  `cnc-column-${label.replace(/[^A-Za-z0-9]+/g, "-")}`

/** A column's bars; a button that opens its pop-up when it has one. */
function Bars({
  className,
  popup,
  children,
}: {
  className: string
  popup?: string
  children: ReactNode
}) {
  return popup ? (
    <button
      type="button"
      popoverTarget={popup}
      className={cn(className, "w-full cursor-pointer hover:opacity-80")}
      title="Tap to see what ran"
    >
      {children}
    </button>
  ) : (
    <div className={className}>{children}</div>
  )
}

/** Column chart used on the CNC department pages and for the same charts pinned to My Dashboard. */
export function CncColumns({
  groups,
  comparison,
  narrow,
  names = ["Actual", "Session capacity"],
  unit = "pcs",
  actualLabel = "Actual",
  minimumMaximum = 1,
  palette,
  details,
}: {
  groups: { label: string; actual: number; capacity?: number }[]
  comparison?: boolean
  /** Narrower comparison columns, so a full year fits without scrolling. */
  narrow?: boolean
  /** What the two columns of a comparison stand for. */
  names?: [string, string]
  unit?: "pcs" | "%" | "hr" | "lakh" | "people"
  actualLabel?: string
  minimumMaximum?: number
  /** Alternate groups between the primary and capacity greens. */
  palette?: boolean
  /** Tapping a column opens this pop-up, keyed by the column label. */
  details?: Record<string, ReactNode>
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
            {names[0]}
          </span>
          <span>
            <i className="mr-1 inline-block size-2 rounded-sm bg-[#b8d446]" />
            {names[1]}
          </span>
        </div>
      ) : null}
      <div className={cn("flex overflow-x-auto pt-5 pb-2", narrow ? "gap-2" : "gap-3")}>
        {groups.map(({ label, actual, capacity }, index) => {
          const shade = palette && index % 2 ? "#b8d446" : undefined
          return (
            <div
              key={label}
              className={cn(
                "grid flex-1 gap-1 text-center",
                narrow
                  ? "min-w-14"
                  : comparison
                    ? "min-w-28"
                    : "min-w-[72px]"
              )}
            >
              <Bars
                className="flex h-36 items-end justify-center gap-1.5 border-b border-border px-1"
                popup={details?.[label] ? popupId(label) : undefined}
              >
                <div
                  className="relative w-full max-w-12 rounded-t-sm bg-primary"
                  style={{
                    height: `${(100 * actual) / max}%`,
                    backgroundColor: shade,
                  }}
                  title={
                    comparison
                      ? `${names[0]}: ${number(actual)}`
                      : `${actualLabel}: ${number(actual)} ${unit}`
                  }
                >
                  <span
                    className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-primary"
                    style={{ color: shade && "var(--foreground)" }}
                  >
                    {number(actual)}
                    {{ pcs: "", "%": "%", hr: " hr", lakh: " L", people: "" }[unit]}
                  </span>
                </div>
                {capacity !== undefined ? (
                  <div
                    className="relative w-full max-w-12 rounded-t-sm bg-[#b8d446]"
                    style={{ height: `${(100 * capacity) / max}%` }}
                    title={`${names[1]}: ${number(capacity)}`}
                  >
                    <span className="absolute inset-x-0 bottom-full mb-1 text-xs font-medium text-foreground">
                      {number(capacity)}
                    </span>
                  </div>
                ) : null}
              </Bars>
              <span className={subheading}>{label}</span>
              {details?.[label] ? (
                <div
                  popover="auto"
                  id={popupId(label)}
                  className="m-auto max-h-[80vh] w-[min(1000px,94vw)] overflow-auto rounded-2xl border bg-card p-5 text-left shadow-xl backdrop:bg-black/30"
                >
                  {details[label]}
                </div>
              ) : null}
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

/** Pop-up for one machine category: what ran, by machine, part and operator. */
export function CncCategoryRuns({
  label,
  efficiency,
  runs,
}: {
  label: string
  efficiency: number
  runs: {
    machine: string
    part: string
    job: string
    operator: string
    produced: number
    rejected: number
    efficiency: number | null
  }[]
}) {
  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-lg font-semibold">
            {label} · {efficiency}% efficiency
          </p>
          <p className={subheading}>
            What ran in this machine category, by machine, part and operator
          </p>
        </div>
        <button
          type="button"
          popoverTarget={popupId(label)}
          popoverTargetAction="hide"
          className="rounded-md border px-3 py-1 text-sm hover:bg-muted"
        >
          Close
        </button>
      </div>
      <ReferenceTable
        data={{
          columns: [
            "Machine",
            "Part code",
            "Job card",
            "Operator",
            "Produced",
            "Rejected",
            "Efficiency",
          ],
          rows: runs.map((run) => [
            run.machine,
            run.part,
            run.job,
            run.operator,
            run.produced,
            run.rejected,
            run.efficiency == null ? "—" : `${run.efficiency}%`,
          ]),
        }}
        label={`${label} · what ran`}
        storageKey={`cnc-category-runs-${label}`}
      />
    </div>
  )
}

/** Pop-up for one Dispatch trend day: every approved dispatch, part by part. */
export function CncDispatchDay({
  label,
  rows,
}: {
  label: string
  rows: {
    at: string
    part: string
    job: string
    pieces: number | null
    by: string
  }[]
}) {
  const pieces = rows.reduce((sum, row) => sum + (row.pieces ?? 0), 0)
  const parts = new Set(rows.map((row) => row.part)).size
  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-lg font-semibold">
            {label} · {number(pieces)} pcs dispatched
          </p>
          <p className={subheading}>
            {parts} {parts === 1 ? "part" : "parts"} · {rows.length} dispatch
            approvals
          </p>
        </div>
        <button
          type="button"
          popoverTarget={popupId(label)}
          popoverTargetAction="hide"
          className="rounded-md border px-3 py-1 text-sm hover:bg-muted"
        >
          Close
        </button>
      </div>
      <ReferenceTable
        data={{
          columns: ["Part code", "Job card", "Pieces", "Approved at", "By"],
          rows: rows.map((row) => [
            row.part,
            row.job,
            row.pieces ?? "—",
            formatIstDateTime(row.at),
            row.by,
          ]),
        }}
        label={`${label} · dispatched parts`}
        storageKey={`cnc-dispatch-day-${label}`}
      />
    </div>
  )
}
