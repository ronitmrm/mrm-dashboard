"use client"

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
import Link from "next/link"
import { startTransition, useActionState, useId } from "react"

import { receiveBackSamplesAction } from "@/app/iso-document/raw-material-samples/actions"
import { rawMaterialSampleList } from "@/lib/iso-documents"

type SampleOut = {
  challanId: string
  challanNumber: string
  code: string
  description: string
  location: string
  partyName: string
  quantity: number
  sampleId: string
}

/** One line per sample and challan, each received on its own. */
export function SamplesStillOut({ canUpdate, lines }: { canUpdate: boolean; lines: SampleOut[] }) {
  return (
    <OperationalTable
      filterStorageKey="material-samples-still-out"
      state={lines.length ? "ready" : "empty"}
      stateTitle="Nothing is out"
      stateDescription="All samples given out are back."
    >
      <TableHeader>
        <TableRow>
          <TableHead>Sample</TableHead>
          <TableHead>Given To</TableHead>
          <TableHead>Challan No.</TableHead>
          <TableHead>Still Out</TableHead>
          <TableHead>Location</TableHead>
          {canUpdate ? (
            <>
              <TableHead data-filterable="false">Qty Received</TableHead>
              <TableHead data-filterable="false">Their Challan No.</TableHead>
              <TableHead data-filterable="false">Actions</TableHead>
            </>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <SampleOutRow canUpdate={canUpdate} key={`${line.challanId}-${line.sampleId}`} line={line} />
        ))}
      </TableBody>
    </OperationalTable>
  )
}

function SampleOutRow({ canUpdate, line }: { canUpdate: boolean; line: SampleOut }) {
  const formId = useId()
  const [state, action, saving] = useActionState(receiveBackSamplesAction, { error: "" })
  const name = `${line.code} ${line.description === "-" ? "" : line.description}`.trim()
  return (
    <TableRow>
      <TableCell className="font-medium">{name}</TableCell>
      <TableCell>{line.partyName}</TableCell>
      <TableCell>
        <Link
          className="text-primary underline underline-offset-4"
          href={`${rawMaterialSampleList.href}/challans/${line.challanId}`}
          prefetch={false}
        >
          {line.challanNumber}
        </Link>
      </TableCell>
      <TableCell>{line.quantity}</TableCell>
      <TableCell>{line.location || "—"}</TableCell>
      {canUpdate ? (
        <>
          {/* A part receipt changes the quantity, which clears both boxes. */}
          <TableCell>
            <Input
              key={line.quantity}
              aria-label={`Quantity received of ${name}`}
              className="w-20"
              defaultValue={line.quantity}
              form={formId}
              max={line.quantity}
              min={1}
              name={`quantity:${line.sampleId}`}
              required
              type="number"
            />
          </TableCell>
          <TableCell>
            <Input
              key={line.quantity}
              aria-label={`Their challan number for ${name}`}
              className="w-36"
              form={formId}
              maxLength={100}
              name="party_challan_number"
              placeholder="If any"
            />
          </TableCell>
          <TableCell>
            <form
              id={formId}
              // Submitted by hand so a problem does not clear what was typed.
              onSubmit={(event) => {
                event.preventDefault()
                const data = new FormData(event.currentTarget)
                startTransition(() => action(data))
              }}
            >
              <input name="challan_id" type="hidden" value={line.challanId} />
              <Button aria-label={`Receive ${name}`} disabled={saving} size="sm" type="submit">
                {saving ? "Saving…" : "Receive"}
              </Button>
            </form>
            {state.error ? <p className="mt-1 text-sm text-destructive" role="alert">{state.error}</p> : null}
          </TableCell>
        </>
      ) : null}
    </TableRow>
  )
}
