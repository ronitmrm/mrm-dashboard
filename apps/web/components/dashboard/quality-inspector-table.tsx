"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import type { QualityInspectorRow } from "@workspace/db/quality-inspector-flags"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { cn } from "@workspace/ui/lib/utils"

const minutes = (value: number | null) =>
  value === null
    ? "–"
    : value >= 60
      ? `${Math.floor(value / 60)} h ${value % 60} min`
      : `${value} min`
const when = (at: string | null) =>
  at
    ? new Date(at).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "–"
const columns =
  "grid grid-cols-[1.6fr_0.8fr_0.9fr_0.9fr_1.1fr_1fr_0.9fr] items-center gap-3"

/** "All QC inspectors" for the half-month; tap Late approvals to see each one and its reason. */
export function QualityInspectorTable({
  rows,
}: {
  rows: QualityInspectorRow[]
}) {
  const [shown, setShown] = useState<QualityInspectorRow | null>(null)
  return (
    <details open className="group/qc">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-lg font-semibold text-primary [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 -rotate-90 transition-transform group-open/qc:rotate-0" />
        All QC inspectors
      </summary>
      {rows.length ? (
        <div className="mt-2 overflow-x-auto rounded-2xl border border-border bg-card">
          <div className="min-w-[860px] text-sm">
            <div
              className={cn(
                columns,
                "border-b border-border px-4 py-2 text-xs font-semibold text-muted-foreground"
              )}
            >
              <span>QC inspector</span>
              <span className="text-center">Approvals</span>
              <span className="text-center">Usual wait</span>
              <span className="text-center">Late approvals</span>
              <span className="text-center">Hourly checks done</span>
              <span className="text-center">Out of limit passed</span>
              <span className="text-center">Longest wait</span>
            </div>
            {rows.map((row) => (
              <div
                key={row.name}
                className={cn(
                  columns,
                  "border-b border-border px-4 py-2.5 text-center last:border-0"
                )}
              >
                <span className="text-left font-medium">{row.name}</span>
                <span>{row.approvals}</span>
                <span>{minutes(row.usualWait)}</span>
                <span>
                  {row.late.length ? (
                    <button
                      type="button"
                      className="rounded-full bg-[var(--color-danger-bg)] px-3 py-0.5 font-semibold text-[var(--color-danger-text)] underline-offset-2 hover:underline"
                      title="See the late approvals and their reasons"
                      onClick={() => setShown(row)}
                    >
                      {row.late.length}
                    </button>
                  ) : (
                    0
                  )}
                </span>
                <span>
                  {row.hourlyChecks} in {row.shifts}{" "}
                  {row.shifts === 1 ? "shift" : "shifts"}
                </span>
                <span
                  className={cn(
                    row.outOfLimitPassed.length &&
                      "font-semibold text-[var(--color-danger-text)]"
                  )}
                >
                  {row.outOfLimitPassed.length}
                </span>
                <span>{minutes(row.longestWait)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="mt-2 rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          No approvals or hourly checks in this half-month.
        </p>
      )}
      <Dialog
        open={Boolean(shown)}
        onOpenChange={(open) => {
          if (!open) setShown(null)
        }}
      >
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          {shown ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  Late approvals · {shown.name} · {shown.late.length}
                </DialogTitle>
                <DialogDescription>
                  Machine waited longer than allowed after Setting Done (the
                  item&apos;s quality approval time from Cycle Time, or 45 min
                  if not set, + 10%, plus 15 min for each other machine
                  approved meanwhile). Longest first.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                {shown.late.map((approval) => {
                  const wait = Math.round(approval.waitMinutes ?? 0)
                  return (
                    <div
                      key={`${approval.machine}|${approval.at}`}
                      className="grid gap-1 rounded-xl border border-border px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span>
                          <b>{approval.machine}</b> · {approval.part} op{" "}
                          {approval.setup}
                          {approval.job ? (
                            <span className="text-muted-foreground">
                              {" "}
                              · {approval.job}
                            </span>
                          ) : null}
                        </span>
                        <b className="text-[var(--color-danger-text)]">
                          Waited {minutes(wait)}
                        </b>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Setting done {when(approval.requestedAt)} · approved{" "}
                        {when(approval.at)} · allowed{" "}
                        {minutes(approval.allowedMinutes)}
                        {approval.allowedMinutes !== null
                          ? ` · ${minutes(wait - approval.allowedMinutes)} over`
                          : ""}
                      </div>
                      <div
                        className={cn(
                          !approval.remark &&
                            "font-medium text-[var(--color-warning-text)]"
                        )}
                      >
                        Reason: {approval.remark ?? "No reason recorded"}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </details>
  )
}
