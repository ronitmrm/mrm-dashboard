"use client"

import { useActionState } from "react"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

import { receiveBackSamplesAction } from "@/app/iso-document/raw-material-samples/actions"

export function ReceiveBackSamplesForm({ challanId, items }: {
  challanId: string
  items: { code: string; description: string; location: string; pending: number; sampleId: string }[]
}) {
  const [state, action, saving] = useActionState(receiveBackSamplesAction, { error: "" })
  return (
    <form action={action} className="grid max-w-xl gap-4">
      <input name="challan_id" type="hidden" value={challanId} />
      {items.map((item) => (
        <Field key={item.sampleId}>
          <FieldLabel htmlFor={`receive-${item.sampleId}`}>
            {[item.code, item.description === "-" ? "" : item.description].filter(Boolean).join(" · ")}
            {" "}({item.pending} out{item.location ? `, keep at ${item.location}` : ""})
          </FieldLabel>
          <Input
            defaultValue={item.pending}
            id={`receive-${item.sampleId}`}
            max={item.pending}
            min={0}
            name={`quantity:${item.sampleId}`}
            required
            type="number"
          />
        </Field>
      ))}
      <Field>
        <FieldLabel htmlFor="party-challan-number">Their challan number (if any)</FieldLabel>
        <Input id="party-challan-number" maxLength={100} name="party_challan_number" />
      </Field>
      <Field>
        <FieldLabel htmlFor="receive-remark">Remark (if any)</FieldLabel>
        <Input id="receive-remark" maxLength={500} name="remark" />
      </Field>
      {state.error ? <p className="text-sm text-destructive" role="alert">{state.error}</p> : null}
      <Button className="w-fit" disabled={saving} type="submit">{saving ? "Saving…" : "Receive"}</Button>
    </form>
  )
}
