"use client"

import { useState } from "react"
import type { RevisableDocument } from "@workspace/db"
import {
  brandingTypeSingularLabels,
  revisionLabel,
  type BrandingType,
} from "@workspace/db/branding-domain"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

import { FormGrid, FormSection } from "@/components/ui/golden-patterns"

import { UploadedDocumentEditor } from "./uploaded-document-editor"

/** Asks new or revision first, then opens the form for it. */
export function DocumentEntry({
  types,
  departments,
  request,
  revisable,
}: {
  types: readonly BrandingType[]
  departments: readonly string[]
  request?: Parameters<typeof UploadedDocumentEditor>[0]["request"]
  revisable: readonly RevisableDocument[]
}) {
  const [entry, setEntry] = useState<"" | "new" | "revision">(
    request ? "new" : ""
  )
  const [documentId, setDocumentId] = useState("")
  const document = revisable.find(({ id }) => id === documentId)
  return (
    <div className="grid gap-4">
      <FormSection title="New document or revision" width="standard">
        <FormGrid className="xl:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="document-entry">Entry for</Label>
            <NativeSelect
              className="w-full"
              id="document-entry"
              value={entry}
              onChange={(event) =>
                setEntry(event.target.value as "new" | "revision")
              }
            >
              <NativeSelectOption disabled value="">
                Select New Document or Revision
              </NativeSelectOption>
              <NativeSelectOption value="new">New Document</NativeSelectOption>
              <NativeSelectOption disabled={Boolean(request)} value="revision">
                Revision
              </NativeSelectOption>
            </NativeSelect>
          </div>
          {entry === "revision" ? (
            <div className="grid content-start gap-2">
              <Label htmlFor="document-to-revise">Document to revise</Label>
              <NativeSelect
                className="w-full"
                disabled={!revisable.length}
                id="document-to-revise"
                value={document?.id ?? ""}
                onChange={(event) => setDocumentId(event.target.value)}
              >
                <NativeSelectOption disabled value="">
                  {revisable.length
                    ? "Select document"
                    : "No approved documents yet"}
                </NativeSelectOption>
                {revisable.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {`${item.number} · ${item.title} · ${brandingTypeSingularLabels[item.type]} · Rev ${revisionLabel(item.revision)}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <p className="text-sm text-muted-foreground">
                Only approved documents are listed. If a revision is already
                being made, open it from View Records.
              </p>
            </div>
          ) : null}
        </FormGrid>
      </FormSection>
      {entry === "new" ? (
        <UploadedDocumentEditor
          departments={departments}
          request={request}
          types={types}
        />
      ) : null}
      {entry === "revision" && document ? (
        <UploadedDocumentEditor
          key={document.id}
          departments={departments}
          draft={{
            documentId: document.id,
            version: 0,
            title: document.title,
            department: document.department,
            number: document.number,
            revision: document.revision + 1,
            changeReason: "",
            hasUpload: false,
            isRevision: true,
            reviseFrom: document.revision,
          }}
          types={[document.type]}
        />
      ) : null}
    </div>
  )
}
