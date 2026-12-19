import Link from "next/link"
import { CheckCircle2, RotateCcw } from "lucide-react"

import {
  createPayrollRepository, createRecruitmentRepository, groupEmployeeTerms,
  type SalaryMonth, type SalarySlip,
} from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { ConfirmSubmitButton } from "@/components/ui/confirm-submit-button"
import { MetricSummary, PageHeader, StandardState, ViewTabs } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDateTime, istDateValue } from "@/lib/date-time"
import {
  annualCtc, assessBonus, BONUS_RATE, bonusYear, FIRST_SALARY_MONTH, groupBy, monthLabel, rupees,
  salaryMonthsUntil, termForMonth, userTypeLabel,
} from "@/lib/hr/payroll-rules"

import { finalizeSalaryMonthAction, reopenSalaryMonthAction, uploadSalarySheetAction } from "./actions"

export const dynamic = "force-dynamic"

type View = "months" | "bonus" | "ctc"
type Term = ReturnType<typeof groupEmployeeTerms>[number]

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/
const slipHref = (slip: SalarySlip) => `/account/salary/slips/${slip.id}`
const sum = (slips: readonly SalarySlip[], value: (slip: SalarySlip) => number) =>
  slips.reduce((total, slip) => total + value(slip), 0)

export default async function PayrollPage({ searchParams }: {
  searchParams: Promise<{ view?: string; month?: string; year?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  const session = await requireCapability("hr.payroll.read", "/hr/payroll")
  const canManage = (await listGrantedCapabilities(session.user.id, ["hr.payroll.manage"])).includes("hr.payroll.manage")
  const currentMonth = istDateValue().slice(0, 7)
  const view: View = params.view === "bonus" || params.view === "ctc" ? params.view : "months"
  const selectedMonth = params.month && monthPattern.test(params.month) ? params.month : null
  const year = bonusYear(params.year && /^\d{4}$/.test(params.year) ? `${params.year}-04` : currentMonth)

  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  let months: SalaryMonth[] = []
  let slips: SalarySlip[] = []
  let terms: Term[] = []
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    months = await payroll.listMonths(organizationId)
    if (view === "months" && selectedMonth) {
      slips = await payroll.listSlips(organizationId, { fromMonth: selectedMonth, toMonth: selectedMonth })
    } else if (view === "bonus") {
      slips = await payroll.listSlips(organizationId, { fromMonth: year.fromMonth, toMonth: year.toMonth })
      terms = groupEmployeeTerms(await recruitment.listEmployeeAssignments(organizationId))
    } else if (view === "ctc") {
      slips = await payroll.listSlips(organizationId, { fromMonth: FIRST_SALARY_MONTH, toMonth: currentMonth })
    }
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Salary"
      description="Monthly salary slips, yearly bonus and CTC from the salary sheet HR uploads."
      actions={<DataDownloadButton href="/hr/payroll/template" label="Download Template" />}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    <ViewTabs active={view} label="Salary views" views={[
      { href: "/hr/payroll", key: "months", label: "Monthly Salary" },
      { href: "/hr/payroll?view=bonus", key: "bonus", label: "Bonus" },
      { href: "/hr/payroll?view=ctc", key: "ctc", label: "CTC" },
    ]} />
    {view === "months" ? <>
      <MonthsRegister canManage={canManage} currentMonth={currentMonth} months={months} selectedMonth={selectedMonth} />
      {selectedMonth ? <MonthSlips month={selectedMonth} slips={slips} status={months.find((row) => row.month === selectedMonth)?.status ?? null} /> : null}
    </> : view === "bonus" ? <BonusRegister currentMonth={currentMonth} slips={slips} terms={terms} year={year} />
      : <CtcRegister slips={slips} />}
  </main>
}

function MonthsRegister({ canManage, currentMonth, months, selectedMonth }: {
  canManage: boolean; currentMonth: string; months: SalaryMonth[]; selectedMonth: string | null
}) {
  const byMonth = new Map(months.map((row) => [row.month, row]))
  return <SectionCard>
    <CardHeader>
      <CardTitle>Salary Months</CardTitle>
      <CardDescription>
        Upload each month&apos;s salary Excel (one sheet, Template columns). Uploading again replaces that month&apos;s Draft.
        In March, and in a staff member&apos;s leaving month, the app adds the yearly bonus to the slip. Employees see a month only once it is Final.
      </CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">
      <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-salary-months">
        <TableHeader><TableRow>
          <TableHead>Month</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Slips</TableHead>
          <TableHead>Uploaded</TableHead><TableHead>Finalised</TableHead><TableHead>Actions</TableHead>
        </TableRow></TableHeader>
        <TableBody>{salaryMonthsUntil(currentMonth).map((month) => {
          const row = byMonth.get(month)
          return <TableRow data-state={month === selectedMonth ? "selected" : undefined} key={month}>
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
                {row ? <Button asChild size="sm" variant="outline"><Link href={`/hr/payroll?month=${month}`}>Open Slips</Link></Button> : null}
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
  </SectionCard>
}

function MonthSlips({ month, slips, status }: { month: string; slips: SalarySlip[]; status: SalaryMonth["status"] | null }) {
  const netPay = sum(slips, (slip) => slip.figures.netPay)
  const bonus = sum(slips, (slip) => slip.bonus)
  return <SectionCard>
    <CardHeader className="gap-3">
      <CardTitle>{monthLabel(month)} Salary Slips</CardTitle>
      <CardDescription>
        {status === "FINAL" ? "Final: employees can see their slips." : "Draft: only HR can see these slips."} Total to Pay is the salary Net Pay plus any bonus added by the app.
      </CardDescription>
      <div className="flex flex-wrap gap-2">
        <DataDownloadButton href={`/hr/payroll/payment-list?month=${month}`} label="Download Payment List" />
      </div>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      <MetricSummary scope={`${monthLabel(month)} · all uploaded slips`} items={[
        { label: "Employees", value: slips.length, tone: "information" },
        { label: "Salary Net Pay", value: `Rs. ${rupees(netPay)}`, tone: "brand" },
        { label: "Bonus Added", value: `Rs. ${rupees(bonus)}`, tone: "accent" },
        { label: "Total to Pay", value: `Rs. ${rupees(netPay + bonus)}`, tone: "positive" },
      ]} />
      {slips.length ? <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-salary-month-slips">
        <TableHeader><TableRow>
          <TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead>
          <TableHead className="text-right">Pay Days</TableHead><TableHead className="text-right">Gross Earning</TableHead>
          <TableHead className="text-right">Deductions</TableHead><TableHead className="text-right">Net Pay</TableHead>
          <TableHead className="text-right">Bonus</TableHead><TableHead className="text-right">Total to Pay</TableHead><TableHead>Slip</TableHead>
        </TableRow></TableHeader>
        <TableBody>{slips.map((slip) => <TableRow key={slip.id}>
          <TableCell className="font-medium">{slip.employeeCode}</TableCell>
          <TableCell>{slip.employeeName}<span className="block text-xs text-muted-foreground">{slip.designation ?? ""}</span></TableCell>
          <TableCell>{userTypeLabel(slip.userType)}</TableCell>
          <TableCell className="text-right">{slip.figures.totalPayDays}</TableCell>
          <TableCell className="text-right">{rupees(slip.figures.grossEarning)}</TableCell>
          <TableCell className="text-right">{rupees(slip.figures.totalDeduction)}</TableCell>
          <TableCell className="text-right">{rupees(slip.figures.netPay)}</TableCell>
          <TableCell className="text-right">{slip.bonus ? rupees(slip.bonus) : "—"}
            {slip.bonusNote ? <span className="block text-xs text-muted-foreground">{slip.bonusNote}</span> : null}
          </TableCell>
          <TableCell className="text-right font-medium">{rupees(slip.figures.netPay + slip.bonus)}</TableCell>
          <TableCell><AttachmentViewerLink className="font-medium text-primary underline underline-offset-4" fileName={`Salary Slip ${slip.employeeCode} ${month}.pdf`} href={slipHref(slip)} mediaType="application/pdf">View Slip</AttachmentViewerLink></TableCell>
        </TableRow>)}</TableBody>
        <TableFooter><TableRow>
          <TableCell colSpan={6}>Total</TableCell>
          <TableCell className="text-right">{rupees(netPay)}</TableCell>
          <TableCell className="text-right">{rupees(bonus)}</TableCell>
          <TableCell className="text-right">{rupees(netPay + bonus)}</TableCell>
          <TableCell />
        </TableRow></TableFooter>
      </OperationalTable> : <StandardState title="No Slips" description="Upload the salary Excel for this month." />}
    </CardContent>
  </SectionCard>
}

function BonusRegister({ currentMonth, slips, terms, year }: {
  currentMonth: string; slips: SalarySlip[]; terms: Term[]; year: ReturnType<typeof bonusYear>
}) {
  const termsByCode = groupBy(terms, (term) => term.employeeCode.trim())
  const marchUploaded = slips.some((slip) => slip.month === year.toMonth)
  const rows = [...groupBy(slips, (slip) => slip.employeeCode)].map(([employeeCode, employeeSlips]) => {
    const latest = employeeSlips[0]!
    const term = termForMonth(termsByCode.get(employeeCode) ?? [], latest.month)
    const assessed = assessBonus({ userType: latest.userType, term, month: latest.month, slips: employeeSlips })
    const paid = employeeSlips.find((slip) => slip.bonus > 0)
    const refused = employeeSlips.find((slip) => slip.bonusNote.startsWith("No bonus"))
    const status = paid
      ? { label: "Paid", tone: "positive" as const, note: `With ${monthLabel(paid.month)} salary` }
      : refused
        ? { label: "Not Eligible", tone: "inactive" as const, note: refused.bonusNote }
        : assessed.eligible
          ? { label: "Due", tone: "information" as const, note: `${assessed.reason} · paid with March salary${latest.userType === "Employee" ? " or leaving month" : ""}` }
          : latest.userType === "Worker" && !marchUploaded
            ? { label: "Not Yet", tone: "warning" as const, note: assessed.reason }
            : { label: "Not Eligible", tone: "inactive" as const, note: assessed.reason }
    return { employeeCode, latest, term, assessed, paid, status, months: employeeSlips.length }
  })
  const startYears = Array.from({ length: Number(bonusYear(currentMonth).fromMonth.slice(0, 4)) - 2025 }, (_, index) => 2026 + index).reverse()
  return <SectionCard>
    <CardHeader className="gap-3">
      <CardTitle>Bonus {year.label}</CardTitle>
      <CardDescription>
        Bonus = 8.33% of (Gross Earning − Overtime Amount − Extra Hours Amount), April to March.
        Workers need 180 present days and must be in the March salary. Staff must have joined by 30 September; staff who leave are paid with their leaving month&apos;s salary.
        Amounts for &quot;Due&quot; and &quot;Not Yet&quot; are so far, from the months uploaded.
      </CardDescription>
      <ViewTabs active={year.fromMonth.slice(0, 4)} label="Bonus years" views={startYears.map((start) => ({
        href: `/hr/payroll?view=bonus&year=${start}`, key: String(start), label: bonusYear(`${start}-04`).label,
      }))} />
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      <MetricSummary scope={`Bonus year ${year.label} · employees with uploaded slips`} items={[
        { label: "Employees", value: rows.length, tone: "information" },
        { label: "Bonus Paid", value: `Rs. ${rupees(rows.reduce((total, row) => total + (row.paid?.bonus ?? 0), 0))}`, tone: "positive" },
        { label: "Bonus Due So Far", value: `Rs. ${rupees(rows.reduce((total, row) => total + (row.status.label === "Due" ? row.assessed.amount : 0), 0))}`, tone: "warning" },
      ]} />
      {rows.length ? <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-salary-bonus">
        <TableHeader><TableRow>
          <TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead>
          <TableHead>Joined</TableHead><TableHead>Left</TableHead><TableHead className="text-right">Months</TableHead>
          <TableHead className="text-right">Present Days</TableHead><TableHead className="text-right">Bonus Base</TableHead>
          <TableHead className="text-right">Bonus</TableHead><TableHead>Status</TableHead><TableHead>Note</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rows.map((row) => <TableRow key={row.employeeCode}>
          <TableCell className="font-medium">{row.employeeCode}</TableCell>
          <TableCell>{row.latest.employeeName}</TableCell>
          <TableCell>{userTypeLabel(row.latest.userType)}</TableCell>
          <TableCell>{row.term?.joinedOn ? formatCalendarDate(row.term.joinedOn) : "—"}</TableCell>
          <TableCell>{row.term?.endedOn ? formatCalendarDate(row.term.endedOn) : "—"}</TableCell>
          <TableCell className="text-right">{row.months}</TableCell>
          <TableCell className="text-right">{row.assessed.presentDays}</TableCell>
          <TableCell className="text-right">{rupees(row.assessed.base)}</TableCell>
          <TableCell className="text-right font-medium">{rupees(row.paid?.bonus ?? (row.status.label === "Not Eligible" ? 0 : Math.round(row.assessed.base * BONUS_RATE)))}</TableCell>
          <TableCell><StatusBadge tone={row.status.tone}>{row.status.label}</StatusBadge></TableCell>
          <TableCell className="text-sm text-muted-foreground">{row.status.note}</TableCell>
        </TableRow>)}</TableBody>
      </OperationalTable> : <StandardState title="No Slips Yet" description={`Upload salary months from April ${year.fromMonth.slice(0, 4)} to see the bonus.`} />}
    </CardContent>
  </SectionCard>
}

function CtcRegister({ slips }: { slips: SalarySlip[] }) {
  // Slips arrive latest month first, so the first slip per Emp Code is the latest.
  const rows = [...groupBy(slips, (slip) => slip.employeeCode).values()].map((employeeSlips) => {
    const latest = employeeSlips[0]!
    return { slip: latest, ctc: annualCtc(latest) }
  })
  return <SectionCard>
    <CardHeader>
      <CardTitle>CTC (Yearly)</CardTitle>
      <CardDescription>
        From each employee&apos;s latest uploaded month: Gross Salary × 12 + Employer PF and ESIC × 12 + Bonus 8.33%.
        Staff also get Leave Encashment (18 days × Gross Salary ÷ that month&apos;s working days) and a Rs. 5,000 trip. Employees see their own CTC.
      </CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">
      {rows.length ? <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-salary-ctc">
        <TableHeader><TableRow>
          <TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead><TableHead>As Of</TableHead>
          <TableHead className="text-right">Monthly Gross</TableHead><TableHead className="text-right">Yearly Salary</TableHead>
          <TableHead className="text-right">Employer PF</TableHead><TableHead className="text-right">Employer ESIC</TableHead>
          <TableHead className="text-right">Bonus</TableHead><TableHead className="text-right">Leave Encashment</TableHead>
          <TableHead className="text-right">Trip</TableHead><TableHead className="text-right">Yearly CTC</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rows.map(({ slip, ctc }) => <TableRow key={slip.employeeCode}>
          <TableCell className="font-medium">{slip.employeeCode}</TableCell>
          <TableCell>{slip.employeeName}</TableCell>
          <TableCell>{userTypeLabel(slip.userType)}</TableCell>
          <TableCell>{monthLabel(slip.month)}</TableCell>
          <TableCell className="text-right">{rupees(ctc.monthlyGross)}</TableCell>
          <TableCell className="text-right">{rupees(ctc.yearlySalary)}</TableCell>
          <TableCell className="text-right">{rupees(ctc.employerPf)}</TableCell>
          <TableCell className="text-right">{rupees(ctc.employerEsic)}</TableCell>
          <TableCell className="text-right">{rupees(ctc.bonus)}</TableCell>
          <TableCell className="text-right">{ctc.leaveEncashment ? rupees(ctc.leaveEncashment) : "—"}</TableCell>
          <TableCell className="text-right">{ctc.trip ? rupees(ctc.trip) : "—"}</TableCell>
          <TableCell className="text-right font-medium">{rupees(ctc.total)}</TableCell>
        </TableRow>)}</TableBody>
      </OperationalTable> : <StandardState title="No Slips Yet" description="Upload a salary month to see CTC." />}
    </CardContent>
  </SectionCard>
}
