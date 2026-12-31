import Link from "next/link"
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

import { MaterialSampleMovements } from "@/components/iso-document/material-sample-movements"
import { SamplesStillOut } from "@/components/iso-document/samples-still-out"
import { PageHeader } from "@/components/ui/golden-patterns"
import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples, sampleChallanHref, sampleChallanStatus } from "@/lib/material-samples"

export default async function SampleMovementPage() {
  const { canUpdate, samples } = await openMaterialSamples()
  const [challans, movements, rows] = await Promise.all([
    samples.listChallans(),
    samples.listMovements(),
    samples.list(),
  ])
  const stillOut = rows.flatMap((row) => row.out.map((out) => ({
    ...out,
    code: row.code,
    description: row.description,
    location: row.location,
    sampleId: row.id,
  })))

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Sample Movement Record"
        description="Samples given out, received back and corrected."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href={rawMaterialSampleList.href}>Back to List</Link>
          </Button>
        }
      />
      <SectionCard>
        <CardHeader>
          <CardTitle>Samples still out</CardTitle>
          {canUpdate ? (
            <CardDescription>Press Receive on a line when that sample comes back. It goes on the list by itself.</CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="min-w-0"><SamplesStillOut canUpdate={canUpdate} lines={stillOut} /></CardContent>
      </SectionCard>
      <SectionCard>
        <CardHeader><CardTitle>Challans</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable
            filterStorageKey="material-sample-challans"
            state={challans.length ? "ready" : "empty"}
            stateTitle="No challans yet"
            stateDescription="Giving out a sample makes the first one."
          >
            <TableHeader>
              <TableRow>
                <TableHead>Challan No.</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Given To</TableHead>
                <TableHead>Samples</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead>Received</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {challans.map((challan) => {
                const status = sampleChallanStatus(challan)
                return (
                  <TableRow key={challan.id}>
                    <TableCell>
                      <Link className="font-medium text-primary underline underline-offset-4" href={sampleChallanHref(challan.id)}>
                        {challan.number}
                      </Link>
                    </TableCell>
                    <TableCell>{formatCalendarDate(challan.challanDate)}</TableCell>
                    <TableCell>{challan.partyName}</TableCell>
                    <TableCell className="max-w-80 whitespace-normal">{challan.codes}</TableCell>
                    <TableCell className="max-w-72 whitespace-normal">{challan.purpose || "—"}</TableCell>
                    <TableCell>{challan.received} of {challan.given}</TableCell>
                    <TableCell><StatusBadge tone={status.tone} value={status.label} /></TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
      <SectionCard>
        <CardHeader><CardTitle>All movements</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          <MaterialSampleMovements movements={movements} />
        </CardContent>
      </SectionCard>
    </div>
  )
}
