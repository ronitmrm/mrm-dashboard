import type { CustomerCertificateRow } from "@workspace/db"
import { revisionLabel } from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import {
  OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { Download } from "lucide-react"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { StandardState } from "@/components/ui/golden-patterns"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { formatIstDateTime } from "@/lib/date-time"

/** One certificate kind's register. Records are never edited or copied. */
export function CustomerCertificateRegister({ rows, title }: {
  rows: CustomerCertificateRow[]
  title: string
}) {
  return (
    <OperationalTable
      fitViewport
      filterStorageKey={`iso-certificate-register-${title}`}
      containerClassName="rounded-md border"
      toolbarStart={<span className="font-medium">{title}</span>}
    >
      <TableHeader><TableRow>
        <TableHead>Certificate No.</TableHead>
        <TableHead>Date</TableHead><TableHead>Part Number</TableHead>
        <TableHead>Purchase Order</TableHead><TableHead>Customer</TableHead>
        <TableHead>Format Revision</TableHead>
        <TableHead>Created By</TableHead><TableHead>Created On</TableHead>
        <TableHead>PDF</TableHead>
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
          <TableCell>{formatCalendarDate(row.documentDate)}</TableCell>
          <TableCell className="font-medium">{row.partNumber}</TableCell>
          <TableCell>{row.poNumber || "—"}</TableCell>
          <TableCell>{row.customerName || "—"}</TableCell>
          <TableCell>{row.formRevision === null ? "—" : revisionLabel(row.formRevision)}</TableCell>
          <TableCell>{row.createdByName ?? "—"}</TableCell>
          <TableCell className="whitespace-nowrap">{formatIstDateTime(row.createdAt)}</TableCell>
          <TableCell>
            <Button asChild size="sm" variant="ghost">
              <a href={`${customerCertificatePageAccess.href}/${row.id}/pdf?download`} download={row.pdfFileName}>
                <Download /> Download
              </a>
            </Button>
          </TableCell>
        </TableRow>)}
        {!rows.length ? <TableRow><TableCell colSpan={9}>
          <StandardState title="Nothing Made Yet" description="Documents appear here after they are created." />
        </TableCell></TableRow> : null}
      </TableBody>
    </OperationalTable>
  )
}
