"use client"

import { useActionState, useState } from "react"
import { isWholeNumberUnit } from "@workspace/db/store-quantity"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import { createStoreItemRequestAction } from "@/app/department-store/actions"
import { StoreQuantityInput } from "./store-quantity-input"
import { FormGrid, FormSection } from "@/components/ui/golden-patterns"

export function StoreItemRequestForm({ items, storeCode, storeName }: {
  items: Array<{ assetName: string; id: string; makeModel: string; typeCode: string; unit: string }>
  storeCode: string
  storeName: string
}) {
  const [state, dispatch, pending] = useActionState(createStoreItemRequestAction, { error: null })
  const [itemId, setItemId] = useState("")
  // Same value createStoreItemRequestAction reads as "not in the list".
  const isNewItem = itemId === "new"
  const unit = items.find((item) => item.id === itemId)?.unit ?? ""
  return <FormSection title="Raise Store Request"
    description={`Ask ${storeName} for an item it does not have. The store person orders it from Main Store.`}>
    <form action={dispatch} className="grid gap-4">
      <input type="hidden" name="store_code" value={storeCode} />
      <FormGrid className="xl:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="item_type_id">Item</FieldLabel>
          <NativeSelect className="w-full" id="item_type_id" name="item_type_id" required
            value={itemId} onValueChange={setItemId}>
            <NativeSelectOption value="">Select Asset Code</NativeSelectOption>
            <NativeSelectOption value="new">Not in the list – type a new item</NativeSelectOption>
            {items.map((item) => <NativeSelectOption key={item.id} value={item.id}>
              {item.typeCode} · {item.assetName} · {item.makeModel} ({item.unit})
            </NativeSelectOption>)}
          </NativeSelect>
        </Field>
        {isNewItem ? <Field>
          <FieldLabel htmlFor="item_text">New item name</FieldLabel>
          <Input id="item_text" name="item_text" placeholder="Name, size, make" required />
        </Field> : null}
        <Field>
          <FieldLabel htmlFor="quantity">Quantity</FieldLabel>
          {/* A typed new item has no unit yet, so its quantity stays open. */}
          <StoreQuantityInput id="quantity" name="quantity" required whole={!isNewItem && isWholeNumberUnit(unit)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="note">Note</FieldLabel>
          <Input id="note" name="note" />
        </Field>
      </FormGrid>
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
      <Button className="w-fit" disabled={pending} type="submit">
        {pending ? "Saving…" : "Raise Request"}
      </Button>
    </form>
  </FormSection>
}
