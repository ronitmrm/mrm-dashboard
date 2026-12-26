"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { ChevronDown } from "lucide-react"

import type { FinishedShortRepeat, FinishedShortRow } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { MetricCard, SectionCard } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"

const number = (value: number) => Math.round(value).toLocaleString("en-IN")
const day = (value: string) =>
  new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  })

/** Where the missing pieces went: rejections per setup, pieces not recorded anywhere, short RM. */
function whereItWent(row: FinishedShortRow) {
  const short = row.ordered - row.good
  const notes: string[] = []
  if (row.rejected > 0) {
    const bySetup = Object.entries(row.rejectedBySetup ?? {})
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([setup, pieces]) => `S${setup} ${number(Number(pieces))}`)
      .join(" · ")
    notes.push(`Rejected ${number(row.rejected)} (${bySetup})`)
  }
  const missing = short - row.rejected
  if (missing > 0) notes.push(`Not recorded ${number(missing)}`)
  if (row.rmShortReason) notes.push(`Short RM accepted: ${row.rmShortReason}`)
  else if (row.requiredRmKg && row.receivedRmKg < row.requiredRmKg * 0.95)
    notes.push(
      `RM short: got ${number(row.receivedRmKg)} of ${number(row.requiredRmKg)} kg`
    )
  return notes
}

/**
 * The FG short list. With `onSaved` the planner can write a reason per Job Card
 * (Planning Control → FG Short); without it the reasons are only shown.
 */
export function FinishedShortTable({
  rows,
  repeats = [],
  onSaved,
}: {
  rows: FinishedShortRow[]
  repeats?: FinishedShortRepeat[]
  onSaved?: (row: FinishedShortRow, reason: string) => void
}) {
  const timesShort = new Map(
    repeats.map((item) => [`${item.unit}|${item.partCode}`, item.jobCards.length])
  )
  const [saving, setSaving] = useState("")
  const [error, setError] = useState("")

  async function save(event: FormEvent<HTMLFormElement>, row: FinishedShortRow) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim()
    if (!reason || saving) return
    setSaving(row.jobCard)
    setError("")
    try {
      const response = await fetch("/api/finished-short-reason", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productionFloorCode: row.unit,
          jobCardNumber: row.jobCard,
          reason,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        error?: string
        message?: string
      }
      if (!response.ok)
        throw new Error(body.error ?? body.message ?? "Unable to save. Try again.")
      onSaved?.(row, reason)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save.")
    } finally {
      setSaving("")
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-danger-text)]">
          {error}
        </p>
      ) : null}
      <div className="max-h-[70vh] overflow-auto">
        <OperationalTable excelFilters={false}>
          <TableHeader>
            <TableRow>
              <TableHead>Job Card</TableHead>
              <TableHead>Pieces</TableHead>
              <TableHead>Where the pieces went</TableHead>
              <TableHead className="min-w-56">Reason</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...rows]
              .sort((a, b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason)))
              .map((row) => {
                const short = row.ordered - row.good
                return (
                  <TableRow
                    key={row.workOrderId}
                    className={cn(
                      !row.reason &&
                        !onSaved &&
                        "bg-[var(--color-danger-bg)] shadow-[inset_3px_0_0_var(--color-danger)]"
                    )}
                  >
                    <TableCell className="align-top">
                      <Link
                        className="font-semibold text-primary underline underline-offset-4"
                        href={`/dashboard/job-cards/${encodeURIComponent(row.jobCard)}?floor=${row.unit}`}
                      >
                        {row.jobCard}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {row.partCode} · Setup {row.finalSetup}
                      </div>
                      {timesShort.has(`${row.unit}|${row.partCode}`) ? (
                        <div className="text-xs font-semibold whitespace-nowrap text-[var(--color-danger-text)]">
                          Item short {timesShort.get(`${row.unit}|${row.partCode}`)} times in 12 months
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="align-top whitespace-nowrap tabular-nums">
                      <div className="font-semibold text-[var(--color-danger-text)]">
                        Short {number(short)} · {((short / row.ordered) * 100).toFixed(1)}%
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Ordered {number(row.ordered)} · Good {number(row.good)}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-60 align-top text-xs whitespace-normal">
                      {whereItWent(row).map((note) => (
                        <div key={note}>{note}</div>
                      ))}
                    </TableCell>
                    <TableCell className="align-top">
                      {row.reason ? (
                        <div className="text-sm">
                          {row.reason}
                          <div className="text-xs text-muted-foreground">
                            {row.reasonBy ?? "Planner"}
                            {row.reasonAt ? ` · ${day(row.reasonAt)}` : ""}
                          </div>
                        </div>
                      ) : onSaved ? (
                        <form
                          className="flex gap-2"
                          onSubmit={(event) => void save(event, row)}
                        >
                          <Input
                            name="reason"
                            aria-label={`Reason for ${row.jobCard}`}
                            placeholder="Why is it short?"
                            className="h-8"
                            required
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={saving === row.jobCard}
                          >
                            {saving === row.jobCard ? "Saving…" : "Save"}
                          </Button>
                        </form>
                      ) : (
                        <span className="text-sm text-[var(--color-danger-text)]">
                          Waiting for the planner
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-muted-foreground">
                  No Job Card finished short.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </OperationalTable>
      </div>
    </div>
  )
}

/** Items (part codes) that finished short 2 or more times in the last 12 months. */
function RepeatShortItems({ repeats }: { repeats: FinishedShortRepeat[] }) {
  return (
    <SectionCard className="min-w-0 rounded-[20px] border-[var(--color-danger)] shadow-none">
      <details className="group px-6 max-sm:px-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <div>
            <h2 className="text-xl font-semibold">Items short again and again</h2>
            <p className="text-sm text-muted-foreground">
              {repeats.length} item{repeats.length === 1 ? "" : "s"} finished short 2 or
              more times in the last 12 months. Tap to see the Job Cards.
            </p>
          </div>
          <ChevronDown
            aria-hidden="true"
            className="size-5 shrink-0 text-primary transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="mt-4 max-h-[70vh] overflow-auto">
          <OperationalTable excelFilters={false}>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Times short</TableHead>
                <TableHead>Job Cards</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {repeats.map((item) => (
                <TableRow key={`${item.unit}|${item.partCode}`}>
                  <TableCell className="align-top font-semibold">{item.partCode}</TableCell>
                  <TableCell className="align-top whitespace-nowrap">
                    <div className="font-semibold text-[var(--color-danger-text)]">
                      {item.jobCards.length} times
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {number(item.shortPieces)} pcs short in all
                    </div>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <div className="grid gap-2">
                      {item.jobCards.map((row) => {
                        const short = row.ordered - row.good
                        return (
                          <div key={row.workOrderId} className="text-xs">
                            <Link
                              className="font-semibold text-primary underline underline-offset-4"
                              href={`/dashboard/job-cards/${encodeURIComponent(row.jobCard)}?floor=${row.unit}`}
                            >
                              {row.jobCard}
                            </Link>{" "}
                            · Short {number(short)} of {number(row.ordered)} ·{" "}
                            {((short / row.ordered) * 100).toFixed(1)}% · {day(row.completedAt)}
                            <div className="text-muted-foreground">
                              {row.reason ? `Reason: ${row.reason}` : "No reason yet"}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        </div>
      </details>
    </SectionCard>
  )
}

export function FinishedShortTiles({
  rows,
  repeats = [],
  className,
}: {
  rows: FinishedShortRow[]
  repeats?: FinishedShortRepeat[]
  className?: string
}) {
  const pending = rows.filter((row) => !row.reason).length
  const shortPieces = rows.reduce((sum, row) => sum + row.ordered - row.good, 0)
  const unit = rows[0]?.unit
  const fgShortHref = `/?tab=planningControlTab${unit ? `&floor=${unit}` : ""}&review=fg-short`

  const tile = (
    label: string,
    value: string,
    unitLabel: string,
    foot: string,
    flagged = pending > 0
  ) => (
    <MetricCard
      className={cn(
        "min-h-36 w-full rounded-2xl [&_div.uppercase]:tracking-normal [&_div.uppercase]:normal-case [&_span.tabular-nums]:text-3xl",
        flagged && "border-[var(--color-danger)]",
        className
      )}
      description={foot}
      label={label}
      tone="neutral"
      unit={unitLabel}
      value={value}
    />
  )

  return (
    <>
      <section
        aria-label="Finished short"
        className="grid grid-cols-2 gap-4 md:grid-cols-3"
      >
        {tile(
          "Finished short",
          number(rows.length),
          "job cards",
          pending > 0
            ? `${pending} still need a reason from the planner.`
            : "Last setup marked Item Complete below the order quantity. All have a reason."
        )}
        {tile(
          "Pieces short",
          number(shortPieces),
          "pcs",
          "Order quantity minus good pieces of the last setup, for these Job Cards."
        )}
        {tile(
          "Items short again",
          number(repeats.length),
          "items",
          "Same item finished short 2 or more times in the last 12 months.",
          repeats.length > 0
        )}
      </section>
      <SectionCard className="min-w-0 rounded-[20px] shadow-none">
        <details className="group px-6 max-sm:px-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
            <div>
              <h2 className="text-xl font-semibold">Short pcs</h2>
              <p className="text-sm text-muted-foreground">
                Job Cards whose last setup was marked Item Complete with fewer good
                pieces than ordered (more than 10 pcs short). Tap to see the list.
                {pending > 0 ? ` ${pending} red rows still need a reason.` : ""}
              </p>
            </div>
            <ChevronDown
              aria-hidden="true"
              className="size-5 shrink-0 text-primary transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-4 grid gap-3">
            {pending > 0 ? (
              <p className="text-sm">
                The planner writes the reasons in{" "}
                <Link className="font-medium text-primary underline" href={fgShortHref}>
                  Planning Control → FG Short
                </Link>
                .
              </p>
            ) : null}
            <FinishedShortTable rows={rows} repeats={repeats} />
          </div>
        </details>
      </SectionCard>
      {repeats.length ? <RepeatShortItems repeats={repeats} /> : null}
    </>
  )
}
