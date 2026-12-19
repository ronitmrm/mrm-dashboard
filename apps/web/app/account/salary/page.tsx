import { createPayrollRepository, createRecruitmentRepository, type SalarySlip } from "@workspace/db"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { PageHeader, RecordDetails, StandardState } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { istDateValue } from "@/lib/date-time"
import { annualCtc, FIRST_SALARY_MONTH, monthLabel, rupees, userTypeLabel } from "@/lib/hr/payroll-rules"

export const dynamic = "force-dynamic"

export default async function MySalaryPage() {
  const session = await requireAuthenticatedSession("/account/salary")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  let employeeCode: string | null = null
  let slips: SalarySlip[] = []
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    employeeCode = await payroll.employeeCodeForUser(organizationId, session.user.id)
    if (employeeCode) {
      slips = await payroll.listSlips(organizationId, {
        fromMonth: FIRST_SALARY_MONTH, toMonth: istDateValue().slice(0, 7), employeeCode, finalOnly: true,
      })
    }
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  const latest = slips[0]
  const ctc = latest ? annualCtc(latest) : null

  return <main className="grid min-w-0 gap-6">
    <PageHeader title="My Salary" description="Your salary slips and yearly CTC." />
    {!employeeCode ? <StandardState title="Login Not Linked" description="Your login is not linked to an Employee ID. Please ask HR." />
      : <>
        <SectionCard>
          <CardHeader>
            <CardTitle>Salary Slips</CardTitle>
            <CardDescription>Slips appear here once HR finalises the month.</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            {slips.length ? <OperationalTable containerClassName="rounded-md border" filterStorageKey="my-salary-slips">
              <TableHeader><TableRow>
                <TableHead>Month</TableHead><TableHead className="text-right">Pay Days</TableHead>
                <TableHead className="text-right">Net Pay (Rs.)</TableHead><TableHead>Slip</TableHead>
              </TableRow></TableHeader>
              <TableBody>{slips.map((slip) => <TableRow key={slip.id}>
                <TableCell className="font-medium">{monthLabel(slip.month)}</TableCell>
                <TableCell className="text-right">{slip.figures.totalPayDays}</TableCell>
                <TableCell className="text-right">{rupees(slip.figures.netPay + slip.bonus)}
                  {slip.bonus ? <span className="block text-xs text-muted-foreground">Includes bonus {rupees(slip.bonus)}</span> : null}
                </TableCell>
                <TableCell>
                  <AttachmentViewerLink className="font-medium text-primary underline underline-offset-4" fileName={`Salary Slip ${slip.month}.pdf`} href={`/account/salary/slips/${slip.id}`} mediaType="application/pdf">View Slip</AttachmentViewerLink>
                </TableCell>
              </TableRow>)}</TableBody>
            </OperationalTable> : <StandardState title="No Slips Yet" description="Your slips appear here once HR finalises a month." />}
          </CardContent>
        </SectionCard>
        {latest && ctc ? <SectionCard width="standard">
          <CardHeader>
            <CardTitle>My CTC (Yearly)</CardTitle>
            <CardDescription>Based on your {monthLabel(latest.month)} salary.</CardDescription>
          </CardHeader>
          <CardContent>
            <RecordDetails items={[
              { label: "Category", value: userTypeLabel(latest.userType) },
              { label: "Monthly Gross Salary", value: `Rs. ${rupees(ctc.monthlyGross)}` },
              { label: "Yearly Salary (× 12)", value: `Rs. ${rupees(ctc.yearlySalary)}` },
              { label: "Company PF", value: `Rs. ${rupees(ctc.employerPf)}` },
              { label: "Company ESIC", value: `Rs. ${rupees(ctc.employerEsic)}` },
              { label: "Bonus (8.33%)", value: `Rs. ${rupees(ctc.bonus)}` },
              ...(latest.userType === "Employee" ? [
                { label: "Leave Encashment (18 days)", value: `Rs. ${rupees(ctc.leaveEncashment)}` },
                { label: "Yearly Trip", value: `Rs. ${rupees(ctc.trip)}` },
              ] : []),
              { label: "Total CTC", value: `Rs. ${rupees(ctc.total)}` },
            ]} />
          </CardContent>
        </SectionCard> : null}
      </>}
  </main>
}
