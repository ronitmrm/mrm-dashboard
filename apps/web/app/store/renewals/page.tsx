import Link from "next/link"
import { redirect } from "next/navigation"
import { createStoreRenewalRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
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

import {
  MasterDataCsvDownloadButton,
  MasterDataCsvImportButton,
} from "@/components/master-data-csv-import-button"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { formatIstDate } from "@/lib/date-time"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalBillPending, renewalHref, renewalKindLabels, renewalNextStep, renewalPointColumns, renewalStep } from "@/lib/store/renewal-labels"
import { importRenewalPointsAction } from "./actions"

export default async function RenewalRequestsPage() {
  const session = await requireAuthenticatedSession("/store/renewals")
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  const organizationId = await renewals.organizationIdForCode("MRMPL")
  const [access, all] = await Promise.all([
    readRenewalAccess(session.user.id, null),
    renewals.listRenewalRequests(organizationId),
  ])
  // Store teams without the general renewal view see their own store's requests.
  const readableStores = access.canView
    ? null
    : new Set(
        await listGrantedCapabilities(
          session.user.id,
          [...new Set(all.map((row) => accountableStorePermission(row.storeCode, "read")))]
        )
      )
  if (readableStores && !readableStores.size) redirect("/unauthorized")
  const rows = readableStores
    ? all.filter((row) => readableStores.has(accountableStorePermission(row.storeCode, "read")))
    : all
  const open = rows.filter((row) => !["REJECTED", "COMPLETED", "CANCELLED"].includes(row.status))

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Renewals"
        description="Renewals of dies and other assets, and new forging dies, trimming punches and trimming plates waiting for approval: sample checks by Design & Engineering, supplier trips, and the supplier bill of a renewal."
        actions={access.canHandle ? (
          <Button asChild size="sm"><Link href="/store/renewals/new">New Request</Link></Button>
        ) : null}
      />
      <MetricSummary
        scope="Renewals and new tooling · before table filters"
        items={[
          { label: "Open", value: open.length, tone: "warning" },
          { label: "New: Check Pending", value: open.filter((row) => row.kind === "NEW").length, tone: "warning" },
          { label: "At Supplier", value: rows.filter((row) => row.status === "AT_VENDOR").length, tone: "information" },
          { label: "Completed", value: rows.filter((row) => row.status === "COMPLETED").length, tone: "positive" },
          { label: "Bill Pending", value: rows.filter(renewalBillPending).length, tone: "warning" },
        ]}
      />
      {access.canInspect ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Bulk Update Parameters</CardTitle>
            <CardDescription>
              Upload Renewal Parameter Checks for many Asset Codes at once. Each Asset Code in the
              file gets exactly the rows listed for it; Asset Codes not in the file are not changed.
              Input is Number, Text or Ok / Not Ok.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <MasterDataCsvDownloadButton
              columns={renewalPointColumns}
              fileName="renewal-parameters-template.csv"
            />
            <MasterDataCsvImportButton
              accept=".csv,.xlsx,.xls"
              action={importRenewalPointsAction}
              fileField="renewal_points_file"
              label="Upload Parameters"
            />
          </CardContent>
        </SectionCard>
      ) : null}
      <SectionCard>
        <CardContent className="min-w-0 pt-5">
          <OperationalTable filterStorageKey="store-renewal-requests">
            <TableHeader>
              <TableRow>
                <TableHead>Raised On</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Unit ID</TableHead>
                <TableHead>Asset Code</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Sub Category</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Make/Model</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Next Step</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Trips</TableHead>
                <TableHead>Cost</TableHead>
                <TableHead>Completed On</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>{formatIstDate(row.createdAt)}</TableCell>
                  <TableCell>
                    <StatusBadge tone={row.kind === "NEW" ? "accent" : "neutral"} value={renewalKindLabels[row.kind]} />
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link className="text-primary underline underline-offset-4" href={renewalHref(row.id)}>
                      {row.assetCode}
                    </Link>
                  </TableCell>
                  <TableCell>{row.typeCode}</TableCell>
                  <TableCell>{row.assetCategory}</TableCell>
                  <TableCell>{row.assetSubcategory}</TableCell>
                  <TableCell>{row.assetName}</TableCell>
                  <TableCell>{row.makeModel}</TableCell>
                  <TableCell>{row.storeName}</TableCell>
                  <TableCell>
                    <StatusBadge tone={renewalStep(row).tone} value={renewalStep(row).label} />
                  </TableCell>
                  <TableCell>{renewalNextStep(row)}</TableCell>
                  <TableCell>{row.reason}</TableCell>
                  <TableCell>{row.supplierName || "—"}</TableCell>
                  <TableCell>{row.trips}</TableCell>
                  <TableCell>
                    {renewalBillPending(row) && access.canHandle ? (
                      <Button asChild size="sm" variant="outline">
                        <Link href={`${renewalHref(row.id)}#supplier-bill`}>Add Bill</Link>
                      </Button>
                    ) : row.cost ? `₹ ${row.cost}` : "—"}
                  </TableCell>
                  <TableCell>{row.completedOn ? formatCalendarDate(row.completedOn) : "—"}</TableCell>
                </TableRow>
              ))}
              {!rows.length ? (
                <TableRow>
                  <TableCell className="h-24 text-center text-muted-foreground" colSpan={16}>
                    No renewal requests yet. Raise one from a Unit ID page or with New Request.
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
