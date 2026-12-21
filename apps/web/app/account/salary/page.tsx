import Link from "next/link"
import { ArrowLeft } from "lucide-react"

import {
  createEmployeeDataRepository, createPayrollRepository, createRecruitmentRepository, createStaffQuartersRepository, groupEmployeeTerms,
  type QuartersStay, type SalaryMonth, type SalarySlip, type CtcSettings,
} from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import { DataDownloadButton } from "@/components/data-download-button"
import { MetricSummary, PageHeader, StandardState } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { ctcSwitchesForMonth } from "@/lib/hr/payroll-cover"
import { FIRST_SALARY_MONTH, monthLabel, rupees, ctcSwitches, yearlyCtcs, NO_CTC_SETTINGS, type CtcSwitches } from "@/lib/hr/payroll-rules"

import { CtcTable, SalarySlipsTable } from "./salary-tables"

export const dynamic = "force-dynamic"

/** HR with View Salary sees everyone's salary month by month; everyone else sees only their own Final slips and CTC. */
export default async function SalaryRecordPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams
  const session = await requireAuthenticatedSession("/account/salary")
  const canViewAll = (await listGrantedCapabilities(session.user.id, ["hr.payroll.read"])).includes("hr.payroll.read")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  const employeeData = createEmployeeDataRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  let months: SalaryMonth[] = []
  let selected: SalaryMonth | undefined
  let employeeCode: string | null = null
  let slips: SalarySlip[] = []
  let cover: CtcSwitches | undefined
  let ctcSettings: CtcSettings = NO_CTC_SETTINGS
  let quartersStays: QuartersStay[] = []
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    if (canViewAll) {
      months = await payroll.listMonths(organizationId)
      selected = months.find((row) => row.month === params.month) ?? months[0]
      if (selected) slips = await payroll.listSlips(organizationId, { fromMonth: selected.month, toMonth: selected.month })
    } else {
      employeeCode = await payroll.employeeCodeForUser(organizationId, session.user.id)
      if (employeeCode) {
        slips = await payroll.listSlips(organizationId, { fromMonth: FIRST_SALARY_MONTH, toMonth: "9999-12", employeeCode, finalOnly: true })
        const latest = slips[0]
        if (latest) {
          const terms = groupEmployeeTerms(await recruitment.listEmployeeAssignments(organizationId))
            .filter((term) => term.employeeCode.trim() === employeeCode)
          cover = (await ctcSwitchesForMonth({ employeeData, organizationId, terms, month: latest.month })).get(employeeCode) ??
            ctcSwitches({ pfStatus: "", esicStatus: "" }, latest.designation)
          ctcSettings = await payroll.listCtcSettings(organizationId)
          quartersStays = await quarters.listStays(organizationId, { employeeCode })
        }
      }
    }
  } finally {
    await Promise.all([recruitment.close(), payroll.close(), employeeData.close(), quarters.close()])
  }

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Salary Record"
      description={canViewAll ? "Everyone's salary, month by month. Open any slip to view or print it." : "Your salary slips and yearly CTC."}
    />
    {canViewAll ? <AllSalary months={months} selected={selected} slips={slips} />
      : !employeeCode ? <StandardState title="Login Not Linked" description="Your login is not linked to an Employee ID. Please ask HR." />
        : <OwnSalary cover={cover} ctcSettings={ctcSettings} quartersStays={quartersStays} slips={slips} />}
  </main>
}

function AllSalary({ months, selected, slips }: { months: SalaryMonth[]; selected: SalaryMonth | undefined; slips: SalarySlip[] }) {
  if (!selected) return <StandardState title="No Salary Uploaded" description="HR uploads each month's salary Excel from HR & Recruitment → Salary." />
  const netPay = slips.reduce((total, slip) => total + slip.figures.netPay, 0)
  const bonus = slips.reduce((total, slip) => total + slip.bonus, 0)
  return <SectionCard>
    <CardHeader className="gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <CardTitle>{monthLabel(selected.month)} Salary</CardTitle>
        <StatusBadge tone={selected.status === "FINAL" ? "positive" : "warning"}>{selected.status === "FINAL" ? "Final" : "Draft"}</StatusBadge>
      </div>
      <CardDescription>
        {selected.status === "FINAL" ? "Final: each employee can see their own slip." : "Draft: only HR can see this month. Finalise it from HR & Recruitment → Salary."}
        {bonus ? " This month includes the yearly bonus; Total to Pay is Net Pay plus Bonus." : ""}
      </CardDescription>
      <div className="flex flex-wrap items-end gap-3">
        <form action="/account/salary" className="flex flex-wrap items-end gap-3" method="get">
          <Field className="w-60">
            <FieldLabel htmlFor="month">Month</FieldLabel>
            <NativeSelect className="w-full" defaultValue={selected.month} id="month" name="month">
              {months.map((row) => <NativeSelectOption key={row.month} value={row.month}>
                {monthLabel(row.month)}{row.status === "DRAFT" ? " (Draft)" : ""}
              </NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Button type="submit" variant="outline">Show</Button>
        </form>
        <DataDownloadButton href={`/hr/payroll/payment-list?month=${selected.month}`} label="Download Payment List" />
        <Button asChild variant="ghost"><Link href="/hr/payroll"><ArrowLeft data-icon="inline-start" /> Salary Months</Link></Button>
      </div>
    </CardHeader>
    <CardContent className="grid min-w-0 gap-4">
      <MetricSummary scope={`${monthLabel(selected.month)} · all employees`} items={[
        { label: "Employees", value: slips.length, tone: "information" },
        { label: "Salary Net Pay", value: `Rs. ${rupees(netPay)}`, tone: "brand" },
        ...(bonus ? [
          { label: "Bonus", value: `Rs. ${rupees(bonus)}`, tone: "accent" as const },
          { label: "Total to Pay", value: `Rs. ${rupees(netPay + bonus)}`, tone: "positive" as const },
        ] : []),
      ]} />
      <SalarySlipsTable slips={slips} storageKey="salary-slips-month" />
    </CardContent>
  </SectionCard>
}

function OwnSalary({ cover, ctcSettings, quartersStays, slips }: {
  cover: CtcSwitches | undefined; ctcSettings: CtcSettings; quartersStays: QuartersStay[]; slips: SalarySlip[]
}) {
  const ctcs = cover ? yearlyCtcs(slips, cover, ctcSettings, quartersStays) : []
  return <>
    <SectionCard>
      <CardHeader>
        <CardTitle>My Salary Record</CardTitle>
        <CardDescription>A month appears here once HR finalises it.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {slips.length ? <SalarySlipsTable slips={slips} storageKey="salary-slips-own" />
          : <StandardState title="No Slips Yet" description="Your slips appear here once HR finalises a month." />}
      </CardContent>
    </SectionCard>
    {ctcs.length ? <SectionCard>
      <CardHeader>
        <CardTitle>My CTC</CardTitle>
        <CardDescription>One CTC for each April–March year, from your April salary (or your first month if you joined later).</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0"><CtcTable ctcs={ctcs} storageKey="salary-ctc-own" /></CardContent>
    </SectionCard> : null}
  </>
}
