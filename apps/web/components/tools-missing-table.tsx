"use client"

import { useState, type FormEvent, type ReactNode } from "react"

import type { InHouseToolOrder, ToolingShortageRow } from "@workspace/db"
import type { ProductionFloorCode } from "@workspace/db/production-floors"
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
import { PlanningRecordCells, PlanningRecordHeaders } from "./planning-record-columns"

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

function toolingShortage(row: ToolingShortageRow) {
  if (row.state === "to_make") return { label: "To be made", tone: "danger" as const,
    next: "Enter a tool number in Tooling Master. Then order it from the Store, or make it in-house from here." }
  if (row.state === "elsewhere") return { label: "Not in this unit", tone: "warning" as const,
    next: `Store: transfer 1 piece from ${row.places.join(", ")}.` }
  if (row.state === "ordered") return { label: "Ordered, not received", tone: "information" as const,
    next: `Follow up ${row.orders.join(", ")}.` }
  return { label: "No stock, not ordered", tone: "danger" as const,
    next: row.unusable ? "Store: follow up the repair, or order a new one."
      : "Store: order it. If this unit makes it, press Make in-house." }
}

/** The one line of each tool that carries the Make in-house button; one order covers every Job Card. */
function firstLinePerTool(rows: ToolingShortageRow[]) {
  const first = new Map<string, ToolingShortageRow>()
  for (const row of rows) if (row.tool && !first.has(row.tool)) first.set(row.tool, row)
  return first
}

type ToolLine = {
  key: string
  order: InHouseToolOrder
  jobCard: string
  partCode: string
  setup: number | null
  job: InHouseToolOrder["jobs"][number] | null
  /** The one line of each order with Tool made and Cancel order: the job that made it, else the first. */
  main: boolean
}

/** One line per Job Card using a tool made in-house. The job that made it stays listed until the tool is confirmed. */
export function toolsMissingLines(orders: InHouseToolOrder[]) {
  return orders.flatMap((order): ToolLine[] => {
    const { madeIn } = order
    const lines = order.jobs.map((job): ToolLine => ({ key: `in-house:${order.id}:${job.jobCard}:${job.setup}`, order, job,
      jobCard: job.jobCard, partCode: job.partCode, setup: job.setup, main: false }))
    let main = lines.find(({ jobCard, setup }) => madeIn && jobCard === madeIn.jobCard && setup === madeIn.setup)
    if (!main && (madeIn || !lines.length)) {
      main = { key: `in-house:${order.id}`, order, job: null, jobCard: madeIn?.jobCard ?? "", partCode: madeIn?.partCode ?? "", setup: madeIn?.setup ?? null, main: true }
      lines.unshift(main)
    }
    const actionLine = main ?? lines[0]!
    actionLine.main = true
    return lines
  })
}

function ToolCells({ tool, category, subcategory, size }: { tool: string; category: string; subcategory: string; size: string }) {
  return <>
    <TableCell className="align-top font-medium">{tool}</TableCell>
    <TableCell className="whitespace-normal align-top">{category || "—"}</TableCell>
    <TableCell className="whitespace-normal align-top">{subcategory || "—"}</TableCell>
    <TableCell className="whitespace-normal align-top">{size || "—"}</TableCell>
  </>
}

function StatusCell({ label, tone, children, details }: {
  label: string; tone: "danger" | "warning" | "information"; children?: ReactNode; details: ReactNode
}) {
  return <TableCell className="min-w-52 whitespace-normal align-top">
    <div className="grid justify-items-start gap-1"><StatusBadge tone={tone} value={label} />{children}</div>
    <details className="mt-1 text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer">Details</summary>
      <div className="mt-1 grid gap-1">{details}</div>
    </details>
  </TableCell>
}

/** Every open Job Card whose tool is not in the unit's stock: missing, or being made by the unit itself. */
export function ToolsMissingTable({ floor, missing, orders, racks, disabled, onAction }: {
  floor: ProductionFloorCode
  missing: ToolingShortageRow[]
  orders: InHouseToolOrder[]
  racks: Array<{ id: string; name: string }>
  disabled: boolean
  onAction: (action: InHouseToolAction) => Promise<void>
}) {
  const toolLines = firstLinePerTool(missing)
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
    <p className="text-sm text-muted-foreground">
      Open Job Cards whose tool is not in this unit&apos;s stock. A tool being made in-house does not stop the plan; press Tool made when it comes back. For every other line the setup cannot start until the tool is here.
    </p>
    {changeError ? <StandardState variant="error" title="Could not save" description={changeError} /> : null}
    <OperationalTable filterStorageKey={`planning-control-flags-${floor}-tooling-2`} containerClassName="max-h-[70vh] rounded-lg border">
      <TableHeader><TableRow>
        <PlanningRecordHeaders />
        <TableHead>Asset Code</TableHead><TableHead>Category</TableHead><TableHead>Sub Category</TableHead><TableHead>Make/Model</TableHead>
        <TableHead>Status</TableHead><TableHead>What to do</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        {toolsMissingLines(orders).map(({ key, order, job, jobCard, partCode, setup, main }, _index, lines) => {
          const { value: label, tone, note } = orderStatus(order)
          const { madeIn } = order
          const canChange = job && (job.canHaveOwn || (order.canShare && main))
          const mainJobCard = lines.find(line => line.main && line.order === order)?.jobCard
          return <TableRow key={key} data-row-id={key}>
            <PlanningRecordCells floor={floor} machine={main ? madeIn?.machine : undefined} part={partCode} setup={setup} job={jobCard} />
            <ToolCells tool={order.tool} category={order.category} subcategory={order.subcategory} size={order.size} />
            <StatusCell label={main || !madeIn ? label : "Made in-house, not marked yet"} tone={main ? tone : "information"}
              details={<div>Ordered in-house {formatIstDate(order.orderedAt)}{order.orderedBy ? ` by ${order.orderedBy}` : ""}</div>}>
              {order.forJobCard ? <div>Another piece, only for this Job Card</div> : null}
              {madeIn ? <div>Made in {main ? "this Job Card" : `Job Card ${madeIn.jobCard}, Setup ${madeIn.setup}`}</div> : null}
            </StatusCell>
            <TableCell className="w-full min-w-64 whitespace-normal align-top"><div className="grid justify-items-start gap-2">
              <div>{main ? note : `Same tool as Job Card ${mainJobCard}. Confirm it there once.`}</div>
              {canChange ? <NativeSelect aria-label={`Tool ${order.tool} for Job Card ${jobCard}`}
                value={(changing === key) === Boolean(order.forJobCard) ? "share" : "own"}
                disabled={disabled || Boolean(changing)}
                onChange={() => void change(key, order.forJobCard
                  ? { action: "cancel", orderId: order.id, reason: "Uses the same tool" }
                  : { action: "own-piece", orderId: order.id, workOrderId: job.workOrderId })}>
                <NativeSelectOption value="share">Use the same tool</NativeSelectOption>
                <NativeSelectOption value="own">Make another piece</NativeSelectOption>
              </NativeSelect> : null}
              {main ? <div className="flex flex-wrap gap-2">
                {order.inUnit ? null : <Button type="button" size="sm" disabled={disabled} onClick={() => open(order, "made")}>Tool made</Button>}
                <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => open(order, "cancel")}>Cancel order</Button>
              </div> : null}
            </div></TableCell>
          </TableRow>
        })}
        {missing.map(row => {
          const { label, tone, next } = toolingShortage(row)
          const orderFrom = row.state === "not_ordered" && row.tool ? toolLines.get(row.tool) : undefined
          const key = `tooling:${row.jobCard}:${row.setup}:${row.tool ?? "to-make"}`
          return <TableRow key={key} data-row-id={key}>
            <PlanningRecordCells floor={floor} part={row.partCode} setup={row.setup} job={row.jobCard} />
            <ToolCells tool={row.tool ?? "No tool number yet"} category={row.category} subcategory={row.subcategory} size={row.size} />
            <StatusCell label={label} tone={tone}
              details={<div>Option {row.optionNumber}{row.setupName ? ` · ${row.setupName}` : ""} · {row.rmReceived ? "RM received" : "RM not received yet"}</div>}>
              {row.unusable ? <div>{row.unusable} {row.unusable === 1 ? "piece" : "pieces"} broken, or away for repair, renewal or sample check</div> : null}
            </StatusCell>
            <TableCell className="w-full min-w-64 whitespace-normal align-top"><div className="grid justify-items-start gap-2">
              <div>{orderFrom && orderFrom !== row
                ? `Same tool as Job Card ${orderFrom.jobCard}, Setup ${orderFrom.setup}. Order it there once; it covers this Job Card too.` : next}</div>
              {row.tool && orderFrom === row ? <Button type="button" size="sm" variant="outline" disabled={disabled || Boolean(changing)}
                onClick={() => void change(key, { action: "order", toolCode: orderFrom.tool! })}>{changing === key ? "Saving…" : "Make in-house"}</Button> : null}
            </div></TableCell>
          </TableRow>
        })}
      </TableBody>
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
