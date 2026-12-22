"use client"

import { useState } from "react"
import type {
  OperatorFlagPeriod,
  OperatorFlagReason,
  OperatorFlagSnapshot,
} from "@workspace/db/operator-efficiency-flags"
import { Button } from "@workspace/ui/components/button"
import { Textarea } from "@workspace/ui/components/textarea"
import { cn } from "@workspace/ui/lib/utils"

const day = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })

export function operatorFlagTitle(period: OperatorFlagPeriod) {
  return `Low-efficiency operators · ${day(period.from)} – ${day(period.to)}`
}

export function operatorFlagSubtitle(period: OperatorFlagPeriod) {
  return `Updated on ${day(period.refreshedOn)} · next update on ${day(period.nextRefresh)} · stays the same in between`
}

export function OperatorFlagReview({
  period,
  snapshot,
  reasons: initialReasons,
}: {
  period: OperatorFlagPeriod
  snapshot: OperatorFlagSnapshot
  reasons: OperatorFlagReason[]
}) {
  const [reasons, setReasons] = useState(initialReasons)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const reasonOf = new Map(reasons.map((row) => [row.operatorCode, row]))
  const missing = snapshot.flags.filter(({ code }) => !reasonOf.has(code))

  async function save(code: string) {
    const reason = (drafts[code] ?? reasonOf.get(code)?.reason ?? "").trim()
    if (!reason) {
      setErrors((current) => ({ ...current, [code]: "Type a reason first." }))
      return
    }
    setSaving(code)
    setErrors((current) => ({ ...current, [code]: "" }))
    try {
      const response = await fetch("/api/operator-efficiency-flags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          periodFrom: period.from,
          operatorCode: code,
          reason,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        reasons?: OperatorFlagReason[]
        error?: string
      }
      if (!response.ok || !body.reasons)
        throw new Error(body.error ?? "Unable to save the reason. Try again.")
      setReasons(body.reasons)
      setDrafts((current) => {
        const next = { ...current }
        delete next[code]
        return next
      })
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [code]:
          error instanceof Error ? error.message : "Unable to save the reason.",
      }))
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        Floor average {snapshot.floor.efficiency ?? "—"}% ·{" "}
        {snapshot.floor.operators} operators checked · {snapshot.flags.length}{" "}
        flagged ·{" "}
        <span
          className={cn(
            missing.length && "font-semibold text-[var(--color-danger)]"
          )}
        >
          {missing.length} still need a reason
        </span>
      </p>
      {snapshot.flags.length ? (
        <ul className="grid max-h-[720px] gap-2 overflow-y-auto pr-1">
          {snapshot.flags.map((flag) => {
            const saved = reasonOf.get(flag.code)
            const draft = drafts[flag.code] ?? saved?.reason ?? ""
            const changed = draft.trim() !== (saved?.reason ?? "")
            return (
              <li
                key={flag.code}
                className={cn(
                  "grid gap-2 rounded-xl border px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]",
                  saved ? "border-border" : "border-[var(--color-danger)]/50"
                )}
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {flag.name}{" "}
                    <span className="font-normal text-muted-foreground">
                      #{flag.code}
                    </span>
                    <span className="ml-2 text-[var(--color-danger)]">
                      {flag.efficiency}%
                    </span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    Shift {flag.shifts} · {flag.machines} · {flag.shiftCount}{" "}
                    shifts · {flag.runHours} h run ·{" "}
                    {flag.pieces.toLocaleString("en-IN")} pcs
                  </p>
                  <ul className="mt-1 list-disc pl-4 text-xs">
                    {flag.why.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
                <div className="grid content-start gap-1.5">
                  <Textarea
                    rows={2}
                    maxLength={1000}
                    placeholder="Reason for low efficiency"
                    value={draft}
                    onChange={(event) =>
                      setDrafts((current) => ({
                        ...current,
                        [flag.code]: event.target.value,
                      }))
                    }
                  />
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Button
                      size="sm"
                      disabled={
                        saving === flag.code || !changed || !draft.trim()
                      }
                      onClick={() => save(flag.code)}
                    >
                      {saving === flag.code
                        ? "Saving…"
                        : saved
                          ? "Update reason"
                          : "Save reason"}
                    </Button>
                    {saved ? (
                      <span className="text-muted-foreground">
                        Saved by {saved.recordedBy ?? "—"} on{" "}
                        {day(saved.recordedAt)}
                      </span>
                    ) : (
                      <span className="text-[var(--color-danger)]">
                        Reason not given
                      </span>
                    )}
                    {errors[flag.code] ? (
                      <span className="text-[var(--color-danger)]">
                        {errors[flag.code]}
                      </span>
                    ) : null}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          No operator was flagged in this half-month.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Flagged when: below 70% efficiency, or under 85% of what others make on
        the same job, or rejects at 1.5% or more. Operators with fewer than 3
        shifts or 8 run hours are not checked ({snapshot.floor.skipped} this
        time).
      </p>
    </div>
  )
}
