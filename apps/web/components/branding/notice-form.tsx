"use client"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"
import {
  brandingFields,
  brandingNoticeBody,
  type BrandingContent,
} from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { StandardState } from "@workspace/ui/components/standard-state"
import {
  ActionToolbar,
  FormGrid,
  FormSection,
} from "@/components/ui/golden-patterns"
import { saveNoticeDraft } from "@/app/branding/actions"

import { DepartmentSelect } from "./department-select"
import { BrandingNoticeEditor } from "./notice-editor"

export function NoticeForm({
  departments,
  documentId,
  version,
  initial,
}: {
  departments: readonly string[]
  documentId?: string
  version?: number
  initial?: BrandingContent
}) {
  const router = useRouter()
  const [content, setContent] = useState<BrandingContent>(() => {
    const base: BrandingContent = initial ?? {
      title: "",
      department: "",
      effectiveDate: "",
      languages: ["en"],
      inputs: Object.fromEntries(
        brandingFields.notice.map((field) => [field, ""])
      ),
      translations: [],
      changeReason: "",
    }
    return {
      ...base,
      translations: base.languages.map((language) => {
        const existing = base.translations.find(
          (entry) => entry.language === language
        )
        const body = existing?.sections.length
          ? brandingNoticeBody(existing.sections)
          : brandingFields.notice
              .map((field) => base.inputs[field])
              .filter(Boolean)
              .join("\n\n")
        return {
          language,
          title: base.title,
          sections: existing?.sections.some((section) => section.richBody)
            ? existing.sections
            : [{ heading: "", body }],
        }
      }),
    }
  })
  const [error, setError] = useState("")
  const [pending, startTransition] = useTransition()
  return (
    <form
      className="grid w-full max-w-5xl min-w-0 gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        setError("")
        startTransition(async () => {
          try {
            const result = await saveNoticeDraft({
              documentId,
              version,
              content: {
                ...content,
                translations: content.translations.map((translation) => ({
                  ...translation,
                  title: content.title,
                })),
              },
            })
            if (result.error) {
              setError(result.error)
              return
            }
            router.push(`/branding/notice/${result.id}`)
            router.refresh()
          } catch {
            setError(
              "The draft could not be saved. Your text is still here; please try again."
            )
          }
        })
      }}
    >
      <fieldset disabled={pending} className="grid min-w-0 gap-5">
        <ActionToolbar>
          <Button disabled={pending} type="submit">
            <Save aria-hidden="true" />
            {pending ? "Saving…" : "Save Draft"}
          </Button>
        </ActionToolbar>
        {error ? (
          <StandardState
            variant="error"
            title="Draft not saved"
            description={error}
          />
        ) : null}
        <FormSection title="Document details">
          <FormGrid>
            <div className="grid content-start gap-2">
              <Label htmlFor="branding-title">Title</Label>
              <Input
                id="branding-title"
                required
                maxLength={240}
                value={content.title}
                onChange={(event) =>
                  setContent({ ...content, title: event.target.value })
                }
              />
            </div>
            <DepartmentSelect
              departments={departments}
              value={content.department}
              onChange={(department) => setContent({ ...content, department })}
            />
            <div className="grid content-start gap-2">
              <Label htmlFor="branding-date">Effective date</Label>
              <Input
                id="branding-date"
                type="date"
                value={content.effectiveDate}
                onChange={(event) =>
                  setContent({ ...content, effectiveDate: event.target.value })
                }
              />
            </div>
          </FormGrid>
        </FormSection>
        <BrandingNoticeEditor content={content} onChange={setContent} />
      </fieldset>
    </form>
  )
}
