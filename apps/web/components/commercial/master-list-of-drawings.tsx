"use client"

import type { DrawingRegisterChanges } from "@workspace/db"
import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogFooter } from "@workspace/ui/components/dialog"
import {
  Field,
  FieldGroup,
  FieldLabel,
} from "@workspace/ui/components/field"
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
import Link from "next/link"
import { useActionState, useId, useState } from "react"

import { saveDrawingRegisterRowAction } from "@/app/iso-document/master-list-of-drawings/actions"
import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import {
  StandardDialogContent,
  StandardState,
} from "@/components/ui/golden-patterns"
import { masterListOfDrawings } from "@/lib/iso-documents"
import type { MasterDrawingRow } from "@/lib/master-list-of-drawings"

export function MasterListOfDrawings({
  rows,
  editableUnits,
  canEditRemarks,
}: {
  rows: MasterDrawingRow[]
  editableUnits: readonly ProductionFloorCode[]
  canEditRemarks: boolean
}) {
  const [selected, setSelected] = useState<MasterDrawingRow | null>(null)
  const [message, setMessage] = useState("")

  return (
    <div className="grid min-w-0 gap-3">
      {message ? <p role="status">{message}</p> : null}
      <OperationalTable
        filterStorageKey="iso-master-list-of-drawings"
        containerClassName="max-h-[70vh] rounded-md border"
        state={rows.length ? "ready" : "empty"}
        stateTitle="No drawings"
        stateDescription="Drawings released by Design appear here automatically."
        toolbarStart={
          <span className="text-sm text-muted-foreground">
            Laminated Drawing Qty:{" "}
            {productionFloors
              .map(
                (floor) =>
                  `${floor.shortLabel} ${rows.reduce((total, row) => total + (row.copies[floor.code]?.quantity ?? 0), 0)}`
              )
              .join(" · ")}
          </span>
        }
      >
        <TableHeader>
          <TableRow>
            <TableHead>Sr. No.</TableHead>
            <TableHead>Part Name</TableHead>
            <TableHead>UID</TableHead>
            <TableHead>Drawing No.</TableHead>
            <TableHead className="whitespace-normal">Revision No.</TableHead>
            <TableHead>Rev Date</TableHead>
            {productionFloors.map((floor) => (
              <TableHead key={floor.code} className="w-28 whitespace-normal">
                {floor.shortLabel} Qty
              </TableHead>
            ))}
            <TableHead>Remarks</TableHead>
            <TableHead data-filterable="false">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.drawingId}>
              <TableCell>{row.srNo}</TableCell>
              <TableCell className="max-w-64 min-w-48 whitespace-normal">
                {row.partName}
              </TableCell>
              <TableCell className="font-mono">{row.uid}</TableCell>
              <TableCell className="font-mono">{row.drawingNumber}</TableCell>
              <TableCell>{row.revision}</TableCell>
              <TableCell>
                {formatCalendarDate(row.revisionDate || "—")}
              </TableCell>
              {productionFloors.map((floor) => (
                <TableCell key={floor.code}>
                  {row.copies[floor.code]?.quantity ?? 0}
                </TableCell>
              ))}
              <TableCell className="max-w-72 whitespace-normal">
                {row.remarks || "—"}
              </TableCell>
              <TableCell>
                <div className="flex gap-2">
                  {editableUnits.length ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setMessage("")
                        setSelected(row)
                      }}
                      aria-label={`Edit laminated quantities for ${row.uid}`}
                    >
                      Edit
                    </Button>
                  ) : null}
                  {row.fileName ? (
                    <Button asChild size="sm" variant="outline">
                      <AttachmentViewerLink
                        fileName={row.fileName}
                        href={`${masterListOfDrawings.href}/${encodeURIComponent(row.uid)}/file/${row.revision}`}
                        mediaType={row.mediaType}
                      >
                        View
                      </AttachmentViewerLink>
                    </Button>
                  ) : null}
                  <Button asChild size="sm" variant="ghost">
                    <Link
                      prefetch={false}
                      href={`${masterListOfDrawings.href}/${encodeURIComponent(row.uid)}`}
                    >
                      History
                    </Link>
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </OperationalTable>
      {selected ? (
        <DrawingRowEditor
          key={selected.drawingId}
          row={selected}
          editableUnits={editableUnits}
          canEditRemarks={canEditRemarks}
          onClose={() => setSelected(null)}
          onSaved={() => {
            setMessage(`Saved for ${selected.uid}.`)
            setSelected(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Sends only what changed, so two people editing one drawing do not undo each other. */
function changedValues(
  row: MasterDrawingRow,
  data: FormData
): DrawingRegisterChanges {
  const remarks = data.get("remarks")?.toString().trim()
  return {
    drawingId: row.drawingId,
    quantities: productionFloors.flatMap(({ code }) => {
      const entered = data.get(`quantity-${code}`)
      const quantity = Number(entered)
      return entered === null || quantity === (row.copies[code]?.quantity ?? 0)
        ? []
        : [{ unit: code, quantity }]
    }),
    ...(remarks === undefined || remarks === row.remarks ? {} : { remarks }),
  }
}

type EditorState = { error: string; data?: FormData }

function DrawingRowEditor({
  row,
  editableUnits,
  canEditRemarks,
  onClose,
  onSaved,
}: {
  row: MasterDrawingRow
  editableUnits: readonly ProductionFloorCode[]
  canEditRemarks: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const id = useId()
  const [state, formAction, pending] = useActionState(
    async (_previous: EditorState, data: FormData): Promise<EditorState> => {
      const result = await saveDrawingRegisterRowAction(
        changedValues(row, data)
      )
      if (!result.error) onSaved()
      return { ...result, data }
    },
    { error: "" }
  )
  // A failed save keeps what was typed.
  const initial = (name: string, saved: string) =>
    state.data?.get(name)?.toString() ?? saved

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <StandardDialogContent
        title="Laminated Drawing Qty"
        description={`${row.uid} · Drawing ${row.drawingNumber} · Revision ${row.revision}`}
      >
        <form action={formAction} className="grid gap-4">
          <FieldGroup>
            {productionFloors
              .filter(({ code }) => editableUnits.includes(code))
              .map(({ code, shortLabel }) => (
                <Field key={code}>
                  <FieldLabel htmlFor={`${id}-${code}`}>
                    {shortLabel} Qty
                  </FieldLabel>
                  <Input
                    id={`${id}-${code}`}
                    name={`quantity-${code}`}
                    type="number"
                    min={0}
                    max={999999}
                    step={1}
                    required
                    defaultValue={initial(
                      `quantity-${code}`,
                      String(row.copies[code]?.quantity ?? 0)
                    )}
                    disabled={pending}
                  />
                </Field>
              ))}
            {canEditRemarks ? (
              <Field>
                <FieldLabel htmlFor={`${id}-remarks`}>Remarks</FieldLabel>
                <Input
                  id={`${id}-remarks`}
                  name="remarks"
                  maxLength={500}
                  defaultValue={initial("remarks", row.remarks)}
                  disabled={pending}
                />
              </Field>
            ) : null}
          </FieldGroup>
          {state.error ? (
            <StandardState
              variant="error"
              title="Could not save"
              description={state.error}
            />
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </StandardDialogContent>
    </Dialog>
  )
}
