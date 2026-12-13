import type { CustomerCertificateRow } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import {
  OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { CopyPlus } from "lucide-react"
import Link from "next/link"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { StandardState } from "@/components/ui/golden-patterns"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { certificateDefinition, certificateKindTitle } from "@/lib/customer-certificates/definitions"
import { formatIstDateTime } from "@/lib/date-time"

export function CustomerCertificateRegister({ rows, canCreate }: {
  rows: CustomerCertificateRow[]
  canCreate: boolean
}) {
  return (
    <OperationalTable
      fitViewport
      filterStorageKey="iso-customer-certificate-register"
      containerClassName="rounded-md border"
      toolbarStart={<span className="font-medium">Certificates Given To Customers</span>}
    >
      <TableHeader><TableRow>
        <TableHead>Certificate No.</TableHead><TableHead>Type</TableHead>
        <TableHead>Date</TableHead><TableHead>Part Number</TableHead>
        <TableHead>Purchase Order</TableHead><TableHead>Customer</TableHead>
        <TableHead>Created By</TableHead><TableHead>Created On</TableHead>
        {canCreate ? <TableHead>Actions</TableHead> : null}
      </TableRow></TableHeader>
      <TableBody>
        {rows.map((row) => <TableRow key={row.id}>
          <TableCell>
            <Button asChild size="sm" variant="outline">
              <AttachmentViewerLink
                fileName={row.pdfFileName}
                href={`${customerCertificatePageAccess.href}/${row.id}/pdf`}
                mediaType="application/pdf"
              >{row.referenceNumber}</AttachmentViewerLink>
            </Button>
          </TableCell>
          <TableCell>{certificateKindTitle(row.kind)}</TableCell>
          <TableCell>{formatCalendarDate(row.documentDate)}</TableCell>
          <TableCell className="font-medium">{row.partNumber}</TableCell>
          <TableCell>{row.poNumber || "—"}</TableCell>
          <TableCell>{row.customerName || "—"}</TableCell>
          <TableCell>{row.createdByName ?? "—"}</TableCell>
          <TableCell className="whitespace-nowrap">{formatIstDateTime(row.createdAt)}</TableCell>
          {canCreate ? <TableCell>
            {certificateDefinition(row.kind) ? (
              <Button asChild size="sm" variant="ghost">
                <Link href={`${customerCertificatePageAccess.href}/new?kind=${row.kind}&from=${row.id}`}>
                  <CopyPlus /> Create Similar
                </Link>
              </Button>
            ) : null}
          </TableCell> : null}
        </TableRow>)}
        {!rows.length ? <TableRow><TableCell colSpan={canCreate ? 9 : 8}>
          <StandardState title="No Certificates Yet" description="Certificates appear here after they are created." />
        </TableCell></TableRow> : null}
      </TableBody>
    </OperationalTable>
  )
}
