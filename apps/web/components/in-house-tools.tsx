"use client"

import { useState, type FormEvent } from "react"

import type { InHouseToolOrder } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog } from "@workspace/ui/components/dialog"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { StandardState } from "@workspace/ui/components/standard-state"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { StandardDialogContent } from "@/components/ui/golden-patterns"
import { formatIstDate } from "@/lib/date-time"

export type InHouseToolAction =
  | { action: "order"; toolCode: string }
  | { action: "own-piece"; orderId: string; workOrderId: string }
  | { action: "made"; orderId: string; rackId: string }
  | { action: "cancel"; orderId: string; reason: string }

function orderStatus({ inUnit, madeIn, onMachine }: InHouseToolOrder) {
  if (inUnit) return { value: "Already in this unit", tone: "warning" as const, note: "A piece came in another way. Cancel this order." }
  if (madeIn && onMachine) return { value: "Tool in use on the machine", tone: "information" as const, note: "Mark and confirm it when it comes back." }
  if (madeIn) return { value: "Tool is back: mark it and confirm", tone: "warning" as const, note: "Press Tool made to get the Unit ID to mark." }
  if (onMachine) return { value: "Being made on the machine", tone: "information" as const, note: "" }
  return { value: "To be made in-house", tone: "information" as const, note: "The plan does not stop for this tool." }
}

export function ToolCells({ tool, category, subcategory, size }: { tool: string; category: string; subcategory: string; size: string }) {
  return <>
    <TableCell className="align-top font-medium">{tool}</TableCell>
    <TableCell className="whitespace-normal align-top">{category || "—"}</TableCell>
    <TableCell className="whitespace-normal align-top">{subcategory || "—"}</TableCell>
    <TableCell className="whitespace-normal align-top">{size || "—"}</TableCell>
  </>
}

/** Tools the unit makes itself: listed until the planner confirms the tool is made. */
export function InHouseTools({ orders, racks, disabled, onAction }: {
  orders: InHouseToolOrder[]
  racks: Array<{ id: string; name: string }>
  disabled: boolean
  onAction: (action: InHouseToolAction) => Promise<void>
}) {
  const [closing, setClosing] = useState<{ order: InHouseToolOrder; as: "made" | "cancel" } | null>(null)
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [changing, setChanging] = useState("")
  const [changeError, setChangeError] = useState("")
  const made = closing?.as === "made"

  async function change(key: string, action: InHouseToolAction) {
    if (changing) return
    setChanging(key)
    setChangeError("")
    try {
      await onAction(action)
    } catch (failure) {
      setChangeError(failure instanceof Error ? failure.message : "Could not save. Try again.")
    } finally { setChanging("") }
  }

  function open(order: InHouseToolOrder, as: "made" | "cancel") {
    setClosing({ order, as })
    setValue("")
    setError("")
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!closing || saving) return
    setSaving(true)
    setError("")
    try {
      await onAction(made ? { action: "made", orderId: closing.order.id, rackId: value }
        : { action: "cancel", orderId: closing.order.id, reason: value.trim() })
      setClosing(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save. Try again.")
    } finally { setSaving(false) }
  }

  return <>
    <h3 className="text-sm font-semibold">Being made in-house</h3>
    {changeError ? <StandardState variant="error" title="Could not save" description={changeError} /> : null}
    <OperationalTable filterStorageKey="planning-control-in-house-tools-2" containerClassName="max-h-[50vh] rounded-lg border">
      <TableHeader><TableRow>
        <TableHead>Asset Code</TableHead><TableHead>Category</TableHead><TableHead>Sub Category</TableHead><TableHead>Make/Model</TableHead><TableHead>Ordered</TableHead>
        <TableHead>Made in</TableHead><TableHead>Needed for</TableHead><TableHead>Status</TableHead><TableHead>Action</TableHead>
      </TableRow></TableHeader>
      <TableBody>{orders.map(order => {
        const { value: label, tone, note } = orderStatus(order)
        return <TableRow key={order.id} data-row-id={`in-house:${order.id}`}>
          <ToolCells tool={order.tool} category={order.category} subcategory={order.subcategory} size={order.size} />
          <TableCell className="whitespace-normal align-top">
            <div>{formatIstDate(order.orderedAt)}</div>
            {order.orderedBy ? <div className="text-xs text-muted-foreground">by {order.orderedBy}</div> : null}
            {order.forJobCard ? <div>Another piece, only for Job Card {order.forJobCard}</div> : null}
          </TableCell>
          <TableCell className="whitespace-normal align-top">
            {order.madeIn ? <>
              <div className="font-medium">Job Card {order.madeIn.jobCard}</div>
              <div>{order.madeIn.partCode} · Setup {order.madeIn.setup}</div>
              <div className="text-xs text-muted-foreground">Machine {order.madeIn.machine}</div>
            </> : "Not made yet"}
          </TableCell>
          <TableCell className="whitespace-normal align-top">
            {order.jobs.length ? order.jobs.map((job, index) => {
              const key = `${order.id}:${job.jobCard}:${job.setup}`
              const canChange = job.canHaveOwn || (order.canShare && index === 0)
              return <div key={key} className="mb-2 last:mb-0">
                <div>{job.jobCard} · {job.partCode} · Setup {job.setup}</div>
                {canChange ? <NativeSelect className="mt-1" aria-label={`Tool ${order.tool} for Job Card ${job.jobCard}`}
                  value={changing === key ? (order.forJobCard ? "share" : "own") : order.forJobCard ? "own" : "share"}
                  disabled={disabled || Boolean(changing)}
                  onChange={() => void change(key, order.forJobCard
                    ? { action: "cancel", orderId: order.id, reason: "Uses the same tool" }
                    : { action: "own-piece", orderId: order.id, workOrderId: job.workOrderId })}>
                  <NativeSelectOption value="share">Use the same tool</NativeSelectOption>
                  <NativeSelectOption value="own">Make another piece</NativeSelectOption>
                </NativeSelect> : null}
              </div>
            }) : "No open Job Card needs it now"}
          </TableCell>
          <TableCell className="whitespace-normal align-top">
            <StatusBadge tone={tone} value={label} />
            {note ? <div className="mt-1 text-xs text-muted-foreground">{note}</div> : null}
          </TableCell>
          <TableCell className="align-top"><div className="flex flex-wrap gap-2">
            {order.inUnit ? null : <Button type="button" size="sm" disabled={disabled} onClick={() => open(order, "made")}>Tool made</Button>}
            <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => open(order, "cancel")}>Cancel order</Button>
          </div></TableCell>
        </TableRow>
      })}</TableBody>
    </OperationalTable>
    <Dialog open={closing !== null} onOpenChange={next => { if (!next && !saving) setClosing(null) }}>
      <StandardDialogContent title={made ? `Tool ${closing?.order.tool} is made` : `Cancel the order for tool ${closing?.order.tool ?? ""}`}
        description={made ? "One piece is added to this unit's stock with its own Unit ID. Mark that number on the tool."
          : closing?.order.forJobCard ? `This extra piece will not be made. Job Card ${closing.order.forJobCard} uses the unit's other piece, or waits for it.`
            : "The tool goes back to Tools Missing and the plan stops for it again until a piece is here."}>
        <form onSubmit={save} className="grid gap-4">
          <FieldGroup><Field>
            <FieldLabel htmlFor="in-house-tool-value">{made ? "Rack (can be set later in Store)" : "Reason"}</FieldLabel>
            {made ? <NativeSelect id="in-house-tool-value" value={value} disabled={saving} onChange={event => setValue(event.target.value)}>
              <NativeSelectOption value="">Not kept in a rack yet</NativeSelectOption>
              {racks.map(({ id, name }) => <NativeSelectOption key={id} value={id}>{name}</NativeSelectOption>)}
            </NativeSelect>
              : <Input id="in-house-tool-value" value={value} required disabled={saving} onChange={event => setValue(event.target.value)} />}
          </Field></FieldGroup>
          {error ? <StandardState variant="error" title="Could not save" description={error} /> : null}
          <Button type="submit" className="w-fit" disabled={saving || (!made && !value.trim())}>
            {saving ? "Saving…" : made ? "Confirm tool made" : "Cancel order"}
          </Button>
        </form>
      </StandardDialogContent>
    </Dialog>
  </>
}
