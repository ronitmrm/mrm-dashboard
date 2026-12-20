import { companyCalendarKinds, createCompanyCalendarRepository, type CompanyCalendarDay, type CompanyCalendarKind } from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge, statusToneClassNames } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"
import { cn } from "@workspace/ui/lib/utils"

import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { FormGrid, MetricSummary, PageHeader, StandardState, ViewTabs } from "@/components/ui/golden-patterns"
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
} as const satisfies Record<CompanyCalendarKind, SemanticTone>

const kinds = Object.keys(companyCalendarKinds) as CompanyCalendarKind[]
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
  const nextOff = days.find((entry) => entry.day >= today && entry.kind !== "WORKING_DAY")
  const tabYears = [...new Set([...years, currentYear, year])].sort()

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Company Calendar"
      description="Weekly offs, holidays, vacation and shifted weekly offs for the whole company. Days not shown are normal working days. Production planning and delivery dates follow this calendar."
      actions={canManage ? <>
        <DataDownloadButton href="/account/calendar/template" label="Download Template" />
        <MasterDataCsvImportButton accept=".xlsx,.xls" action={uploadCompanyCalendarAction} fileField="calendar_file" label="Upload Year Excel" />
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
        ]} />
        <SectionCard>
          <CardHeader>
            <CardTitle>{year} at a Glance</CardTitle>
            <CardDescription className="flex flex-wrap gap-2">
              {kinds.map((kind) => <StatusBadge key={kind} tone={kindTones[kind]}>{companyCalendarKinds[kind]}</StatusBadge>)}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {monthNames.map((monthName, month) => <MonthGrid byDay={byDay} key={monthName} month={month} monthName={monthName} today={today} year={year} />)}
          </CardContent>
        </SectionCard>
        <SectionCard>
          <CardHeader>
            <CardTitle>All Days</CardTitle>
            <CardDescription>Days marked Changed were updated after the yearly upload.</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            <OperationalTable containerClassName="rounded-md border" filterStorageKey="company-calendar-days">
              <TableHeader><TableRow>
                <TableHead>Date</TableHead><TableHead>Day</TableHead><TableHead>Type</TableHead><TableHead>Name</TableHead><TableHead>Changed</TableHead>
              </TableRow></TableHeader>
              <TableBody>{days.map((entry) => <TableRow data-state={entry.day === today ? "selected" : undefined} key={entry.day}>
                <TableCell className="font-medium">{formatIstDate(entry.day)}</TableCell>
                <TableCell>{weekdays[weekdayOf(entry.day)]}</TableCell>
                <TableCell><StatusBadge tone={kindTones[entry.kind]}>{companyCalendarKinds[entry.kind]}</StatusBadge></TableCell>
                <TableCell>{entry.name}</TableCell>
                <TableCell>{entry.changedAt ? <StatusBadge tone="warning">Changed {formatIstDate(entry.changedAt)}</StatusBadge> : ""}</TableCell>
              </TableRow>)}</TableBody>
            </OperationalTable>
          </CardContent>
        </SectionCard>
      </>}
    {canManage ? <SectionCard width="wide">
      <CardHeader>
        <CardTitle>Change a Day</CardTitle>
        <CardDescription>
          For changes after the yearly upload. Everyone sees the day marked Changed. To cancel a holiday, set it to Working Day so people notice.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={changeCompanyCalendarDayAction} className="grid gap-4">
          <FormGrid>
            <Field><FieldLabel htmlFor="calendar-day">Date</FieldLabel><Input id="calendar-day" name="day" required type="date" /></Field>
            <Field>
              <FieldLabel htmlFor="calendar-kind">Type</FieldLabel>
              <NativeSelect id="calendar-kind" name="kind" required defaultValue="">
                <NativeSelectOption disabled value="">Choose</NativeSelectOption>
                {kinds.map((kind) => <NativeSelectOption key={kind} value={kind}>{companyCalendarKinds[kind]}</NativeSelectOption>)}
                <NativeSelectOption value="REMOVE">Normal working day (remove from calendar)</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field><FieldLabel htmlFor="calendar-name">Name</FieldLabel><Input id="calendar-name" maxLength={200} name="name" placeholder="e.g. Weekly Off shifted to 14-01-2027" /></Field>
          </FormGrid>
          <Button className="w-fit" type="submit">Save Day</Button>
        </form>
      </CardContent>
    </SectionCard> : null}
  </main>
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
        return <span
          className={cn("rounded border border-transparent py-1 tabular-nums",
            entry && statusToneClassNames[kindTones[entry.kind]],
            day === today && "ring-2 ring-primary")}
          key={day}
          title={entry ? `${companyCalendarKinds[entry.kind]}${entry.name ? ` · ${entry.name}` : ""}` : undefined}
        >{index + 1}</span>
      })}
    </div>
  </section>
}
