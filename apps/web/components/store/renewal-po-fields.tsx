"use client"

import { useState } from "react"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import { BillToCompanyField, type BillToCompanyOption } from "@/components/store/bill-to-company-field"
import { FormGrid } from "@/components/ui/golden-patterns"

/** Supplier and price of a renewal PO. The price comes from the price master; only a first price is typed. */
export function RenewalPoFields({ billToCompanies, defaultSupplierId, prices, suppliers }: {
  billToCompanies: BillToCompanyOption[]
  defaultSupplierId: string
  prices: Array<{ supplierId: string; unitPrice: string }>
  suppliers: Array<{ code: string; id: string; name: string }>
}) {
  const [supplierId, setSupplierId] = useState(defaultSupplierId)
  const saved = prices.find((price) => price.supplierId === supplierId)
  return (
    <FormGrid>
      <Field>
        <FieldLabel htmlFor="renewal-po-supplier">Renewal supplier</FieldLabel>
        <NativeSelect id="renewal-po-supplier" name="supplier_id" value={supplierId}
          onChange={(event) => setSupplierId(event.target.value)}>
          <NativeSelectOption value="">Select supplier</NativeSelectOption>
          {suppliers.map((supplier) => (
            <NativeSelectOption key={supplier.id} value={supplier.id}>{supplier.code} · {supplier.name}</NativeSelectOption>
          ))}
        </NativeSelect>
        {!suppliers.length ? <FieldDescription>Add the supplier in Store Masters first.</FieldDescription> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor="renewal-po-price">Renewal price (₹)</FieldLabel>
        {saved ? (
          <Input id="renewal-po-price" key={supplierId} readOnly value={saved.unitPrice} />
        ) : (
          <Input id="renewal-po-price" key="first" min="0" name="renewal_price" step="0.01" type="number" />
        )}
        <FieldDescription>
          {saved
            ? "Fixed price from the price master. To change it, use Store Masters, Supplier Prices."
            : "No price saved yet for this supplier. Enter it once; it is saved in the price master for next time."}
        </FieldDescription>
      </Field>
      <BillToCompanyField className="w-full" companies={billToCompanies} />
    </FormGrid>
  )
}
