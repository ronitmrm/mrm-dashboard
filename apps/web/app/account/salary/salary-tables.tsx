import type { SalarySlip } from "@workspace/db"
import { OperationalTable, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { monthLabel, rupees, userTypeLabel, type yearlyCtcs } from "@/lib/hr/payroll-rules"

const linkClass = "font-medium text-primary underline underline-offset-4"
const sum = (slips: readonly SalarySlip[], value: (slip: SalarySlip) => number) =>
  slips.reduce((total, slip) => total + value(slip), 0)

/** Salary lines with a View Slip link. The Bonus column shows only when a month carries the yearly bonus. */
export function SalarySlipsTable({ slips, rowsBy, storageKey }: {
  slips: SalarySlip[]; rowsBy: "employee" | "month"; storageKey: string
}) {
  const showBonus = slips.some((slip) => slip.bonus > 0 || slip.bonusNote)
  const netPay = sum(slips, (slip) => slip.figures.netPay)
  const bonus = sum(slips, (slip) => slip.bonus)
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey={storageKey}>
    <TableHeader><TableRow>
      {rowsBy === "employee"
        ? <><TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead></>
        : <TableHead>Month</TableHead>}
      <TableHead className="text-right">Pay Days</TableHead><TableHead className="text-right">Gross Earning</TableHead>
      <TableHead className="text-right">Deductions</TableHead><TableHead className="text-right">Net Pay</TableHead>
      {showBonus ? <><TableHead className="text-right">Bonus</TableHead><TableHead className="text-right">Total to Pay</TableHead></> : null}
      <TableHead>Slip</TableHead>
    </TableRow></TableHeader>
    <TableBody>{slips.map((slip) => <TableRow key={slip.id}>
      {rowsBy === "employee" ? <>
        <TableCell className="font-medium">{slip.employeeCode}</TableCell>
        <TableCell>{slip.employeeName}<span className="block text-xs text-muted-foreground">{slip.designation ?? ""}</span></TableCell>
        <TableCell>{userTypeLabel(slip.userType)}</TableCell>
      </> : <TableCell className="font-medium">{monthLabel(slip.month)}</TableCell>}
      <TableCell className="text-right">{slip.figures.totalPayDays}</TableCell>
      <TableCell className="text-right">{rupees(slip.figures.grossEarning)}</TableCell>
      <TableCell className="text-right">{rupees(slip.figures.totalDeduction)}</TableCell>
      <TableCell className="text-right">{rupees(slip.figures.netPay)}</TableCell>
      {showBonus ? <>
        <TableCell className="text-right">{slip.bonus ? rupees(slip.bonus) : "—"}
          {slip.bonusNote ? <span className="block text-xs text-muted-foreground">{slip.bonusNote}</span> : null}
        </TableCell>
        <TableCell className="text-right font-medium">{rupees(slip.figures.netPay + slip.bonus)}</TableCell>
      </> : null}
      <TableCell>
        <AttachmentViewerLink className={linkClass} fileName={`Salary Slip ${slip.employeeCode} ${slip.month}.pdf`} href={`/account/salary/slips/${slip.id}`} mediaType="application/pdf">View Slip</AttachmentViewerLink>
      </TableCell>
    </TableRow>)}</TableBody>
    {rowsBy === "employee" ? <TableFooter><TableRow>
      <TableCell colSpan={6}>Total</TableCell>
      <TableCell className="text-right">{rupees(netPay)}</TableCell>
      {showBonus ? <><TableCell className="text-right">{rupees(bonus)}</TableCell><TableCell className="text-right">{rupees(netPay + bonus)}</TableCell></> : null}
      <TableCell />
    </TableRow></TableFooter> : null}
  </OperationalTable>
}

/** One CTC per April–March year with its printable letter. */
export function CtcTable({ ctcs, storageKey }: { ctcs: ReturnType<typeof yearlyCtcs<SalarySlip>>; storageKey: string }) {
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey={storageKey}>
    <TableHeader><TableRow>
      <TableHead>Year</TableHead><TableHead>Based On</TableHead><TableHead className="text-right">Monthly Gross</TableHead>
      <TableHead className="text-right">Company PF + ESIC</TableHead><TableHead className="text-right">Bonus</TableHead>
      <TableHead className="text-right">Leave Encashment + Trip</TableHead><TableHead className="text-right">Yearly CTC</TableHead><TableHead>Letter</TableHead>
    </TableRow></TableHeader>
    <TableBody>{ctcs.map(({ year, slip, ctc }) => <TableRow key={year.fromMonth}>
      <TableCell className="font-medium">{year.label}</TableCell>
      <TableCell>{monthLabel(slip.month)} salary</TableCell>
      <TableCell className="text-right">{rupees(ctc.monthlyGross)}</TableCell>
      <TableCell className="text-right">{rupees(ctc.employerPf + ctc.employerEsic)}</TableCell>
      <TableCell className="text-right">{rupees(ctc.bonus)}</TableCell>
      <TableCell className="text-right">{ctc.leaveEncashment + ctc.trip ? rupees(ctc.leaveEncashment + ctc.trip) : "—"}</TableCell>
      <TableCell className="text-right font-medium">{rupees(ctc.total)}</TableCell>
      <TableCell>
        <AttachmentViewerLink className={linkClass} fileName={`CTC Letter ${slip.employeeCode} ${year.label}.pdf`} href={`/account/salary/ctc/${encodeURIComponent(slip.employeeCode)}/${year.fromMonth.slice(0, 4)}`} mediaType="application/pdf">CTC Letter</AttachmentViewerLink>
      </TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}
