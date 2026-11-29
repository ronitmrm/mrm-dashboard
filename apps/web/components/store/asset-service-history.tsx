import {
  CardContent,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import type { createStoreRepository } from "@workspace/db"

type ServiceRecord = NonNullable<
  Awaited<
    ReturnType<ReturnType<typeof createStoreRepository>["getAssetWorkspace"]>
  >
>["maintenance"][number]

const serviceTypeLabels: Record<string, string> = {
  BREAKDOWN: "Breakdown",
  CALIBRATION: "Calibration",
  MAINTENANCE: "Maintenance",
  RENEWAL: "Renewal",
}

/** Every completed maintenance, calibration, breakdown and renewal of one unit. */
export function AssetServiceHistory({ records }: { records: ServiceRecord[] }) {
  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Service History</CardTitle>
      </CardHeader>
      <CardContent className="min-w-0">
        <OperationalTable>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Completed By</TableHead>
              <TableHead>Work / Result</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Certificate / Bill No</TableHead>
              <TableHead>Next Due</TableHead>
              <TableHead>Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.map((record) => (
              <TableRow key={record.id}>
                <TableCell>{formatCalendarDate(record.completedOn)}</TableCell>
                <TableCell>
                  {serviceTypeLabels[record.maintenanceType] ??
                    record.maintenanceType}
                </TableCell>
                <TableCell>{record.completedBy}</TableCell>
                <TableCell>{record.workDone || record.result || "—"}</TableCell>
                <TableCell>{record.supplierName || "—"}</TableCell>
                <TableCell>
                  {record.certificateNumber || record.billNumber || "—"}
                </TableCell>
                <TableCell>{formatCalendarDate(record.nextDueOn || "—")}</TableCell>
                <TableCell>{record.cost ? `₹ ${record.cost}` : "—"}</TableCell>
              </TableRow>
            ))}
            {!records.length ? (
              <TableRow>
                <TableCell
                  className="h-24 text-center text-muted-foreground"
                  colSpan={8}
                >
                  No completed service records.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>
  )
}
