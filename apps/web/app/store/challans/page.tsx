import Link from "next/link"
import { redirect } from "next/navigation"
import { createStoreChallanRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { CardContent, SectionCard } from "@workspace/ui/components/card"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readChallanStores } from "@/lib/store/challan-access"
import { challanHref, challanStatus } from "@/lib/store/challan-labels"

export default async function ChallansPage() {
  const session = await requireAuthenticatedSession("/store/challans")
  const { view } = await readChallanStores(session.user.id)
  if (!view.length) redirect("/unauthorized")
  const challans = createStoreChallanRepository({ pool: getWebPostgresPool() })
  const rows = await challans.listChallans(await challans.organizationIdForCode("MRMPL"), view)
  const open = rows.filter((row) => row.receivedCount < row.itemCount)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Challans"
        description="Every Unit ID sent to a supplier or vendor goes on a challan by itself: renewal, repair, calibration, samples or vendor work. Items sent to the same supplier or vendor on the same day go on one challan until you finish it. A challan completes when all its items are received back."
      />
      <MetricSummary
        scope="Challans · before table filters"
        items={[
          { label: "Open", value: open.length, tone: "information" },
          { label: "Items Not Back", value: open.reduce((sum, row) => sum + row.itemCount - row.receivedCount, 0), tone: "warning" },
          { label: "Signed Copy Pending", value: rows.filter((row) => !row.signedCopyId).length, tone: "warning" },
          { label: "Completed", value: rows.length - open.length, tone: "positive" },
        ]}
      />
      <SectionCard>
        <CardContent className="min-w-0 pt-5">
          <OperationalTable filterStorageKey="store-challans">
            <TableHeader>
              <TableRow>
                <TableHead>Challan No.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Supplier / Vendor</TableHead>
                <TableHead>Unit IDs</TableHead>
                <TableHead>Received</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Signed Copy</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const status = challanStatus(row)
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      <Link className="font-medium text-primary underline underline-offset-4" href={challanHref(row.id)}>{row.number}</Link>
                    </TableCell>
                    <TableCell>{formatCalendarDate(row.challanDate)}</TableCell>
                    <TableCell>{row.storeName}</TableCell>
                    <TableCell>{row.partyName}</TableCell>
                    <TableCell className="max-w-80 whitespace-normal">{row.assetCodes}</TableCell>
                    <TableCell>{row.receivedCount} of {row.itemCount}</TableCell>
                    <TableCell><StatusBadge tone={status.tone} value={status.label} /></TableCell>
                    <TableCell>
                      {row.signedCopyId
                        ? <AttachmentViewerLink className="text-primary underline underline-offset-4" fileName={row.signedCopyName!} href={`${challanHref(row.id)}/signed-copy`}>View</AttachmentViewerLink>
                        : "Pending"}
                    </TableCell>
                  </TableRow>
                )
              })}
              {!rows.length ? (
                <TableRow>
                  <TableCell className="h-24 text-center text-muted-foreground" colSpan={8}>
                    No challans yet. The next item sent to a supplier or vendor makes the first one.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </div>
  )
}
