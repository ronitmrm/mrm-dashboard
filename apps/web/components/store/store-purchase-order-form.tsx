"use client"

import { useState, type FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

export function StorePurchaseOrderForm({
  action,
  billToCompanies,
  formId,
  orderDate,
  remark,
  issuanceId,
}: {
  action: (formData: FormData) => Promise<void>
  billToCompanies: Array<{ id: string; isDefault: boolean; name: string }>
  formId: string
  orderDate: string
  remark: string
  issuanceId: string
}) {
  const [error, setError] = useState<string | null>(null)

  function validateSelection(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget
    const values = new FormData(form)
    const selectedIds = values.getAll("item_type_id").map(String)

    if (!selectedIds.length) {
      event.preventDefault()
      setError("Select at least one Asset Code to order.")
      return
    }

    const assetCode = (id: string) =>
      Array.from(form.elements).find(
        (element): element is HTMLInputElement =>
          element instanceof HTMLInputElement &&
          element.name === "item_type_id" &&
          element.value === id
      )?.dataset.assetCode ?? "each selected Asset Code"

    const missingQuantityId = selectedIds.find((id) => {
      const quantity = Number(values.get(`quantity_${id}`)?.toString())
      return !Number.isFinite(quantity) || quantity <= 0
    })
    if (missingQuantityId) {
      event.preventDefault()
      setError(`Enter an order quantity for ${assetCode(missingQuantityId)}.`)
      return
    }

    // Unpriced items offer an empty "Select Supplier" option; priced ones never do.
    const missingSupplierId = selectedIds.find(
      (id) => !values.get(`supplier_${id}`)?.toString()
    )
    if (missingSupplierId) {
      event.preventDefault()
      setError(`Choose a Supplier for ${assetCode(missingSupplierId)}.`)
      return
    }

    setError(null)
  }

  return (
    <form
      action={action}
      className="flex flex-wrap items-center gap-3"
      id={formId}
      onSubmit={validateSelection}
    >
      <input defaultValue={issuanceId} name="issuance_id" type="hidden" />
      <input defaultValue={orderDate} name="order_date" type="hidden" />
      <input defaultValue={remark} name="remark" type="hidden" />
      {billToCompanies.length ? (
        <Field className="w-full max-w-sm">
          <FieldLabel htmlFor="po-bill-to">Bill To</FieldLabel>
          <NativeSelect
            defaultValue={billToCompanies.find((company) => company.isDefault)?.id ?? billToCompanies[0]!.id}
            id="po-bill-to"
            name="bill_to_company_id"
          >
            {billToCompanies.map((company) => (
              <NativeSelectOption key={company.id} value={company.id}>
                {company.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      ) : null}
      <Button className="w-fit" type="submit">
        Save Supplier Purchase Orders
      </Button>
      <span className="text-sm text-muted-foreground">
        Selected items are automatically split into one PO per Supplier.
      </span>
      {error ? (
        <p className="w-full text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  )
}
