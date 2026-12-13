"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Eye, FileCheck2, ImageUp, Trash2 } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import { Dialog } from "@workspace/ui/components/dialog"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { Textarea } from "@workspace/ui/components/textarea"

import {
  createCustomerCertificateAction,
  previewCustomerCertificateAction,
} from "@/app/iso-document/customer-certificates/actions"
import {
  FormGrid,
  FormSection,
  StandardDialogContent,
} from "@/components/ui/golden-patterns"
import { prepareBrandingPicture } from "@/lib/branding/picture"
import {
  certificateDefinition,
  type CertificateField,
  type CertificateSection,
  masterFieldSources,
  type DefinedCertificateKind,
  type MasterFieldType,
} from "@/lib/customer-certificates/definitions"
import type { MasterOptions } from "@/lib/customer-certificates/master-options"
import { signatoryOptions } from "@/lib/customer-certificates/signatories"

function PhotoField({ field, value, onChange, onError }: {
  field: CertificateField
  value: string
  onChange: (value: string) => void
  onError: (message: string) => void
}) {
  const [pending, setPending] = useState(false)
  return (
    <Field className="sm:col-span-2 xl:col-span-3">
      <FieldLabel htmlFor={field.key}>{field.label}</FieldLabel>
      <div className="flex flex-wrap items-start gap-3">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- Bounded private data URL; no image optimizer request.
          <img src={value} alt={field.label} className="max-h-32 max-w-48 rounded-md border object-contain" />
        ) : null}
        <div className="flex flex-col gap-2">
          <Input
            id={field.key}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={pending}
            onChange={async (event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              if (!file) return
              setPending(true)
              try {
                onChange(await prepareBrandingPicture(file))
              } catch (error) {
                onError(error instanceof Error ? error.message : "The picture could not be loaded.")
              } finally {
                setPending(false)
              }
            }}
          />
          {value ? (
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => onChange("")}>
              <Trash2 /> Remove Photo
            </Button>
          ) : (
            <FieldDescription>
              <ImageUp className="inline size-4" /> Optional. JPG, PNG or WebP.
            </FieldDescription>
          )}
        </div>
      </div>
    </Field>
  )
}

export function CustomerCertificateForm({ kind, initialValues, masterOptions }: {
  kind: DefinedCertificateKind
  initialValues: Record<string, string>
  /** Option names for master-backed fields, by field type. */
  masterOptions: MasterOptions
}) {
  const definition = certificateDefinition(kind)!
  const sections: readonly CertificateSection[] = definition.sections
  const router = useRouter()
  const [values, setValues] = useState(initialValues)
  const [error, setError] = useState("")
  const [previewUrl, setPreviewUrl] = useState("")
  const [pending, startTransition] = useTransition()
  const update = (key: string, value: string) =>
    setValues((current) => ({ ...current, [key]: value }))

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  function preview() {
    setError("")
    startTransition(async () => {
      const result = await previewCustomerCertificateAction(kind, values)
      if (!result.ok) return setError(result.error)
      const bytes = Uint8Array.from(atob(result.pdfBase64), (char) => char.charCodeAt(0))
      setPreviewUrl(URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })))
    })
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        setError("")
        startTransition(async () => {
          const result = await createCustomerCertificateAction(kind, values)
          if (!result.ok) return setError(result.error)
          router.push(definition.href)
        })
      }}
    >
      {sections.map((section) => (
        <FormSection key={section.title} title={section.title} description={section.description}>
          <FormGrid>
            {section.fields.map((field) => {
              const type = field.type ?? "text"
              if (type === "photo")
                return (
                  <PhotoField
                    key={field.key}
                    field={field}
                    value={values[field.key] ?? ""}
                    onChange={(value) => update(field.key, value)}
                    onError={setError}
                  />
                )
              if (type in masterFieldSources) {
                const source = masterFieldSources[type as MasterFieldType]
                return (
                  <Field key={field.key}>
                    <FieldLabel htmlFor={field.key}>
                      {field.label}{field.required ? " *" : ""}
                    </FieldLabel>
                    <NativeSelect
                      id={field.key}
                      className="w-full"
                      required={field.required}
                      searchPlaceholder="Type to search..."
                      value={values[field.key] ?? ""}
                      onValueChange={(value) => update(field.key, value)}
                    >
                      <NativeSelectOption value="">
                        {field.required ? `Choose from ${source}` : "None"}
                      </NativeSelectOption>
                      {(masterOptions[type as MasterFieldType] ?? []).map((name) => (
                        <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <FieldDescription>{field.help ? `From ${source}. ${field.help}` : `From ${source}.`}</FieldDescription>
                  </Field>
                )
              }
              if (type === "signatory")
                return (
                  <Field key={field.key}>
                    <FieldLabel htmlFor={field.key}>
                      {field.label}{field.required ? " *" : ""}
                    </FieldLabel>
                    <NativeSelect
                      id={field.key}
                      className="w-full"
                      required={field.required}
                      value={values[field.key] ?? ""}
                      onValueChange={(value) => update(field.key, value)}
                    >
                      {signatoryOptions.map((option) => (
                        <NativeSelectOption key={option.value} value={option.value}>
                          {option.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                )
              return (
                <Field key={field.key} className={type === "textarea" ? "sm:col-span-2 xl:col-span-3" : undefined}>
                  <FieldLabel htmlFor={field.key}>
                    {field.label}{field.required ? " *" : ""}
                  </FieldLabel>
                  {type === "textarea" ? (
                    <Textarea
                      id={field.key}
                      required={field.required}
                      maxLength={1000}
                      placeholder={field.placeholder}
                      value={values[field.key] ?? ""}
                      onChange={(event) => update(field.key, event.target.value)}
                    />
                  ) : (
                    <Input
                      id={field.key}
                      type={type}
                      step={type === "number" ? "any" : undefined}
                      required={field.required}
                      maxLength={type === "text" ? 200 : undefined}
                      placeholder={field.placeholder}
                      value={values[field.key] ?? ""}
                      onChange={(event) => update(field.key, event.target.value)}
                    />
                  )}
                  {field.help ? <FieldDescription>{field.help}</FieldDescription> : null}
                </Field>
              )
            })}
          </FormGrid>
        </FormSection>
      ))}

      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={preview}>
          <Eye /> Preview PDF
        </Button>
        <Button type="submit" disabled={pending}>
          <FileCheck2 /> {pending ? "Generating…" : "Generate"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Generating gives it a permanent number and saves the PDF in the register. It cannot be edited afterwards; make a new one if something needs correcting.
      </p>

      <Dialog open={Boolean(previewUrl)} onOpenChange={(open) => { if (!open) setPreviewUrl("") }}>
        <StandardDialogContent
          title="Preview"
          description="The certificate number is filled in when you create it."
          className="h-[90dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-4xl"
        >
          {previewUrl ? (
            <iframe src={previewUrl} title="Certificate preview" className="size-full min-h-0 flex-1 rounded-md border" />
          ) : null}
        </StandardDialogContent>
      </Dialog>
    </form>
  )
}
