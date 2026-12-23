"use client"

import type { ExistingDocument } from "@workspace/db"
import {
  brandingTypeSingularLabels,
  revisionLabel,
} from "@workspace/db/branding-domain"
import { Label } from "@workspace/ui/components/label"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"

function label(item: ExistingDocument) {
  return [
    item.number ?? "No number yet",
    item.title,
    brandingTypeSingularLabels[item.type],
    ...(item.revision === null ? [] : [`Rev ${revisionLabel(item.revision)}`]),
    ...(item.revision === null
      ? ["not approved yet"]
      : item.openDraft
        ? ["new revision being made"]
        : []),
  ].join(" · ")
}

/** Every existing document, found by typing its number or name. */
export function ExistingDocumentSelect({
  disabled,
  documents,
  onChange,
  value,
}: {
  disabled?: boolean
  documents: readonly ExistingDocument[]
  onChange: (id: string) => void
  value: string
}) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor="existing-document">Document to revise</Label>
      <SearchableSelect
        aria-label="Document to revise"
        disabled={disabled || !documents.length}
        id="existing-document"
        onValueChange={onChange}
        onChange={() => undefined}
        required
        searchPlaceholder="Type the number or name..."
        value={value}
        wrapLabels
      >
        <option disabled value="">
          {documents.length ? "Select document" : "No documents yet"}
        </option>
        {documents.map((item) => (
          <option key={item.id} value={item.id}>
            {label(item)}
          </option>
        ))}
      </SearchableSelect>
    </div>
  )
}
