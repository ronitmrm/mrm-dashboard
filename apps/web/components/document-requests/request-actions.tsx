"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@workspace/ui/components/button"
import { Textarea } from "@workspace/ui/components/textarea"

import { declineDocumentRequest } from "@/app/iso-document/document-requests/actions"

export function DocumentRequestActions({
  makeHref,
  makeLabel,
  requestId,
}: {
  makeHref: string
  makeLabel: string
  requestId: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  if (!declining)
    return (
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href={makeHref}>{makeLabel}</Link>
        </Button>
        <Button onClick={() => setDeclining(true)} size="sm" variant="outline">
          Decline
        </Button>
      </div>
    )
  return (
    <div className="grid min-w-56 gap-2">
      <Textarea
        aria-label="Reason for declining"
        maxLength={2000}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Reason for declining"
        value={reason}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={pending || !reason.trim()}
          onClick={() => {
            setError("")
            startTransition(async () => {
              try {
                const result = await declineDocumentRequest({
                  requestId,
                  reason,
                })
                if (result.error) setError(result.error)
                else router.refresh()
              } catch {
                setError("The request could not be declined. Please try again.")
              }
            })
          }}
          size="sm"
          variant="destructive"
        >
          Decline Request
        </Button>
        <Button onClick={() => setDeclining(false)} size="sm" variant="outline">
          Cancel
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  )
}
