"use client"

import { useState, type FormEvent } from "react"
import { ChevronDown } from "lucide-react"
import {
  machinistFlagRule as rule,
  type MachinistIssueSetup,
  type MachinistStopSetup,
} from "@workspace/db/machinist-flags"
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
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { Textarea } from "@workspace/ui/components/textarea"
import { cn } from "@workspace/ui/lib/utils"

import type {
  MachinistFlagCard,
  MachinistFlagsView,
} from "@/lib/machinist-flags"
import { flagDay as day } from "@/lib/operator-flag-labels"

// Same choices as the CNC flags page's machinist training form.
const topics = [
  "Setting procedure",
  "Tool & offset setting",
  "Filling the checklist on time",
  "Planning the setup queue",
  "First-piece checking",
  "Program / fixture",
  "Other",
]
const hm = (minutes: number) =>
  minutes >= 60
    ? `${Math.floor(minutes / 60)} h ${minutes % 60} min`
    : `${minutes} min`
const dayTime = (value: string) =>
  new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  })
const todayValue = () => {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10)
}

function setupLines(setup: MachinistIssueSetup) {
  return [
    setup.resetting &&
      `Re-setting: machine stopped as "Machine Setting" ${setup.stops.length} times within ${rule.resetHours} h of Setting Done`,
    ...setup.stops.map(
      (stop) =>
        `Stopped as "Machine Setting" on ${dayTime(stop.at)} for ${hm(stop.minutes)} (recorded by ${stop.recordedBy ?? "—"})`
    ),
    setup.checklistLate &&
      (setup.checklistMinutes === null
        ? "No checklist opened before Setting Done"
        : `Checklist opened only when the setup was done (shows ${setup.checklistMinutes} min)`),
  ].filter((line): line is string => Boolean(line))
}

/** Same as the CNC flags page's "Re-setting report": every Machine Setting stop within 24 h of Setting Done. */
function ResettingReport({ setups }: { setups: MachinistStopSetup[] }) {
  const stops = setups.reduce((sum, setup) => sum + setup.stops.length, 0)
  const resetting = setups.filter((setup) => setup.resetting).length
  const stopped = setups.reduce(
    (sum, setup) => sum + setup.stops.reduce((n, stop) => n + stop.minutes, 0),
    0
  )
  const sentBack = setups.reduce(
    (sum, setup) => sum + (setup.sentBack?.length ?? 0),
    0
  )
  const tiles = [
    [setups.filter((setup) => setup.stops.length).length, "setups stopped"],
    [stops, "stops"],
    [resetting, `re-setting (${rule.resetStops}+)`],
    [hm(stopped), "machine stopped"],
    [sentBack, "sent back by Quality"],
  ] as const
  return (
    <div className="grid gap-3">
      <h3 className="text-lg font-semibold">
        Re-setting report · {stops + sentBack}
      </h3>
      <p className="text-sm text-muted-foreground">
        Every time a machine was stopped as &quot;Machine Setting&quot; within{" "}
        {rule.resetHours} h of Setting Done, and every setup Quality sent back
        for re-setting while approving. {rule.resetStops}+ stops on one setup =
        re-setting, flagged in training below. Most stops first.
      </p>
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
        {tiles.map(([value, label], index) => (
          <div
            key={label}
            className="rounded-2xl border border-border bg-card px-4 py-3"
          >
            <b
              className={cn(
                "block text-2xl",
                index === 2 && value && "text-[var(--color-danger)]"
              )}
            >
              {value}
            </b>
            <span className="text-sm text-muted-foreground">{label}</span>
          </div>
        ))}
      </div>
      {stops || sentBack ? (
        <OperationalTable
          containerClassName="max-h-[520px] overflow-y-auto rounded-2xl border bg-card"
          excelFilters={false}
        >
          <TableHeader>
            <TableRow>
              <TableHead>Machine · part · setup</TableHead>
              <TableHead>Main setting by</TableHead>
              <TableHead>Stopped</TableHead>
              <TableHead>Operator on machine</TableHead>
              <TableHead>Re-set by</TableHead>
              <TableHead>Rejects that shift</TableHead>
              <TableHead>Issue</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {setups.flatMap((setup) =>
              setup.stops.map((stop, index) => (
                <TableRow key={`${setup.machine}|${setup.settingDone}|${index}`}>
                  <TableCell>
                    <b>{setup.machine}</b>
                    <small className="block text-muted-foreground">
                      {setup.part} · Setup {setup.setup}
                      {index ? ` · stop ${index + 1}` : ""}
                    </small>
                    {!index && setup.resetting ? (
                      <span className="mt-1 inline-block rounded-full bg-[var(--color-danger-bg)] px-2 py-0.5 text-xs text-[var(--color-danger-text)]">
                        Re-setting
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {setup.name ?? "–"}
                    <small className="block text-muted-foreground">
                      Setting Done {dayTime(setup.settingDone)}
                    </small>
                  </TableCell>
                  <TableCell>
                    {dayTime(stop.at)}
                    <small className="block text-muted-foreground">
                      for {hm(stop.minutes)}
                    </small>
                  </TableCell>
                  <TableCell>
                    {(stop.operator ?? "–").replace(/^\d+ /, "")}
                  </TableCell>
                  <TableCell>
                    {stop.resetBy ?? "–"}
                    {stop.resetBy && !stop.resetByAsked ? "*" : ""}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {stop.rejects ?? "–"}
                  </TableCell>
                  <TableCell className="min-w-[200px] whitespace-normal">
                    {stop.issue ?? (
                      <span className="text-muted-foreground">
                        Not recorded
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              )).concat(
                (setup.sentBack ?? []).map((back, index) => (
                  <TableRow
                    key={`${setup.machine}|${setup.settingDone}|back${index}`}
                  >
                    <TableCell>
                      <b>{setup.machine}</b>
                      <small className="block text-muted-foreground">
                        {setup.part} · Setup {setup.setup}
                      </small>
                    </TableCell>
                    <TableCell>
                      {setup.name ?? "–"}
                      <small className="block text-muted-foreground">
                        Setting Done {dayTime(setup.settingDone)}
                      </small>
                    </TableCell>
                    <TableCell>
                      <span className="inline-block rounded-full bg-[var(--color-danger-bg)] px-2 py-0.5 text-xs text-[var(--color-danger-text)]">
                        Sent back by Quality
                      </span>
                      <small className="block text-muted-foreground">
                        {dayTime(back.at)}
                        {back.by ? ` · ${back.by}` : ""} · fix took{" "}
                        {hm(back.fixMinutes)}
                      </small>
                    </TableCell>
                    <TableCell>–</TableCell>
                    <TableCell>{setup.name ?? "–"}</TableCell>
                    <TableCell>–</TableCell>
                    <TableCell className="min-w-[200px] whitespace-normal">
                      {back.note ?? (
                        <span className="text-muted-foreground">
                          No note given
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )
            )}
          </TableBody>
        </OperationalTable>
      ) : (
        <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          No &quot;Machine Setting&quot; stops after Setting Done, and no
          setups sent back by Quality.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Main setting by = who marked Setting Done. Re-set by and Issue are what
        was entered when the &quot;Machine Setting&quot; stop was closed; a name
        with * is only who closed the stop (older stops, before the app asked).
        Rejects that shift = QC rejections on that machine in the same shift;
        they may be from before or after the stop.
      </p>
    </div>
  )
}

function MachinistCard({
  card,
  onTrain,
}: {
  card: MachinistFlagCard
  onTrain: () => void
}) {
  const { training } = card
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2.5 rounded-2xl border border-l-[6px] border-border bg-card px-4 py-3.5",
        training
          ? "border-l-[var(--color-accent)]"
          : "border-l-[var(--color-danger)]"
      )}
    >
      <div className="min-w-0">
        <p>
          <b>{card.name}</b>{" "}
          <span className="text-sm text-muted-foreground">
            {card.code.startsWith("name:") ? "" : `#${card.code} · `}
            {card.setups} setups
          </span>
        </p>
        <p className="text-sm">{card.why.join(" · ")}</p>
      </div>
      <div className="text-right text-2xl leading-none font-extrabold text-[var(--color-danger)]">
        {card.issueCount}
        <small className="mt-1 block text-xs font-normal text-muted-foreground">
          of {card.setups} setups had an issue
        </small>
      </div>
      <details className="group/setups col-span-2">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
          {card.resetting ? (
            <span className="rounded-full bg-[var(--color-danger-bg)] px-2.5 py-0.5 text-xs text-[var(--color-danger-text)]">
              Re-setting · {card.resetting}
            </span>
          ) : null}
          {card.checklistLate ? (
            <span className="rounded-full bg-[var(--color-warning-bg)] px-2.5 py-0.5 text-xs text-[var(--color-warning-text)]">
              Checklist late · {card.checklistLate}
            </span>
          ) : null}
          <span className="flex items-center gap-1 font-semibold text-primary">
            Which setups?
            <ChevronDown className="size-4 transition-transform group-open/setups:rotate-180" />
          </span>
        </summary>
        <div className="mt-2 grid max-h-[360px] gap-2 overflow-y-auto">
          {card.issues.map((setup) => (
            <div
              key={`${setup.machine}|${setup.settingDone}`}
              className="rounded-xl border border-border px-3 py-2 text-sm"
            >
              <p className="flex flex-wrap justify-between gap-2">
                <span>
                  <b>{setup.machine}</b> · {setup.part} op {setup.setup}
                </span>
                <span className="text-muted-foreground">
                  set {dayTime(setup.settingDone)}
                </span>
              </p>
              {setupLines(setup).map((line) => (
                <p key={line} className="text-muted-foreground">
                  {line}
                </p>
              ))}
              {setup.resetting ? (
                <p className="text-xs text-muted-foreground">
                  Operators after:{" "}
                  {[
                    ...new Set(
                      setup.stops.map(({ operator }) => operator ?? "—")
                    ),
                  ].join(", ")}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </details>
      <div className="col-span-2 flex flex-wrap items-center gap-2.5">
        <div
          className={cn(
            "min-w-[200px] flex-1 rounded-[10px] px-3 py-2 text-sm",
            training
              ? "bg-[var(--color-accent-tint)] text-[var(--color-on-accent)]"
              : "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]"
          )}
        >
          {training
            ? `✓ Trained on ${day(training.actionDate)} by ${training.givenBy} (${training.topic}).${training.notes ? ` ${training.notes}` : ""}`
            : `Give ${card.name.split(" ")[0]} training.`}
        </div>
        <Button variant={training ? "outline" : "default"} onClick={onTrain}>
          {training ? "Edit training" : "Give training"}
        </Button>
      </div>
    </div>
  )
}

/** "Machinist Tasks": half-month training flags, in the same tinted dropdown as Shop Floor Tasks. */
export function MachinistTasks({
  view: initialView,
}: {
  view: MachinistFlagsView
}) {
  const [view, setView] = useState(initialView)
  const [form, setForm] = useState<MachinistFlagCard | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const trained = view.cards.filter(({ training }) => training).length

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form) return
    setSaving(true)
    setError("")
    try {
      const url = `/api/machinist-flags?unit=${view.unit}`
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(event.currentTarget)),
          periodFrom: view.period.from,
          machinistCode: form.code,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        view?: MachinistFlagsView
        error?: string
      }
      if (!response.ok || !body.view)
        throw new Error(body.error ?? "Unable to save. Try again.")
      setView(body.view)
      setForm(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <details className="group rounded-[20px] border border-[var(--color-accent)] bg-[var(--color-accent-tint)] px-6 py-5 max-sm:px-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-xl font-semibold">Machinist Tasks</h2>
          <p className="text-sm text-muted-foreground">
            Machinists needing training · {day(view.period.from)} –{" "}
            {day(view.period.to)} · updated on {day(view.period.refreshedOn)} ·
            next update on {day(view.period.nextRefresh)}
          </p>
        </div>
        <span className="flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
          {view.cards.length - trained} to train
          <ChevronDown className="size-5 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="mt-4 grid gap-4">
        <p className="text-sm">
          {day(view.period.from)} – {day(view.period.to)}: {view.setups} setups
          by {view.machinists.length} machinists. Training if any one of these
          happens:
        </p>
        <div className="grid gap-2.5 md:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
            <b className="block">Re-setting</b>
            Machine stopped as &quot;Machine Setting&quot; {rule.resetStops}+
            times within {rule.resetHours} h of Setting Done, on any of their
            setups
          </div>
          <div className="rounded-2xl border border-border bg-card px-4 py-3 text-sm">
            <b className="block">Checklist late {rule.lateSetups}+</b>
            Checklist opened only when the setup was already done
          </div>
        </div>
        <ResettingReport setups={view.stopSetups} />
        <h3 className="text-lg font-semibold">
          Needs training · {view.cards.length}{" "}
          <small className="text-sm font-normal text-muted-foreground">
            {trained} of {view.cards.length} trained
          </small>
        </h3>
        <div className="grid gap-2.5">
          {view.cards.length ? (
            view.cards.map((card) => (
              <MachinistCard
                key={card.code}
                card={card}
                onTrain={() => {
                  setError("")
                  setForm(card)
                }}
              />
            ))
          ) : (
            <p className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
              No one needs training right now.
            </p>
          )}
        </div>
        <details open className="group/all">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold text-primary [&::-webkit-details-marker]:hidden">
            <ChevronDown className="size-4 -rotate-90 transition-transform group-open/all:rotate-0" />
            All machinists
          </summary>
          <OperationalTable
            containerClassName="mt-2 rounded-2xl border bg-card"
            excelFilters={false}
          >
            <TableHeader>
              <TableRow>
                <TableHead>Machinist</TableHead>
                <TableHead className="text-center">Setups</TableHead>
                <TableHead className="text-center">Re-setting</TableHead>
                <TableHead className="text-center">Checklist late</TableHead>
                <TableHead className="text-center">Usual setup</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.machinists.map((person) => (
                <TableRow key={person.code}>
                  <TableCell>
                    {person.name}
                    {person.flagged ? (
                      <span className="ml-2 rounded-full bg-[var(--color-danger-bg)] px-2 py-0.5 text-xs text-[var(--color-danger-text)]">
                        needs action
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-center">{person.setups}</TableCell>
                  <TableCell
                    className={cn(
                      "text-center",
                      person.resetting &&
                        "font-semibold text-[var(--color-danger)]"
                    )}
                  >
                    {person.resetting}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "text-center",
                      person.checklistLate >= rule.lateSetups &&
                        "font-semibold text-[var(--color-danger)]"
                    )}
                  >
                    {person.checklistLate}
                  </TableCell>
                  <TableCell className="text-center">
                    {person.usualMinutes === null
                      ? "–"
                      : hm(person.usualMinutes)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        </details>
        <p className="text-xs text-muted-foreground">
          Re-setting counts only &quot;Machine Setting&quot; stops. The{" "}
          {rule.resetHours} h is clock time and ends early if the next setup on
          that machine is done. Usual setup = middle checklist-to-Setting Done
          time, leaving out late checklists and setups over 12 h. Long setups
          are not counted here.
        </p>
      </div>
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
                <DialogTitle>Training form</DialogTitle>
                <DialogDescription>
                  {form.name}
                  {form.code.startsWith("name:") ? "" : ` · #${form.code}`} ·
                  machinist
                </DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <Label className="grid gap-1.5">
                  Date
                  <Input
                    type="date"
                    name="date"
                    required
                    defaultValue={form.training?.actionDate ?? todayValue()}
                    max={todayValue()}
                  />
                </Label>
                <Label className="grid gap-1.5">
                  Trainer
                  <Input
                    name="givenBy"
                    required
                    maxLength={200}
                    placeholder="Who gave it"
                    defaultValue={form.training?.givenBy ?? ""}
                  />
                </Label>
              </div>
              <Label className="grid gap-1.5">
                Training on
                <NativeSelect
                  name="topic"
                  required
                  defaultValue={
                    form.training?.topic ??
                    (form.resetting
                      ? "Setting procedure"
                      : "Filling the checklist on time")
                  }
                >
                  {topics.map((topic) => (
                    <NativeSelectOption key={topic}>{topic}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Label>
              <Label className="grid gap-1.5">
                Why
                <Textarea
                  name="notes"
                  rows={2}
                  maxLength={1000}
                  defaultValue={
                    form.training?.notes ?? `${form.why.join(". ")}.`
                  }
                />
              </Label>
              <Label className="grid gap-1.5">
                Machines / parts
                <Input
                  name="place"
                  maxLength={200}
                  defaultValue={
                    form.training?.place ??
                    [
                      ...new Set(
                        form.issues.map(
                          ({ machine, part }) => `${machine} ${part}`
                        )
                      ),
                    ]
                      .join(", ")
                      .slice(0, 200)
                  }
                />
              </Label>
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
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Mark training done"}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </details>
  )
}
