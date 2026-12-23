"use client"

import { unstable_rethrow } from "next/navigation"

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ComponentProps,
  type FormEvent,
} from "react"
import { StandardState } from "@workspace/ui/components/standard-state"
import {
  PendingRetainedUploadClient,
  type RetainedUploadRegistration,
} from "@/lib/pending-retained-upload-client"
import {
  getUploadErrorMessage,
  getUploadResultError,
} from "@/lib/upload-error-message"

export function usePendingRetainedUploads() {
  const [client] = useState(() => new PendingRetainedUploadClient())
  const [message, setMessage] = useState<string>()
  const [error, setError] = useState<{ title: string; description: string }>()
  useEffect(() => () => client.abandonUnused(), [client])
  return {
    client,
    feedback: error ? (
      <StandardState
        className="col-span-full basis-full"
        variant="error"
        title={error.title}
        description={error.description}
      />
    ) : message ? (
      <p
        className="col-span-full basis-full text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {message}
      </p>
    ) : null,
    async prepare(
      data: FormData,
      uploads: readonly RetainedUploadRegistration[]
    ) {
      setError(undefined)
      try {
        const prepared = await client.prepare(data, uploads, setMessage)
        setMessage("Saving…")
        return prepared
      } catch (error) {
        setError({
          title: "Files not uploaded",
          description: `${error instanceof Error ? error.message : "Upload interrupted."} Your selection is kept. Submit again to retry, or choose another file.`,
        })
        return null
      }
    },
    finish() {
      setMessage(undefined)
    },
    fail(reason: unknown) {
      setMessage(undefined)
      // Actions return their message as text; thrown failures arrive as an Error.
      setError({
        title: "Not saved",
        description: typeof reason === "string" ? reason : getUploadErrorMessage(reason, "Upload failed."),
      })
    },
  }
}

export function capturedFormData(event: FormEvent<HTMLFormElement>) {
  const submitter = (event.nativeEvent as SubmitEvent).submitter
  return new FormData(event.currentTarget, submitter)
}

export function PendingRetainedUploadForm({
  action,
  children,
  uploads,
  onPendingChange,
  ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit"> & {
  action: (data: FormData) => void | Promise<unknown>
  uploads: readonly RetainedUploadRegistration[]
  onPendingChange?: (pending: boolean) => void
}) {
  const upload = usePendingRetainedUploads()
  const busy = useRef(false)
  const [pending, startTransition] = useTransition()
  return (
    <form
      {...props}
      onChange={(event) => {
        props.onChange?.(event)
        if (!busy.current)
          upload.client.abandonUnused(new FormData(event.currentTarget))
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (busy.current) return
        const form = event.currentTarget
        const data = capturedFormData(event)
        busy.current = true
        onPendingChange?.(true)
        startTransition(async () => {
          try {
            const prepared = await upload.prepare(data, uploads)
            if (!prepared) return
            upload.client.markSubmitted()
            const result = await action(prepared)
            const actionError = getUploadResultError(result)
            if (actionError) {
              upload.fail(actionError)
              return
            }
            form.reset()
            upload.client.abandonUnused()
          } catch (error) {
            unstable_rethrow(error)
            upload.fail(error)
          } finally {
            busy.current = false
            upload.finish()
            onPendingChange?.(false)
          }
        })
      }}
    >
      {upload.feedback}
      <fieldset className="contents" disabled={pending} aria-busy={pending}>
        {children}
      </fieldset>
    </form>
  )
}
