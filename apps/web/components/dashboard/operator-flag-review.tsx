"use client"

import { useState, type FormEvent, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import type {
  LateMaterialMovement,
  LateMaterialMovementSummary,
} from "@workspace/db/material-movement-waits"
import type { OperatorJobLine } from "@workspace/db/operator-efficiency-flags"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { Textarea } from "@workspace/ui/components/textarea"
import { cn } from "@workspace/ui/lib/utils"

import { flagDay as day } from "@/lib/operator-flag-labels"
import type {
  OperatorFlagCard,
  OperatorFlagStage,
  OperatorFlagsView,
} from "@/lib/operator-efficiency-flags"

// Same steps as the CNC flags page.
const stages: Record<OperatorFlagStage, { name: string; note: string }> = {
  train: { name: "Give training", note: "Not trained yet" },
  trained: { name: "Training done", note: "Checking next 3 shifts" },
  warn: { name: "Give warning", note: "Still low after training" },
  warned: { name: "Warning given", note: "Next: plant head decides" },
}
const stageBorder: Record<OperatorFlagStage, string> = {
  train: "border-l-[var(--color-danger)]",
  trained: "border-l-[var(--color-accent)]",
  warn: "border-l-[var(--color-warning)]",
  warned: "border-l-[var(--color-inactive)]",
}
const trainingTopics = [
  "Machine operation",
  "Setup & changeover",
  "Speed / cycle time",
  "Quality & gauging",
  "Safety",
  "Other",
]
const warningButton =
  "bg-[var(--color-warning)] text-[var(--color-on-warning)] hover:bg-[var(--color-warning)]/85"
const firstName = (name: string) => name.split(" ")[0]
const number = (value: number) =>
  value.toLocaleString("en-IN", { maximumFractionDigits: 1 })
const todayValue = () => {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10)
}

export function OperatorFlagReview({
  view: initialView,
}: {
  view: OperatorFlagsView
}) {
  const [view, setView] = useState(initialView)
  const [tab, setTab] = useState<OperatorFlagStage>("train")
  const [form, setForm] = useState<{
    kind: "training" | "warning"
    card: OperatorFlagCard
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const counts = Object.fromEntries(
    Object.keys(stages).map((key) => [
      key,
      view.cards.filter(({ stage }) => stage === key).length,
    ])
  ) as Record<OperatorFlagStage, number>
  const list = view.cards.filter(({ stage }) => stage === tab)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form) return
    const values = Object.fromEntries(new FormData(event.currentTarget))
    setSaving(true)
    setError("")
    try {
      const url = `/api/operator-efficiency-flags?unit=${view.unit}`
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          kind: form.kind,
          periodFrom: view.period.from,
          operatorCode: form.card.code,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        view?: OperatorFlagsView
        error?: string
      }
      if (!response.ok || !body.view)
        throw new Error(body.error ?? "Unable to save. Try again.")
      setView(body.view)
      setTab(form.kind === "training" ? "trained" : "warned")
      setForm(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm">
        Based on {day(view.period.from)} – {day(view.period.to)}. Step 1: give
        training. If still low after 3 shifts, step 2: give a warning.
      </p>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {(Object.keys(stages) as OperatorFlagStage[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "rounded-2xl border-[1.5px] bg-card px-3.5 py-3 text-left hover:border-[var(--color-accent)]",
              tab === key
                ? "border-2 border-primary bg-[var(--color-brand-tint)]"
                : "border-border"
            )}
          >
            <div className="text-3xl leading-none font-extrabold">
              {counts[key]}
            </div>
            <div className="mt-1.5 text-sm font-bold">{stages[key].name}</div>
            <div className="text-xs text-muted-foreground">
              {stages[key].note}
            </div>
          </button>
        ))}
      </div>
      <div className="grid max-h-[760px] gap-2.5 overflow-y-auto pr-1">
        {list.length ? (
          list.map((card) => (
            <OperatorCard
              key={card.code}
              card={card}
              onAct={(kind) => {
                setError("")
                setForm({ kind, card })
              }}
            />
          ))
        ) : (
          <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
            No one here right now.
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Floor average {view.floor.efficiency ?? "—"}% · {view.floor.operators}{" "}
        operators checked · {view.cards.length} flagged. Flagged when below 70%
        efficiency, under 85% of what others make on the same job, or rejects at
        1.5% or more. Operators with fewer than 3 shifts or 8 run hours are not
        checked ({view.floor.skipped} this time).
      </p>
      <Dialog
        open={Boolean(form)}
        onOpenChange={(open) => {
          if (!open) setForm(null)
        }}
      >
        <DialogContent className="max-w-lg">
          {form ? (
            <form className="grid gap-3" onSubmit={submit}>
              <DialogHeader>
                <DialogTitle>
                  {form.kind === "training" ? "Training form" : "Warning form"}
                </DialogTitle>
                <DialogDescription>
                  {form.card.name} · #{form.card.code}
                </DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <Label className="grid gap-1.5">
                  Date
                  <Input
                    type="date"
                    name="date"
                    required
                    defaultValue={todayValue()}
                    max={todayValue()}
                  />
                </Label>
                <Label className="grid gap-1.5">
                  {form.kind === "training" ? "Trainer" : "Given by"}
                  <Input
                    name="givenBy"
                    required
                    maxLength={200}
                    placeholder={
                      form.kind === "training"
                        ? "Who gave it"
                        : "Supervisor name"
                    }
                  />
                </Label>
              </div>
              {form.kind === "training" ? (
                <>
                  <Label className="grid gap-1.5">
                    Training on
                    <NativeSelect name="topic" required>
                      {trainingTopics.map((topic) => (
                        <NativeSelectOption key={topic}>
                          {topic}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Label>
                  <Label className="grid gap-1.5">
                    Machine / part (optional)
                    <Input
                      name="place"
                      maxLength={200}
                      placeholder="e.g. CNC-41, M1789"
                    />
                  </Label>
                  <Label className="grid gap-1.5">
                    Notes (optional)
                    <Textarea name="notes" rows={2} maxLength={1000} />
                  </Label>
                </>
              ) : (
                <>
                  <Label className="grid gap-1.5">
                    Type
                    <NativeSelect name="topic" required>
                      <NativeSelectOption>Verbal</NativeSelectOption>
                      <NativeSelectOption>Written</NativeSelectOption>
                    </NativeSelect>
                  </Label>
                  <Label className="grid gap-1.5">
                    Reason
                    <Textarea
                      name="notes"
                      rows={3}
                      maxLength={1000}
                      defaultValue={`Still ${form.card.check?.efficiency ?? form.card.efficiency}% after training on ${form.card.training ? day(form.card.training.actionDate) : "—"}. ${form.card.why.join(". ")}.`}
                    />
                  </Label>
                </>
              )}
              {error ? (
                <p className="text-sm text-[var(--color-danger)]">{error}</p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setForm(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={saving}
                  className={cn(form.kind === "warning" && warningButton)}
                >
                  {saving
                    ? "Saving…"
                    : form.kind === "training"
                      ? "Mark training done"
                      : "Mark warning given"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OperatorCard({
  card,
  onAct,
}: {
  card: OperatorFlagCard
  onAct: (kind: "training" | "warning") => void
}) {
  const { training, warning, check } = card
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 rounded-2xl border border-l-[6px] border-border bg-card px-4 py-3.5",
        stageBorder[card.stage]
      )}
    >
      <div className="min-w-0">
        <p>
          <b>{card.name}</b>{" "}
          <span className="text-sm text-muted-foreground">
            #{card.code} · Shift {card.shifts}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">{card.why.join(" · ")}</p>
      </div>
      <div className="text-right text-2xl font-extrabold text-[var(--color-danger)]">
        {card.efficiency}%
        <small className="block text-xs font-normal text-muted-foreground">
          efficiency
        </small>
      </div>
      <div className="col-span-2 flex flex-wrap items-center gap-2.5">
        {card.stage === "train" ? (
          <>
            <Prompt tone="p1">
              <b>Stage 1:</b> Give {firstName(card.name)} training.
            </Prompt>
            <Button onClick={() => onAct("training")}>Give training</Button>
          </>
        ) : card.stage === "trained" && training ? (
          <Prompt tone="p2">
            ✓ Trained on {day(training.actionDate)} by {training.givenBy} (
            {training.topic}).{" "}
            {check?.done
              ? `Improved: ${check.efficiency}% in the 3 shifts after training.`
              : `Checking the next 3 shifts (${check?.shifts ?? 0} of 3 done${check?.shifts ? `, ${check.efficiency}% so far` : ""}).`}
          </Prompt>
        ) : card.stage === "warn" && training ? (
          <>
            <Prompt tone="p3">
              <b>Stage 2:</b>{" "}
              {card.flaggedAgain
                ? `Flagged again after training on ${day(training.actionDate)}.`
                : `Still low after training on ${day(training.actionDate)}${check?.efficiency != null ? ` (${check.efficiency}% in the next 3 shifts)` : ""}.`}{" "}
              Give a warning.
            </Prompt>
            <Button className={warningButton} onClick={() => onAct("warning")}>
              Give warning
            </Button>
          </>
        ) : (
          <Prompt tone="p4">
            {training ? `Trained ${day(training.actionDate)} · ` : ""}
            {warning?.topic} warning on{" "}
            {warning ? day(warning.actionDate) : "—"} by {warning?.givenBy}. If
            still low, plant head decides.
          </Prompt>
        )}
      </div>
      {card.jobs?.length ? <OthersOnSameJobs card={card} /> : null}
    </div>
  )
}

function Prompt({
  tone,
  children,
}: {
  tone: "p1" | "p2" | "p3" | "p4"
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "min-w-[200px] flex-1 rounded-[10px] px-3 py-2 text-sm",
        {
          p1: "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]",
          p2: "bg-[var(--color-accent-tint)] text-[var(--color-on-accent)]",
          p3: "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]",
          p4: "bg-[var(--color-surface-sunken)] text-muted-foreground",
        }[tone]
      )}
    >
      {children}
    </div>
  )
}

function OthersOnSameJobs({ card }: { card: OperatorFlagCard }) {
  const jobs = card.jobs ?? []
  return (
    <details className="group col-span-2 border-t border-border pt-2">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">
        See how others did on the same jobs · {jobs.length} part
        {jobs.length > 1 ? "s" : ""}
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-2 hidden grid-cols-[minmax(150px,1.2fr)_minmax(120px,2fr)_70px] gap-2.5 text-[11px] tracking-wide text-muted-foreground uppercase md:grid">
        <span>Operator</span>
        <span>Pieces per hour</span>
        <span>Efficiency</span>
      </div>
      {jobs.map((job) => {
        const max =
          Math.max(job.own.rate, ...job.others.map(({ rate }) => rate)) || 1
        return (
          <div key={job.job} className="mt-2.5">
            <p className="text-sm">
              <b>{job.job}</b>{" "}
              <span className="text-muted-foreground">
                {job.machines} · others&apos; usual rate{" "}
                {Math.round(job.othersRate)} pcs/h · {firstName(card.name)}{" "}
                makes{" "}
                <b
                  className={cn(
                    job.vsOthers < 85 && "text-[var(--color-danger)]"
                  )}
                >
                  {Math.round(job.vsOthers)}%
                </b>{" "}
                of what others make
              </span>
            </p>
            <JobRow line={job.own} max={max} own />
            {job.others.map((line) => (
              <JobRow key={line.code} line={line} max={max} />
            ))}
          </div>
        )
      })}
    </details>
  )
}

function JobRow({
  line,
  max,
  own,
}: {
  line: OperatorJobLine
  max: number
  own?: boolean
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[1fr_60px] items-center gap-x-2.5 border-b border-border py-1 text-sm md:grid-cols-[minmax(150px,1.2fr)_minmax(120px,2fr)_70px]",
        own && "bg-[var(--color-danger-bg)]"
      )}
    >
      <span>
        {own ? <b>{line.name}</b> : line.name}
        <small className="block text-[11px] text-muted-foreground">
          {line.shifts} shift{line.shifts > 1 ? "s" : ""} · {number(line.hours)}{" "}
          h · {number(line.pieces)} pcs
          {own ? "" : ` · ${line.machines}`}
        </small>
      </span>
      <span className="col-span-2 row-start-2 flex items-center gap-2 md:col-span-1 md:row-start-auto">
        <i
          className={cn(
            "block h-2.5 rounded-[3px]",
            own ? "bg-[var(--color-danger)]" : "bg-[var(--color-success)]"
          )}
          style={{ width: `max(2%, calc(${(line.rate / max) * 100}% - 70px))` }}
        />
        <b className="text-xs whitespace-nowrap">
          {Math.round(line.rate)} pcs/h
        </b>
      </span>
      <span
        className={cn(
          line.efficiency < 70 && "font-semibold text-[var(--color-danger)]"
        )}
      >
        {line.efficiency}%
      </span>
    </div>
  )
}

const rmLimit = 30
const waited = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")} min` : ""}`
const dayTime = (value: string) =>
  new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  })

/** RM put at the machine later than 30 working minutes, grouped by who marked it. */
function LateRmByMarker({ summary }: { summary: LateMaterialMovementSummary }) {
  const people = [
    ...summary.late
      .reduce((groups, move) => {
        const by = move.markedBy ?? "Not recorded"
        groups.set(by, [...(groups.get(by) ?? []), move])
        return groups
      }, new Map<string, LateMaterialMovement[]>())
      .entries(),
  ]
    .map(([by, moves]) => ({
      by,
      moves,
      total: moves.reduce((sum, { minutes }) => sum + minutes, 0),
      longest: Math.max(...moves.map(({ minutes }) => minutes)),
      reasons: moves.filter(({ reason }) => reason).length,
    }))
    .sort((a, b) => b.moves.length - a.moves.length || b.total - a.total)
  const most = people[0]?.moves.length ?? 1
  const stats = [
    { value: summary.moves, label: "RM moves" },
    { value: summary.onTime, label: `within ${rmLimit} min`, tone: "success" },
    { value: summary.late.length, label: "late", tone: "danger" },
    {
      value: summary.usualMinutes === null ? "—" : waited(summary.usualMinutes),
      label: "usual time",
    },
  ]
  return (
    <section className="grid gap-3">
      <div>
        <h3 className="text-lg font-semibold">Late RM to machine</h3>
        <p className="text-sm text-muted-foreground">
          The floor has {rmLimit} working minutes to put the RM at the machine
          once it shows &quot;RM needs to be put at machine&quot;. Machines
          under breakdown are left out.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {stats.map(({ value, label, tone }) => (
          <div
            key={label}
            className={cn(
              "rounded-2xl border border-border bg-card px-3.5 py-3",
              tone === "success" && "bg-[var(--color-success-bg)]",
              tone === "danger" && "bg-[var(--color-danger-bg)]"
            )}
          >
            <div
              className={cn(
                "text-3xl leading-none font-extrabold",
                tone === "success" && "text-[var(--color-success-text)]",
                tone === "danger" && "text-[var(--color-danger-text)]"
              )}
            >
              {value}
            </div>
            <div className="mt-1.5 text-sm font-bold">{label}</div>
          </div>
        ))}
      </div>
      <h4 className="mt-1 font-semibold">
        Late by who marked the RM · {people.length}
      </h4>
      {people.length ? (
        <div className="grid gap-2">
          {people.map((person) => (
            <details
              key={person.by}
              className="group/person rounded-2xl border border-l-4 border-border border-l-[var(--color-danger)] bg-card px-4 py-3"
            >
              <summary className="grid cursor-pointer list-none items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(160px,1fr)_minmax(160px,2fr)_auto] [&::-webkit-details-marker]:hidden">
                <span className="font-semibold">{person.by}</span>
                <span className="flex items-center gap-2">
                  <i
                    className="block h-3 rounded-[3px] bg-[var(--color-danger)]"
                    style={{
                      width: `max(3%, calc(${(person.moves.length / most) * 100}% - 80px))`,
                    }}
                  />
                  <b className="text-sm whitespace-nowrap text-[var(--color-danger-text)]">
                    {person.moves.length} late
                  </b>
                </span>
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span>
                    Total{" "}
                    <b className="text-foreground">{waited(person.total)}</b> ·
                    Longest{" "}
                    <b className="text-foreground">{waited(person.longest)}</b>{" "}
                    · Reasons {person.reasons} of {person.moves.length}
                  </span>
                  <ChevronDown className="size-4 shrink-0 transition-transform group-open/person:rotate-180" />
                </span>
              </summary>
              <div className="mt-3 max-h-[360px] overflow-y-auto border-t border-border">
                {person.moves.map((move) => (
                  <div
                    key={`${move.machine}|${move.jobCard}|${move.setup}|${move.readyAt}`}
                    className="grid gap-x-3 gap-y-0.5 border-b border-border py-2 text-sm md:grid-cols-[90px_minmax(140px,1fr)_minmax(150px,1fr)_90px_minmax(160px,1.5fr)]"
                  >
                    <b>{move.machine}</b>
                    <span>
                      <b>{move.jobCard}</b>
                      <small className="block text-muted-foreground">
                        {move.part} · Setup {move.setup}
                      </small>
                    </span>
                    <span className="text-muted-foreground">
                      {dayTime(move.readyAt)} →{" "}
                      {move.endedAt ? dayTime(move.endedAt) : "still waiting"}
                    </span>
                    <b
                      className={cn(
                        move.minutes >= 120 && "text-[var(--color-danger-text)]"
                      )}
                    >
                      {waited(move.minutes)}
                    </b>
                    <span
                      className={cn(
                        !move.reason && "text-[var(--color-warning-text)]"
                      )}
                    >
                      {move.reason ?? "No reason given"}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <p className="text-sm">No late RM moves in these dates.</p>
      )}
    </section>
  )
}

/** "Shop Floor Tasks": a dropdown in the brand's tennis-green tint, so it stands apart from the white cards. */
export function ShopFloorTasks({ view }: { view: OperatorFlagsView }) {
  const toAct = view.cards.filter(
    ({ stage }) => stage === "train" || stage === "warn"
  ).length
  return (
    <details className="group rounded-[20px] border border-[var(--color-accent)] bg-[var(--color-accent-tint)] px-6 py-5 max-sm:px-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-xl font-semibold">Shop Floor Tasks</h2>
          <p className="text-sm text-muted-foreground">
            Late RM and low-efficiency operators · {day(view.period.from)} –{" "}
            {day(view.period.to)} · updated on {day(view.period.refreshedOn)} ·
            next update on {day(view.period.nextRefresh)}
          </p>
        </div>
        <span className="flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
          {view.rmLate.late.length} late RM · {toAct} to act on
          <ChevronDown className="size-5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-4 grid gap-6">
        <LateRmByMarker summary={view.rmLate} />
        <section className="grid gap-3">
          <h3 className="text-lg font-semibold">Low-efficiency operators</h3>
          <OperatorFlagReview view={view} />
        </section>
      </div>
    </details>
  )
}
