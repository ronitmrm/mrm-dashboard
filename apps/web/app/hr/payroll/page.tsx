import Link from "next/link"
import { CheckCircle2, FileText, Pencil, RotateCcw } from "lucide-react"

import { createPayrollRepository, createRecruitmentRepository, salarySplitParts, type CtcSettings, type SalaryMonth, type SavedYearRow } from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { ConfirmSubmitButton } from "@/components/ui/confirm-submit-button"
import { FormGrid, FormSection, PageHeader, ViewTabs } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDateTime, istDateValue } from "@/lib/date-time"
import {
  bonusYear, DEFAULT_CTC_INPUTS, DEFAULT_SALARY_SPLIT, FIRST_CTC_MONTH, monthLabel, NO_CTC_SETTINGS,
  salaryMonthsUntil, savedCtcInputs, savedForYear, yearStartOf,
} from "@/lib/hr/payroll-rules"

import {
  finalizeSalaryMonthAction, reopenSalaryMonthAction, saveCtcRatesAction, saveSalarySplitAction, uploadSalarySheetAction,
} from "./actions"

export const dynamic = "force-dynamic"

export default async function PayrollPage({ searchParams }: {
  searchParams: Promise<{ month?: string; view?: string; year?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  const session = await requireCapability("hr.payroll.read", "/hr/payroll")
  const canManage = (await listGrantedCapabilities(session.user.id, ["hr.payroll.manage"])).includes("hr.payroll.manage")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  const settingsView = params.view === "rates" || params.view === "split" ? params.view : null
  let months: SalaryMonth[] = []
  let settings: CtcSettings = NO_CTC_SETTINGS
  let split: SavedSalarySplit = null
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    if (settingsView === "split") split = await payroll.getSalarySplit(organizationId)
    else if (settingsView) settings = await payroll.listCtcSettings(organizationId)
    else months = await payroll.listMonths(organizationId)
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  const byMonth = new Map(months.map((row) => [row.month, row]))

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Salary"
      description="Upload each month's salary Excel, check it, then Finalise. CTC for each employee is on their Employee Data page."
      actions={settingsView ? undefined : <DataDownloadButton href="/hr/payroll/template" label="Download Template" />}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    <ViewTabs active={settingsView ?? "months"} label="Salary view" views={[
      { key: "months", label: "Salary Months", href: "/hr/payroll" },
      { key: "split", label: "Salary Split", href: "/hr/payroll?view=split" },
      { key: "rates", label: "CTC Rates", href: "/hr/payroll?view=rates" },
    ]} />
    {settingsView === "split" ? <SalarySplitView canManage={canManage} saved={split} /> : settingsView === "rates" ? <YearSettingsView
      action={saveCtcRatesAction} canManage={canManage} defaults={DEFAULT_CTC_INPUTS} saved={savedCtcInputs(settings)} view="rates" year={params.year}
      title="CTC Rates"
      description="Company costs added to every CTC. Company PF is worked out on Gross Salary up to the PF Basic Cap, only for employees with PF On."
      fields={ctcRateFields} columns={[
        { label: "Meal Price Charged", value: (rates) => money(rates.mealPricePerPlate) },
        { label: "Company Meal Cost", value: (rates) => money(rates.mealCostPerPlate) },
        { label: "Meal Subsidy per Plate", value: (rates) => money(rates.mealCostPerPlate - rates.mealPricePerPlate) },
        { label: "Uniform per Year", value: (rates) => money(rates.uniformYearly) },
        { label: "Room per Month", value: (rates) => rates.accommodationMonthly ? money(rates.accommodationMonthly) : "Not set" },
        { label: "Leave Encashment Days", value: (rates) => money(rates.leaveEncashmentDays) },
        { label: "Trip per Year", value: (rates) => money(rates.tripYearly) },
        { label: "PF Basic Cap", value: (rates) => money(rates.basicCap) },
        { label: "Company PF", value: (rates) => `${money(rates.employerPfPercent)}%` },
        { label: "EDLI", value: (rates) => `${money(rates.edliPercent)}%` },
        { label: "PF Admin", value: (rates) => `${money(rates.adminPercent)}%` },
      ]} />
    : <SectionCard>
      <CardHeader>
        <CardTitle>Salary Months</CardTitle>
        <CardDescription>
          Uploading again replaces that month&apos;s Draft. In March, and in a staff member&apos;s leaving month, the app adds the yearly bonus.
          Employees see a month in Salary Record only once it is Final.
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-salary-months">
          <TableHeader><TableRow>
            <TableHead>Month</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Employees</TableHead>
            <TableHead>Uploaded</TableHead><TableHead>Finalised</TableHead><TableHead>Actions</TableHead>
          </TableRow></TableHeader>
          <TableBody>{salaryMonthsUntil(istDateValue().slice(0, 7)).map((month) => {
            const row = byMonth.get(month)
            return <TableRow data-state={month === params.month ? "selected" : undefined} key={month}>
              <TableCell className="font-medium">{monthLabel(month)}</TableCell>
              <TableCell>
                <StatusBadge tone={!row ? "inactive" : row.status === "FINAL" ? "positive" : "warning"}>
                  {!row ? "Not Uploaded" : row.status === "FINAL" ? "Final" : "Draft"}
                </StatusBadge>
              </TableCell>
              <TableCell className="text-right">{row?.slipCount ?? "—"}</TableCell>
              <TableCell>{row ? <>{formatIstDateTime(row.uploadedAt)}<span className="block text-xs text-muted-foreground">{row.uploadedBy ?? ""} · {row.fileName}</span></> : "—"}</TableCell>
              <TableCell>{row?.finalizedAt ? <>{formatIstDateTime(row.finalizedAt)}<span className="block text-xs text-muted-foreground">{row.finalizedBy ?? ""}</span></> : "—"}</TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-2">
                  {row ? <Button asChild size="sm" variant="outline">
                    <Link href={`/account/salary?month=${month}`}><FileText data-icon="inline-start" /> Open Salary Data</Link>
                  </Button> : null}
                  {canManage && row?.status !== "FINAL" ? <MasterDataCsvImportButton
                    accept=".xlsx,.xls"
                    action={uploadSalarySheetAction}
                    fields={{ month }}
                    fileField="salary_file"
                    label={row ? "Upload Again" : "Upload Excel"}
                  /> : null}
                  {canManage && row?.status === "DRAFT" ? <form action={finalizeSalaryMonthAction}>
                    <input name="month" type="hidden" value={month} />
                    <ConfirmSubmitButton
                      confirmDescription="Employees will see these slips. To change anything later you must reopen the month."
                      confirmLabel="Finalise" confirmTitle={`Finalise ${monthLabel(month)}?`} size="sm">
                      <CheckCircle2 data-icon="inline-start" /> Finalise
                    </ConfirmSubmitButton>
                  </form> : null}
                  {canManage && row?.status === "FINAL" ? <form action={reopenSalaryMonthAction}>
                    <input name="month" type="hidden" value={month} />
                    <ConfirmSubmitButton
                      confirmDescription="Employees will stop seeing these slips until the month is Final again. Use this only to correct a mistake."
                      confirmLabel="Reopen" confirmTitle={`Reopen ${monthLabel(month)}?`} size="sm" variant="outline">
                      <RotateCcw data-icon="inline-start" /> Reopen
                    </ConfirmSubmitButton>
                  </form> : null}
                </div>
              </TableCell>
            </TableRow>
          })}</TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>}
  </main>
}

type SavedSalarySplit = Awaited<ReturnType<ReturnType<typeof createPayrollRepository>["getSalarySplit"]>>

function SalarySplitView({ canManage, saved }: { canManage: boolean; saved: SavedSalarySplit }) {
  const percentages = saved?.percentages ?? DEFAULT_SALARY_SPLIT
  return <FormSection title="Salary Split"
    description="How the salary for the days worked is divided on every slip, for staff and workers. The percentages must add up to 100. It only divides the amount: Net Salary does not change.">
    <p className="text-sm text-muted-foreground">
      {saved ? `Saved ${formatIstDateTime(saved.updatedAt)}${saved.updatedBy ? ` by ${saved.updatedBy}` : ""}. A Final month keeps the split it was issued with.`
        : "Not saved yet. These are starting values. Save them before you Finalise a month."}
    </p>
    <form action={saveSalarySplitAction} className="grid gap-4">
      <FormGrid>{salarySplitParts.map(({ key, label }) => <Field key={key}>
        <FieldLabel htmlFor={key}>{label} (%)</FieldLabel>
        <Input defaultValue={percentages[key]} disabled={!canManage} id={key} max="100" min="0" name={key} required step="0.01" type="number" />
      </Field>)}</FormGrid>
      {canManage ? <Button className="w-fit" type="submit">Save</Button> : null}
    </form>
  </FormSection>
}

const money = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 2 })

const ctcRateFields = [
  { key: "mealPricePerPlate", label: "Meal Price Charged per Plate (Rs.)", hint: "What the Meal Deduction in the salary Excel charges for one plate." },
  { key: "mealCostPerPlate", label: "Company Meal Cost per Plate (Rs.)", hint: "What one plate costs the company. The difference is added to CTC." },
  { key: "uniformYearly", label: "Uniform per Employee per Year (Rs.)", hint: "Added to everyone's CTC." },
  { key: "accommodationMonthly", label: "Room per Person per Month (Rs.)", hint: "Added for employees staying in Staff Quarters in the CTC month." },
  { key: "leaveEncashmentDays", label: "Leave Encashment Days per Year", hint: "Staff only. Each day is valued at Gross Salary ÷ Working Days." },
  { key: "tripYearly", label: "Trip per Staff per Year (Rs.)", hint: "Staff only." },
  { key: "basicCap", label: "PF Basic Cap per Month (Rs.)", hint: "PF is on Gross Salary up to this. EPFO limit is Rs. 25,000 from 17 Sep 2026." },
  { key: "employerPfPercent", label: "Company PF (%)", hint: "EPS 8.33% + EPF 3.67% = 12%.", max: 100 },
  { key: "edliPercent", label: "EDLI Insurance (%)", hint: "Paid fully by the company.", max: 100 },
  { key: "adminPercent", label: "PF Admin Charges (%)", hint: "Paid fully by the company.", max: 100 },
] as const

/** Settings saved per April–March year. A year not saved uses the latest earlier year's, else the defaults. */
function YearSettingsView<T extends Record<string, number>>({ action, canManage, columns, defaults, description, fields, saved, title, view, year }: {
  action: (formData: FormData) => Promise<void>
  canManage: boolean
  columns: readonly { label: string; value: (rates: T) => string }[]
  defaults: T
  description: string
  fields: readonly { key: keyof T & string; label: string; hint: string; max?: number }[]
  saved: readonly SavedYearRow<T>[]
  title: string
  view: string
  year: string | undefined
}) {
  const currentYear = yearStartOf(istDateValue().slice(0, 7))
  const years: number[] = []
  for (let value = currentYear + 1; value >= yearStartOf(FIRST_CTC_MONTH); value -= 1) years.push(value)
  const editing = years.find((value) => String(value) === year) ?? years.find((value) => value === currentYear) ?? yearStartOf(FIRST_CTC_MONTH)
  const label = (value: number) => bonusYear(`${value}-04`).label
  const ratesFor = (value: number): T => savedForYear(saved, value) ?? defaults
  const editingRates = ratesFor(editing)

  return <>
    <SectionCard>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {description}{" "}One set for each April–March year; a year without its own uses the year before.
          Changing a year changes that year&apos;s CTC and letters.
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <OperationalTable containerClassName="rounded-md border" filterStorageKey={`hr-salary-${view}`}>
          <TableHeader><TableRow>
            <TableHead>Year</TableHead>
            {columns.map((column) => <TableHead className="text-right" key={column.label}>{column.label}</TableHead>)}
            <TableHead>Set</TableHead>{canManage ? <TableHead>Actions</TableHead> : null}
          </TableRow></TableHeader>
          <TableBody>{years.map((value) => {
            const rates = ratesFor(value)
            const own = saved.find((row) => row.yearStart === value)
            const from = saved.find((row) => row.yearStart < value)
            return <TableRow data-state={value === editing ? "selected" : undefined} key={value}>
              <TableCell className="font-medium">{label(value)}</TableCell>
              {columns.map((column) => <TableCell className="text-right" key={column.label}>{column.value(rates)}</TableCell>)}
              <TableCell>
                {own ? <>{formatIstDateTime(own.updatedAt)}<span className="block text-xs text-muted-foreground">{own.updatedBy ?? ""}</span></>
                  : <StatusBadge tone="inactive">{from ? `Same as ${label(from.yearStart)}` : "Starting values"}</StatusBadge>}
              </TableCell>
              {canManage ? <TableCell>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/hr/payroll?view=${view}&year=${value}`} scroll={false}><Pencil data-icon="inline-start" /> Change</Link>
                </Button>
              </TableCell> : null}
            </TableRow>
          })}</TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>
    {canManage ? <FormSection title={`Change ${title} for ${label(editing)}`}
      description={`Used for CTCs of April ${editing} to March ${editing + 1}. Click Change on another year above to set that year.`}>
      <form action={action} className="grid gap-4" key={editing}>
        <input name="year" type="hidden" value={editing} />
        <FormGrid>{fields.map((field) => <Field key={field.key}>
          <FieldLabel htmlFor={field.key}>{field.label}</FieldLabel>
          <Input defaultValue={editingRates[field.key]} id={field.key} max={field.max} min="0" name={field.key} required step="0.01" type="number" />
          <FieldDescription>{field.hint}</FieldDescription>
        </Field>)}</FormGrid>
        <Button className="w-fit" type="submit">Save</Button>
      </form>
    </FormSection> : null}
  </>
}
