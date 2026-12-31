"use client"

import type { MaterialSampleRow, MaterialSampleType } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogFooter } from "@workspace/ui/components/dialog"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import Link from "next/link"
import { startTransition, useActionState, useState, type ReactNode } from "react"

import {
  addSampleAction,
  editSampleAction,
  receiveNewSampleAction,
  type SampleFormState,
} from "@/app/iso-document/raw-material-samples/actions"
import { StandardDialogContent } from "@/components/ui/golden-patterns"
import { rawMaterialSampleList } from "@/lib/iso-documents"

type NewCode = { code: string; sampleType: MaterialSampleType }
type OpenForm =
  | { kind: "add"; start?: NewCode }
  | { kind: "edit" | "receive"; row: MaterialSampleRow }

export function MaterialSampleList({ canUpdate, newCodes, rows }: {
  canUpdate: boolean
  newCodes: NewCode[]
  rows: MaterialSampleRow[]
}) {
  const [form, setForm] = useState<OpenForm | null>(null)
  const close = () => setForm(null)

  return (
    <div className="grid min-w-0 gap-3">
      {canUpdate && newCodes.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm">
          <span>New dies or sections in the software, not in this list yet. Tap one to add it with 0:</span>
          {newCodes.map((entry) => (
            <Button key={`${entry.sampleType}-${entry.code}`} onClick={() => setForm({ kind: "add", start: entry })} size="sm" variant="outline">
              {entry.code}
            </Button>
          ))}
        </div>
      ) : null}
      <OperationalTable
        containerClassName="max-h-[70vh] rounded-md border"
        filterStorageKey="iso-raw-material-samples"
        state={rows.length ? "ready" : "empty"}
        stateTitle="No samples"
        toolbarStart={canUpdate ? <Button onClick={() => setForm({ kind: "add" })} size="sm">Add Sample</Button> : null}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Sr. No.</TableHead>
            <TableHead>Code</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Quantity</TableHead>
            <TableHead>Location</TableHead>
            {canUpdate ? <TableHead data-filterable="false">Actions</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={row.id}>
              <TableCell>{index + 1}</TableCell>
              <TableCell className="font-medium">{row.code}</TableCell>
              <TableCell>{row.sampleType}</TableCell>
              <TableCell>{row.description}</TableCell>
              <TableCell data-filter-value={row.quantity}>
                {row.quantity}
                {row.out.map((entry) => (
                  <Link
                    className="block text-xs text-primary underline underline-offset-4"
                    href={challanHref(entry.challanId)}
                    key={entry.challanId}
                  >
                    {entry.quantity} with {entry.partyName} · {entry.challanNumber}
                  </Link>
                ))}
              </TableCell>
              <TableCell>{row.location || "—"}</TableCell>
              {canUpdate ? (
                <TableCell>
                  <div className="flex gap-2">
                    {row.quantity ? (
                      <Button asChild size="sm" variant="outline">
                        <Link href={`${rawMaterialSampleList.href}/give-out?sample=${row.id}`} prefetch={false}>Give Out</Link>
                      </Button>
                    ) : null}
                    {row.out[0] ? (
                      <Button asChild size="sm" variant="outline">
                        <Link href={challanHref(row.out[0].challanId)} prefetch={false}>Receive Back</Link>
                      </Button>
                    ) : (
                      <Button onClick={() => setForm({ kind: "receive", row })} size="sm" variant="outline">Receive New</Button>
                    )}
                    <Button onClick={() => setForm({ kind: "edit", row })} size="sm" variant="ghost">Edit</Button>
                  </div>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </OperationalTable>
      {form?.kind === "add" ? <AddSample onClose={close} start={form.start} /> : null}
      {form?.kind === "receive" ? <ReceiveNewSample onClose={close} row={form.row} /> : null}
      {form?.kind === "edit" ? <EditSample onClose={close} row={form.row} /> : null}
    </div>
  )
}

const challanHref = (id: string) => `${rawMaterialSampleList.href}/challans/${id}`
const rowLabel = (row: MaterialSampleRow) =>
  [row.code, row.description === "-" ? "" : row.description].filter(Boolean).join(" · ")

function SampleDialog({ action, children, description, onClose, submitLabel, title }: {
  action: (state: SampleFormState, data: FormData) => Promise<SampleFormState>
  children: ReactNode
  description: string
  onClose: () => void
  submitLabel: string
  title: string
}) {
  const [state, dispatch, saving] = useActionState(
    async (previous: SampleFormState, data: FormData) => {
      const result = await action(previous, data)
      if (result.saved) onClose()
      return result
    },
    { error: "" }
  )
  return (
    <Dialog onOpenChange={(open) => { if (!open && !saving) onClose() }} open>
      <StandardDialogContent description={description} title={title}>
        <form
          className="grid gap-4"
          // Submitted by hand so a problem does not clear what was typed.
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            startTransition(() => dispatch(data))
          }}
        >
          {children}
          {state.error ? <p className="text-sm text-destructive" role="alert">{state.error}</p> : null}
          <DialogFooter>
            <Button disabled={saving} onClick={onClose} type="button" variant="outline">Cancel</Button>
            <Button disabled={saving} type="submit">{saving ? "Saving…" : submitLabel}</Button>
          </DialogFooter>
        </form>
      </StandardDialogContent>
    </Dialog>
  )
}

function TextField({ label, name, ...props }: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <Field>
      <FieldLabel htmlFor={`sample-${name}`}>{label}</FieldLabel>
      <Input id={`sample-${name}`} maxLength={200} name={name} {...props} />
    </Field>
  )
}

function AddSample({ onClose, start }: { onClose: () => void; start?: NewCode }) {
  const [type, setType] = useState<MaterialSampleType>(start?.sampleType ?? "FORGING")
  return (
    <SampleDialog
      action={addSampleAction}
      description="Keep the quantity 0 until the sample is made. Use Receive New when it comes."
      onClose={onClose}
      submitLabel="Add"
      title="Add Sample"
    >
      <TextField defaultValue={start?.code} label="Code" name="code" placeholder="FE43 or VB-322 Section" required />
      <Field>
        <FieldLabel htmlFor="sample-type">Type</FieldLabel>
        <NativeSelect
          className="w-full"
          id="sample-type"
          name="sample_type"
          onChange={(event) => setType(event.target.value as MaterialSampleType)}
          value={type}
        >
          <NativeSelectOption value="FORGING">Forging</NativeSelectOption>
          <NativeSelectOption value="SECTION">Section</NativeSelectOption>
        </NativeSelect>
      </Field>
      {type === "FORGING" ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Description (each one ticked gets its own line)</legend>
          {["WITH PATRI", "WITHOUT PATRI"].map((description) => (
            <label className="flex items-center gap-2 text-sm" key={description}>
              <input defaultChecked name="description" type="checkbox" value={description} />
              {description}
            </label>
          ))}
        </fieldset>
      ) : <input name="description" type="hidden" value="-" />}
      <TextField defaultValue={0} label="Quantity" min={0} name="quantity" required type="number" />
      <TextField label="Location (can wait while the quantity is 0)" name="location" />
    </SampleDialog>
  )
}

function ReceiveNewSample({ onClose, row }: { onClose: () => void; row: MaterialSampleRow }) {
  return (
    <SampleDialog
      action={receiveNewSampleAction}
      description={`${rowLabel(row)} · ${row.quantity} in hand now. The quantity received is added to it.`}
      onClose={onClose}
      submitLabel="Receive"
      title="Receive New Sample"
    >
      <input name="sample_id" type="hidden" value={row.id} />
      <TextField defaultValue={1} label="Quantity received" min={1} name="quantity" required type="number" />
      <TextField defaultValue={row.location} label="Location" name="location" required />
      <TextField label="Received from" name="party_name" />
      <TextField label="Their challan number (if any)" name="party_challan_number" />
    </SampleDialog>
  )
}

function EditSample({ onClose, row }: { onClose: () => void; row: MaterialSampleRow }) {
  const [quantity, setQuantity] = useState(String(row.quantity))
  return (
    <SampleDialog
      action={editSampleAction}
      description={`${rowLabel(row)}. Use this only to correct a mistake or change the location.`}
      onClose={onClose}
      submitLabel="Save"
      title="Edit Sample"
    >
      <input name="sample_id" type="hidden" value={row.id} />
      <TextField defaultValue={row.code} label="Code" name="code" required />
      <TextField defaultValue={row.location} label="Location" name="location" />
      <TextField
        label="Quantity in hand"
        min={0}
        name="quantity"
        onChange={(event) => setQuantity(event.target.value)}
        required
        type="number"
        value={quantity}
      />
      {Number(quantity) !== row.quantity ? (
        <TextField label="Why is the quantity changed?" name="reason" required />
      ) : null}
    </SampleDialog>
  )
}
