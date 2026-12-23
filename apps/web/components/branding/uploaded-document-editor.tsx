"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"
import {
  brandingTypeSingularLabels,
  type BrandingType,
} from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { Textarea } from "@workspace/ui/components/textarea"
import { StandardState } from "@workspace/ui/components/standard-state"
import { FormSection, FormGrid } from "@/components/ui/golden-patterns"
import { saveUploadedDocument } from "@/app/branding/actions"

import { DepartmentSelect } from "./department-select"

/** Register details plus the prepared PDF; the app does not write the document. */
export function UploadedDocumentEditor({
  types,
  departments,
  draft,
  request,
}: {
  /** Types offered for a new document; a saved draft passes only its own. */
  types: readonly BrandingType[]
  departments: readonly string[]
  draft?: {
    documentId: string
    version: number
    title: string
    department: string
    number: string
    revision: number
    changeReason: string
    hasUpload: boolean
    /** An earlier revision was released: number is fixed, a reason is needed. */
    isRevision: boolean
  }
  /** An HOD's request this new document answers. */
  request?: {
    id: string
    type: BrandingType
    title: string
    department: string
    details: string
    requestedByName: string
  }
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [type, setType] = useState<BrandingType | "">(
    draft ? types[0]! : (request?.type ?? "")
  )
  const [department, setDepartment] = useState(
    draft?.department ?? request?.department ?? ""
  )
  const isRevision = draft?.isRevision ?? false
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        setError("")
        startTransition(async () => {
          try {
            const result = await saveUploadedDocument(form)
            if (result.error) {
              setError(result.error)
              return
            }
            router.push(`/branding/${type}/${result.id}`)
            router.refresh()
          } catch {
            setError("Document could not be saved. Please try again.")
          }
        })
      }}
      className="grid gap-4"
    >
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="documentId" value={draft?.documentId ?? ""} />
      <input type="hidden" name="version" value={draft?.version ?? 0} />
      <input type="hidden" name="department" value={department} />
      {request ? (
        <>
          <input type="hidden" name="requestId" value={request.id} />
          <FormSection
            title={`Requested by ${request.requestedByName}`}
            width="standard"
          >
            <p className="text-sm whitespace-pre-wrap">{request.details}</p>
          </FormSection>
        </>
      ) : null}
      <FormSection title="Document details" width="standard">
        <FormGrid className="xl:grid-cols-2">
          <div className="grid content-start gap-2">
            <Label htmlFor="document-type">Document type</Label>
            <NativeSelect
              className="w-full"
              disabled={Boolean(draft)}
              id="document-type"
              required
              value={type}
              onChange={(event) => setType(event.target.value as BrandingType)}
            >
              <NativeSelectOption disabled value="">
                Select document type
              </NativeSelectOption>
              {types.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {brandingTypeSingularLabels[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor="document-title">Title</Label>
            <Input
              id="document-title"
              name="title"
              required
              maxLength={240}
              defaultValue={draft?.title ?? request?.title}
            />
          </div>
          <DepartmentSelect
            departments={departments}
            value={department}
            onChange={setDepartment}
          />
          {!isRevision ? (
            <>
              <div className="grid content-start gap-2">
                <Label htmlFor="document-number">Document number</Label>
                <Input
                  id="document-number"
                  name="number"
                  maxLength={100}
                  placeholder="Leave blank for the next number"
                  defaultValue={draft?.number}
                />
                <p className="text-sm text-muted-foreground">
                  Type the number if the document already has one. If blank, the
                  app gives the next MRM-QA number when you save the draft.
                </p>
              </div>
              <div className="grid content-start gap-2">
                <Label htmlFor="document-revision">Current revision</Label>
                <Input
                  id="document-revision"
                  name="revision"
                  type="number"
                  min={0}
                  max={99}
                  step={1}
                  required
                  defaultValue={draft?.revision ?? 0}
                />
                <p className="text-sm text-muted-foreground">
                  Keep 0 for a new document. For a document already in use,
                  enter the revision printed on it.
                </p>
              </div>
            </>
          ) : null}
        </FormGrid>
        <div className="mt-4 grid gap-2">
          <Label htmlFor="document-pdf">PDF (maximum 5 MB)</Label>
          <Input
            id="document-pdf"
            name="pdf"
            type="file"
            accept="application/pdf,.pdf"
          />
          <p className="text-sm text-muted-foreground">
            {draft?.hasUpload
              ? "A PDF is already uploaded. Choose a file only to replace it."
              : "You can save first to get the number, then upload the PDF with that number and revision printed on it."}
          </p>
        </div>
        {isRevision ? (
          <div className="mt-4 grid gap-2">
            <Label htmlFor="document-reason">Reason for change</Label>
            <Textarea
              id="document-reason"
              name="changeReason"
              required
              maxLength={2000}
              defaultValue={draft?.changeReason}
            />
          </div>
        ) : null}
      </FormSection>
      {error ? (
        <StandardState
          variant="error"
          title="Document not saved"
          description={error}
        />
      ) : null}
      <Button className="w-fit" disabled={pending} type="submit">
        <Save aria-hidden="true" />
        {pending ? "Saving…" : "Save Draft"}
      </Button>
    </form>
  )
}
