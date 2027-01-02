import Link from "next/link"
import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  MetricCard,
  SectionCard,
} from "@workspace/ui/components/card"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { cn } from "@workspace/ui/lib/utils"

import {
  cncDashboardCards,
  type CncDashboardCardId,
  type CncDashboardData,
  type CncDashboardFilters,
  type CncQualityApproval,
} from "@/lib/cnc-dashboard"
import type { ProductionFloorCode } from "@workspace/db/production-floors"
import { shiftLabel, unitLabel } from "@/lib/dashboard-units"
import { formatIstDate, formatIstDateTime } from "@/lib/date-time"
import {
  CncDashboardFilterBar,
  CncDashboardHeading,
  cncReferenceFeaturedMetricClass,
  cncReferenceMetricClass,
} from "./cnc-dashboard-cards"
import { PanelBody, ReferenceDetails } from "./cnc-reference-controls"
import { CncRejectionBreakdown } from "./cnc-rejection-breakdown"
import { PinDashboardMetricButton } from "./pin-dashboard-metric-button"
import { QualityRejectionTasks } from "./quality-rejection-tasks"
import { UserWorkCard } from "./user-work-card"
import type { QualityRejectionView } from "@/lib/quality-rejection-flags"

const number = new Intl.NumberFormat("en-IN").format
const dayAndMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})
const section = "rounded-[20px] shadow-none"
const tint = "rounded-xl border bg-[#eef3e5] dark:bg-primary/10"
const summary =
  "flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-primary [&::-webkit-details-marker]:hidden"

function minutes(value: number | null) {
  return value === null ? "—" : value.toFixed(1)
}

function elapsed(from: string, to: string) {
  const elapsedMinutes = Math.max(
    0,
    Math.round((Date.parse(to) - Date.parse(from)) / 60_000)
  )
  return `${Math.floor(elapsedMinutes / 60)}h ${String(elapsedMinutes % 60).padStart(2, "0")}m`
}

export function CncQualityDashboard({
  actions,
  data,
  filters,
  availableIds,
  pinnedIds,
  units,
  only,
  recordsHref,
  rejectionFlags,
}: {
  /** Half-month bad shifts and repeating setups, at the bottom of the Quality page. */
  rejectionFlags?: QualityRejectionView | null
  /** Render just this card's section, as pinned on My Dashboard. */
  only?: CncDashboardCardId
  recordsHref?: string
  actions?: ReactNode
  data: CncDashboardData | null
  filters: CncDashboardFilters
  availableIds: ReadonlySet<CncDashboardCardId>
  pinnedIds: ReadonlySet<string>
  units: readonly ProductionFloorCode[]
}) {
  const shift = `${unitLabel(filters.unit)} · ${
    filters.shift === "all" ? "All shifts" : shiftLabel(filters.shift)
  }`
  const date =
    filters.from === filters.to
      ? dayAndMonth.format(new Date(`${filters.from}T00:00:00Z`))
      : `${formatIstDate(filters.from)} – ${formatIstDate(filters.to)}`
  const workload = data?.qualityWorkload
  const byUser = new Map<string, CncQualityApproval[]>()
  const rejectionTable = data?.tables?.["cnc-rejection-log"]
  const stages = new Map<string, number>()
  for (const approval of workload?.approvals ?? []) {
    const rows = byUser.get(approval.user) ?? []
    rows.push(approval)
    byUser.set(approval.user, rows)
  }
  for (const row of rejectionTable?.rows ?? []) {
    const stage = String(row[4])
    stages.set(stage, (stages.get(stage) ?? 0) + Number(row[5]))
  }
  // Rejection log columns: machine/job, part/setup/shift, defect, cause, stage, pieces.
  const stageColumn = 4
  const piecesColumn = 5
  // Pieces and stage right after the machine so they stay in view without scrolling.
  const rejectionOrder = [0, piecesColumn, stageColumn, 2, 3, 1]
  const rejectionRows = [...(rejectionTable?.rows ?? [])].sort(
    (a, b) => Number(b[piecesColumn]) - Number(a[piecesColumn])
  )
  const stageRows = [...stages]
    .map(([stage, pieces]) => {
      const byMachine = new Map<string, number>()
      let events = 0
      for (const row of rejectionTable?.rows ?? []) {
        if (String(row[stageColumn]) !== stage) continue
        events++
        const machine = String(row[0]).split(" · ")[0] ?? ""
        byMachine.set(
          machine,
          (byMachine.get(machine) ?? 0) + Number(row[piecesColumn])
        )
      }
      const topMachine = [...byMachine].sort((a, b) => b[1] - a[1])[0]
      return { stage, pieces, events, topMachine }
    })
    .sort((a, b) => b.pieces - a.pieces)
  const stageTotal = stageRows.reduce((sum, { pieces }) => sum + pieces, 0)
  const approved = workload?.approvals.length ?? 0
  const pending = workload?.pending.length ?? 0
  const matched =
    workload?.approvals.filter(({ waitMinutes }) => waitMinutes !== null)
      .length ?? 0
  const rejected = data?.values["cnc-pieces-rejected"]
  const rejectRate = data?.values["cnc-rejection-rate"]
  const averages = data?.values["cnc-qc-average-wait"]
  const metrics: {
    id: CncDashboardCardId
    value: ReactNode
    foot: string
    unit?: string
  }[] = [
    {
      id: "cnc-qc-requests",
      value: workload?.received,
      foot: `Setting-done requests · ${shift}`,
    },
    {
      id: "cnc-qc-completed",
      value: approved,
      foot: "Saved first-piece approvals",
    },
    {
      id: "cnc-qc-pending",
      value: pending,
      foot: "Includes carry-in requests",
    },
    {
      id: "cnc-pieces-rejected",
      value: number(rejected ?? 0),
      unit: "pcs",
      foot:
        rejectRate == null
          ? "No recorded production"
          : `${rejectRate.toFixed(2)}% of recorded production`,
    },
    {
      id: "cnc-qc-average-wait",
      value: minutes(averages ?? null),
      unit: "min",
      foot: `${matched} matched request / approval pairs`,
    },
  ]
  function pin(id: CncDashboardCardId) {
    if (only)
      return recordsHref && id === only ? (
        <Button asChild size="sm" variant="ghost">
          <Link href={recordsHref}>View records</Link>
        </Button>
      ) : null
    return (
      <PinDashboardMetricButton
        cardId={id}
        alreadyPinned={pinnedIds.has(id)}
        title={cncDashboardCards[id][0]}
      />
    )
  }
  // Each pinnable section is noted here so My Dashboard shows the same UI.
  const sections = new Map<CncDashboardCardId, ReactNode>()
  const keep = (
    id: CncDashboardCardId,
    node: ReactNode,
    { alone = node, tile = false }: { alone?: ReactNode; tile?: boolean } = {}
  ) => {
    if (availableIds.has(id) && !sections.has(id))
      sections.set(
        id,
        tile ? alone : <div className="col-span-full min-w-0">{alone}</div>
      )
    return node
  }
  const breakdown = (show?: "reasons" | "causes") => (
    <CncRejectionBreakdown
      reasons={data?.charts["cnc-rejection-reasons"] ?? []}
      causes={data?.charts["cnc-rejection-causes"] ?? []}
      rejected={rejected ?? 0}
      shift={shift}
      reasonsPin={pin("cnc-rejection-reasons")}
      causesPin={pin("cnc-rejection-causes")}
      show={show}
    />
  )
  const rollup = workload
    ? `${workload.received} requests received · ${approved} approvals given · ${pending} pending at shift end`
    : `${number(data?.sessionCount ?? 0)} production sessions`

  const page = (
    <div className="grid gap-5">
      <CncDashboardHeading
        actions={actions}
        title={`${date} · ${shift}`}
        description="Quality Control · approval queue, defects and inspector performance"
      />
      <CncDashboardFilterBar
        action="/home/quality"
        filters={filters}
        units={units}
        qualitySummary={`${shift} · ${rollup}`}
      />
      {data ? (
        <>
          <section
            aria-label="Quality indicators"
            className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5"
          >
            {metrics
              .filter(({ id }) => availableIds.has(id))
              .map(({ id, value, foot, unit }, index) =>
                keep(
                  id,
                  <MetricCard
                    key={id}
                    action={only ? null : pin(id)}
                    className={cn(
                      cncReferenceMetricClass,
                      index === 0 && cncReferenceFeaturedMetricClass
                    )}
                    description={foot}
                    label={cncDashboardCards[id][0]}
                    tone={index === 0 ? "brand" : "neutral"}
                    unit={unit}
                    value={value ?? "—"}
                  />,
                  { tile: true }
                )
              )}
          </section>
          {/* Off the Quality page (user 2026-12-23); still drawn where already pinned. */}
          {workload
            ? keep("cnc-qc-queue", null, {
                alone: (
                  <SectionCard className={section}>
                    <CardHeader>
                      <CardTitle className="text-xl">
                        Approval workload vs completed
                      </CardTitle>
                      <CardDescription>
                        {shift} · requests enter QC when machinist setting is
                        completed
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div
                        className={cn(
                          tint,
                          "flex flex-wrap gap-x-6 gap-y-2 px-5 py-4"
                        )}
                      >
                        {[
                          [workload.carryIn, "carry-in"],
                          [workload.received, "new requests"],
                          [approved, "approved"],
                          [pending, "pending"],
                        ].map(([count, label]) => (
                          <span
                            className="text-xs text-muted-foreground"
                            key={label}
                          >
                            <b className="mr-1.5 text-2xl font-semibold text-primary">
                              {count}
                            </b>
                            {label}
                          </span>
                        ))}
                      </div>
                      <div className="mt-4 flex items-start gap-2 border-t border-dotted pt-3">
                        <details className="group min-w-0 flex-1">
                          <summary className={cn(summary, "py-1.5 text-sm")}>
                            Pending approvals ·{" "}
                            {
                              new Set(
                                workload.pending.map(({ machine }) => machine)
                              ).size
                            }{" "}
                            machines
                            <ChevronDown
                              className="size-4 shrink-0 group-open:rotate-180"
                              aria-hidden="true"
                            />
                          </summary>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {workload.pending.map(
                              ({ id, machine, part, job, setup, at }) => (
                                <div
                                  key={id}
                                  className="rounded-lg border bg-[#f7f7f2] px-3 py-2.5 text-xs leading-relaxed dark:bg-muted/60"
                                >
                                  <strong className="text-primary">
                                    {machine} · {part}
                                  </strong>
                                  <p>
                                    {job} / Setup {setup}
                                  </p>
                                  <p>Requested {formatIstDateTime(at)} IST</p>
                                  <p>
                                    {elapsed(at, workload.endAt)} elapsed at
                                    shift end
                                  </p>
                                </div>
                              )
                            )}
                          </div>
                        </details>
                        {pin("cnc-qc-queue")}
                      </div>
                    </CardContent>
                  </SectionCard>
                ),
              })
            : null}
          {rejectionTable
            ? keep(
                "cnc-rejection-causes",
                keep("cnc-rejection-reasons", breakdown(), {
                  alone: breakdown("reasons"),
                }),
                { alone: breakdown("causes") }
              )
            : null}
          {workload
            ? keep(
                "cnc-qc-by-user",
                <SectionCard className={section}>
                  <PanelBody
                    collapsed
                    action={
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={cn(
                            tint,
                            "px-2.5 py-1 text-xs text-primary"
                          )}
                        >
                          {byUser.size} users
                        </span>
                        {pin("cnc-qc-by-user")}
                      </div>
                    }
                    heading={
                      <div>
                        <CardTitle className="text-xl">
                          Approvals by user
                        </CardTitle>
                        <CardDescription>
                          {shift} · approval counts and elapsed first-piece
                          approval wait
                        </CardDescription>
                      </div>
                    }
                  >
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {[...byUser]
                        .sort((a, b) => b[1].length - a[1].length)
                        .map(([user, rows]) => {
                          const waits = rows.flatMap(({ waitMinutes }) =>
                            waitMinutes === null ? [] : [waitMinutes]
                          )
                          const average = waits.length
                            ? waits.reduce((total, value) => total + value, 0) /
                              waits.length
                            : null
                          return (
                            <UserWorkCard
                              key={user}
                              name={user}
                              stats={[
                                ["Approvals given", rows.length],
                                [
                                  "Average approval wait",
                                  average === null
                                    ? "—"
                                    : `${average.toFixed(1)} min`,
                                ],
                              ]}
                              note={`${waits.length} / ${rows.length} request timestamps matched`}
                              title="Machines & approvals"
                              done="Approved"
                              unrecorded="Approval time unrecorded"
                              rows={rows.map((row) => ({
                                ...row,
                                at: formatIstDateTime(row.at),
                                minutes: row.waitMinutes,
                                late:
                                  row.waitMinutes !== null &&
                                  row.allowedMinutes != null &&
                                  Math.round(row.waitMinutes) >
                                    row.allowedMinutes,
                              }))}
                            />
                          )
                        })}
                    </div>
                    {!byUser.size ? (
                      <p className="text-sm text-muted-foreground">
                        No approvals recorded in this selection.
                      </p>
                    ) : null}
                  </PanelBody>
                </SectionCard>
              )
            : null}
          {rejectionTable
            ? keep(
                "cnc-rejection-log",
                <SectionCard className={section}>
                  <CardContent className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <CardTitle className="text-xl">
                        Rejection stages, machines and parts
                      </CardTitle>
                      <CardDescription>
                        {shift} · {number(stageTotal)} rejected pieces by the
                        stage they were found at, biggest first
                      </CardDescription>
                      {stageRows.length ? (
                        <div className="my-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                          {stageRows.map(
                            ({ stage, pieces, events, topMachine }) => (
                              <div
                                key={stage}
                                className="grid gap-1.5 rounded-xl border bg-[#f7f7f2] p-4 dark:bg-muted/60"
                              >
                                <span className="text-xs text-muted-foreground">
                                  {stage}
                                </span>
                                <span className="text-2xl font-semibold text-primary tabular-nums">
                                  {number(pieces)}
                                  <small className="ml-1 text-xs font-normal">
                                    pcs ·{" "}
                                    {stageTotal
                                      ? Math.round((pieces / stageTotal) * 100)
                                      : 0}
                                    %
                                  </small>
                                </span>
                                <span
                                  aria-hidden="true"
                                  className="h-1.5 overflow-hidden rounded-full bg-[#e4edd8] dark:bg-primary/15"
                                >
                                  <span
                                    className="block h-full rounded-full bg-primary"
                                    style={{
                                      width: `${stageTotal ? (pieces / stageTotal) * 100 : 0}%`,
                                    }}
                                  />
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {events} {events === 1 ? "entry" : "entries"}
                                  {topMachine
                                    ? ` · most on ${topMachine[0]} (${number(topMachine[1])} pcs)`
                                    : ""}
                                </span>
                              </div>
                            )
                          )}
                        </div>
                      ) : null}
                      <ReferenceDetails
                        title={`Rejection details · ${rejectionRows.length} ${rejectionRows.length === 1 ? "entry" : "entries"}`}
                      >
                      <OperationalTable
                        containerClassName="max-h-96"
                        aria-label="Rejection stages, machines and parts"
                        filterStorageKey="cnc-quality-rejection-details"
                        state={rejectionTable.rows.length ? "ready" : "empty"}
                        stateTitle="No recorded rejection events"
                      >
                        <TableHeader>
                          <TableRow>
                            {rejectionOrder.map((column) => (
                              <TableHead
                                key={column}
                                className={cn(
                                  column === piecesColumn && "text-right"
                                )}
                              >
                                {rejectionTable.columns[column]}
                              </TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rejectionRows.map((row, index) => (
                            <TableRow key={index}>
                              {rejectionOrder.map((column) => (
                                <TableCell
                                  key={column}
                                  className={cn(
                                    column === piecesColumn &&
                                      "text-right font-semibold text-primary tabular-nums",
                                    column === 0 && "font-medium"
                                  )}
                                >
                                  {column === stageColumn ? (
                                    <span className="rounded-full border bg-[#eef3e5] px-2 py-0.5 text-xs whitespace-nowrap dark:bg-primary/10">
                                      {row[column]}
                                    </span>
                                  ) : (
                                    row[column]
                                  )}
                                </TableCell>
                              ))}
                            </TableRow>
                          ))}
                        </TableBody>
                      </OperationalTable>
                      </ReferenceDetails>
                    </div>
                    {pin("cnc-rejection-log")}
                  </CardContent>
                </SectionCard>
              )
            : null}
        </>
      ) : null}
      {rejectionFlags ? <QualityRejectionTasks view={rejectionFlags} /> : null}
    </div>
  )
  return only ? (sections.get(only) ?? null) : page
}
