import Link from "next/link"
import type { createMaterialSampleRepository } from "@workspace/db"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { formatIstDateTime } from "@/lib/date-time"
import { sampleChallanHref, sampleMovementLabels } from "@/lib/material-samples"

type Movement = Awaited<
  ReturnType<ReturnType<typeof createMaterialSampleRepository>["listMovements"]>
>[number]

export function MaterialSampleMovements({ movements }: { movements: Movement[] }) {
  return (
    <OperationalTable
      filterStorageKey="material-sample-movements"
      // The table keeps the order it first showed; a new movement must come on top.
      key={movements[0]?.id}
      state={movements.length ? "ready" : "empty"}
      stateTitle="No movements yet"
      stateDescription="Samples given out or received appear here by themselves."
    >
      <TableHeader>
        <TableRow>
          <TableHead>Date</TableHead>
          <TableHead>Code</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Description</TableHead>
          <TableHead>Movement</TableHead>
          <TableHead>Quantity</TableHead>
          <TableHead>Given To / Received From</TableHead>
          <TableHead>Challan No.</TableHead>
          <TableHead>Their Challan No.</TableHead>
          <TableHead>Remark</TableHead>
          <TableHead>By</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {movements.map((movement) => (
          <TableRow key={movement.id}>
            <TableCell>{formatIstDateTime(movement.createdAt)}</TableCell>
            <TableCell className="font-medium">{movement.code}</TableCell>
            <TableCell>{movement.sampleType}</TableCell>
            <TableCell>{movement.description}</TableCell>
            <TableCell>{sampleMovementLabels[movement.type]}</TableCell>
            <TableCell>{movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}</TableCell>
            <TableCell>{movement.partyName || "—"}</TableCell>
            <TableCell>
              {movement.challanId ? (
                <Link className="text-primary underline underline-offset-4" href={sampleChallanHref(movement.challanId)}>
                  {movement.challanNumber}
                </Link>
              ) : "—"}
            </TableCell>
            <TableCell>{movement.partyChallanNumber || "—"}</TableCell>
            <TableCell className="max-w-72 whitespace-normal">{movement.remark || "—"}</TableCell>
            <TableCell>{movement.by || "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </OperationalTable>
  )
}
