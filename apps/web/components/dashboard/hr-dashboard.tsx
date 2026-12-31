import Link from "next/link"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  CardDescription,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

import { formatIstDate } from "@/lib/date-time"
import {
  hrDashboardCards,
  hrDashboardHref,
  monthLabel,
  type HrDashboardCardId,
  type HrDashboardData,
  type HrDashboardFilters,
  type HrTable,
} from "@/lib/hr-dashboard"
import {
  CncDashboardHeading,
  cncReferenceMetricClass,
} from "./cnc-dashboard-cards"
import { CncColumns, CncCounts } from "./cnc-columns"
import {
  PanelBody,
  ReferenceMetricDetail,
  ReferenceTable,
} from "./cnc-reference-controls"
import { DashboardErrorState, FilterBar } from "./dashboard-components"
import { PinDashboardMetricButton } from "./pin-dashboard-metric-button"

const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 }).format

function periodLabel({ from, to }: HrDashboardFilters) {
  const month = from.slice(0, 7)
  const nextDay = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000)
  return from.endsWith("-01") &&
    to.startsWith(month) &&
    nextDay.getUTCDate() === 1
    ? monthLabel(month)
    : `${formatIstDate(from)} – ${formatIstDate(to)}`
}

function HrFilterBar({
  departments,
  filters,
  summary,
}: {
  departments: readonly string[]
  filters: HrDashboardFilters
  summary: string
}) {
  const field = "flex flex-wrap items-center gap-2"
  return (
    <form action={hrDashboardHref} key={JSON.stringify(filters)}>
      <FilterBar
        className="gap-x-3 gap-y-4 rounded-xl p-4 shadow-none sm:p-5"
        label="HR filters"
      >
        <div className={field}>
          <Label htmlFor="hr-dashboard-department">Department</Label>
          <NativeSelect
            className="h-[42px] max-w-full min-w-40 bg-background"
            defaultValue={filters.department}
            id="hr-dashboard-department"
            name="department"
          >
            <NativeSelectOption value="all">All departments</NativeSelectOption>
            {departments.map((department) => (
              <NativeSelectOption key={department} value={department}>
                {department}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {(["from", "to"] as const).map((name) => (
          <div className={field} key={name}>
            <Label htmlFor={`hr-dashboard-${name}`}>
              {name === "from" ? "From" : "To"}
            </Label>
            <Input
              className="h-[42px] w-[148px] bg-background"
              defaultValue={filters[name]}
              id={`hr-dashboard-${name}`}
              name={name}
              required
              type="date"
            />
          </div>
        ))}
        <output className="basis-full text-xs text-muted-foreground sm:text-right">
          {summary}
        </output>
        <div className="flex basis-full flex-wrap items-center gap-3 border-t border-dotted pt-3">
          <div className={field}>
            <Label htmlFor="hr-dashboard-month">View month</Label>
            <Input
              className="h-9 w-[208px] max-w-full bg-background"
              defaultValue={filters.from.slice(0, 7)}
              id="hr-dashboard-month"
              name="month"
              type="month"
            />
          </div>
          <Button name="applyMonth" type="submit" value="1" variant="outline">
            Apply month
          </Button>
          <Button type="submit">Apply filters</Button>
        </div>
      </FilterBar>
      {filters.from > filters.to ? (
        <DashboardErrorState
          description="Choose an end date on or after the start date."
          title="Check your dates"
        />
      ) : null}
    </form>
  )
}

/** The HR dashboard, or with `only` just that card as pinned on My Dashboard. */
export function HrDashboard({
  actions,
  data,
  filters,
  only,
  pinnedIds,
}: {
  actions?: ReactNode
  data: HrDashboardData
  filters: HrDashboardFilters
  only?: HrDashboardCardId
  pinnedIds: ReadonlySet<string>
}) {
  const period = periodLabel(filters)
  const place =
    filters.department === "all" ? "All departments" : filters.department
  const { early, notJoined, previousMonth, probation, salary, tables, vacancies } = data
  const pin = (id: HrDashboardCardId) =>
    only ? (
      <Button asChild size="sm" variant="ghost">
        <Link href={hrDashboardHref}>View records</Link>
      </Button>
    ) : (
      <PinDashboardMetricButton
        cardId={id}
        alreadyPinned={pinnedIds.has(id)}
        title={hrDashboardCards[id][0]}
      />
    )
  const tile = (
    id: HrDashboardCardId,
    value: number | string,
    foot: string,
    records: HrTable,
    featured = false
  ) => (
    <ReferenceMetricDetail
      className={cncReferenceMetricClass}
      featured={featured}
      foot={foot}
      key={id}
      label={hrDashboardCards[id][0]}
      pin={only ? null : pin(id)}
      records={records}
      title={`${hrDashboardCards[id][0]} · ${place}`}
      value={value}
    />
  )
  const panel = (id: HrDashboardCardId, line: string, children: ReactNode) => (
    <div className="col-span-full min-w-0" key={id}>
      <SectionCard className="min-w-0 rounded-[20px] shadow-none">
        <PanelBody
          action={pin(id)}
          collapsed
          heading={
            <div>
              <CardTitle className="text-xl">{hrDashboardCards[id][0]}</CardTitle>
              <CardDescription>{line}</CardDescription>
            </div>
          }
        >
          <div className="grid gap-4">{children}</div>
        </PanelBody>
      </SectionCard>
    </div>
  )
  const table = (id: HrDashboardCardId, records: HrTable, part = "") => (
    <ReferenceTable
      data={records}
      label={`${hrDashboardCards[id][0]}${part && ` · ${part}`}`}
      storageKey={`${id}${part && `-${part}`}`}
    />
  )
  const note = (text: string) => (
    <p className="text-xs text-muted-foreground">{text}</p>
  )

  /** A section from the salary sheets: nothing without access, a plain line until a sheet is uploaded. */
  const salaryPanel = (
    id: HrDashboardCardId,
    line: (total: NonNullable<typeof salary>["total"]) => string,
    content: (sheets: NonNullable<typeof salary>) => ReactNode
  ) =>
    salary
      ? panel(
          id,
          salary.label
            ? `${place} · ${salary.label} · ${line(salary.total)}`
            : salary.uploaded
              ? `No salary sheet for ${period} or before`
              : "Waiting for the first salary sheet",
          salary.label ? (
            <>
              {content(salary)}
              {note(
                `From the salary sheet of ${salary.label}, the latest one uploaded for the selected dates.${salary.drafts.length ? ` ${salary.drafts.join(", ")} is not Final yet, so figures may change.` : ""}`
              )}
            </>
          ) : (
            note(
              "This fills in by itself once HR uploads the monthly sheet in HR & Recruitment, Salary."
            )
          )
        )
      : null

  const tiles: Partial<Record<HrDashboardCardId, ReactNode>> = {
    "hr-dashboard-active": tile(
      "hr-dashboard-active",
      data.active,
      `Working today, on ${data.activePosts} posts`,
      tables.departments,
      true
    ),
    "hr-dashboard-recorded": tile(
      "hr-dashboard-recorded",
      data.recorded,
      `${data.active} working · ${data.recorded - data.active} left or not started`,
      tables.departments
    ),
    "hr-dashboard-joined": tile(
      "hr-dashboard-joined",
      data.joined,
      `${period} · ${data.rejoined} rejoined · ${previousMonth.label}: ${previousMonth.joined}`,
      tables.joined
    ),
    "hr-dashboard-left": tile(
      "hr-dashboard-left",
      data.left,
      `${period} · rises as HR enters leavers · ${previousMonth.label}: ${previousMonth.left}`,
      tables.left
    ),
    "hr-dashboard-on-target": tile(
      "hr-dashboard-on-target",
      vacancies.filled ? `${vacancies.onTarget} of ${vacancies.filled}` : "—",
      `${vacancies.filled ? "Joined" : "No vacancy filled"} in ${period} · since the start: ${vacancies.allOnTarget} of ${vacancies.allFilled}`,
      tables.onTarget
    ),
  }
  const sections: Partial<Record<HrDashboardCardId, ReactNode>> = {
    "hr-dashboard-probation": panel(
      "hr-dashboard-probation",
      `${place} · ${probation.due} due now, ${probation.over30} of them more than 30 days late · ${probation.soon} more in the next 30 days`,
      <>
        {table("hr-dashboard-probation", tables.probation)}
        {note(
          "Shows today's position, whatever dates are selected. Someone leaves this list when their Appointment Letter is issued or the probation date is extended in HR Tasks."
        )}
      </>
    ),
    "hr-dashboard-vacancies": panel(
      "hr-dashboard-vacancies",
      `${place} · ${vacancies.open} open · ${vacancies.late} past the target date`,
      <>
        {table("hr-dashboard-vacancies", tables.open)}
        {note(
          "Shows today's position, whatever dates are selected. A vacancy stays here until the selected person actually joins."
        )}
      </>
    ),
    "hr-dashboard-no-hiring": panel(
      "hr-dashboard-no-hiring",
      `${place} · ${data.noHiring} vacant ${data.noHiring === 1 ? "post" : "posts"} with no open vacancy`,
      <>
        {table("hr-dashboard-no-hiring", tables.noHiring)}
        {note(
          "Shows today's position, whatever dates are selected. A post leaves this list when a job is created for it, or when the post is deleted because it is not needed."
        )}
      </>
    ),
    "hr-dashboard-not-joined": panel(
      "hr-dashboard-not-joined",
      `${place} · ${notJoined.now} in ${period} · ${notJoined.all} since the start`,
      <>
        {table("hr-dashboard-not-joined", tables.notJoined)}
        {note("Shows everyone since the start, latest first.")}
      </>
    ),
    "hr-dashboard-monthly": panel(
      "hr-dashboard-monthly",
      `${place} · last 12 months · ${data.monthly.reduce((sum, row) => sum + row.joined, 0)} joined · ${data.monthly.reduce((sum, row) => sum + row.left, 0)} left`,
      <>
        <CncColumns
          comparison
          narrow
          groups={data.monthly.map(({ label, joined, left }) => ({
            label,
            actual: joined,
            capacity: left,
          }))}
          names={["Joined", "Left"]}
        />
        {note(
          "Moving to another post or department is not counted as joining or leaving. Older months may be incomplete, as only the records entered in the software are counted."
        )}
      </>
    ),
    "hr-dashboard-reasons": panel(
      "hr-dashboard-reasons",
      `${place} · ${data.left} left in ${period} · ${data.leftYear} in the last 12 months`,
      <>
        {table(
          "hr-dashboard-reasons",
          {
            columns: ["How they left", period, "Last 12 months"],
            rows: data.reasons.map((row) => [row.name, row.now, row.year]),
          },
          "count"
        )}
        {table("hr-dashboard-reasons", tables.reasons)}
        {note(
          "The software records how a person left. The actual reason shows under Remark only when HR writes it while entering the leaver."
        )}
      </>
    ),
    "hr-dashboard-early": panel(
      "hr-dashboard-early",
      `${place} · ${early.now} of the ${data.left} who left in ${period} · ${early.year} of ${data.leftYear} in the last 12 months`,
      table("hr-dashboard-early", tables.early)
    ),
    "hr-dashboard-departments": panel(
      "hr-dashboard-departments",
      `${place} · ${tables.departments.rows.length} ${tables.departments.rows.length === 1 ? "department" : "departments"} · joined and left in ${period}`,
      <>
        <CncCounts
          values={[
            [data.active, "working"],
            [
              tables.departments.rows.reduce((sum, row) => sum + Number(row[2]), 0),
              "vacant posts",
            ],
            [data.joined, "joined"],
            [data.left, "left"],
          ]}
        />
        {table("hr-dashboard-departments", tables.departments)}
        {note(
          "Someone holding posts in two departments is shown in both, so the departments can add up to more than the total."
        )}
      </>
    ),
    "hr-dashboard-service": panel(
      "hr-dashboard-service",
      `${place} · ${data.service.map(({ name, count }) => `${name}: ${count}`).join(" · ")}`,
      <>
        <CncColumns
          actualLabel="Working"
          groups={data.service.map(({ name, count }) => ({ label: name, actual: count }))}
          unit="people"
        />
        {table("hr-dashboard-service", tables.service)}
        {note(
          "Counted up to today from the joining date. For someone who left and came back, from the day they came back."
        )}
      </>
    ),
    "hr-dashboard-gender": panel(
      "hr-dashboard-gender",
      `${place} · ${data.gender.map(({ name, count }) => `${name}: ${count}`).join(" · ")}`,
      <>
        <CncCounts
          values={data.gender.map(({ name, count }) => [count, name.toLowerCase()])}
        />
        {table("hr-dashboard-gender", tables.gender)}
        {note(
          "Gender is asked in Employee Master when a person joins, and can be filled in Employee Data for others. Not recorded means it is not filled in yet."
        )}
      </>
    ),
    "hr-dashboard-attendance": salaryPanel(
      "hr-dashboard-attendance",
      (total) => `${total.absentPercent}% absent`,
      ({ monthly, tables: sheets, total }) => (
        <>
          <CncCounts
            values={[
              [number(total.present), "present days"],
              [number(total.absent), "absent days"],
              [number(total.paidLeave), "of which paid leave"],
              [`${total.absentPercent}%`, "absent"],
            ]}
          />
          <CncColumns
            actualLabel="Absent"
            groups={monthly.map((row) => ({ label: row.label, actual: row.absentPercent }))}
            narrow
            unit="%"
          />
          {table("hr-dashboard-attendance", sheets.attendance)}
        </>
      )
    ),
    "hr-dashboard-overtime": salaryPanel(
      "hr-dashboard-overtime",
      (total) => `${number(total.overtimeHours + total.extraHours)} hours · Rs ${number(total.overtimeAmount)}`,
      ({ monthly, tables: sheets, total }) => (
        <>
          <CncCounts
            values={[
              [number(total.overtimeHours), "overtime hours"],
              [number(total.extraHours), "extra hours"],
              [`Rs ${number(total.overtimeAmount)}`, "paid for both"],
            ]}
          />
          <CncColumns
            actualLabel="Overtime and extra hours"
            groups={monthly.map((row) => ({
              label: row.label,
              actual: Math.round(row.overtimeHours + row.extraHours),
            }))}
            narrow
            unit="hr"
          />
          {table("hr-dashboard-overtime", sheets.overtime)}
        </>
      )
    ),
    "hr-dashboard-salary-cost": salaryPanel(
      "hr-dashboard-salary-cost",
      (total) => `Rs ${number(total.cost)}`,
      ({ monthly, tables: sheets, total }) => (
        <>
          <CncCounts
            values={[
              [`Rs ${number(total.gross)}`, "salary earned, overtime included"],
              [`Rs ${number(total.company)}`, "employer PF, EDLI, Admin and ESIC"],
              [`Rs ${number(total.bonus)}`, "bonus"],
              [`Rs ${number(total.cost)}`, "total cost"],
            ]}
          />
          <CncColumns
            actualLabel="Total cost"
            groups={monthly.map((row) => ({
              label: row.label,
              actual: Math.round(row.cost / 1000) / 100,
            }))}
            narrow
            unit="lakh"
          />
          {table("hr-dashboard-salary-cost", sheets.cost)}
        </>
      )
    ),
  }
  if (only) return tiles[only] ?? sections[only] ?? null
  return (
    <div className="grid gap-5">
      <CncDashboardHeading
        actions={actions}
        description="Human Resources · employees, joining, leaving, vacancies and salary sheets"
        title={`${period} · ${place}`}
      />
      <HrFilterBar
        departments={data.departments}
        filters={filters}
        summary={`${place} · ${data.active} working · ${data.joined} joined · ${data.left} left`}
      />
      <section
        aria-label="HR indicators"
        className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5"
      >
        {Object.values(tiles)}
      </section>
      {Object.values(sections)}
    </div>
  )
}
