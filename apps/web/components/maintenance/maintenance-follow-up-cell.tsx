"use client"

import { useState } from "react"
import { MessageSquarePlus } from "lucide-react"

import type { MaintenanceFollowUp } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogFooter, DialogTrigger } from "@workspace/ui/components/dialog"
import { Textarea } from "@workspace/ui/components/textarea"

import { StandardDialogContent } from "@/components/ui/golden-patterns"
import { formatIstDateTime } from "@/lib/date-time"

/** Latest follow-up note for an open Breakdown / Running Issue, with a dialog to see all and add one. */
export function MaintenanceFollowUpCell({
  canAdd,
  equipment,
  followUps,
  kind,
  onSaved,
  targetKey,
}: {
  canAdd: boolean
  equipment: string
  followUps: MaintenanceFollowUp[]
  kind: "machine" | "asset"
  onSaved: () => void
  targetKey: string
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const latest = followUps.at(-1)

  async function save() {
    setSaving(true)
    setError("")
    try {
      const response = await fetch("/api/maintenance/follow-ups", {
        body: JSON.stringify({ kind, note, targetKey }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      })
      if (!response.ok) {
        const result = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(result.error ?? "Follow-up could not be saved.")
      }
      setNote("")
      setOpen(false)
      onSaved()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Follow-up could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex max-w-80 flex-col items-start gap-1 whitespace-normal">
      {latest ? (
        <>
          <span>{latest.note}</span>
          <span className="text-xs text-muted-foreground">
            {latest.createdBy} · {formatIstDateTime(latest.createdAt)}
          </span>
        </>
      ) : (
        <span className="text-muted-foreground">-</span>
      )}
      {latest || canAdd ? (
        <Dialog onOpenChange={setOpen} open={open}>
          <DialogTrigger asChild>
            <Button className="h-auto px-0" size="sm" type="button" variant="link">
              <MessageSquarePlus data-icon="inline-start" />
              {canAdd ? "Add follow-up" : "View all"}
              {followUps.length > 1 ? ` (${followUps.length})` : ""}
            </Button>
          </DialogTrigger>
          <StandardDialogContent
            className="max-h-[90vh] overflow-y-auto sm:max-w-lg"
            description="Notes stay with this record until it is closed."
            title={`Follow-up · ${equipment}`}
          >
            {followUps.length ? (
              <ol className="flex flex-col gap-3 text-sm">
                {followUps.map((followUp) => (
                  <li className="border-l-2 pl-3" key={followUp.id}>
                    <p className="whitespace-pre-wrap">{followUp.note}</p>
                    <p className="text-xs text-muted-foreground">
                      {followUp.createdBy} · {formatIstDateTime(followUp.createdAt)}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">No follow-up yet.</p>
            )}
            {canAdd ? (
              <>
                <Textarea
                  aria-label="New follow-up"
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="What was done or what is pending next?"
                  value={note}
                />
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <DialogFooter>
                  <Button disabled={saving || !note.trim()} onClick={save} type="button">
                    {saving ? "Saving..." : "Save Follow-up"}
                  </Button>
                </DialogFooter>
              </>
            ) : null}
          </StandardDialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
