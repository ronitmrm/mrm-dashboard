"use client"

import { useState } from "react"
import Link from "next/link"
import type { ExistingDocument } from "@workspace/db"
import type { BrandingType } from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

import { FormGrid, FormSection } from "@/components/ui/golden-patterns"

import { ExistingDocumentSelect } from "./existing-document-select"
import { UploadedDocumentEditor } from "./uploaded-document-editor"

/** Asks new or revision first, then opens the form for it. */
export function DocumentEntry({
  types,
  departments,
  request,
  existing,
}: {
  types: readonly BrandingType[]
  departments: readonly string[]
  request?: Parameters<typeof UploadedDocumentEditor>[0]["request"] & {
    revisesDocumentId: string | null
  }
  existing: readonly ExistingDocument[]
}) {
  const [entry, setEntry] = useState<"" | "new" | "revision">(
    request ? (request.revisesDocumentId ? "revision" : "new") : ""
  )
  const [documentId, setDocumentId] = useState(request?.revisesDocumentId ?? "")
  const document = existing.find(({ id }) => id === documentId)
  return (
    <div className="grid gap-4">
      <FormSection title="New document or revision" width="standard">
        <FormGrid className="xl:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="document-entry">Entry for</Label>
            <NativeSelect
              className="w-full"
              disabled={Boolean(request)}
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
              <NativeSelectOption value="revision">Revision</NativeSelectOption>
            </NativeSelect>
          </div>
          {entry === "revision" ? (
            <ExistingDocumentSelect
              disabled={Boolean(request)}
              documents={existing}
              onChange={setDocumentId}
              value={document?.id ?? ""}
            />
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
      {entry === "revision" && document?.openDraft ? (
        <FormSection
          title={
            document.revision === null
              ? "This document is not approved yet"
              : "A new revision is already being made"
          }
          width="standard"
        >
          <div className="grid gap-3">
            <p className="text-sm text-muted-foreground">
              Finish the open draft first. The next revision can start after it
              is approved.
            </p>
            <Button asChild className="w-fit" variant="outline">
              <Link href={`/branding/${document.type}/${document.id}`}>
                Open the Draft
              </Link>
            </Button>
          </div>
        </FormSection>
      ) : null}
      {entry === "revision" &&
      document &&
      !document.openDraft &&
      document.revision !== null ? (
        <UploadedDocumentEditor
          key={document.id}
          departments={departments}
          draft={{
            documentId: document.id,
            version: 0,
            title: document.title,
            department: document.department,
            number: document.number ?? "",
            revision: document.revision + 1,
            changeReason: request?.details ?? "",
            hasUpload: false,
            isRevision: true,
            reviseFrom: document.revision,
          }}
          request={request}
          types={[document.type]}
        />
      ) : null}
    </div>
  )
}
