import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { Truck } from "lucide-react"
import { createStoreChallanRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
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
import { PendingRetainedUploadForm } from "@/components/pending-retained-upload-form"
import { PageHeader, RecordDetails } from "@/components/ui/golden-patterns"
import { accountableStoreHref } from "@/lib/auth/department-store-capabilities"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { formatIstDateTime } from "@/lib/date-time"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readChallanStores } from "@/lib/store/challan-access"
import { CHALLAN_SENDER, challanHref, challanStatus } from "@/lib/store/challan-labels"
import { renewalHref } from "@/lib/store/renewal-labels"
import { finishChallanAction, saveSignedChallanAction } from "../actions"

type Challan = NonNullable<Awaited<ReturnType<ReturnType<typeof createStoreChallanRepository>["getChallan"]>>>

export default async function ChallanPage({ params }: { params: Promise<{ challanId: string }> }) {
  const { challanId } = await params
  const session = await requireAuthenticatedSession(challanHref(challanId))
  const challans = createStoreChallanRepository({ pool: getWebPostgresPool() })
  const [stores, challan] = await Promise.all([
    readChallanStores(session.user.id),
    challans.getChallan(await challans.organizationIdForCode("MRMPL"), challanId),
  ])
  if (!challan) notFound()
  if (!stores.view.includes(challan.storeCode)) redirect("/unauthorized")
  const canHandle = stores.handle.includes(challan.storeCode)
  const receivedCount = challan.items.filter((item) => item.backAt).length
  const status = challanStatus({ ...challan, itemCount: challan.items.length, receivedCount })
  const href = challanHref(challan.id)
  const printLink = (
    <Button asChild size="sm"><a href={`${href}/pdf`} rel="noreferrer" target="_blank">Print Challan</a></Button>
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={`Challan ${challan.number}`}
        description={`${challan.partyName} · ${formatCalendarDate(challan.challanDate)}`}
        icon={Truck}
        badge={<StatusBadge tone={status.tone} value={status.label} />}
        actions={<>
          {challan.finishedAt ? printLink : null}
          <Button asChild size="sm" variant="outline"><Link href="/store/challans">Back to Challans</Link></Button>
        </>}
      />

      {!challan.finishedAt && canHandle ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Finish this challan</CardTitle>
            <CardDescription>
              Anything else sent from {challan.storeName} to {challan.partyName} today is added to this challan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={finishChallanAction}>
              <input name="challan_id" type="hidden" value={challan.id} />
              <Button type="submit">Finish Challan</Button>
            </form>
          </CardContent>
        </SectionCard>
      ) : null}

      <SectionCard>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent>
          <RecordDetails
            items={[
              { label: "Challan No.", value: <span className="font-semibold">{challan.number}</span> },
              { label: "Date", value: formatCalendarDate(challan.challanDate) },
              { label: "Sender", value: `${CHALLAN_SENDER} · ${challan.storeName}` },
              { label: "Sent by", value: challan.sentBy || "—" },
              { label: `Receiver (${challan.partyType === "SUPPLIER" ? "Supplier" : "Vendor"})`, value: `${challan.partyCode} · ${challan.partyName}` },
              { label: "Receiver address", value: challan.partyAddress || "Not recorded" },
              { label: "Receiver GST No.", value: challan.partyGstNumber || "Not recorded" },
              { label: "Received", value: `${receivedCount} of ${challan.items.length}` },
              {
                label: "Signed copy",
                value: challan.signedCopyId
                  ? <AttachmentViewerLink className="text-primary underline underline-offset-4" fileName={challan.signedCopyName!} href={`${href}/signed-copy`} />
                  : "Pending",
              },
            ]}
          />
        </CardContent>
      </SectionCard>

      {challan.finishedAt && canHandle ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>{challan.signedCopyId ? "Replace signed copy" : "Add signed copy"}</CardTitle>
            <CardDescription>Take a photo or scan of this challan after {challan.partyName} signs it.</CardDescription>
          </CardHeader>
          <CardContent>
            <PendingRetainedUploadForm
              action={saveSignedChallanAction}
              className="grid max-w-xl gap-4"
              key={challan.signedCopyId}
              uploads={[{ field: "signed_copy", intent: { challanId: challan.id, kind: "store-signed-challan" } }]}
            >
              <input name="challan_id" type="hidden" value={challan.id} />
              <Field>
                <FieldLabel htmlFor="signed-copy">Signed challan</FieldLabel>
                <Input accept="application/pdf,image/png,image/jpeg" id="signed-copy" name="signed_copy" required type="file" />
                <FieldDescription>PDF, JPG or PNG, up to 10 MB.</FieldDescription>
              </Field>
              <Button className="w-fit" type="submit">Save Signed Copy</Button>
            </PendingRetainedUploadForm>
          </CardContent>
        </SectionCard>
      ) : null}

      <SectionCard>
        <CardHeader><CardTitle>Items ({challan.items.length})</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable filterStorageKey="store-challan-items">
            <TableHeader>
              <TableRow>
                <TableHead>Unit ID</TableHead>
                <TableHead>Asset Code</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead>Received Back</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {challan.items.map((item) => (
                <TableRow key={item.assetCode}>
                  <TableCell className="font-medium">{item.assetCode}</TableCell>
                  <TableCell>{item.typeCode}</TableCell>
                  <TableCell>{item.assetName} · {item.makeModel}</TableCell>
                  <TableCell className="whitespace-normal">{item.purpose || "—"}</TableCell>
                  <TableCell>
                    {item.backAt
                      ? [
                          item.backAs === "SCRAP" ? "Scrapped" : item.backAs === "LOSS" ? "Lost" : null,
                          formatIstDateTime(item.backAt),
                          item.backBy,
                        ].filter(Boolean).join(" · ")
                      : canHandle
                        ? <Link className="text-primary underline underline-offset-4" href={receiveHref(challan, item)}>Not yet · Receive</Link>
                        : "Not yet"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </div>
  )
}

/** An item is received on the screen of the work it went out for. */
function receiveHref(challan: Challan, item: Challan["items"][number]) {
  if (item.renewalRequestId) return renewalHref(item.renewalRequestId)
  if (challan.partyType === "VENDOR") {
    return `/department-store/vendor?${new URLSearchParams({
      direction: "return", store: challan.storeCode, vendor: challan.partyCode,
    })}`
  }
  if (item.calibrating) return `/quality-control/calibration?show=all&unit=${encodeURIComponent(item.assetCode)}`
  return challan.storeCode === "MAIN" ? "/store/orders" : `${accountableStoreHref(challan.storeCode)}/repairs`
}
