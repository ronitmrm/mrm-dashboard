"use client"

import { useRef, useState } from "react"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { savePfEsicAction } from "@/app/hr/employees/actions"
import { StandardState } from "@/components/ui/golden-patterns"
import { bonusYear, monthLabel, rupees } from "@/lib/hr/payroll-rules"
import type { PfEsicRow, pfEsicTasks } from "@/lib/hr/pf-esic"

export type PfEsicTaskData = ReturnType<typeof pfEsicTasks>

export function PfEsicTasks({ canManage, showSalary, tasks }: { canManage: boolean; showSalary: boolean; tasks: PfEsicTaskData }) {
  const year = bonusYear(`${tasks.yearStart}-04`).label
  return <div className="grid min-w-0 gap-5">
    <SectionCard>
      <CardHeader>
        <CardTitle>Set PF and ESIC for {year} ({tasks.pending.length})</CardTitle>
        <CardDescription>
          A new employee comes here after joining. Everyone comes here again each year once the April salary is uploaded, so the setting is checked against the new salary.
          The CTC is made only after this is saved.
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {tasks.pending.length ? <PfEsicTable canManage={canManage} rows={tasks.pending} saveAll showSalary={showSalary} storageKey="hr-pf-esic-pending" />
          : <StandardState title="No PF and ESIC Tasks" description="Nobody is waiting for PF and ESIC to be set." />}
      </CardContent>
    </SectionCard>
    <SectionCard>
      <CardHeader>
        <CardTitle>All Other Employees ({tasks.rest.length})</CardTitle>
        <CardDescription>Change PF or ESIC here when it is wrong. It applies to salary uploads and the CTC of {year}.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <PfEsicTable canManage={canManage} rows={tasks.rest} showSalary={showSalary} storageKey="hr-pf-esic-all" />
      </CardContent>
    </SectionCard>
  </div>
}

function PfEsicTable({ canManage, rows, saveAll = false, showSalary, storageKey }: {
  canManage: boolean; rows: PfEsicRow[]; saveAll?: boolean; showSalary: boolean; storageKey: string
}) {
  const codes = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const [message, setMessage] = useState("")
  // Only rows on screen with both chosen: a filtered-out employee is never saved unseen.
  const chooseShown = () => [...form.current!.querySelectorAll<HTMLTableRowElement>("tr[data-code]")]
    .filter((row) => !row.hidden && row.offsetParent && [...row.querySelectorAll("select")].every((select) => select.value))
    .map((row) => row.dataset.code!)
  return <form action={savePfEsicAction} className="grid min-w-0 gap-3" ref={form}>
    <input name="codes" ref={codes} type="hidden" />
    <OperationalTable containerClassName="max-h-[36rem] rounded-md border" filterStorageKey={storageKey}>
      <TableHeader><TableRow>
        <TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>PF</TableHead><TableHead>ESIC</TableHead>
        {canManage ? <TableHead>Action</TableHead> : null}
        {showSalary ? <TableHead className="text-right">Latest Gross Salary</TableHead> : null}
        <TableHead>Department</TableHead><TableHead>Designation</TableHead><TableHead>Joined</TableHead><TableHead>Checked</TableHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map((row) => <TableRow data-code={row.employeeCode} key={row.employeeCode}>
        <TableCell className="font-mono">{row.employeeCode}</TableCell>
        <TableCell className="font-medium">{row.employeeName}</TableCell>
        {(["pf", "esic"] as const).map((key) => {
          const value = row.chosen ? row.chosen[key] ? "On" : "Off" : ""
          return <TableCell data-filter-value={value || "Not set"} key={key}>
            {canManage ? <NativeSelect aria-label={`${key.toUpperCase()} for ${row.employeeName}`} className="w-28" defaultValue={value} name={`${key}:${row.employeeCode}`}>
              {value ? null : <NativeSelectOption value="">Choose</NativeSelectOption>}
              <NativeSelectOption value="On">On</NativeSelectOption>
              <NativeSelectOption value="Off">Off</NativeSelectOption>
            </NativeSelect> : value || "Not set"}
          </TableCell>
        })}
        {canManage ? <TableCell><Button onClick={() => { codes.current!.value = row.employeeCode }} size="sm" type="submit" variant="outline">Save</Button></TableCell> : null}
        {showSalary ? <TableCell className="text-right">{row.salary ? rupees(row.salary.grossSalary) : "—"}
          {row.salary ? <span className="block text-xs text-muted-foreground">{monthLabel(row.salary.month)}</span> : null}
        </TableCell> : null}
        <TableCell>{row.department ?? "—"}</TableCell>
        <TableCell>{row.designation ?? "—"}</TableCell>
        <TableCell>{formatCalendarDate(row.joinedOn ?? "—")}</TableCell>
        <TableCell>{row.checkedOn ? <>{formatCalendarDate(row.checkedOn)}{row.checkedBy ? <span className="block text-xs text-muted-foreground">{row.checkedBy}</span> : null}</>
          : <StatusBadge tone={saveAll ? "warning" : "information"} value={saveAll ? "To Do" : "Not Yet"} />}</TableCell>
      </TableRow>)}</TableBody>
    </OperationalTable>
    {canManage && saveAll && rows.length > 1 ? <div className="flex flex-wrap items-center gap-3">
      <Button onClick={(event) => {
        const shown = chooseShown()
        codes.current!.value = shown.join(",")
        if (!shown.length) { event.preventDefault(); setMessage("Choose On or Off for PF and ESIC first.") }
        else if (!window.confirm(`Save PF and ESIC as shown for ${shown.length} employee${shown.length === 1 ? "" : "s"}?`)) event.preventDefault()
      }} type="submit">Save All Shown</Button>
      <span className="text-sm text-muted-foreground">{message || "Saves every employee shown in the list who has both PF and ESIC chosen."}</span>
    </div> : null}
  </form>
}
