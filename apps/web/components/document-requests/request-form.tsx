"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Send } from "lucide-react"
import type { ExistingDocument } from "@workspace/db"
import {
  brandingTypeSingularLabels,
  uploadedDocumentTypes,
} from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { StandardState } from "@workspace/ui/components/standard-state"
import { Textarea } from "@workspace/ui/components/textarea"

import { createDocumentRequest } from "@/app/iso-document/document-requests/actions"
import { DepartmentSelect } from "@/components/branding/department-select"
import { ExistingDocumentSelect } from "@/components/branding/existing-document-select"
import { FormGrid, FormSection } from "@/components/ui/golden-patterns"

export function DocumentRequestForm({
  departments,
  documents,
}: {
  /** The HOD's own departments. */
  departments: readonly string[]
  /** Released documents this HOD can ask to revise. */
  documents: readonly ExistingDocument[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [entry, setEntry] = useState<"" | "new" | "revision">("")
  const [documentId, setDocumentId] = useState("")
  const [department, setDepartment] = useState(
    departments.length === 1 ? departments[0]! : ""
  )
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        const element = event.currentTarget
        const form = new FormData(element)
        setError("")
        startTransition(async () => {
          try {
            const result = await createDocumentRequest({
              revisesDocumentId: entry === "revision" ? documentId : undefined,
              type: String(form.get("type") ?? ""),
              title: String(form.get("title") ?? ""),
              details: String(form.get("details") ?? ""),
              department,
            })
            if (result.error) {
              setError(result.error)
              return
            }
            setEntry("")
            setDocumentId("")
            router.refresh()
          } catch {
            setError("The request could not be sent. Please try again.")
          }
        })
      }}
    >
      <FormSection title="Request a document" width="standard">
        <FormGrid className="xl:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="request-for">Request for</Label>
            <NativeSelect
              className="w-full"
              id="request-for"
              onChange={(event) =>
                setEntry(event.target.value as "new" | "revision")
              }
              required
              value={entry}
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
              documents={documents}
              onChange={setDocumentId}
              value={documentId}
            />
          ) : null}
          {entry === "new" ? (
            <>
              <div className="grid content-start gap-2">
                <Label htmlFor="request-type">Document type</Label>
                <NativeSelect
                  className="w-full"
                  defaultValue=""
                  id="request-type"
                  name="type"
                  required
                >
                  <NativeSelectOption disabled value="">
                    Select document type
                  </NativeSelectOption>
                  {uploadedDocumentTypes.map((type) => (
                    <NativeSelectOption key={type} value={type}>
                      {brandingTypeSingularLabels[type]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid content-start gap-2">
                <Label htmlFor="request-title">Document name</Label>
                <Input
                  id="request-title"
                  maxLength={240}
                  name="title"
                  required
                />
              </div>
            </>
          ) : null}
          {entry ? (
            <DepartmentSelect
              departments={departments}
              onChange={setDepartment}
              value={department}
            />
          ) : null}
        </FormGrid>
        {entry ? (
          <div className="mt-4 grid gap-2">
            <Label htmlFor="request-details">
              {entry === "revision" ? "What needs to change" : "What is needed"}
            </Label>
            <Textarea
              id="request-details"
              maxLength={2000}
              name="details"
              placeholder={
                entry === "revision"
                  ? "The changes needed and why"
                  : "What the document is for and the points it must cover"
              }
              required
              rows={5}
            />
          </div>
        ) : null}
      </FormSection>
      {error ? (
        <StandardState
          description={error}
          title="Request not sent"
          variant="error"
        />
      ) : null}
      <Button className="w-fit" disabled={pending || !entry} type="submit">
        <Send aria-hidden="true" />
        {pending ? "Sending…" : "Send Request"}
      </Button>
    </form>
  )
}
