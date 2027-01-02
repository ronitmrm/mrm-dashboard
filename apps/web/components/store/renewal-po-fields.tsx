"use client"

import { useState } from "react"
import { Field, FieldDescription, FieldError, FieldLabel } from "@workspace/ui/components/field"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"

import { BillToCompanyField, type BillToCompanyOption } from "@/components/store/bill-to-company-field"
import { FormGrid } from "@/components/ui/golden-patterns"

/** Supplier of a renewal PO. Its price comes from the price master and is not shown here. */
export function RenewalPoFields({ billToCompanies, defaultSupplierId, pricedSupplierIds, suppliers }: {
  billToCompanies: BillToCompanyOption[]
  defaultSupplierId: string
  pricedSupplierIds: string[]
  suppliers: Array<{ code: string; id: string; name: string }>
}) {
  const [supplierId, setSupplierId] = useState(defaultSupplierId)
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
        {supplierId && !pricedSupplierIds.includes(supplierId) ? (
          <FieldError>No renewal price saved for this supplier. Update it in Store Masters, Supplier Price first.</FieldError>
        ) : null}
      </Field>
      <BillToCompanyField className="w-full" companies={billToCompanies} />
    </FormGrid>
  )
}
