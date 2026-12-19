"use client"

import { Upload } from "lucide-react"
import { unstable_rethrow } from "next/navigation"
import { useRef, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { StandardState } from "@workspace/ui/components/standard-state"
import { DataDownloadButton } from "@/components/data-download-button"
import {
  getUploadErrorMessage,
  getUploadResultError,
} from "@/lib/upload-error-message"

type CsvImportAction = (
  formData: FormData
) => void | Promise<void | { error: string } | { message: string }>

function resultMessage(result: unknown) {
  return typeof result === "object" &&
    result !== null &&
    "message" in result &&
    typeof result.message === "string"
    ? result.message
    : undefined
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

export function MasterDataCsvDownloadButton({
  columns,
  fileName,
  href,
  label = "Download CSV",
}: {
  columns?: readonly string[]
  fileName?: string
  href?: string
  label?: string
}) {
  const content = columns?.length
    ? `\uFEFF${columns.map(csvCell).join(",")}\r\n`
    : ""
  return href ? (
    <DataDownloadButton href={href} label={label} />
  ) : (
    <DataDownloadButton
      disabled={!content}
      label={label}
      onClick={() => {
        const url = URL.createObjectURL(
          new Blob([content], { type: "text/csv;charset=utf-8" })
        )
        const link = document.createElement("a")
        link.href = url
        link.download = fileName || "master-template.csv"
        document.body.append(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 0)
      }}
    />
  )
}

export function MasterDataCsvImportButton({
  action,
  fields = {},
  fileField = "master_csv_file",
  successMessage = "File uploaded successfully.",
  accept = ".csv,text/csv",
  label = "Upload CSV",
}: {
  action: CsvImportAction
  fields?: Record<string, string>
  fileField?: string
  successMessage?: string
  accept?: string
  label?: string
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string>()
  const [success, setSuccess] = useState<string>()

  return (
    <form
      action={async (formData) => {
        setSubmitting(true)
        setError(undefined)
        setSuccess(undefined)
        try {
          const result = await action(formData)
          const resultError = getUploadResultError(result)
          setError(resultError)
          if (!resultError) {
            setSuccess(resultMessage(result) ?? successMessage)
            if (inputRef.current) inputRef.current.value = ""
          }
        } catch (error) {
          unstable_rethrow(error)
          setError(getUploadErrorMessage(error, "File import failed."))
        } finally {
          setSubmitting(false)
        }
      }}
      className="contents"
      ref={formRef}
    >
      {error ? (
        <StandardState
          variant="error"
          title="Import stopped"
          description={error}
        />
      ) : null}
      {success ? (
        <p role="status" aria-live="polite" className="basis-full text-sm">
          {success}
        </p>
      ) : null}
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} name={name} type="hidden" value={value} />
      ))}
      <input
        accept={accept}
        className="sr-only"
        name={fileField}
        ref={inputRef}
        required
        type="file"
        onChange={(event) => {
          if (event.currentTarget.files?.length) {
            setSuccess(undefined)
            setError(undefined)
            formRef.current?.requestSubmit()
          }
        }}
      />
      <Button
        disabled={submitting}
        size="sm"
        type="button"
        variant="outline"
        onClick={() => inputRef.current?.click()}
      >
        <Upload className="size-4" />
        {submitting
          ? label === "Upload CSV"
            ? "Importing CSV..."
            : "Importing..."
          : label}
      </Button>
    </form>
  )
}

export function MasterDataCsvClientImportButton({
  onFile,
  disabled = false,
  label = "Upload CSV",
  successMessage = "CSV uploaded successfully.",
}: {
  disabled?: boolean
  label?: string
  successMessage?: string
  onFile: (file: File) => Promise<void>
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const [success, setSuccess] = useState(false)
  return (
    <>
      {error ? (
        <StandardState
          className="basis-full"
          variant="error"
          title="CSV import stopped"
          description={error}
        />
      ) : null}
      {success ? (
        <p role="status" aria-live="polite" className="basis-full text-sm">
          {successMessage}
        </p>
      ) : null}
      <input
        accept=".csv,text/csv"
        className="sr-only"
        disabled={disabled || pending}
        ref={inputRef}
        type="file"
        onChange={async (event) => {
          const input = event.currentTarget
          const file = input.files?.[0]
          if (!file) return
          setPending(true)
          setError(undefined)
          setSuccess(false)
          try {
            await onFile(file)
            setSuccess(true)
            input.value = ""
          } catch (error) {
            unstable_rethrow(error)
            setError(getUploadErrorMessage(error, "CSV import failed."))
          } finally {
            setPending(false)
          }
        }}
      />
      <Button
        disabled={disabled || pending}
        size="sm"
        type="button"
        variant="outline"
        onClick={() => inputRef.current?.click()}
      >
        <Upload className="size-4" />
        {pending ? "Importing CSV..." : label}
      </Button>
    </>
  )
}
