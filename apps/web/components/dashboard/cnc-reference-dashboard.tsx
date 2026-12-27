import Link from "next/link"
import type { ReactNode } from "react"

import { MachinistTasks } from "@/components/dashboard/machinist-tasks"
import { ShopFloorTasks } from "@/components/dashboard/operator-flag-review"
import { FinishedShortTiles } from "@/components/dashboard/finished-short"
import type { FinishedShortView } from "@/lib/finished-short"
import type { MachinistFlagsView } from "@/lib/machinist-flags"
import type { OperatorFlagsView } from "@/lib/operator-efficiency-flags"

import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardTitle,
  MetricCard,
  SectionCard,
} from "@workspace/ui/components/card"
import { cn } from "@workspace/ui/lib/utils"

import {
  cncDashboardCards,
  type CncDashboardCardId,
  type CncDashboardData,
  type CncDashboardDepartment,
  type CncDashboardFilters,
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
import {
  PanelBody,
  ReferenceDetails,
  ReferenceFleetHours,
  ReferenceMetricDetail,
  ReferencePriorityWatchlist,
  ReferenceTable,
  OperatorEfficiency,
  type ReferenceTableData,
} from "./cnc-reference-controls"
import {
  CncCapacityChart,
  CncCategoryRuns,
  CncDispatchDay,
  CncColumns as Columns,
  CncCounts as Counts,
} from "./cnc-columns"
import { CncRejectionBreakdown } from "./cnc-rejection-breakdown"
import { PinDashboardMetricButton } from "./pin-dashboard-metric-button"

const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 })
  .format
const dayAndMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})
const tint = "rounded-xl border bg-[#eef3e5] dark:bg-primary/10"
const subheading = "text-xs text-muted-foreground"
const caption = {
  production:
    "Production overview · recorded production, machine activity and session-based capacity",
  machinist:
    "Machinist · setup workload, machine settings and recorded downtime",
  "shop-floor":
    "Shop Floor · material placement, operator efficiency and dispatch",
  maintenance:
    "Maintenance · open breakdowns, planned work and recorded maintenance time",
  planning: "Planning · idle time, machine availability and capacity",
} as const

function Panel({
  title,
  subtitle,
  action,
  openOnPhone,
  collapsed,
  children,
}: {
  title?: string
  subtitle?: string
  action?: ReactNode
  openOnPhone?: boolean
  /** Closed until the heading is tapped, on every screen. */
  collapsed?: boolean
  children: ReactNode
}) {
  return (
    <SectionCard className="min-w-0 rounded-[20px] shadow-none">
      {title ? (
        <PanelBody
          action={action}
          heading={
            <div>
              <CardTitle className="text-xl">{title}</CardTitle>
              {subtitle ? <CardDescription>{subtitle}</CardDescription> : null}
            </div>
          }
          openOnPhone={openOnPhone}
          collapsed={collapsed}
        >
          {children}
        </PanelBody>
      ) : (
        <CardContent>{children}</CardContent>
      )}
    </SectionCard>
  )
}

/** "All 28 · Below 70% 2 · 70–85% 4 · 85% and above 4" from operator rows ending in "85.3%" or "—". */
function efficiencySummary(rows: readonly (readonly unknown[])[]) {
  const rates = rows.map((row) => Number.parseFloat(String(row.at(-1))))
  const count = (test: (rate: number) => boolean) =>
    rates.filter((rate) => Number.isFinite(rate) && test(rate)).length
  return `All ${rows.length} · Below 70% ${count((rate) => rate < 70)} · 70–85% ${count((rate) => rate >= 70 && rate < 85)} · 85% and above ${count((rate) => rate >= 85)}`
}

type UserWork = {
  machine: string
  job: string
  part: string
  at: string
  minutes?: number | null
  reason?: string
}
function People({
  items,
  setup,
}: {
  items: Map<string, UserWork[]>
  setup?: boolean
}) {
  return items.size ? (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {[...items]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([name, rows]) => {
          const timed = rows.flatMap(({ minutes }) =>
            minutes == null ? [] : [minutes]
          )
          const average = timed.length
            ? timed.reduce((total, value) => total + value, 0) / timed.length
            : null
          return (
            <div
              className="grid gap-3 rounded-2xl border bg-[#f7f7f2] p-4 dark:bg-muted/60"
              key={name}
            >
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
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className={subheading}>
                    {setup ? "Settings completed" : "Material placements"}
                  </dt>
                  <dd className="text-2xl font-semibold text-primary">
                    {rows.length}
                  </dd>
                </div>
                <div className="border-l pl-3">
                  <dt className={subheading}>
                    {setup ? "Average setup time" : "Machines served"}
                  </dt>
                  <dd className="text-2xl font-semibold text-primary">
                    {setup
                      ? average === null
                        ? "—"
                        : `${average.toFixed(1)} min`
                      : new Set(rows.map(({ machine }) => machine)).size}
                  </dd>
                </div>
              </dl>
              {setup ? (
                <p className={subheading}>
                  {timed.length} / {rows.length} settings with recorded timing
                </p>
              ) : null}
              <ReferenceDetails
                title={setup ? "Machines & settings" : "Machines & tasks"}
              >
                <ul className="grid gap-2 text-xs">
                  {rows.map((row, index) => (
                    <li key={index}>
                      <strong>{row.machine}</strong> · {row.part} / {row.job}
                      <br />
                      {row.at} IST
                      {row.minutes != null && setup
                        ? ` · ${number(row.minutes)} min`
                        : ""}
                      {row.minutes != null && !setup ? (
                        <>
                          {" · "}
                          <span
                            className={cn(
                              row.minutes > rmLateMinutes &&
                                "font-semibold text-[var(--color-danger)]"
                            )}
                          >
                            RM took {hoursMinutes(row.minutes)}
                            {row.minutes > rmLateMinutes ? " · late" : ""}
                          </span>
                        </>
                      ) : null}
                      {!setup &&
                      (row.reason || (row.minutes ?? 0) > rmLateMinutes) ? (
                        <>
                          <br />
                          <span
                            className={cn(
                              !row.reason && "text-[var(--color-danger)]"
                            )}
                          >
                            Reason: {row.reason || "not given"}
                          </span>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </ReferenceDetails>
            </div>
          )
        })}
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">
      No completions recorded in this selection.
    </p>
  )
}

// Same limit as the app's late-RM reason rule (material-movement-waits).
const rmLateMinutes = 30
const hoursMinutes = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`

function recordedPeople(entries: (UserWork & { user: string })[]) {
  const groups = new Map<string, UserWork[]>()
  for (const { user, ...entry } of entries) {
    const group = groups.get(user) ?? []
    group.push(entry)
    groups.set(user, group)
  }
  return groups
}

const kpis: Record<
  Exclude<CncDashboardDepartment, "quality">,
  readonly CncDashboardCardId[]
> = {
  production: [
    "cnc-pieces-produced",
    "cnc-good-pieces",
    "cnc-finished-goods",
    "cnc-pieces-rejected",
    "cnc-logged-downtime",
    "cnc-operator-efficiency",
  ],
  machinist: [
    "cnc-setup-workload",
    "cnc-setups-completed",
    "cnc-setup-pending",
    "cnc-setup-avg-minutes",
    "cnc-machinist-downtime",
    "cnc-setup-rm-wait",
    "cnc-setup-rm-wait-minutes",
    "cnc-setup-over-ideal",
  ],
  "shop-floor": [
    "cnc-pieces-produced",
    "cnc-good-pieces",
    "cnc-finished-goods",
    "cnc-floor-placements",
    "cnc-floor-operators",
    "cnc-floor-efficiency",
  ],
  maintenance: [
    "cnc-open-breakdowns",
    "cnc-maintenance-planned",
    "cnc-maintenance-completed",
    "cnc-maintenance-duration",
  ],
  planning: [],
}
const labels: Partial<Record<CncDashboardCardId, string>> = {
  "cnc-pieces-produced": "Recorded output",
  "cnc-logged-downtime": "Recorded downtime",
  "cnc-maintenance-completed": "Planned maintenance completed",
  "cnc-maintenance-duration": "Avg maintenance time",
  "cnc-setup-avg-minutes": "Avg setup time",
}
const minuteCards = new Set([
  "cnc-logged-downtime",
  "cnc-setup-avg-minutes",
  "cnc-setup-recorded-minutes",
  "cnc-machinist-downtime",
  "cnc-maintenance-duration",
])
const percentCards = new Set([
  "cnc-floor-efficiency",
  "cnc-operator-efficiency",
])
const pieceCards = new Set([
  "cnc-pieces-produced",
  "cnc-good-pieces",
  "cnc-finished-goods",
  "cnc-pieces-rejected",
])

export function CncReferenceDashboard({
  actions,
  department,
  data,
  filters,
  availableIds,
  pinnedIds,
  units,
  operatorFlags,
  machinistFlags,
  finishedShort,
  only,
  recordsHref,
}: {
  /** Render just this card's section, as pinned on My Dashboard. */
  only?: CncDashboardCardId
  recordsHref?: string
  operatorFlags?: OperatorFlagsView | null
  machinistFlags?: MachinistFlagsView | null
  finishedShort?: FinishedShortView | null
  actions?: ReactNode
  department: Exclude<CncDashboardDepartment, "quality">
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
  const href = `/home/${department}`
  const values = data?.values
  const allowed = (id: CncDashboardCardId) => availableIds.has(id)
  const chart = (id: CncDashboardCardId) => data?.charts[id] ?? []
  const table = (id: CncDashboardCardId) => data?.tables?.[id]
  const value = (id: CncDashboardCardId) =>
    values?.[id] == null ? "—" : number(values[id])
  const pin = (id: CncDashboardCardId) =>
    !allowed(id) ? null : only ? (
      recordsHref && id === only ? (
        <Button asChild size="sm" variant="ghost">
          <Link href={recordsHref}>View records</Link>
        </Button>
      ) : null
    ) : (
      <PinDashboardMetricButton
        cardId={id}
        title={labels[id] ?? cncDashboardCards[id][0]}
        alreadyPinned={pinnedIds.has(id)}
      />
    )
  // Each pinnable section is noted here so My Dashboard shows the same UI.
  const sections = new Map<CncDashboardCardId, ReactNode>()
  const keep = (
    id: CncDashboardCardId,
    node: ReactNode,
    { alone = node, tile = false }: { alone?: ReactNode; tile?: boolean } = {}
  ) => {
    if (allowed(id) && !sections.has(id))
      sections.set(
        id,
        tile ? alone : <div className="col-span-full min-w-0">{alone}</div>
      )
    return node
  }
  const tableDetails = (
    id: CncDashboardCardId,
    title: string = cncDashboardCards[id][0],
    expanded?: boolean
  ) =>
    allowed(id)
      ? keep(
          id,
          <ReferenceDetails title={title} pin={pin(id)} expanded={expanded}>
            <ReferenceTable data={table(id)} label={title} storageKey={id} />
          </ReferenceDetails>,
          {
            alone: (
              <Panel>
                <ReferenceDetails title={title} pin={pin(id)} expanded>
                  <ReferenceTable
                    data={table(id)}
                    label={title}
                    storageKey={id}
                  />
                </ReferenceDetails>
              </Panel>
            ),
          }
        )
      : null
  const breakdown = (show?: "reasons" | "causes") => (
    <CncRejectionBreakdown
      reasons={chart("cnc-rejection-reasons")}
      causes={chart("cnc-rejection-causes")}
      rejected={values?.["cnc-pieces-rejected"] ?? 0}
      shift={shift}
      reasonsPin={pin("cnc-rejection-reasons")}
      causesPin={pin("cnc-rejection-causes")}
      show={show}
    />
  )
  const watchlist = keep(
    "cnc-planner-priorities",
    <Panel
      title="Planner priority changes → current progress"
      subtitle="Priority history through the selected shift and current recorded job progress"
      action={
        <div className="flex shrink-0 items-center gap-1">
          <Button asChild size="sm" variant="outline">
            <Link href="/?tab=productionControlTab&floor=cnc">
              Open planner
            </Link>
          </Button>
          {pin("cnc-planner-priorities")}
        </div>
      }
    >
      <ReferencePriorityWatchlist
        records={table("cnc-planner-priorities")}
        exportHref={`/home/planning/export.csv?${new URLSearchParams(filters)}`}
        title="Priority changes and progress"
      />
    </Panel>
  )
  const idleReasons = allowed("cnc-idle-reasons")
    ? keep(
        "cnc-idle-reasons",
        <Panel
          title="Why machines sat idle"
          subtitle={`${shift} · planner-recorded reasons for idle machine time`}
          action={pin("cnc-idle-reasons")}
        >
          <Columns
            groups={chart("cnc-idle-reasons").map(({ label, value }) => ({
              label,
              actual: value,
            }))}
            unit="hr"
            actualLabel="Idle time"
            palette
          />
        </Panel>
      )
    : null
  const maintenance = table("cnc-maintenance-work")
  const maintenanceRows = (
    test: (row: (number | string)[]) => boolean
  ): ReferenceTableData =>
    maintenance
      ? { columns: maintenance.columns, rows: maintenance.rows.filter(test) }
      : undefined
  const rmWaitDetail = allowed("cnc-setup-rm-wait-log")
    ? {
        title: "Setups started late after RM reached the machine",
        records: table("cnc-setup-rm-wait-log"),
      }
    : undefined
  const metricDetails: Partial<
    Record<CncDashboardCardId, { title: string; records: ReferenceTableData }>
  > = {
    "cnc-finished-goods": allowed("cnc-finished-goods-jobs")
      ? {
          title: "Finished goods by job card",
          records: table("cnc-finished-goods-jobs"),
        }
      : undefined,
    "cnc-machinist-downtime": allowed("cnc-machinist-downtime-log")
      ? {
          title: "Machinist-entered production downtime",
          records: table("cnc-machinist-downtime-log"),
        }
      : undefined,
    "cnc-setup-rm-wait": rmWaitDetail,
    "cnc-setup-rm-wait-minutes": rmWaitDetail,
    "cnc-setup-over-ideal": allowed("cnc-setup-over-ideal-log")
      ? {
          title: "Setups over ideal setup time",
          records: table("cnc-setup-over-ideal-log"),
        }
      : undefined,
    "cnc-open-breakdowns": {
      title: "Machines in open breakdown",
      records: table("cnc-breakdown-log"),
    },
    "cnc-maintenance-planned": {
      title: "Planned maintenance jobs",
      records: maintenanceRows((row) => row[2] === "Plan"),
    },
    "cnc-maintenance-completed": {
      title: "Completed planned maintenance",
      records: maintenanceRows(
        (row) =>
          row[2] === "Completed" && String(row[5]).toLowerCase() === "planned"
      ),
    },
    "cnc-maintenance-duration": {
      title: "Scheduled maintenance times",
      records: maintenanceRows(
        (row) =>
          row[2] === "Completed" &&
          typeof row[4] === "number" &&
          String(row[5]).toLowerCase() !== "breakdown"
      ),
    },
  }
  const workload = data?.setupWorkload
  const finishedRejected = table("cnc-finished-goods-daily")?.rows.reduce(
    (sum, row) => sum + Number(row[2]),
    0
  )
  const shiftSummary = `${shift} · ${data?.sessionCount ?? 0} recorded sessions`
  const banner = {
    production: `${data?.sessionCount ?? 0} sessions · ${value("cnc-pieces-produced")} pieces · ${value("cnc-logged-downtime")} min recorded downtime`,
    machinist: workload
      ? `${workload.approvals.length + workload.pending.length} setups · ${workload.approvals.length} completed · ${workload.pending.length} pending at shift end`
      : "Setup workload",
    "shop-floor": `${value("cnc-floor-placements")} material placements completed · ${value("cnc-floor-operators")} recorded operators`,
    maintenance: `${value("cnc-open-breakdowns")} open breakdowns · ${value("cnc-maintenance-planned")} planned · ${value("cnc-maintenance-completed")} planned completions`,
    planning: null,
  }[department]
  // Off the Planning page (user 2026-12-23); still drawn where already pinned.
  tableDetails("cnc-machine-capacity")
  const page = (
    <div className="grid gap-5">
      <CncDashboardHeading
        actions={actions}
        title={`${date} · ${shift}`}
        description={caption[department]}
      />
      <CncDashboardFilterBar
        action={href}
        filters={filters}
        units={units}
        summary={
          department === "production"
            ? shiftSummary
            : banner
              ? `${shift} · ${banner}`
              : shift
        }
      />
      {data ? (
        <>
          <div
            hidden={
              department === "shop-floor" ||
              department === "machinist" ||
              department === "planning"
            }
            className={cn(
              tint,
              "flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-xs"
            )}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-primary"
              />
              <strong className="text-primary">{shift}</strong>
              <span>{banner}</span>
            </div>
          </div>
          {department === "production" ? (
            <Panel>
              <ReferenceDetails title="Full-day source downloads (all shifts)">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      "cnc-machine-output",
                      "cnc-downtime-log",
                      "cnc-rejection-log",
                      "cnc-setup-log",
                      "cnc-qc-log",
                    ] as const
                  )
                    .filter(allowed)
                    .map((id) => (
                      <Button asChild size="sm" variant="outline" key={id}>
                        <a
                          href={`${href}/export.csv?${new URLSearchParams({ ...filters, shift: "all", card: id })}`}
                        >
                          {cncDashboardCards[id][0]}
                        </a>
                      </Button>
                    ))}
                </div>
              </ReferenceDetails>
            </Panel>
          ) : null}
          {kpis[department].some(allowed) ? (
            <section
              aria-label="Key performance indicators"
              className={cn(
                "grid grid-cols-2 gap-4 md:grid-cols-3",
                department === "shop-floor"
                  ? "lg:grid-cols-3"
                  : department === "maintenance"
                    ? "lg:grid-cols-4"
                    : department === "machinist"
                      ? "lg:grid-cols-4"
                      : department === "production"
                        ? "lg:grid-cols-3 xl:grid-cols-6"
                        : "lg:grid-cols-5"
              )}
            >
              {kpis[department].filter(allowed).map((id, index) => {
                const label = labels[id] ?? cncDashboardCards[id][0]
                const duration =
                  id === "cnc-setup-recorded-minutes" ||
                  id === "cnc-machinist-downtime" ||
                  id === "cnc-setup-rm-wait-minutes"
                    ? values?.[id]
                    : undefined
                const displayValue =
                  duration == null
                    ? value(id)
                    : `${Math.floor(Math.round(duration) / 60)}h ${String(Math.round(duration) % 60).padStart(2, "0")}m`
                const unit =
                  values?.[id] == null || duration != null
                    ? undefined
                    : minuteCards.has(id)
                      ? "min"
                      : percentCards.has(id)
                        ? "%"
                        : pieceCards.has(id)
                          ? "pcs"
                          : undefined
                const foot =
                  id === "cnc-good-pieces" &&
                  Number(values?.["cnc-pieces-produced"]) > 0
                    ? `${((Number(values?.[id]) / Number(values?.["cnc-pieces-produced"])) * 100).toFixed(2)}% recorded good ratio`
                    : id === "cnc-finished-goods" && finishedRejected != null
                      ? `${number(finishedRejected)} rejected at final setup. Earlier setups are work in progress.`
                      : cncDashboardCards[id][2]
                const detail = metricDetails[id]
                return keep(
                  id,
                  detail ? (
                    <ReferenceMetricDetail
                      key={id}
                      className={cncReferenceMetricClass}
                      label={label}
                      value={displayValue}
                      unit={unit}
                      foot={foot}
                      featured={index === 0}
                      title={detail.title}
                      records={detail.records}
                      pin={only ? null : pin(id)}
                    />
                  ) : (
                    <MetricCard
                      key={id}
                      action={only ? null : pin(id)}
                      className={cn(
                        cncReferenceMetricClass,
                        index === 0 && cncReferenceFeaturedMetricClass
                      )}
                      description={foot}
                      label={label}
                      tone={index === 0 ? "brand" : "neutral"}
                      unit={unit}
                      value={displayValue}
                    />
                  ),
                  { tile: true }
                )
              })}
            </section>
          ) : null}
          {department === "production" ? (
            <>
              {allowed("cnc-finished-goods-daily") ||
              allowed("cnc-finished-goods-jobs") ? (
                <Panel
                  title="Finished goods produced"
                  subtitle={`${shift} · good pieces from each job card's final setup in closed sessions`}
                  action={pin("cnc-finished-goods")}
                >
                  <Counts
                    values={[
                      [value("cnc-finished-goods"), "finished pieces"],
                      [
                        finishedRejected == null
                          ? "—"
                          : number(finishedRejected),
                        "rejected at final setup",
                      ],
                    ]}
                  />
                  {tableDetails("cnc-finished-goods-daily")}
                  {tableDetails("cnc-finished-goods-jobs")}
                </Panel>
              ) : null}
              {allowed("cnc-machine-activity")
                ? keep(
                    "cnc-machine-activity",
                    <Panel
                      title={`Machine activity · ${shift}`}
                      subtitle="Recorded session evidence across the selected shifts"
                      action={pin("cnc-machine-activity")}
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {(
                          [
                            "Ran in shift",
                            "No shift record",
                            "Recorded downtime",
                          ] as const
                        ).map((title) => {
                          const all = table("cnc-machine-activity")
                          const records = all && {
                            ...all,
                            rows: all.rows.filter((row) =>
                              title === "Recorded downtime"
                                ? Number(row[3]) > 0
                                : row[2] === title
                            ),
                          }
                          return (
                            <ReferenceMetricDetail
                              key={title}
                              label={title}
                              title={title}
                              records={records}
                              value={records?.rows.length ?? 0}
                              foot={
                                title === "No shift record"
                                  ? "Status unknown"
                                  : "Recorded machine evidence"
                              }
                            />
                          )
                        })}
                      </div>
                    </Panel>
                  )
                : null}
              {allowed("cnc-rejection-log") || allowed("cnc-qc-completed") ? (
                <Panel
                  title={`Quality overview · ${shift}`}
                  subtitle="Recorded rejection defects, causes and first-piece approvals"
                >
                  {allowed("cnc-qc-completed") ? (
                    <Counts
                      values={[
                        [
                          value("cnc-qc-completed"),
                          "first-piece approvals given",
                        ],
                        [
                          value("cnc-qc-average-wait"),
                          "avg first-piece approval wait (min)",
                        ],
                      ]}
                    />
                  ) : null}
                  {tableDetails(
                    "cnc-qc-log",
                    "Approved machines and approval wait"
                  )}
                  {allowed("cnc-rejection-log") ? (
                    <div className="my-4">
                      {keep(
                        "cnc-rejection-causes",
                        keep("cnc-rejection-reasons", breakdown(), {
                          alone: breakdown("reasons"),
                        }),
                        { alone: breakdown("causes") }
                      )}
                    </div>
                  ) : null}
                  {tableDetails(
                    "cnc-rejection-log",
                    "Affected machines, parts and rejection stage"
                  )}
                </Panel>
              ) : null}
              {allowed("cnc-setups-completed") ? (
                <Panel
                  title={`Machinist overview · ${shift}`}
                  subtitle="Setting completion and recorded setup time"
                >
                  <Counts
                    values={[
                      [
                        value("cnc-sessions-started"),
                        "production session starts",
                      ],
                      [
                        value("cnc-machines-reporting"),
                        "machines reporting production",
                      ],
                      [value("cnc-setups-completed"), "setups completed"],
                      [
                        value("cnc-setup-avg-minutes"),
                        "avg reported setup time (min)",
                      ],
                    ]}
                  />
                  {tableDetails(
                    "cnc-setup-log",
                    "Completed setups and durations"
                  )}
                </Panel>
              ) : null}
              {allowed("cnc-open-breakdowns") ? (
                <Panel
                  title={`Maintenance overview · ${shift}`}
                  subtitle="Current mechanical breakdowns and recorded production stops"
                >
                  <Counts
                    values={[
                      [
                        value("cnc-maintenance-breakdowns-intersecting"),
                        "open breakdown records intersecting shift",
                      ],
                      [
                        value("cnc-maintenance-breakdowns-started"),
                        "breakdowns started in selection",
                      ],
                      [
                        value("cnc-logged-downtime"),
                        "production-session stop time (min)",
                      ],
                      [
                        `${value("cnc-maintenance-repairs")} / ${value("cnc-maintenance-repair-avg")}`,
                        "repairs completed / avg repair time (min)",
                      ],
                    ]}
                  />
                  {tableDetails(
                    "cnc-breakdown-log",
                    "Open mechanical breakdowns"
                  )}
                  {tableDetails(
                    "cnc-maintenance-backlog",
                    "Preventive maintenance backlog · current snapshot"
                  )}
                </Panel>
              ) : null}
              <Panel title="Needs attention" subtitle="Day notes" openOnPhone>
                <p className="text-sm">
                  {value("cnc-open-sessions")} open sessions in the selection.
                </p>
                <p className={subheading}>
                  Machines without a session have unknown activity for the
                  selected shift.
                </p>
                <ReferenceDetails title="Data sources & definitions">
                  <p className={subheading}>
                    Figures use production sessions and recorded workflow,
                    maintenance, and planning records. Current operational
                    snapshots are labeled separately from selected-shift
                    results.
                  </p>
                </ReferenceDetails>
              </Panel>
              {allowed("cnc-planner-priorities") ? (
                <ReferenceDetails title="Planner priority watchlist">
                  {watchlist}
                </ReferenceDetails>
              ) : null}
            </>
          ) : null}
          {department === "machinist" ? (
            <>
              {workload
                ? keep(
                    "cnc-settings-by-user",
                    <Panel
                      collapsed
                      title="Setups completed by user"
                      subtitle={`${shift} · completed settings and recorded setup time`}
                      action={pin("cnc-settings-by-user")}
                    >
                      <People
                        setup
                        items={recordedPeople(
                          workload.approvals.map((row) => ({
                            ...row,
                            at: formatIstDateTime(row.at),
                            minutes: row.waitMinutes,
                          }))
                        )}
                      />
                    </Panel>
                  )
                : null}
              <div className="grid gap-[22px]">
                {workload
                  ? keep(
                      "cnc-setup-queue",
                      <Panel
                        collapsed
                        title="Pending setups"
                        subtitle="Requests awaiting setting completion at shift end"
                        action={pin("cnc-setup-queue")}
                      >
                        {workload.pending.length ? (
                          <div className="flex flex-wrap gap-2">
                            {workload.pending.map((row) => (
                              <div
                                key={row.id}
                                className="rounded-lg border bg-[#f7f7f2] px-3 py-2 text-xs dark:bg-muted/60"
                              >
                                <strong className="text-primary">
                                  {row.machine} · {row.part}
                                </strong>
                                <br />
                                {row.job} / Setup {row.setup}
                                <br />
                                Received {formatIstDateTime(row.at)} IST
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            No setups pending at the cut-off.
                          </p>
                        )}
                      </Panel>
                    )
                  : null}
              </div>
              {allowed("cnc-setup-log")
                ? keep(
                    "cnc-setup-log",
                    <Panel
                      collapsed
                      title="Setup receipts and completions"
                      subtitle={`${shift} · supporting job logs`}
                      action={pin("cnc-setup-log")}
                    >
                      <ReferenceTable
                        data={table("cnc-setup-log")}
                        label="Setup receipts and completions"
                        storageKey="cnc-setup-log"
                      />
                    </Panel>
                  )
                : null}
              {machinistFlags ? <MachinistTasks view={machinistFlags} /> : null}
            </>
          ) : null}
          {department === "shop-floor" ? (
            <>
              {allowed("cnc-shift-comparison")
                ? keep(
                    "cnc-shift-detail",
                    <Panel
                      collapsed
                      title="Compare shifts"
                      subtitle={`${shift} · pieces, rejections, downtime and sessions per shift`}
                      action={pin("cnc-shift-detail")}
                    >
                      <div className="grid gap-3 sm:grid-cols-3">
                        {table("cnc-shift-detail")?.rows.map(
                          ([label, pieces, rejected, downtime, sessions]) => (
                            <div key={label} className={cn(tint, "p-4")}>
                              <p className="text-xs text-muted-foreground">
                                {label}
                              </p>
                              <p className="text-2xl font-semibold text-primary">
                                {number(Number(pieces))} pcs
                              </p>
                              <p className={subheading}>
                                {sessions} sessions · {rejected} rejected ·{" "}
                                {downtime} min downtime
                              </p>
                            </div>
                          )
                        )}
                      </div>
                    </Panel>
                  )
                : null}
              {allowed("cnc-shift-attendance")
                ? keep(
                    "cnc-shift-attendance",
                    <Panel
                      collapsed
                      title="Shift-wise attendance"
                      subtitle={`${
                        (table("cnc-shift-attendance")?.rows ?? [])
                          .map(([label, operators]) => `${label}: ${operators}`)
                          .join(" · ") || shift
                      } operators`}
                      action={pin("cnc-shift-attendance")}
                    >
                      <div className="grid gap-4">
                        <div className="grid gap-3 sm:grid-cols-3">
                          {table("cnc-shift-attendance")?.rows.map(
                            ([label, operators, idle, machines, ...types]) => (
                              <div
                                key={label}
                                className={cn(tint, "grid gap-2 p-4")}
                              >
                                <p className="text-xs text-muted-foreground">
                                  {label}
                                </p>
                                <p className="text-2xl font-semibold text-primary">
                                  {operators} operators
                                </p>
                                {Number(idle) ? (
                                  <p className={subheading}>
                                    incl. {idle} without a machine
                                  </p>
                                ) : null}
                                <p className={subheading}>
                                  {machines} machines running
                                </p>
                                <ul className="grid gap-1 text-sm">
                                  {table("cnc-shift-attendance")
                                    ?.columns.slice(4)
                                    .map((type, index) =>
                                      Number(types[index]) ? (
                                        <li
                                          key={type}
                                          className="flex justify-between gap-3"
                                        >
                                          <span>{type}</span>
                                          <b>{types[index]}</b>
                                        </li>
                                      ) : null
                                    )}
                                </ul>
                              </div>
                            )
                          )}
                        </div>
                        <ReferenceDetails title="How is attendance counted?">
                          <p className={subheading}>
                            An operator is present in a shift when they filled
                            at least one production session card in it, or when
                            the shop floor listed them in the end-of-shift task
                            for operators without a machine. A machine is
                            running when it has at least one session in the
                            shift. Each person or machine counts once per shift
                            per day.
                          </p>
                        </ReferenceDetails>
                      </div>
                    </Panel>
                  )
                : null}
              {allowed("cnc-floor-by-user")
                ? keep(
                    "cnc-floor-by-user",
                    <Panel
                      collapsed
                      title="Shop-floor tasks by user"
                      subtitle={`${shift} · recorded material-placement completions`}
                      action={pin("cnc-floor-by-user")}
                    >
                      <People
                        items={recordedPeople(
                          (table("cnc-floor-log")?.rows ?? []).map((row) => ({
                            at: String(row[0]),
                            machine: String(row[1]),
                            job: String(row[2]),
                            part: String(row[3]),
                            user: String(
                              row[6] === "—" ? "Unrecorded" : row[6]
                            ),
                            minutes: typeof row[7] === "number" ? row[7] : null,
                            reason:
                              row[8] && row[8] !== "—" ? String(row[8]) : "",
                          }))
                        )}
                      />
                    </Panel>
                  )
                : null}
              {allowed("cnc-floor-log")
                ? keep(
                    "cnc-floor-log",
                    <Panel
                      collapsed
                      title="Completed material placements"
                      subtitle={`${shift} · recorded completions, machines and users`}
                      action={pin("cnc-floor-log")}
                    >
                      <ReferenceTable
                        data={table("cnc-floor-log")}
                        label="Completed material placements"
                        storageKey="cnc-floor-log"
                      />
                    </Panel>
                  )
                : null}
              {allowed("cnc-floor-operator-detail") ? (
                <Panel
                  collapsed
                  title="Operator-wise efficiency"
                  subtitle={efficiencySummary(
                    table("cnc-floor-operator-detail")?.rows ?? []
                  )}
                >
                  <OperatorEfficiency
                    records={table("cnc-floor-operator-detail")}
                  />
                  <p className={cn(subheading, "mt-4")}>
                    Efficiency = standard time earned ÷ measured run time, from
                    completed sessions with a piece cycle standard. Lowest
                    first.
                  </p>
                </Panel>
              ) : null}
              {allowed("cnc-dispatch-trend")
                ? keep(
                    "cnc-dispatch-trend",
                    <Panel
                      collapsed
                      title="Dispatch trend"
                      subtitle={`${value("cnc-dispatch-pieces")} pcs dispatched · ${value("cnc-dispatch-approvals")} approvals · ${shift}`}
                      action={pin("cnc-dispatch-trend")}
                    >
                      <Counts
                        values={[
                          [
                            value("cnc-dispatch-pieces"),
                            "dispatched pieces · selected dates",
                          ],
                          [
                            value("cnc-dispatch-approvals"),
                            "dispatch approvals · selected dates",
                          ],
                        ]}
                      />
                      <div className="my-4">
                        <Columns
                          groups={chart("cnc-dispatch-trend").map((row) => ({
                            label: formatIstDate(row.label),
                            actual: row.value,
                          }))}
                          details={Object.fromEntries(
                            chart("cnc-dispatch-trend").flatMap(({ label }) => {
                              const rows = data.dispatchByDay?.[label]
                              const day = formatIstDate(label)
                              return rows?.length
                                ? [
                                    [
                                      day,
                                      <CncDispatchDay
                                        key={day}
                                        label={day}
                                        rows={rows}
                                      />,
                                    ],
                                  ]
                                : []
                            })
                          )}
                        />
                      </div>
                    </Panel>
                  )
                : null}
              {operatorFlags ? <ShopFloorTasks view={operatorFlags} /> : null}
            </>
          ) : null}
          {department === "maintenance" && allowed("cnc-maintenance-work") ? (
            <Panel
              title="Planned maintenance vs completed"
              subtitle="Scheduled jobs and completed work from the maintenance records"
            >
              <Counts
                values={[
                  [value("cnc-maintenance-planned"), "planned jobs"],
                  [value("cnc-maintenance-completed"), "planned completions"],
                  [
                    value("cnc-maintenance-duration"),
                    "average recorded minutes",
                  ],
                ]}
              />
              {tableDetails(
                "cnc-maintenance-work",
                "Selected plans and completed work"
              )}
            </Panel>
          ) : null}
          {department === "planning" && finishedShort ? (
            <FinishedShortTiles
              rows={finishedShort.rows}
              repeats={finishedShort.repeats}
              className={cncReferenceMetricClass}
            />
          ) : null}
          {department === "planning" ? idleReasons : null}
          {department === "planning" ? (
            <>
              {allowed("cnc-fleet-hours")
                ? keep(
                    "cnc-fleet-hours",
                    <Panel
                      title="Machine availability"
                      subtitle={`${shift} · elapsed shift hours`}
                      action={pin("cnc-fleet-hours")}
                    >
                      <ReferenceFleetHours
                        totals={chart("cnc-fleet-hours")}
                        records={table("cnc-machine-hours-detail")}
                        pin={pin("cnc-machine-hours-detail")}
                      />
                    </Panel>
                  )
                : null}
              {keep("cnc-machine-hours-detail", null, {
                alone: (
                  <Panel>
                    <ReferenceDetails
                      expanded
                      title={cncDashboardCards["cnc-machine-hours-detail"][0]}
                      pin={pin("cnc-machine-hours-detail")}
                    >
                      <ReferenceTable
                        data={table("cnc-machine-hours-detail")}
                        label={cncDashboardCards["cnc-machine-hours-detail"][0]}
                        storageKey="cnc-machine-hours-detail"
                      />
                    </ReferenceDetails>
                  </Panel>
                ),
              })}
              {allowed("cnc-production-capacity")
                ? keep(
                    "cnc-production-capacity",
                    <Panel
                      title="Session-based capacity vs actual"
                      subtitle={`${shift} · session time less planned breaks and downtime`}
                      action={pin("cnc-production-capacity")}
                    >
                      <div className="grid gap-4">
                        <CncCapacityChart
                          rows={chart("cnc-production-capacity")}
                        />
                        <ReferenceDetails title="How is capacity calculated?">
                          <p className={subheading}>
                            Capacity uses recorded session time less planned
                            breaks and recorded downtime, divided by the
                            applicable piece cycle standard and rounded down per
                            session. Breaks that overlap downtime are deducted
                            once. An open session counts only until its shift
                            ends. Sessions without an applicable time standard
                            contribute to actual output only.
                          </p>
                        </ReferenceDetails>
                      </div>
                    </Panel>
                  )
                : null}
              {allowed("cnc-category-efficiency")
                ? keep(
                    "cnc-category-efficiency",
                    <Panel
                      title="Machine category-wise efficiency"
                      subtitle={`${shift} · grouped by Machine Master family`}
                      action={pin("cnc-category-efficiency")}
                    >
                      <div className="grid gap-4">
                        <div
                          role="group"
                          aria-label="Efficiency by machine category"
                        >
                          <Columns
                            groups={chart("cnc-category-efficiency").map(
                              ({ label, value }) => ({ label, actual: value })
                            )}
                            unit="%"
                            actualLabel="Efficiency"
                            minimumMaximum={100}
                            palette
                            details={Object.fromEntries(
                              chart("cnc-category-efficiency").flatMap(
                                ({ label, value }) =>
                                  data.categoryRuns?.[label]?.length
                                    ? [
                                        [
                                          label,
                                          <CncCategoryRuns
                                            key={label}
                                            efficiency={value}
                                            label={label}
                                            runs={data.categoryRuns[label]}
                                          />,
                                        ],
                                      ]
                                    : []
                              )
                            )}
                          />
                        </div>
                        <ReferenceDetails title="How is efficiency calculated?">
                          <p className={subheading}>
                            Efficiency is total standard time earned divided by
                            total net working time for completed sessions with
                            output recorded and a piece cycle standard. Planned
                            breaks and downtime are excluded, counting overlaps
                            once. Production includes all matching sessions;
                            measured sessions show which contribute to
                            efficiency. Categories use the current Machine
                            Master family.
                          </p>
                        </ReferenceDetails>
                      </div>
                    </Panel>
                  )
                : null}
              {allowed("cnc-machine-output")
                ? // Off the Planning page (user 2026-12-23); kept for existing pins.
                  keep("cnc-machine-output", null, {
                    alone: (
                      <Panel>
                        <ReferenceDetails
                          title="Machine production breakdown"
                          pin={pin("cnc-machine-output")}
                        >
                          <ReferenceTable
                            data={{
                              columns: [
                                "Machine",
                                "Jobs",
                                "Output",
                                "Rejected",
                                "Downtime (min)",
                              ],
                              rows: data.machines.map((row) => [
                                row.machine,
                                row.jobs.join(", "),
                                row.produced,
                                row.rejected,
                                row.downtime,
                              ]),
                            }}
                            label="Machine production breakdown"
                            storageKey="cnc-reference-machine-production"
                          />
                        </ReferenceDetails>
                      </Panel>
                    ),
                  })
                : null}
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
  return only ? (sections.get(only) ?? null) : page
}
