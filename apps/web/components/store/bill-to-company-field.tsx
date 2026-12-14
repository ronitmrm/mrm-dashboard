import { Field, FieldLabel } from "@workspace/ui/components/field"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

export type BillToCompanyOption = { id: string; isDefault: boolean; name: string }

/** Bill To choice for a Store PO; the default company is preselected. */
export function BillToCompanyField({
  className = "w-full max-w-sm",
  companies,
  form,
}: {
  className?: string
  companies: BillToCompanyOption[]
  form?: string
}) {
  if (!companies.length) return null
  return (
    <Field className={className}>
      <FieldLabel htmlFor={form ? `${form}-bill-to` : "po-bill-to"}>Bill To</FieldLabel>
      <NativeSelect
        defaultValue={companies.find((company) => company.isDefault)?.id ?? companies[0]!.id}
        form={form}
        id={form ? `${form}-bill-to` : "po-bill-to"}
        name="bill_to_company_id"
      >
        {companies.map((company) => (
          <NativeSelectOption key={company.id} value={company.id}>
            {company.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  )
}
