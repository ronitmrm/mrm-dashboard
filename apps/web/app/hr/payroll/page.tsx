import Link from "next/link"
import { CheckCircle2, FileText, RotateCcw } from "lucide-react"

import { createPayrollRepository, createRecruitmentRepository, type SalaryMonth } from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { ConfirmSubmitButton } from "@/components/ui/confirm-submit-button"
import { PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDateTime, istDateValue } from "@/lib/date-time"
import { monthLabel, salaryMonthsUntil } from "@/lib/hr/payroll-rules"

import { finalizeSalaryMonthAction, reopenSalaryMonthAction, uploadSalarySheetAction } from "./actions"

export const dynamic = "force-dynamic"

export default async function PayrollPage({ searchParams }: {
  searchParams: Promise<{ month?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  const session = await requireCapability("hr.payroll.read", "/hr/payroll")
  const canManage = (await listGrantedCapabilities(session.user.id, ["hr.payroll.manage"])).includes("hr.payroll.manage")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  let months: SalaryMonth[] = []
  try {
    months = await payroll.listMonths(await recruitment.organizationIdForCode("MRMPL"))
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  const byMonth = new Map(months.map((row) => [row.month, row]))

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Salary"
      description="Upload each month's salary Excel, check it, then Finalise. CTC for each employee is on their Employee Data page."
      actions={<DataDownloadButton href="/hr/payroll/template" label="Download Template" />}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    <SectionCard>
      <CardHeader>
        <CardTitle>Salary Months</CardTitle>
        <CardDescription>
          Uploading again replaces that month&apos;s Draft. In March, and in a staff member&apos;s leaving month, the app adds the yearly bonus.
          Employees see a month in Salary Slips only once it is Final.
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
    </SectionCard>
  </main>
}
