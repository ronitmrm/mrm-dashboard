import { StatusBadge } from "@workspace/ui/components/badge"
import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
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

type AssetWorkspace = NonNullable<
  Awaited<
    ReturnType<ReturnType<typeof createStoreRepository>["getAssetWorkspace"]>
  >
>

const serviceTypeLabels: Record<string, string> = {
  BREAKDOWN: "Breakdown",
  CALIBRATION: "Calibration",
  MAINTENANCE: "Maintenance",
  RENEWAL: "Renewal",
  SAMPLE_CHECK: "New Unit Sample Check",
}

type ServiceRow = {
  key: string
  date: string
  type: string
  status: string
  details: string | null
  completedBy: string | null
  vendor: string | null
  reference: string | null
  certificate: { fileName: string; href: string } | null
  nextDueOn: string | null
  cost: string | null
}

/**
 * One table for a unit's completed services (maintenance, calibration,
 * breakdown, renewal), optionally with its calibration timetable and
 * calibration visits still in progress. Completed visits already appear as
 * calibration records.
 */
export function AssetServiceHistory({
  records,
  calibration,
}: {
  records: AssetWorkspace["maintenance"]
  calibration?: Pick<AssetWorkspace, "schedules" | "calibrationVisits">
}) {
  const visits = calibration?.calibrationVisits ?? []
  const certificateFor = (completedOn: string, number: string | null) => {
    const visit = visits.find(
      (candidate) =>
        candidate.completedOn === completedOn &&
        candidate.certificateNumber === number &&
        candidate.certificateFileName &&
        candidate.certificateHref
    )
    return visit?.certificateFileName && visit.certificateHref
      ? { fileName: visit.certificateFileName, href: visit.certificateHref }
      : null
  }
  const rows: ServiceRow[] = [
    ...records.map((record) => ({
      key: `record-${record.id}`,
      date: record.completedOn,
      type: serviceTypeLabels[record.maintenanceType] ?? record.maintenanceType,
      status: record.result === "REJECTED" ? "REJECTED" : "COMPLETED",
      details: record.workDone || record.result,
      completedBy: record.completedBy,
      vendor: record.supplierName,
      reference: record.certificateNumber || record.billNumber,
      certificate:
        record.maintenanceType === "CALIBRATION"
          ? certificateFor(record.completedOn, record.certificateNumber)
          : null,
      nextDueOn: record.nextDueOn,
      cost: record.cost,
    })),
    ...visits
      .filter((visit) => visit.status !== "PASSED" && visit.status !== "FAILED")
      .map((visit) => ({
        key: `visit-${visit.id}`,
        date: visit.dueOn,
        type: "Calibration",
        status: visit.status,
        details: `${visit.scope} · ${visit.method === "IN_HOUSE" ? "In-house" : "Supplier"}`,
        completedBy: null,
        vendor:
          [visit.supplierName, visit.purchaseOrderNumber]
            .filter(Boolean)
            .join(" · ") || null,
        reference: visit.certificateNumber,
        certificate: null,
        nextDueOn: null,
        cost: null,
      })),
    ...(calibration?.schedules ?? [])
      .filter((schedule) => schedule.scheduleType === "CALIBRATION")
      .map((schedule) => ({
        key: `schedule-${schedule.id}`,
        date: schedule.nextDueOn,
        type: "Calibration",
        status: "SCHEDULED",
        details: `${schedule.name} · every ${schedule.frequencyDays} days`,
        completedBy: null,
        vendor: null,
        reference: null,
        certificate: null,
        nextDueOn: schedule.nextDueOn,
        cost: null,
      })),
  ].sort((a, b) => b.date.localeCompare(a.date))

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
              <TableHead>Status</TableHead>
              <TableHead>Work / Details</TableHead>
              <TableHead>Completed By</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Certificate / Bill No</TableHead>
              <TableHead>Next Due</TableHead>
              <TableHead>Cost</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell>{formatCalendarDate(row.date)}</TableCell>
                <TableCell>{row.type}</TableCell>
                <TableCell>
                  <StatusBadge value={row.status} />
                </TableCell>
                <TableCell>{row.details || "—"}</TableCell>
                <TableCell>{row.completedBy || "—"}</TableCell>
                <TableCell>{row.vendor || "—"}</TableCell>
                <TableCell>
                  {row.certificate ? (
                    <AttachmentViewerLink
                      fileName={row.reference || row.certificate.fileName}
                      href={row.certificate.href}
                    />
                  ) : (
                    row.reference || "—"
                  )}
                </TableCell>
                <TableCell>
                  {row.nextDueOn ? formatCalendarDate(row.nextDueOn) : "—"}
                </TableCell>
                <TableCell>{row.cost ? `₹ ${row.cost}` : "—"}</TableCell>
              </TableRow>
            ))}
            {!rows.length ? (
              <TableRow>
                <TableCell
                  className="h-24 text-center text-muted-foreground"
                  colSpan={9}
                >
                  No service records.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>
  )
}
