"use client"

import { useActionState } from "react"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import { moveAssetsWithVendorAction } from "@/app/department-store/actions"
import { FormGrid, FormSection } from "@/components/ui/golden-patterns"

export function VendorMovementForm({ assetCodes, direction, storeCode, vendors }: {
  assetCodes: string[]
  direction: "send" | "return"
  storeCode: string
  vendors: Array<{ code: string; id: string; name: string }>
}) {
  const [state, dispatch, pending] = useActionState(moveAssetsWithVendorAction, { error: null })
  return <FormSection
    description={direction === "send"
      ? "The selected Unit IDs stay this Store's responsibility while the vendor holds them."
      : "The selected Unit IDs come back into this Store and become available again."}
    title={direction === "send" ? "Send to vendor" : "Receive back from vendor"}
    width="standard"
  >
    <form action={dispatch} className="grid gap-4">
      <input type="hidden" name="store_code" value={storeCode} />
      <input type="hidden" name="direction" value={direction} />
      {assetCodes.map((code) => <input key={code} type="hidden" name="asset_code" value={code} />)}
      <FormGrid className="xl:grid-cols-2">
        {direction === "send" ? <Field>
          <FieldLabel htmlFor="vendor_code">Vendor</FieldLabel>
          <NativeSelect className="w-full" id="vendor_code" name="vendor_code" required>
            <NativeSelectOption value="">Select vendor</NativeSelectOption>
            {vendors.map((vendor) => <NativeSelectOption key={vendor.id} value={vendor.code}>
              {vendor.code} · {vendor.name}
            </NativeSelectOption>)}
          </NativeSelect>
        </Field> : null}
        <Field>
          <FieldLabel htmlFor="remark">Challan no. / note</FieldLabel>
          <Input id="remark" name="remark" />
        </Field>
      </FormGrid>
      {state.error ? <p role="alert" className="text-sm text-destructive">{state.error}</p> : null}
      <Button className="w-fit" disabled={pending} type="submit">
        {pending ? "Saving…" : direction === "send"
          ? `Send ${assetCodes.length} Unit ID${assetCodes.length === 1 ? "" : "s"}`
          : `Receive ${assetCodes.length} Unit ID${assetCodes.length === 1 ? "" : "s"}`}
      </Button>
    </form>
  </FormSection>
}
