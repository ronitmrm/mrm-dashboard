"use client"

import { useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import {
  qualityRejectionRule as rule,
  type QualityRepeatingSetup,
} from "@workspace/db/quality-rejection-flags"
import { cn } from "@workspace/ui/lib/utils"

import { flagDay as day } from "@/lib/operator-flag-labels"
import type { QualityRejectionView } from "@/lib/quality-rejection-flags"

import { QualityInspectorTable } from "./quality-inspector-table"

// CNC runs shifts A/B/C; the other units a General shift (and Night overtime).
const shiftName = (shift: string) =>
  /^[A-Z]$/.test(shift) ? `Shift ${shift}` : `${shift} shift`
const number = (value: number) => value.toLocaleString("en-IN")
const pct = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(2)}%` : "–"
const partOp = (part: string, setup: number) => `${part} op ${setup}`
const istDate = (at: string) =>
  new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
const istTime = (at: string) =>
  new Date(at).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  })
const rowId = (key: string) => `quality-setup-${key.replace(/[^\w-]/g, "_")}`

/** One box per shift, start → complete; red = rejections. */
function ShiftStrip({
  setup,
  shifts,
}: {
  setup: QualityRepeatingSetup
  shifts: string[]
}) {
  const days: string[] = []
  const end = istDate(setup.completedAt)
  for (
    let at = Date.parse(`${setup.started}T00:00:00Z`);
    at <= Date.parse(`${end}T00:00:00Z`) && days.length < 60;
    at += 86_400_000
  )
    days.push(new Date(at).toISOString().slice(0, 10))
  return (
    <div className="flex flex-wrap gap-1">
      {days.map((date) => (
        <div key={date} className="flex gap-px">
          {shifts.map((shift) => {
            const pieces = setup.rejections
              .filter((row) => row.date === date && row.shift === shift)
              .reduce((total, row) => total + row.pieces, 0)
            return (
              <i
                key={shift}
                className={cn(
                  "h-4 w-1.5 rounded-[2px]",
                  pieces ? "bg-[var(--color-danger)]" : "bg-border"
                )}
                style={
                  pieces
                    ? { opacity: Math.min(1, 0.35 + pieces / 30) }
                    : undefined
                }
                title={`${day(date)} ${shiftName(shift)}: ${pieces} pcs`}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

const tag = "rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
const redTag = cn(
  tag,
  "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]"
)

/** "Quality Control Tasks": the half-month rejection flags, in the same tinted dropdown as Machinist Tasks. */
export function QualityRejectionTasks({
  view,
}: {
  view: QualityRejectionView
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const setupsBox = useRef<HTMLDetailsElement>(null)
  const { period } = view
  const range = `${day(period.from)} – ${day(period.to)}`
  const normal = pct(view.rejected, view.made)
  const repeating = new Map(
    view.setups.map((setup) => [`${setup.part}|${setup.setup}`, setup.key])
  )
  const shiftNames =
    view.unit === "cnc"
      ? ["A", "B", "C"]
      : view.shifts.length
        ? view.shifts.map(({ shift }) => shift)
        : ["General"]
  const worst = [...view.shifts].sort(
    (a, b) =>
      (b.made ? b.rejected / b.made : 0) - (a.made ? a.rejected / a.made : 0)
  )[0]
  const topReason = view.causes?.[0]
  const toggle = (key: string, force?: boolean) =>
    setOpen((current) => {
      const next = new Set(current)
      if (force ?? !next.has(key)) next.add(key)
      else next.delete(key)
      return next
    })
  const jump = (key: string) => {
    if (setupsBox.current) setupsBox.current.open = true
    toggle(key, true)
    requestAnimationFrame(() =>
      document
        .getElementById(rowId(key))
        ?.scrollIntoView({ behavior: "smooth", block: "center" })
    )
  }

  return (
    <details className="group rounded-[20px] border border-[var(--color-accent)] bg-[var(--color-accent-tint)] px-6 py-5 max-sm:px-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-xl font-semibold">Quality Control Tasks</h2>
          <p className="text-sm text-muted-foreground">
            Rejections · {range} · updated on {day(period.refreshedOn)} · next
            update on {day(period.nextRefresh)}
          </p>
        </div>
        <span className="flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
          {view.badShifts.length} bad shifts · {view.setups.length} setups
          <ChevronDown className="size-5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-4 grid gap-4">
        <p className="text-sm">
          {range}. Only problems are shown.{" "}
          {worst?.rejected && view.shifts.length > 1
            ? `${shiftName(worst.shift)} has the most rejections overall (${pct(worst.rejected, worst.made)}; ${view.shifts
                .filter((row) => row !== worst)
                .map(
                  (row) =>
                    `${shiftName(row.shift)} ${pct(row.rejected, row.made)}`
                )
                .join(", ")}).`
            : ""}
        </p>

        <h3 className="text-lg font-semibold">
          Bad shifts · {view.badShifts.length}
        </h3>
        <p className="-mt-2 text-sm text-muted-foreground">
          Shifts where rejections were {rule.badShift}× the normal rate or more,
          and what caused them.
        </p>
        <div className="grid gap-2.5">
          {view.badShifts.length ? (
            view.badShifts.map((bad) => (
              <div
                key={`${bad.date}${bad.shift}`}
                className="rounded-2xl border-[1.5px] border-[var(--color-danger)] bg-card px-4 py-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <b>
                    {day(bad.date)} · {shiftName(bad.shift)}
                  </b>
                  <span className={redTag}>
                    {bad.timesNormal.toFixed(1)}× normal
                  </span>
                  <span className="text-muted-foreground">
                    {bad.rejected} pcs rejected ({pct(bad.rejected, bad.made)}{" "}
                    of {number(bad.made)} made). A normal shift is about{" "}
                    {normal}.
                  </span>
                </div>
                <p className="mt-2 font-semibold">
                  What went wrong —{" "}
                  {bad.causes.length === 1
                    ? "this problem"
                    : `these ${bad.causes.length} problems`}{" "}
                  caused {Math.round(bad.share * 100)}% of it:
                </p>
                <div className="mt-1 grid gap-1">
                  {bad.causes.map((cause) => {
                    const key = repeating.get(`${cause.part}|${cause.setup}`)
                    return (
                      <div
                        key={`${cause.machine}|${cause.part}|${cause.setup}|${cause.defect}`}
                        className="grid grid-cols-[70px_1fr_1fr] items-start gap-3 border-t border-border/60 pt-1 max-sm:grid-cols-[60px_1fr]"
                      >
                        <b className="text-[var(--color-danger-text)]">
                          {cause.pieces} pcs
                        </b>
                        <span>
                          <b>{cause.machine}</b> ·{" "}
                          {partOp(cause.part, cause.setup)}
                          {key ? (
                            <button
                              type="button"
                              className={cn(
                                tag,
                                "ml-2 bg-[var(--color-accent)] text-[var(--color-on-accent)]"
                              )}
                              title="See this setup in the list below"
                              onClick={() => jump(key)}
                            >
                              Repeating setup ↓
                            </button>
                          ) : null}
                        </span>
                        <span className="max-sm:col-start-2">
                          {cause.defect}
                          <small className="block text-muted-foreground">
                            {cause.causes.join(", ")}
                          </small>
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          ) : (
            <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
              No bad shifts.
            </p>
          )}
        </div>

        <details ref={setupsBox} className="group/setups">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-lg font-semibold [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 -rotate-90 transition-transform group-open/setups:rotate-0" />
            Top {view.setups.length} completed setups rejecting again and again
          </summary>
          <div className="mt-2 grid gap-4">
            <p className="text-sm text-muted-foreground">
              Only setups <b>completed</b> in {range} (good pieces reached the
              order quantity). Setups still running are not flagged. A setup is
              flagged when it had rejections on <b>2 of every 3 days</b> it ran,
              counting its whole run, even days before {day(period.from)}. A
              setup that ran only <b>1 day</b> is flagged only if its order is
              over {rule.oneDayMinOrder} pcs <b>and</b> more than{" "}
              {rule.oneDayMaxPct}% of the pieces made were rejected. Orders of{" "}
              {rule.oneDayMinOrder} pcs or less are not flagged.{" "}
              {view.meetingRule} of {view.completedWithRejections} completed
              setups with rejections meet this; the {view.setups.length} with
              the most pieces rejected are shown. Each small box is one shift;
              red = rejections. Tap a setup to see every rejection.
            </p>
            {view.setups.length ? (
              <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                <div className="min-w-[860px] text-sm">
                  <div className="grid grid-cols-[1.4fr_0.8fr_1.4fr_0.8fr_0.9fr_1.1fr] gap-3 border-b border-border px-4 py-2 text-xs font-semibold text-muted-foreground">
                    <span>Setup · job card · machines</span>
                    <span>Rejected</span>
                    <span>Which shifts (start → complete)</span>
                    <span>Days with rejects</span>
                    <span>Completed</span>
                    <span>Main defect</span>
                  </div>
                  {view.setups.map((setup) => (
                    <div
                      key={setup.key}
                      id={rowId(setup.key)}
                      className="scroll-mt-24 border-b border-border last:border-0"
                    >
                      <button
                        type="button"
                        className="grid w-full grid-cols-[1.4fr_0.8fr_1.4fr_0.8fr_0.9fr_1.1fr] items-start gap-3 px-4 py-3 text-left hover:bg-muted/40"
                        aria-expanded={open.has(setup.key)}
                        onClick={() => toggle(setup.key)}
                      >
                        <span>
                          <b>{partOp(setup.part, setup.setup)}</b>{" "}
                          <em className={cn(redTag, "not-italic")}>
                            Repeating
                          </em>
                          <small className="block text-muted-foreground">
                            {setup.jobCard} · {setup.machines.join(", ")}
                          </small>
                        </span>
                        <span>
                          <b>{setup.rejected} pcs</b>
                          <small className="block text-muted-foreground">
                            {pct(setup.rejected, setup.made)} of{" "}
                            {number(setup.made)}
                          </small>
                        </span>
                        <ShiftStrip setup={setup} shifts={shiftNames} />
                        <span className="font-semibold text-[var(--color-danger-text)]">
                          {setup.runDays > 1 ? (
                            `${setup.rejectDays} of ${setup.runDays} days`
                          ) : (
                            <>
                              Ran 1 day
                              <small className="block font-normal text-muted-foreground">
                                {pct(setup.rejected, setup.made)} rejected
                                (limit {rule.oneDayMaxPct}%)
                              </small>
                            </>
                          )}
                        </span>
                        <span>
                          {day(istDate(setup.completedAt))}{" "}
                          {istTime(setup.completedAt)}
                          <small className="block text-muted-foreground">
                            started {day(setup.started)}
                          </small>
                        </span>
                        <span className="flex items-start justify-between gap-2">
                          <span>
                            {setup.defect}
                            <small className="block text-muted-foreground">
                              {setup.cause}
                            </small>
                          </span>
                          <ChevronDown
                            className={cn(
                              "size-4 shrink-0 transition-transform",
                              open.has(setup.key) && "rotate-180"
                            )}
                          />
                        </span>
                      </button>
                      {open.has(setup.key) ? (
                        <div className="grid gap-1 bg-muted/30 px-4 py-2">
                          {[...setup.rejections]
                            .sort((a, b) =>
                              (a.date + a.shift).localeCompare(b.date + b.shift)
                            )
                            .map((row, index) => (
                              <div
                                key={index}
                                className="grid grid-cols-[110px_80px_1fr_1fr_70px] gap-3"
                              >
                                <span>
                                  {day(row.date)} · {row.shift}
                                </span>
                                <span>{row.machine}</span>
                                <span>{row.defect}</span>
                                <span className="text-muted-foreground">
                                  {row.cause}
                                </span>
                                <b className="text-right">{row.pieces} pcs</b>
                              </div>
                            ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
                No completed setup had rejections on most of its days.
              </p>
            )}
          </div>
        </details>

        <QualityInspectorTable rows={view.inspectors ?? []} />

        <details className="group/notes grid gap-1 rounded-2xl border border-border bg-card px-4 py-3 text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 -rotate-90 transition-transform group-open/notes:rotate-0" />
            Keep in mind
          </summary>
          <p>
            • Shift = when the parts were made, not when the rejection was
            entered.
          </p>
          {view.doubleEntries.length ? (
            <p>
              • <b>Possible double entries</b> (same machine, part, defect,
              pieces in the same shift):{" "}
              {view.doubleEntries
                .map(
                  (row) =>
                    `${row.machine} ${partOp(row.part, row.setup)} "${row.defect} ${row.pieces} pcs" ×${row.times} on ${day(row.date)} (${row.shift})`
                )
                .join("; ")}
              . Please check with QC.
            </p>
          ) : null}
          {topReason && /operator error/i.test(topReason.cause) ? (
            <p>
              • <b>Reason given</b> is mostly &quot;{topReason.cause}&quot;
              (vague). QC should pick a more exact reason.
            </p>
          ) : null}
        </details>
      </div>
    </details>
  )
}
