import { companyCalendarKinds, companyCalendarPartDaySummary, createCompanyCalendarRepository, type CompanyCalendarDay, type CompanyCalendarKind } from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge, statusToneClassNames } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogTrigger } from "@workspace/ui/components/dialog"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@workspace/ui/components/tooltip"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"
import { cn } from "@workspace/ui/lib/utils"

import { CalendarCog } from "lucide-react"

import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { FormGrid, MetricSummary, PageHeader, StandardDialogContent, StandardState, ViewTabs } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { formatIstDate, istDateValue } from "@/lib/date-time"

import { changeCompanyCalendarDayAction, uploadCompanyCalendarAction } from "./actions"

export const dynamic = "force-dynamic"

const kindTones = {
  WEEKLY_OFF: "information",
  HOLIDAY: "danger",
  VACATION: "brand",
  WORKING_DAY: "warning",
  PART_DAY: "accent",
  CELEBRATION: "positive",
} as const satisfies Record<CompanyCalendarKind, SemanticTone>

const kinds = Object.keys(companyCalendarKinds) as CompanyCalendarKind[]
/** When to choose each type, shown in Change a Day. */
const kindHelp = {
  WEEKLY_OFF: "The regular day off: Friday, or Monday during Shravan.",
  HOLIDAY: "One festival or national holiday. The factory is closed.",
  VACATION: "Several days closed in a row, like Diwali or Janmashtami.",
  WORKING_DAY: "A usual weekly off that becomes a working day because the off moved to another date.",
  PART_DAY: "A working day where work stops early. Enter the time; everything after it is off.",
  CELEBRATION: "A working day with an event, like cricket, pickleball or Navratri. Production is not affected.",
} as const satisfies Record<CompanyCalendarKind, string>
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

/** Everyone sees the company calendar; HR with the manage permission uploads the year and changes days. */
export default async function CompanyCalendarPage({ searchParams }: {
  searchParams: Promise<{ year?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  const session = await requireAuthenticatedSession("/account/calendar")
  const canManage = (await listGrantedCapabilities(session.user.id, ["hr.calendar.manage"])).includes("hr.calendar.manage")
  const today = istDateValue()
  const currentYear = Number(today.slice(0, 4))
  const calendar = createCompanyCalendarRepository({ connectionString: readAuthEnvironment().connectionString })
  let years: number[] = []
  let days: CompanyCalendarDay[] = []
  let year = currentYear
  try {
    years = await calendar.listYears()
    const asked = Number(params.year)
    year = Number.isInteger(asked) && asked > 2000 ? asked
      : years.includes(currentYear) || !years.length ? currentYear
        : years.find((value) => value > currentYear) ?? years.at(-1)!
    days = await calendar.listDays(year)
  } finally {
    await calendar.close()
  }
  const byDay = new Map(days.map((entry) => [entry.day, entry]))
  const count = (kind: CompanyCalendarKind) => days.filter((entry) => entry.kind === kind).length
  const nextOff = days.find((entry) => entry.day >= today && !["WORKING_DAY", "PART_DAY", "CELEBRATION"].includes(entry.kind))
  const tabYears = [...new Set([...years, currentYear, year])].sort()

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Company Calendar"
      description="Weekly offs, holidays, vacation, shifted weekly offs, part days (work stops early) and celebrations for the whole company. Days not shown are normal working days. Production planning and delivery dates follow this calendar. Point at a day to see why."
      actions={canManage ? <>
        <DataDownloadButton href="/account/calendar/template" label="Download Template" />
        <MasterDataCsvImportButton accept=".xlsx,.xls" action={uploadCompanyCalendarAction} fileField="calendar_file" label="Upload Year Excel" />
        <ChangeDayDialog key={params.success ?? params.error ?? "closed"} />
      </> : undefined}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    <ViewTabs active={String(year)} label="Calendar year"
      views={tabYears.map((value) => ({ key: String(value), label: String(value), href: `/account/calendar?year=${value}` }))} />
    {!days.length ? <StandardState title={`No Calendar for ${year}`}
      description={canManage ? "Download the template, fill in the year and upload it." : "HR has not uploaded this year's calendar yet."} />
      : <>
        <MetricSummary scope={String(year)} items={[
          ...(nextOff ? [{ label: "Next Off Day", value: `${weekdays[weekdayOf(nextOff.day)]} ${formatIstDate(nextOff.day)}`, tone: "brand" as const }] : []),
          { label: "Weekly Offs", value: count("WEEKLY_OFF"), tone: "information" },
          { label: "Holidays", value: count("HOLIDAY"), tone: "danger" },
          { label: "Vacation Days", value: count("VACATION"), tone: "brand" },
          { label: "Working Days (Off Shifted)", value: count("WORKING_DAY"), tone: "warning" },
          { label: "Part Days", value: count("PART_DAY"), tone: "accent" },
          { label: "Celebrations", value: count("CELEBRATION"), tone: "positive" },
        ]} />
        <SectionCard>
          <CardHeader>
            <CardTitle>{year} at a Glance</CardTitle>
            <CardDescription className="flex flex-wrap gap-2">
              {kinds.map((kind) => <StatusBadge key={kind} tone={kindTones[kind]}>{companyCalendarKinds[kind]}</StatusBadge>)}
            </CardDescription>
          </CardHeader>
          <TooltipProvider delayDuration={100}>
            <CardContent className="grid min-w-0 gap-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {monthNames.map((monthName, month) => <MonthGrid byDay={byDay} key={monthName} month={month} monthName={monthName} today={today} year={year} />)}
            </CardContent>
          </TooltipProvider>
        </SectionCard>
        <SectionCard>
          <CardHeader>
            <CardTitle>All Days</CardTitle>
            <CardDescription>Days marked Changed were updated after the yearly upload.</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            <OperationalTable containerClassName="rounded-md border" filterStorageKey="company-calendar-days">
              <TableHeader><TableRow>
                <TableHead>Date</TableHead><TableHead>Day</TableHead><TableHead>Type</TableHead><TableHead>Name</TableHead><TableHead>Work Stops</TableHead><TableHead>Changed</TableHead>
              </TableRow></TableHeader>
              <TableBody>{days.map((entry) => <TableRow data-state={entry.day === today ? "selected" : undefined} key={entry.day}>
                <TableCell className="font-medium">{formatIstDate(entry.day)}</TableCell>
                <TableCell>{weekdays[weekdayOf(entry.day)]}</TableCell>
                <TableCell><StatusBadge tone={kindTones[entry.kind]}>{companyCalendarKinds[entry.kind]}</StatusBadge></TableCell>
                <TableCell>{entry.name}</TableCell>
                <TableCell>{entry.kind === "PART_DAY" ? companyCalendarPartDaySummary(entry) : ""}</TableCell>
                <TableCell>{entry.changedAt ? <StatusBadge tone="warning">Changed {formatIstDate(entry.changedAt)}</StatusBadge> : ""}</TableCell>
              </TableRow>)}</TableBody>
            </OperationalTable>
          </CardContent>
        </SectionCard>
      </>}
  </main>
}

/** Opens from the page header; remounted after each save so it closes. */
function ChangeDayDialog() {
  return <Dialog>
    <DialogTrigger asChild><Button><CalendarCog aria-hidden="true" />Change a Day</Button></DialogTrigger>
    <StandardDialogContent className="sm:max-w-2xl"
      description="For changes after the yearly upload. Everyone sees the day marked Changed."
      title="Change a Day">
      <form action={changeCompanyCalendarDayAction} className="group/day grid gap-4">
        <FormGrid className="sm:grid-cols-2 xl:grid-cols-2">
          <Field><FieldLabel htmlFor="calendar-day">Date</FieldLabel><Input id="calendar-day" name="day" required type="date" /></Field>
          <Field>
            <FieldLabel htmlFor="calendar-kind">Type</FieldLabel>
            <NativeSelect id="calendar-kind" name="kind" required defaultValue="">
              <NativeSelectOption disabled value="">Choose</NativeSelectOption>
              {kinds.map((kind) => <NativeSelectOption data-part-day={kind === "PART_DAY" || undefined} key={kind} value={kind}>{companyCalendarKinds[kind]}</NativeSelectOption>)}
              <NativeSelectOption value="REMOVE">Normal working day (remove from calendar)</NativeSelectOption>
            </NativeSelect>
          </Field>
          {/* Shown only while Type is Part Day. */}
          <Field className="hidden group-has-[option[data-part-day]:checked]/day:flex">
            <FieldLabel htmlFor="calendar-stops">Work stops at</FieldLabel>
            <Input id="calendar-stops" name="work_stops_at" type="time" />
            <FieldDescription>Example: 9:00 PM ends Shift B at 9 PM and turns Shift C off.</FieldDescription>
          </Field>
          <Field><FieldLabel htmlFor="calendar-name">Name</FieldLabel><Input id="calendar-name" maxLength={200} name="name" placeholder="e.g. Weekly Off shifted to 14-01-2027" /></Field>
        </FormGrid>
        <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Which type should I choose?</summary>
          <dl className="mt-2 grid gap-1.5">
            {kinds.map((kind) => <div className="grid gap-x-3 sm:grid-cols-[8rem_1fr]" key={kind}>
              <dt><StatusBadge tone={kindTones[kind]}>{companyCalendarKinds[kind]}</StatusBadge></dt>
              <dd className="text-muted-foreground">{kindHelp[kind]}</dd>
            </div>)}
            <div className="grid gap-x-3 sm:grid-cols-[8rem_1fr]">
              <dt className="font-medium">Normal working day</dt>
              <dd className="text-muted-foreground">Takes the date off the calendar, e.g. to undo a mistake. To cancel a holiday people already know about, choose Working Day instead so it shows as Changed.</dd>
            </div>
          </dl>
        </details>
        <Button className="w-fit" type="submit">Save Day</Button>
      </form>
    </StandardDialogContent>
  </Dialog>
}

function MonthGrid({ byDay, month, monthName, today, year }: {
  byDay: Map<string, CompanyCalendarDay>
  month: number
  monthName: string
  today: string
  year: number
}) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay()
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return <section aria-label={`${monthName} ${year}`} className="min-w-0">
    <h3 className="mb-2 text-sm font-semibold">{monthName}</h3>
    <div className="grid grid-cols-7 gap-1 text-center text-xs">
      {weekdays.map((weekday) => <span className="text-muted-foreground" key={weekday}>{weekday.slice(0, 2)}</span>)}
      {Array.from({ length: first }, (_, index) => <span key={`blank-${index}`} />)}
      {Array.from({ length }, (_, index) => {
        const day = `${year}-${String(month + 1).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`
        const entry = byDay.get(day)
        const className = cn("rounded border border-transparent py-1 tabular-nums",
          entry && statusToneClassNames[kindTones[entry.kind]],
          day === today && "ring-2 ring-primary")
        if (!entry) return <span className={className} key={day}>{index + 1}</span>
        return <Tooltip key={day}>
          <TooltipTrigger asChild>
            <span aria-label={`${formatIstDate(day)}: ${companyCalendarKinds[entry.kind]}${entry.name ? `, ${entry.name}` : ""}`}
              className={cn(className, "cursor-help")} tabIndex={0}>{index + 1}</span>
          </TooltipTrigger>
          <TooltipContent className="grid max-w-64 gap-0.5 text-left">
            <span className="font-semibold">{weekdays[weekdayOf(day)]} {formatIstDate(day)} · {companyCalendarKinds[entry.kind]}</span>
            {entry.name ? <span>{entry.name}</span> : null}
            {entry.kind === "PART_DAY" ? <span>{companyCalendarPartDaySummary(entry)}</span> : null}
            {entry.changedAt ? <span>Changed {formatIstDate(entry.changedAt)}</span> : null}
          </TooltipContent>
        </Tooltip>
      })}
    </div>
  </section>
}
