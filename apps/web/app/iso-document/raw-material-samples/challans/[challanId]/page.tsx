import Link from "next/link"
import { notFound } from "next/navigation"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { MaterialSampleMovements } from "@/components/iso-document/material-sample-movements"
import { ReceiveBackSamplesForm } from "@/components/iso-document/receive-back-samples-form"
import { PageHeader, RecordDetails } from "@/components/ui/golden-patterns"
import { openMaterialSamples, sampleChallanHref, sampleChallanStatus, sampleMovementHref } from "@/lib/material-samples"
import { CHALLAN_SENDER } from "@/lib/store/challan-labels"

export default async function SampleChallanPage({ params }: { params: Promise<{ challanId: string }> }) {
  const [{ challanId }, { canUpdate, samples }] = await Promise.all([params, openMaterialSamples()])
  const challan = await samples.getChallan(challanId)
  if (!challan) notFound()
  const movements = await samples.listMovements(challan.id)
  const given = challan.items.reduce((sum, item) => sum + item.given, 0)
  const received = challan.items.reduce((sum, item) => sum + item.received, 0)
  const status = sampleChallanStatus({ given, received })
  const pending = challan.items
    .map((item) => ({ ...item, pending: item.given - item.received }))
    .filter((item) => item.pending > 0)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={`Challan ${challan.number}`}
        description={`${challan.partyName} · ${formatCalendarDate(challan.challanDate)}`}
        badge={<StatusBadge tone={status.tone} value={status.label} />}
        actions={
          <>
            <Button asChild size="sm">
              <a href={`${sampleChallanHref(challan.id)}/pdf`} rel="noreferrer" target="_blank">Print Challan</a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={sampleMovementHref}>Movement Record</Link>
            </Button>
          </>
        }
      />
      <SectionCard>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent>
          <RecordDetails
            items={[
              { label: "Challan No.", value: <span className="font-semibold">{challan.number}</span> },
              { label: "Date", value: formatCalendarDate(challan.challanDate) },
              { label: "Sender", value: `${CHALLAN_SENDER} · Quality` },
              { label: "Sent by", value: challan.sentBy || "—" },
              ...(challan.partyType === "DEPARTMENT"
                ? [{ label: "Receiver (Department)", value: challan.partyName }]
                : [
                    { label: "Receiver", value: challan.partyName },
                    { label: "Receiver address", value: challan.partyAddress || "Not recorded" },
                    { label: "Receiver GST No.", value: challan.partyGstNumber || "Not recorded" },
                  ]),
              { label: "Purpose", value: challan.purpose || "—" },
              { label: "Received", value: `${received} of ${given}` },
            ]}
          />
        </CardContent>
      </SectionCard>
      {canUpdate && pending.length ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Receive back</CardTitle>
            <CardDescription>Write 0 for what has not come yet.</CardDescription>
          </CardHeader>
          <CardContent>
            <ReceiveBackSamplesForm challanId={challan.id} items={pending} key={received} />
          </CardContent>
        </SectionCard>
      ) : null}
      <SectionCard>
        <CardHeader><CardTitle>Movements of this challan</CardTitle></CardHeader>
        <CardContent className="min-w-0"><MaterialSampleMovements movements={movements} /></CardContent>
      </SectionCard>
    </div>
  )
}
