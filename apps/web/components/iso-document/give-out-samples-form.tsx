"use client"

import type { MaterialSampleRow } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { CardContent, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"
import { startTransition, useActionState, useState } from "react"

import { giveOutSamplesAction } from "@/app/iso-document/raw-material-samples/actions"

const label = (sample: MaterialSampleRow) =>
  [sample.code, sample.description === "-" ? "" : sample.description].filter(Boolean).join(" · ")

const partyGroups = { DEPARTMENT: "Departments", VENDOR: "Vendors", SUPPLIER: "Suppliers" } as const

export function GiveOutSamplesForm({ firstSampleId, parties, samples }: {
  firstSampleId?: string
  parties: { id: string; name: string; type: keyof typeof partyGroups }[]
  samples: MaterialSampleRow[]
}) {
  const [state, action, saving] = useActionState(giveOutSamplesAction, { error: "" })
  const [party, setParty] = useState("")
  const [chosenIds, setChosenIds] = useState(
    samples.some(({ id }) => id === firstSampleId) ? [firstSampleId!] : []
  )
  const chosen = chosenIds.flatMap((id) => samples.find((sample) => sample.id === id) ?? [])

  return (
    <SectionCard>
      <CardContent className="pt-5">
        <form
          className="grid max-w-xl gap-4"
          // Submitted by hand so a problem does not clear what was typed.
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            startTransition(() => action(data))
          }}
        >
          <Field>
            <FieldLabel htmlFor="give-out-party">Given to</FieldLabel>
            <SearchableSelect id="give-out-party" name="party" onValueChange={setParty} required value={party}>
              <option value="">Select department, vendor or supplier</option>
              <option value="OTHER">Someone else (write the name)</option>
              {(["DEPARTMENT", "VENDOR", "SUPPLIER"] as const).map((type) => (
                <optgroup key={type} label={partyGroups[type]}>
                  {parties.filter((entry) => entry.type === type).map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </optgroup>
              ))}
            </SearchableSelect>
          </Field>
          {party === "OTHER" ? (
            <>
              <Field>
                <FieldLabel htmlFor="give-out-name">Name</FieldLabel>
                <Input id="give-out-name" maxLength={200} name="party_name" required />
              </Field>
              <Field>
                <FieldLabel htmlFor="give-out-address">Address (printed on the challan)</FieldLabel>
                <Input id="give-out-address" maxLength={300} name="party_address" />
              </Field>
            </>
          ) : null}
          <Field>
            <FieldLabel htmlFor="give-out-purpose">Purpose</FieldLabel>
            <Input id="give-out-purpose" maxLength={300} name="purpose" required />
          </Field>
          <Field>
            <FieldLabel htmlFor="give-out-sample">Add samples</FieldLabel>
            <SearchableSelect
              id="give-out-sample"
              onValueChange={(id) => id && setChosenIds((ids) => [...ids, id])}
              searchPlaceholder="Type a code, like FE01"
              value=""
            >
              <option value="">Select a sample</option>
              {samples.filter(({ id }) => !chosenIds.includes(id)).map((sample) => (
                <option key={sample.id} value={sample.id}>
                  {`${label(sample)} (${sample.quantity} at ${sample.location})`}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          {chosen.map((sample) => (
            <div className="flex items-end gap-3" key={sample.id}>
              <Field className="min-w-0 flex-1">
                <FieldLabel htmlFor={`give-${sample.id}`}>
                  {label(sample)} ({sample.quantity} in hand at {sample.location})
                </FieldLabel>
                <Input
                  defaultValue={1}
                  id={`give-${sample.id}`}
                  max={sample.quantity}
                  min={1}
                  name={`quantity:${sample.id}`}
                  required
                  type="number"
                />
              </Field>
              <Button
                aria-label={`Remove ${label(sample)}`}
                onClick={() => setChosenIds((ids) => ids.filter((id) => id !== sample.id))}
                type="button"
                variant="outline"
              >
                Remove
              </Button>
            </div>
          ))}
          {state.error ? <p className="text-sm text-destructive" role="alert">{state.error}</p> : null}
          <Button className="w-fit" disabled={saving || !chosen.length} type="submit">
            {saving ? "Saving…" : "Give Out and Make Challan"}
          </Button>
        </form>
      </CardContent>
    </SectionCard>
  )
}
