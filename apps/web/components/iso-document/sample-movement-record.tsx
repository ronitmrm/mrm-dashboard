"use client"

import type { MaterialSampleType } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"
import Link from "next/link"
import { startTransition, useActionState } from "react"

import { receiveBackSamplesAction } from "@/app/iso-document/raw-material-samples/actions"
import { rawMaterialSampleList } from "@/lib/iso-documents"

/** A sample on a challan with everything received against it, or a new sample or correction. */
export type SampleMovementLine = {
  by: string
  challan: { id: string; number: string } | null
  code: string
  date: string
  description: string
  id: string
  location: string
  partyName: string
  pending: number
  quantity: number
  receipts: { id: string; text: string }[]
  remark: string
  sampleId: string
  sampleType: MaterialSampleType
  status: { label: string; tone: SemanticTone }
}

export function SampleMovementRecord({ canUpdate, lines }: {
  canUpdate: boolean
  lines: SampleMovementLine[]
}) {
  return (
    <OperationalTable
      containerClassName="max-h-[75vh] rounded-md border"
      filterStorageKey="material-sample-movement-record"
      state={lines.length ? "ready" : "empty"}
      stateTitle="No movements yet"
      stateDescription="Samples given out or received appear here by themselves."
    >
      <TableHeader>
        <TableRow>
          <TableHead>Code</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Description</TableHead>
          <TableHead>Qty</TableHead>
          <TableHead>Given To / From</TableHead>
          <TableHead>Challan No.</TableHead>
          <TableHead>Status</TableHead>
          <TableHead data-filterable="false">Received Back</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Purpose / Remark</TableHead>
          <TableHead>By</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={line.id}>
            <TableCell data-filter-value={line.code}>
              <span className="font-medium">{line.code}</span>
              {line.location ? <span className="block text-xs text-muted-foreground">Location {line.location}</span> : null}
            </TableCell>
            <TableCell>{line.sampleType}</TableCell>
            <TableCell>{line.description}</TableCell>
            <TableCell>{line.quantity}</TableCell>
            <TableCell>{line.partyName || "—"}</TableCell>
            <TableCell>
              {line.challan ? (
                <Link
                  className="text-primary underline underline-offset-4"
                  href={`${rawMaterialSampleList.href}/challans/${line.challan.id}`}
                  prefetch={false}
                >
                  {line.challan.number}
                </Link>
              ) : "—"}
            </TableCell>
            <TableCell><StatusBadge tone={line.status.tone} value={line.status.label} /></TableCell>
            <TableCell className="max-w-56 whitespace-normal">
              <div className="grid gap-1">
                {line.receipts.map((receipt) => <span key={receipt.id}>{receipt.text}</span>)}
                {line.pending && canUpdate ? <ReceiveLine key={line.pending} line={line} /> : null}
                {!line.receipts.length && !(line.pending && canUpdate) ? "—" : null}
              </div>
            </TableCell>
            <TableCell>{line.date}</TableCell>
            <TableCell className="max-w-72 min-w-32 whitespace-normal">{line.remark || "—"}</TableCell>
            <TableCell>{line.by}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </OperationalTable>
  )
}

function ReceiveLine({ line }: { line: SampleMovementLine }) {
  const name = `${line.code} ${line.description === "-" ? "" : line.description}`.trim()
  const [state, action, saving] = useActionState(receiveBackSamplesAction, { error: "" })
  return (
    <form
      className="grid w-40 grid-cols-[1fr_auto] items-center gap-2"
      // Submitted by hand so a problem does not clear what was typed.
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        startTransition(() => action(data))
      }}
    >
      <input name="challan_id" type="hidden" value={line.challan?.id} />
      <Input
        aria-label={`Quantity received of ${name}`}
        className="h-8"
        defaultValue={line.pending}
        max={line.pending}
        min={1}
        name={`quantity:${line.sampleId}`}
        required
        type="number"
      />
      <Input
        aria-label={`Their challan number for ${name}`}
        className="order-last col-span-2 h-8"
        maxLength={100}
        name="party_challan_number"
        placeholder="Their challan no."
      />
      <Button aria-label={`Receive ${name}`} disabled={saving} size="sm" type="submit">
        {saving ? "Saving…" : "Receive"}
      </Button>
      {state.error ? <p className="order-last col-span-2 text-sm text-destructive" role="alert">{state.error}</p> : null}
    </form>
  )
}
