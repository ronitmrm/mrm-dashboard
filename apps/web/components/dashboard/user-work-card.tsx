import { cn } from "@workspace/ui/lib/utils"

import { ReferenceDetails } from "./cnc-reference-controls"

export type UserWork = {
  machine: string
  part: string
  job: string
  /** Already formatted, IST. */
  at: string
  minutes?: number | null
  allowedMinutes?: number | null
  late?: boolean
  /** Took longer than allowed, but was setting up other machines meanwhile. */
  busyElsewhere?: boolean
  /** Remark saved with the work; the reason when it was late. */
  remark?: string | null
}

/** 19 min, 1 h 05 min */
function duration(value: number) {
  const total = Math.round(value)
  return total < 60
    ? `${total} min`
    : `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")} min`
}

/** One person's work on the Quality, Machinist and Shop Floor pages: same look, same late mark. */
export function UserWorkCard({
  name,
  stats,
  note,
  title,
  done,
  took = "Took",
  unrecorded,
  rows,
}: {
  name: string
  stats: readonly [string, string | number][]
  note: string
  title: string
  /** Word before the time: Approved, Setting done, Placed. */
  done: string
  took?: string
  unrecorded: string
  rows: readonly UserWork[]
}) {
  const late = rows.filter((row) => row.late).length
  return (
    <div className="grid content-start gap-3 rounded-2xl border bg-[#f7f7f2] p-4 dark:bg-muted/60">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-[#e4edd8] text-xs font-semibold text-primary dark:bg-primary/15"
        >
          {name
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word[0])
            .join("")}
        </span>
        <strong className="text-sm">{name}</strong>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {stats.map(([label, value], index) => (
          <div key={label} className={cn(index > 0 && "border-l pl-3")}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold text-primary">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {note}
        {late ? ` · ${late} late` : ""}
      </p>
      <ReferenceDetails title={title}>
        <ul className="grid gap-2 text-xs leading-relaxed">
          {rows.map((row, index) => (
            <li
              key={index}
              className={cn(
                "rounded-lg border bg-card px-3 py-2",
                row.late &&
                  "border-[var(--color-warning)] bg-[var(--color-warning-bg)]"
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{row.machine}</strong> · {row.part} / {row.job}
                </span>
                {row.late ? (
                  <span className="rounded-full bg-[var(--color-warning)] px-2 py-0.5 text-[11px] font-semibold text-black">
                    Late
                  </span>
                ) : null}
              </div>
              <div className="text-muted-foreground">
                {done} {row.at} IST
              </div>
              <div>
                {row.minutes == null ? (
                  unrecorded
                ) : (
                  <>
                    {took} <strong>{duration(row.minutes)}</strong>
                    {row.allowedMinutes != null
                      ? ` · allowed ${duration(row.allowedMinutes)}`
                      : null}
                    {row.busyElsewhere ? " · busy on another machine" : null}
                  </>
                )}
              </div>
              {row.late ? (
                <div className="mt-1 text-[var(--color-warning-text)]">
                  <strong>Reason:</strong> {row.remark || "No reason recorded"}
                </div>
              ) : row.remark ? (
                <div className="mt-1 text-muted-foreground">
                  Remark: {row.remark}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </ReferenceDetails>
    </div>
  )
}
