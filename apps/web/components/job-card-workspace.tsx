"use client"

import { MetricSummary, RecordDetails } from "@/components/ui/golden-patterns"

import type { ProductionFloorCode } from "@workspace/db/production-floors"
import { formatPlanningFinish } from "@workspace/db/planning-rules"
import { Badge, StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { StandardState } from "@workspace/ui/components/standard-state"
import { SectionCard, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ArrowLeft, ChevronDown, Factory, History, RefreshCw, Route, Save, Settings2, Truck } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"

import { jobCardCurrentStage } from "@/lib/job-card-current-stage"
import { dashboardTabHref } from "@/lib/unified-navigation"
import { formatIstDate, formatIstDateTime } from "@/lib/date-time"
import { formatMasterDecimal, formatPiecesPerKg } from "./job-card-master-display"
import { JobCardQualityRecords, SetupProduction } from "./job-card-workspace-sections"
import { DispatchCommitmentForm } from "./dispatch-commitment-form"

type Row = Record<string, unknown>
type Workspace = {
  rootJobCardNumber?: string
  selectedRevisionReference?: string
  revisions?: Row[]
  revisionHistory?: Row[]
  analytics?: Row
  dashboardSummary?: Row | null
  events?: Row[]
  jobCard?: Row
  planRows?: Row[]
  plannerMovements?: Row[]
  qualityRecords?: Row[]
  productionFloorCode?: string
  rawMaterialReceipts?: Row[]
  materialMovementWaits?: Row[]
  routes?: Row[]
  sessions?: Row[]
  setups?: Row[]
  setupTimings?: Row[]
}
type TabKey = "rm" | "overview" | "masters" | "setup" | "setup-production" | "production" | "rejection" | "downtime" | "delivery" | "log"

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "masters", label: "Masters" },
  { key: "rm", label: "RM" },
  { key: "setup", label: "Setup" },
  { key: "setup-production", label: "Setup Production" },
  { key: "production", label: "Production" },
  { key: "rejection", label: "Inprocess Quality Control" },
  { key: "downtime", label: "Downtime" },
  { key: "delivery", label: "Delivery" },
  { key: "log", label: "Complete Log" },
]
const emptyRows: Row[] = []

const text = (value: unknown) => String(value ?? "").trim()
const number = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {}
const list = (value: unknown): Row[] => Array.isArray(value)
  ? value.filter((item): item is Row => Boolean(item) && typeof item === "object" && !Array.isArray(item))
  : []
const value = (row: Row | undefined, ...keys: string[]) => keys.map((key) => text(row?.[key])).find(Boolean) ?? ""
const display = (input: unknown) => text(input) || "-"
const title = (input: unknown) => display(input).replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
const quantity = (input: unknown, maximumFractionDigits = 0) => new Intl.NumberFormat("en-IN", { maximumFractionDigits }).format(number(input))
const piecesEstimate = (input: unknown) => input === null || input === undefined
  ? "Master value required"
  : `${quantity(input)} pcs`
const date = (input: unknown, includeTime = false) => {
  return includeTime ? formatIstDateTime(text(input)) : formatIstDate(text(input))
}

async function loadWorkspace(jobCardNumber: string, floor: ProductionFloorCode, revisionReference: string) {
  const params = new URLSearchParams({ floor, ...(revisionReference ? { revision: revisionReference } : {}) })
  const response = await fetch(`/api/job-cards/${encodeURIComponent(jobCardNumber)}?${params}`, {
    cache: "no-store",
    credentials: "same-origin",
  })
  const body = await response.json().catch(() => ({})) as Workspace & { error?: string; message?: string }
  if (!response.ok) throw new Error(body.error || body.message || "Job Card could not be loaded.")
  return body
}

function Field({ label, value: fieldValue }: { label: string; value: unknown }) {
  return <div className="grid gap-1 rounded-md border px-3 py-2">
    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
    <dd className="break-words text-sm font-medium">{display(fieldValue)}</dd>
  </div>
}

function PatternBars({ emptyText, rows, valueKey = "minutes" }: { emptyText: string; rows: Row[]; valueKey?: "minutes" | "quantity" }) {
  const maximum = Math.max(...rows.map((row) => number(row[valueKey])), 1)
  if (!rows.length) return <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">{emptyText}</p>
  return <div className="grid gap-3">{rows.map((row, index) => {
    const label = display(row.name || row.reasonName || row.setupNumber)
    const amount = number(row[valueKey])
    return <div className="grid gap-1" key={`${label}-${index}`}>
      <div className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 break-words font-medium">{label}</span><span className="shrink-0 tabular-nums">{quantity(amount)} {valueKey === "minutes" ? "min" : "pcs"}</span></div>
 <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${valueKey === "minutes" ? "bg-[var(--color-warning-bg)]" : "bg-[var(--color-danger-bg)]"}`} style={{ width: `${Math.max((amount / maximum) * 100, 2)}%` }} /></div>
    </div>
  })}</div>
}

function EventTable({ emptyText, rows, rejectionColumns = false, showRevision = false }: { emptyText: string; rows: Row[]; rejectionColumns?: boolean; showRevision?: boolean }) {
 return <div className="rounded-md border min-w-0"><OperationalTable containerClassName="max-h-[32rem]" excelFilters><TableHeader className="sticky top-0 z-10 bg-background"><TableRow>{showRevision ? <TableHead>Revision / Activity</TableHead> : null}<TableHead>Time</TableHead><TableHead>Event</TableHead><TableHead>Setup / Machine</TableHead><TableHead>Entered By</TableHead>{rejectionColumns ? <><TableHead>Rejection Type</TableHead><TableHead>Rejection Reason</TableHead><TableHead>Defect</TableHead></> : <TableHead>Detail</TableHead>}<TableHead className="text-right">Value</TableHead><TableHead>Timestamp</TableHead></TableRow></TableHeader><TableBody>{rows.length ? rows.map((row, index) => <TableRow key={`${text(row.eventTime)}-${text(row.eventType)}-${index}`}>{showRevision ? <TableCell>{display(row.revisionLabel)}</TableCell> : null}<TableCell className="whitespace-nowrap">{date(row.eventTime, true)}</TableCell><TableCell><Badge variant={text(row.eventType) === "rejection" ? "destructive" : "outline"}>{title(row.eventType)}</Badge></TableCell><TableCell>{display(row.setupNumber)} / {display(row.machineNumber)}</TableCell><TableCell>{display(row.enteredByName)}<span className="block text-xs text-muted-foreground">{title(row.enteredRole)}</span></TableCell>{rejectionColumns ? <><TableCell>{display(row.rejectionTypeName)}</TableCell><TableCell>{display(row.rejectionReasonName)}</TableCell><TableCell>{display(row.defectName)}</TableCell></> : <TableCell>{display(row.reasonName || row.detail)}</TableCell>}<TableCell className="text-right tabular-nums">{row.quantity ? `${quantity(row.quantity)} pcs` : row.durationMinutes ? `${quantity(row.durationMinutes)} min` : "-"}</TableCell><TableCell className="whitespace-nowrap text-muted-foreground">{date(row.recordedAt ?? row.eventTime, true)}</TableCell></TableRow>) : <TableRow><TableCell colSpan={(rejectionColumns ? 9 : 7) + (showRevision ? 1 : 0)} className="py-10 text-center text-muted-foreground">{emptyText}</TableCell></TableRow>}</TableBody></OperationalTable></div>
}

function SetupMaster({ setup }: { setup: Row }) {
  const tools = list(setup.tooling)
  const parameters = list(setup.qualityParameters)
  return <details className="group rounded-lg border">
    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3"><span className="font-semibold">Setup {display(setup.setupNumber)} · {display(setup.operationName || setup.operationCode)}</span><span className="text-xs text-muted-foreground">{display(setup.machineType)} · {quantity(setup.cycleTimeSeconds, 2)} sec</span></summary>
    <div className="grid gap-4 border-t p-4">
      <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5"><Field label="Operation Code" value={setup.operationCode} /><Field label="Machine Type" value={setup.machineType} /><Field label="Cycle Time" value={`${quantity(setup.cycleTimeSeconds, 2)} sec`} /><Field label="Pieces / Cycle" value={quantity(setup.piecesPerCycle)} /><Field label="Setup Target" value={Number(setup.setupTimeMinutes) > 0 ? `${quantity(setup.setupTimeMinutes)} min` : "-"} /></dl>
      <div className="grid gap-4 xl:grid-cols-2">
 <div><h4 className="mb-2 text-sm font-semibold">Tooling</h4><div className="rounded-md border min-w-0"><OperationalTable><TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead></TableRow></TableHeader><TableBody>{tools.length ? tools.map((tool, index) => <TableRow key={`${value(tool, "toolCode")}-${index}`}><TableCell>{display(tool.toolCode)}</TableCell><TableCell>{display(tool.description)}</TableCell><TableCell className="text-right">{quantity(tool.quantity)}</TableCell></TableRow>) : <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">No tooling master selected.</TableCell></TableRow>}</TableBody></OperationalTable></div></div>
 <details className="group/quality self-start"><Button asChild variant="outline" size="lg" className="mb-3"><summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">Quality Parameters ({parameters.length})<ChevronDown className="transition-transform group-open/quality:rotate-180" /></summary></Button><div className="rounded-md border min-w-0"><OperationalTable><TableHeader><TableRow><TableHead>Parameter</TableHead><TableHead>Limits</TableHead><TableHead>Unit</TableHead></TableRow></TableHeader><TableBody>{parameters.length ? parameters.map((parameter, index) => <TableRow key={`${value(parameter, "parameterCode")}-${index}`}><TableCell><span className="font-medium">{display(parameter.name)}</span><span className="block text-xs text-muted-foreground">{display(parameter.parameterCode)}</span></TableCell><TableCell>{display(parameter.lowerLimit)} – {display(parameter.upperLimit)}</TableCell><TableCell>{display(parameter.unit)}</TableCell></TableRow>) : <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">No quality parameters selected.</TableCell></TableRow>}</TableBody></OperationalTable></div></details>
      </div>
    </div>
  </details>
}

export function JobCardWorkspace({ floor, jobCardNumber }: { floor: ProductionFloorCode; jobCardNumber: string }) {
  const [revisionReference, setRevisionReference] = useState("")
  const [activeTab, setActiveTab] = useState<TabKey>("overview")
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [productDays, setProductDays] = useState("")
  const [overrideDays, setOverrideDays] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState("")
  const loadingReferenceRef = useRef<string | null>(null)
  const requestIdRef = useRef(0)

  const load = useCallback(async (silent = false) => {
    const reference = `${floor}|${jobCardNumber}|${revisionReference}`
    if (loadingReferenceRef.current === reference) return
    loadingReferenceRef.current = reference
    const requestId = ++requestIdRef.current
    if (!silent) setLoading(true)
    setError("")
    try {
      const next = await loadWorkspace(jobCardNumber, floor, revisionReference)
      if (requestId !== requestIdRef.current) return
      setWorkspace(next)
      if (!silent) {
        const target = record(record(next.analytics).deliveryTarget)
        setProductDays(text(target.productDefaultWorkingDays))
        setOverrideDays(text(target.jobCardOverrideWorkingDays))
      }
    } catch (reason) {
      if (requestId === requestIdRef.current) setError(reason instanceof Error ? reason.message : "Job Card could not be loaded.")
    } finally {
      if (requestId === requestIdRef.current) {
        loadingReferenceRef.current = null
        if (!silent) setLoading(false)
      }
    }
  }, [floor, jobCardNumber, revisionReference])

  useEffect(() => { queueMicrotask(() => void load()) }, [load])
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void load(true) }
    const timer = window.setInterval(refresh, 10_000)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [load])

  const analytics = workspace?.analytics ?? {}
  const jobCard = workspace?.jobCard ?? {}
  const rework = record(jobCard.workOrderSource)
  const isRework = rework.isRework === true
  const isRevision = rework.isRevision === true
  const sessions = workspace?.sessions ?? emptyRows
  const allRevisions = revisionReference === "all"
  const events = (allRevisions ? workspace?.revisionHistory : workspace?.events) ?? emptyRows
  const revisions = workspace?.revisions ?? emptyRows
  const routes = workspace?.routes ?? emptyRows
  const setups = workspace?.setups ?? emptyRows
  const setupTimings = workspace?.setupTimings ?? list(analytics.setupTimings)
  const planRows = workspace?.planRows ?? emptyRows
  const plannerMovements = workspace?.plannerMovements ?? emptyRows
  const receipts = workspace?.rawMaterialReceipts ?? emptyRows
  const materialMovements = workspace?.materialMovementWaits ?? emptyRows
  const delivery = record(analytics.delivery)
  const deliveryTarget = record(analytics.deliveryTarget)
  const material = record(analytics.material)
  const completion = analytics.completionPercent == null ? null : Math.min(Math.max(number(analytics.completionPercent), 0), 100)
  const finalSetupNumber = text(analytics.finalSetupNumber)
  const hasFinishedOutput = number(analytics.actualProducedPieces) > 0
  const finishedOutputNote = hasFinishedOutput
    ? `${quantity(analytics.actualGoodPieces)} finished pcs${finalSetupNumber ? ` from Setup ${finalSetupNumber}` : ""}`
    : `Waiting for output from final Setup ${finalSetupNumber || "-"}`
  const selectedRoute = routes.find((row) => row.selected === true)
  const downtimeEvents = events.filter((row) => text(row.eventType).startsWith("downtime"))
  const rejectionEvents = events.filter((row) => text(row.eventType) === "rejection")
  const currentStage = jobCard.status === "Rejected" ? "Rejected — Remake Required" : jobCardCurrentStage({ analytics, sessions, setupTimings, selectedRoute, receipts, planRows,
    materialReady: isRework ? true : isRevision ? Boolean(material.receiptSufficient || material.shortAccepted) : undefined })

  function selectRevision(reference: string) {
    if (reference === revisionReference || (!revisionReference && reference === workspace?.selectedRevisionReference)) return
    requestIdRef.current += 1
    setWorkspace(null)
    setSaveMessage("")
    setRevisionReference(reference)
    setActiveTab(reference === "all" ? "log" : "overview")
  }

  async function saveDeliveryTarget() {
    setSaving(true)
    setSaveMessage("")
    try {
      const response = await fetch("/api/job-card-delivery-target", {
        body: JSON.stringify({
          jcNo: workspace?.selectedRevisionReference ?? jobCardNumber,
          jobCardOverrideWorkingDays: overrideDays || null,
          productDefaultWorkingDays: productDays || null,
          productionFloorCode: floor,
        }),
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        method: "POST",
      })
      const body = await response.json().catch(() => ({})) as { error?: string; message?: string }
      if (!response.ok) throw new Error(body.error || "Delivery target could not be saved.")
      setSaveMessage(body.message || "Delivery target saved.")
      await load()
    } catch (reason) {
      setSaveMessage(reason instanceof Error ? reason.message : "Delivery target could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return <main className="grid gap-4 p-4 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3"><Button asChild size="icon" variant="outline"><Link href={dashboardTabHref("jobCardStatusTab", floor)} aria-label="Back to Job Cards"><ArrowLeft /></Link></Button><div><p className="text-sm text-muted-foreground">Job Card · {title(floor)}</p><h1 className="text-2xl font-semibold">{workspace?.rootJobCardNumber ?? jobCardNumber}</h1><p className="text-sm text-muted-foreground">{display(jobCard.partCode)} · {display(jobCard.description)}</p></div></div>
      <div className="flex items-center gap-2"><Badge variant={(completion ?? 0) >= 100 ? "default" : "secondary"}>{allRevisions ? "All Revisions · History" : currentStage}</Badge><Button disabled={loading} variant="outline" onClick={() => void load()}><RefreshCw className={loading ? "animate-spin" : ""} /> Refresh</Button></div>
    </div>

    {error ? <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">{error}</div> : null}
    {loading && !workspace ? <div className="rounded-md border p-10 text-center text-sm text-muted-foreground">Loading Job Card…</div> : null}
    {workspace ? <>
      <SectionCard><CardHeader><CardTitle>Job Card Revisions</CardTitle><CardDescription>Each selection has its own planning, RM, sessions, inspection reports and dispatch. Original production stays separate.</CardDescription></CardHeader><CardContent className="grid gap-3">
        <div className="grid max-w-md gap-2"><Label htmlFor="job-card-revision">Revision / Activity</Label><SearchableSelect id="job-card-revision" value={allRevisions ? "all" : workspace.selectedRevisionReference} disabled={loading} onChange={event => selectRevision(event.target.value)}>
          {revisions.map(row => <option key={text(row.jobCardNumber)} value={text(row.jobCardNumber)}>{text(row.revisionLabel)}</option>)}
          <option value="all">All Revisions — History</option>
        </SearchableSelect></div>
        <OperationalTable filterStorageKey={`job-card-revisions-${floor}-${workspace.rootJobCardNumber}`} containerClassName="max-h-72 rounded-lg border"><TableHeader><TableRow><TableHead>Revision / Activity</TableHead><TableHead>Quantity</TableHead><TableHead>Status</TableHead><TableHead>Reason</TableHead><TableHead>Received</TableHead><TableHead>First Session</TableHead><TableHead>Latest Session</TableHead><TableHead>Timestamp</TableHead></TableRow></TableHeader><TableBody>{revisions.map(row => <TableRow key={text(row.jobCardNumber)} data-row-id={text(row.jobCardNumber)}>
          <TableCell><Button variant="link" disabled={loading} onClick={() => selectRevision(text(row.jobCardNumber))}>{text(row.revisionLabel)}</Button></TableCell><TableCell>{quantity(row.quantity)}</TableCell><TableCell><StatusBadge value={text(row.status)} /></TableCell><TableCell>{text(row.reason)}</TableCell><TableCell>{date(row.receivedOn)}</TableCell><TableCell>{date(row.firstSessionAt, true)}</TableCell><TableCell>{date(row.latestSessionAt, true)}</TableCell><TableCell className="whitespace-nowrap text-muted-foreground">{date(row.createdAt, true)}</TableCell>
        </TableRow>)}</TableBody></OperationalTable>
        <StatusBadge tone="information" value={allRevisions ? "All Revisions · History only" : text(revisions.find(row => row.jobCardNumber === workspace.selectedRevisionReference)?.revisionLabel)} />
      </CardContent></SectionCard>
      {!allRevisions ? <nav className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1" aria-label="Job Card sections">{tabs.map((tab) => <Button className="shrink-0" key={tab.key} size="sm" variant={activeTab === tab.key ? "default" : "ghost"} aria-pressed={activeTab === tab.key} onClick={() => setActiveTab(tab.key)}>{tab.label}</Button>)}</nav> : null}

      {activeTab === "overview" ? <section className="grid gap-4">
        {isRevision ? <SectionCard><CardHeader><CardTitle>Return Receipt</CardTitle></CardHeader><CardContent><RecordDetails items={[
          { label: "Original Job Card", value: <Link className="underline" href={`/dashboard/job-cards/${encodeURIComponent(text(rework.originalJobCardNumber))}?floor=${floor}`}>{text(rework.originalJobCardNumber)}</Link> },
          { label: "Returned Pieces", value: quantity(rework.quantity) },
          { label: "Receipt Date", value: date(rework.receivedOn) },
          { label: "Return Reference", value: display(rework.receiptReference) },
          { label: "Reason", value: display(rework.reason) },
        ]} /></CardContent></SectionCard> : null}
        {isRework && rework.reworkRejectedQuantity ? <SectionCard><CardHeader><CardTitle>Rework Rejected</CardTitle></CardHeader><CardContent><RecordDetails items={[
          { label: "Rejected Batch", value: `${quantity(rework.reworkRejectedQuantity)} pcs` },
          { label: "Trial Rejects Already Recorded", value: `${quantity(rework.trialRejectedQuantity)} pcs` },
          { label: "Additional Batch Rejection", value: `${quantity(rework.additionalBatchRejectedQuantity)} pcs` },
          { label: "Rejection Date", value: date(rework.reworkRejectedOn) },
          { label: "Reason", value: display(rework.reworkRejectionReason) },
          { label: "Replacement Revision", value: <Link className="underline" href={`/dashboard/job-cards/${encodeURIComponent(text(rework.replacementJobCardNumber))}?floor=${floor}`}>{text(rework.replacementJobCardNumber)}</Link> },
        ]} /></CardContent></SectionCard> : null}
        <MetricSummary
          scope="Current Job Card · Job Complete"
          items={[
            {
              label: "Job Complete",
              value:
                completion === null ? "Unavailable" : `${quantity(completion, 1)}%`,
              description: `${quantity(analytics.completedSetupCount)} / ${quantity(analytics.setupCount)} setups complete`,
              tone: "information",
            },
            { label: "Current Stage", value: currentStage, tone: "information" },
            {
              label: "Delivery Rating",
              value: display(delivery.rating),
              description: display(delivery.status),
              tone: "information",
            },
            {
              label: "Order Short",
              value: quantity(material.orderShortPieces),
              description: "finished pieces still required",
              tone: "information",
            },
          ]}
        />
 <SectionCard><CardHeader><CardTitle>Job Card Progress</CardTitle><CardDescription>Overall completion gives each route setup an equal share. Finished pieces are counted only after the final setup.</CardDescription></CardHeader><CardContent className="grid gap-4"><div><div className="mb-1 flex justify-between gap-3 text-sm"><span>Overall production progress</span><strong className="text-right tabular-nums">{completion === null ? "Progress unavailable" : `${quantity(completion, 1)}%`}</strong></div><div role="progressbar" aria-label="Overall Job Card completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completion ?? undefined} className="h-3 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-[var(--color-info)]" style={{ width: `${completion ?? 0}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">{finishedOutputNote}. Earlier setup output remains work in progress.</p></div><dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><Field label="Planned Start" value={date(analytics.plannedStartDate)} /><Field label="Actual Start" value={date(analytics.actualStartAt, true)} /><Field label="Estimated Job Finish" value={formatPlanningFinish(date(analytics.plannedEndDate), analytics.plannedEndWorkingHours)} /><Field label="Target Delivery" value={date(delivery.targetDate)} /></dl></CardContent></SectionCard>
 <SectionCard><CardHeader><CardTitle>Exceptions Needing Attention</CardTitle></CardHeader><CardContent className="grid gap-2 md:grid-cols-3"><Field label="Rejected Pieces" value={quantity(analytics.rejectedPieces)} /><Field label="Downtime" value={`${quantity(analytics.downtimeMinutes)} min`} /><Field label="Unexplained Material Loss" value={material.available === false ? "Set Product Master Blank Piece Weight" : `${quantity(material.unexplainedLossPieces)} pcs estimate`} /></CardContent></SectionCard>
      </section> : null}

 {activeTab === "masters" ? <SectionCard><CardHeader><CardTitle>Selected Master Data</CardTitle></CardHeader><CardContent className="grid gap-5">
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><Field label="Part Code" value={jobCard.partCode} /><Field label="Description" value={jobCard.description} /><Field label="Work Order" value={jobCard.workOrderNumber} /><Field label="Selected Route" value={selectedRoute ? `${display(selectedRoute.routeCode)} · ${display(selectedRoute.name)}` : "Planner selection required"} /><Field label="Ordered Quantity" value={quantity(jobCard.orderedQuantity)} /><Field label="Production Type" value={jobCard.productionType} /><Field label="Casting" value={formatMasterDecimal(jobCard.casting)} /><Field label="Material Grade" value={jobCard.materialGrade} /><Field label="Rod Type / Size" value={`${display(jobCard.rodType)} / ${display(jobCard.rodSize)}`} /><Field label="One-Piece Weight" value={formatMasterDecimal(jobCard.weight100Pieces)} /><Field label="Pieces / Kg" value={formatPiecesPerKg(jobCard.piecesPerKg)} /><Field label="Product Delivery Default" value={deliveryTarget.productDefaultWorkingDays ? `${quantity(deliveryTarget.productDefaultWorkingDays)} working days` : "Not set"} /></dl>
        <div><h3 className="mb-2 flex items-center gap-2 font-semibold"><Route className="size-4" /> Route Options</h3><div className="flex flex-wrap gap-2">{routes.length ? routes.map((routeRow) => <Badge key={text(routeRow.id)} variant={routeRow.selected ? "default" : "outline"}>{display(routeRow.routeCode)} · {display(routeRow.name)}{routeRow.selected ? " · Selected" : ""}</Badge>) : <span className="text-sm text-muted-foreground">No route master for this production unit.</span>}</div></div>
        <div className="grid gap-2"><h3 className="flex items-center gap-2 font-semibold"><Factory className="size-4" /> Setup Masters</h3>{setups.length ? setups.map((setup) => <SetupMaster key={text(setup.id)} setup={setup} />) : <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Select a route in Planner Actions to load its setup masters.</p>}</div>
 </CardContent></SectionCard> : null}

      {activeTab === "setup" ? <section className="grid gap-4">
        <MetricSummary
          scope="Current Job Card · Setups"
          items={[
            {
              label: "Setups",
              value: quantity(setupTimings.length),
              tone: "information",
            },
            {
              label: "Machinist Time",
              value: `${quantity(setupTimings.reduce((sum, row) => sum + number(row.machinistSetupMinutes), 0))} min`,
              description: "setting start to setting complete",
              tone: "information",
            },
            {
              label: "QC Wait",
              value: `${quantity(setupTimings.reduce((sum, row) => sum + number(row.qcWaitMinutes), 0))} min`,
              tone: "information",
            },
            {
              label: "Start Wait",
              value: `${quantity(setupTimings.reduce((sum, row) => sum + number(row.machineStartWaitMinutes), 0))} min`,
              tone: "information",
            },
          ]}
        />
 <SectionCard><CardHeader><CardTitle className="flex items-center gap-2"><Settings2 className="size-4" /> Setup-wise Time</CardTitle><CardDescription>Target comes from Cycle Master. Missing timestamps remain blank and are not counted as zero.</CardDescription></CardHeader><CardContent><div className="rounded-md border min-w-0"><OperationalTable><TableHeader><TableRow><TableHead>Setup</TableHead><TableHead>Operation</TableHead><TableHead className="text-right">Target</TableHead><TableHead className="text-right">Machinist</TableHead><TableHead className="text-right">Variance</TableHead><TableHead className="text-right">QC Wait</TableHead><TableHead className="text-right">Start Wait</TableHead></TableRow></TableHeader><TableBody>{setupTimings.length ? setupTimings.map((row) => <TableRow key={text(row.setupId)}><TableCell className="font-medium">{display(row.setupNumber)}</TableCell><TableCell>{display(row.operationName || row.operationCode)}</TableCell><TableCell className="text-right">{row.targetSetupMinutes == null ? "-" : `${quantity(row.targetSetupMinutes)} min`}</TableCell><TableCell className="text-right">{row.machinistSetupMinutes == null ? "-" : `${quantity(row.machinistSetupMinutes)} min`}</TableCell><TableCell className={`text-right ${number(row.setupVarianceMinutes) > 0 ? "text-destructive" : ""}`}>{row.setupVarianceMinutes == null ? "-" : `${number(row.setupVarianceMinutes) > 0 ? "+" : ""}${quantity(row.setupVarianceMinutes)} min`}</TableCell><TableCell className="text-right">{row.qcWaitMinutes == null ? "-" : `${quantity(row.qcWaitMinutes)} min`}</TableCell><TableCell className="text-right">{row.machineStartWaitMinutes == null ? "-" : `${quantity(row.machineStartWaitMinutes)} min`}</TableCell></TableRow>) : <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">No setup timing recorded yet.</TableCell></TableRow>}</TableBody></OperationalTable></div></CardContent></SectionCard>
      </section> : null}

      {activeTab === "setup-production" ? <SetupProduction rows={list(analytics.setupPerformance)} setups={setups} orderedQuantity={analytics.orderedQuantity} /> : null}

      {activeTab === "production" ? <section className="grid gap-4">
        <MetricSummary
          scope="Current Job Card · Finished Good"
          items={[
            {
              label: "Finished Good",
              value: hasFinishedOutput ? quantity(analytics.actualGoodPieces) : "-",
              description: hasFinishedOutput
                ? `${quantity(analytics.finishedCompletionPercent, 1)}% finished pieces`
                : `Waiting for Setup ${finalSetupNumber || "-"}`,
              tone: "information",
            },
            {
              label: "Final Setup Total",
              value: hasFinishedOutput ? quantity(analytics.actualProducedPieces) : "-",
              description: "Good + rejected pieces from final setup",
              tone: "information",
            },
            {
              label: "Runtime",
              value: `${quantity(analytics.runtimeMinutes)} min`,
              tone: "information",
            },
            {
              label: "Sessions",
              value: quantity(analytics.sessionCount),
              tone: "information",
            },
          ]}
        />
 {!isRework ? <SectionCard><CardHeader><CardTitle>Material Yield & Shortfall</CardTitle><CardDescription>Required RM is entered in the Work Order. Material yield uses received and remaining kilograms with Blank Piece Weight.</CardDescription></CardHeader><CardContent className="grid gap-3">{material.available === false ? <div className="rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-sm">Set Blank Piece Weight in Product Master to calculate material capacity and process loss.</div> : null}<div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4"><Field label="Expected From Received RM" value={piecesEstimate(material.expectedPiecesFromMaterial)} /><Field label="Rejected" value={`${quantity(material.rejectedPieces)} pcs`} /><Field label="Unexplained Process Loss" value={piecesEstimate(material.unexplainedLossPieces)} /><Field label="Order Short" value={`${quantity(material.orderShortPieces)} pcs`} /><Field label="RM Capacity Short" value={piecesEstimate(material.materialCapacityShortPieces)} /><Field label="Received RM" value={`${quantity(material.receivedKg, 3)} kg`} /><Field label="Required RM" value={material.requiredKg == null ? "Not entered in Work Order" : `${quantity(material.requiredKg, 3)} kg`} /></div></CardContent></SectionCard> : null}
 <SectionCard><CardHeader><CardTitle>Production Sessions</CardTitle><CardDescription>Setup-level machine and operator entries. Output before the final setup is WIP.</CardDescription></CardHeader><CardContent><div className="rounded-md border min-w-0"><OperationalTable excelFilters><TableHeader><TableRow><TableHead>Session</TableHead><TableHead>Machine</TableHead><TableHead>Setup</TableHead><TableHead>Operator</TableHead><TableHead>Started</TableHead><TableHead>Ended</TableHead><TableHead className="text-right">Setup Output</TableHead><TableHead className="text-right">Setup Rejected</TableHead><TableHead className="text-right">Setup Good</TableHead><TableHead>Timestamp</TableHead></TableRow></TableHeader><TableBody>{sessions.length ? sessions.map((row) => <TableRow key={text(row.id)}><TableCell><Link className="font-medium text-primary underline underline-offset-4" href={`/dashboard/production-sessions?${new URLSearchParams({ floor, session: text(row.id) })}`}>{display(row.session_reference)}</Link><Badge className="ml-2" variant={text(row.status) === "open" ? "default" : "outline"}>{title(row.status)}</Badge></TableCell><TableCell>{display(row.machine_number)}</TableCell><TableCell>{display(row.setup_number)}</TableCell><TableCell>{display(row.operator_code)}</TableCell><TableCell>{date(row.started_at, true)}</TableCell><TableCell>{date(row.ended_at, true)}</TableCell><TableCell className="text-right">{quantity(row.total_pieces)}</TableCell><TableCell className="text-right">{quantity(row.quantity_rejected)}</TableCell><TableCell className="text-right">{quantity(row.quantity_good)}</TableCell><TableCell className="whitespace-nowrap text-xs text-muted-foreground"><div>Start {date(row.created_at, true)}</div>{row.closeRecordedAt ? <div>Close {date(row.closeRecordedAt, true)}</div> : null}</TableCell></TableRow>) : <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">No production sessions recorded.</TableCell></TableRow>}</TableBody></OperationalTable></div></CardContent></SectionCard>
 <SectionCard><CardHeader><CardTitle>Planner Movement History</CardTitle></CardHeader><CardContent><div className="rounded-md border min-w-0"><OperationalTable excelFilters><TableHeader><TableRow><TableHead>Decision Time</TableHead><TableHead>Action</TableHead><TableHead>Setup</TableHead><TableHead>Machine Movement</TableHead><TableHead>Reason</TableHead><TableHead>Session Settlement</TableHead><TableHead className="text-right">Good Output</TableHead><TableHead>Planner</TableHead></TableRow></TableHeader><TableBody>{plannerMovements.length ? plannerMovements.map((row, index) => {
          const references = Array.isArray(row.sessionReferences) ? row.sessionReferences.map(String).filter(Boolean) : []
          const fromMachine = text(row.fromMachineNumber)
          const toMachine = text(row.toMachineNumber)
          const movement = fromMachine && toMachine ? `${fromMachine} → ${toMachine}` : fromMachine || toMachine || "Planning queue"
 return <TableRow key={`${text(row.decisionId)}-${text(row.actionType)}-${index}`}><TableCell className="whitespace-nowrap">{date(row.eventTime, true)}</TableCell><TableCell><Badge variant="outline">{display(row.actionLabel)}</Badge></TableCell><TableCell>{display(row.setupNumber)}</TableCell><TableCell className="font-medium">{movement}</TableCell><TableCell className="min-w-48">{display(row.reason)}</TableCell><TableCell className="min-w-52">{references.length ? <>{references.map((reference) => <span className="block font-mono text-xs" key={reference}>{reference}</span>)}{row.settledAt ? <span className="block text-xs text-muted-foreground">Settled {date(row.settledAt, true)}</span> : null}</> : row.downtimeOpen && row.activeSessionReference ? <><span className="block font-mono text-xs">{display(row.activeSessionReference)}</span><span className="block text-xs text-[var(--color-warning-text)] ">Downtime remains open</span></> : <span className="text-muted-foreground">No running session affected</span>}</TableCell><TableCell className="text-right font-medium tabular-nums">{references.length ? `${quantity(row.settledGoodPieces)} pcs` : "-"}</TableCell><TableCell>{display(row.recordedByName)}</TableCell></TableRow>
 }) : <TableRow><TableCell colSpan={8} className="py-10 text-center text-muted-foreground">No planner movement recorded.</TableCell></TableRow>}</TableBody></OperationalTable></div></CardContent></SectionCard>
 <SectionCard><CardHeader><CardTitle>Production Plan</CardTitle></CardHeader><CardContent><div className="rounded-md border min-w-0"><OperationalTable><TableHeader><TableRow><TableHead>Machine</TableHead><TableHead>Setup</TableHead><TableHead>Start</TableHead><TableHead>End</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>{planRows.length ? planRows.map((row, index) => <TableRow key={`${value(row, "machineNo", "machineNumber")}-${index}`}><TableCell>{value(row, "machineNo", "machineNumber") || "-"}</TableCell><TableCell>{value(row, "setupNo", "setupNumber") || "-"}</TableCell><TableCell>{date(value(row, "plannedProductionStartDate", "productionStartDate"))}</TableCell><TableCell>{date(value(row, "plannedProductionEndDate", "productionEndDate"))}</TableCell><TableCell>{title(value(row, "runningStatus", "status", "shopFloorStage"))}</TableCell></TableRow>) : <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No plan rows available.</TableCell></TableRow>}</TableBody></OperationalTable></div></CardContent></SectionCard>
      </section> : null}

 {activeTab === "rejection" ? <section className="grid gap-4"><MetricSummary
   scope="Current Job Card · Rejected Pieces"
   items={[
     {
       label: "Rejected Pieces",
       value: quantity(analytics.rejectedPieces),
       tone: "information",
     },
     {
       label: "Rejection Rate",
       value: `${quantity(analytics.rejectionPercent, 2)}%`,
       tone: "information",
     },
     {
       label: "Rejection Entries",
       value: quantity(rejectionEvents.length),
       tone: "information",
     },
   ]}
 /><JobCardQualityRecords rows={workspace.qualityRecords ?? emptyRows} floor={floor} /><SectionCard><CardHeader><CardTitle>Rejection Log</CardTitle></CardHeader><CardContent><EventTable emptyText="No rejection entries recorded." rows={rejectionEvents} rejectionColumns /></CardContent></SectionCard></section> : null}

 {activeTab === "downtime" ? <section className="grid gap-4"><MetricSummary
   scope="Current Job Card · Downtime"
   items={[
     {
       label: "Downtime",
       value: `${quantity(analytics.downtimeMinutes)} min`,
       tone: "information",
     },
     {
       label: "Entries",
       value: quantity(downtimeEvents.length),
       tone: "information",
     },
     {
       label: "Largest Reason",
       value: display(list(analytics.downtimeByReason)[0]?.name),
       tone: "information",
     },
   ]}
 /><div className="grid gap-4 xl:grid-cols-2"><SectionCard><CardHeader><CardTitle>By Reason</CardTitle></CardHeader><CardContent><PatternBars emptyText="No downtime recorded." rows={list(analytics.downtimeByReason)} /></CardContent></SectionCard><SectionCard><CardHeader><CardTitle>By Setup</CardTitle></CardHeader><CardContent><PatternBars emptyText="No downtime recorded." rows={list(analytics.downtimeBySetup)} /></CardContent></SectionCard></div><SectionCard><CardHeader><CardTitle>Downtime Log</CardTitle></CardHeader><CardContent><EventTable emptyText="No downtime entries recorded." rows={downtimeEvents} /></CardContent></SectionCard></section> : null}


      {activeTab === "rm" ? <section className="grid gap-4">
        <SectionCard>
          <CardHeader><CardTitle>Floor Material Movement</CardTitle><CardDescription>Working wait starts when material, the planned date and the assigned machine are ready. Earlier unrecorded waits remain unknown.</CardDescription></CardHeader>
          <CardContent><OperationalTable filterStorageKey={`material-movement-${floor}-${jobCardNumber}`} containerClassName="max-h-96 rounded-md border">
            <TableHeader><TableRow><TableHead>Setup / Option</TableHead><TableHead>Machine</TableHead><TableHead>Ready Since</TableHead><TableHead>Arrival / End</TableHead><TableHead>Working Wait</TableHead><TableHead>Status</TableHead><TableHead>Recorded By / Reason</TableHead><TableHead>Timestamp</TableHead></TableRow></TableHeader>
            <TableBody>{materialMovements.length ? materialMovements.map(row => <TableRow key={text(row.id)}>
              <TableCell>{display(row.setupNumber)} / {display(row.optionNumber)}</TableCell>
              <TableCell>{display(row.machineNumber)}</TableCell>
              <TableCell>{date(row.readyAt, true)}</TableCell>
              <TableCell>{date(row.endedAt, true)}</TableCell>
              <TableCell>{row.workingMinutes == null ? "—" : `${Math.floor(number(row.workingMinutes) / 60)}h ${number(row.workingMinutes) % 60}m`}</TableCell>
              <TableCell><StatusBadge tone={row.outcome === "arrived" ? "positive" : row.outcome ? "inactive" : "information"} value={row.outcome === "arrived" ? "At machine" : row.outcome === "blocked" ? "Readiness withdrawn" : row.outcome === "corrected" ? "Arrival corrected" : row.outcome === "unrecorded" ? "Arrival unrecorded" : "Awaiting floor"} /></TableCell>
              <TableCell>{display(row.recordedBy)}<div>{text(row.reason)}</div></TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{date(row.recordedAt, true)}</TableCell>
            </TableRow>) : <TableRow><TableCell colSpan={8}>No material movement wait recorded yet.</TableCell></TableRow>}</TableBody>
          </OperationalTable></CardContent>
        </SectionCard>
        {!isRework ? <><SectionCard><CardHeader><CardTitle>Raw Material</CardTitle><CardDescription>Required RM is entered in the Work Order.</CardDescription></CardHeader>
          <CardContent><RecordDetails items={[
            { label: "Material / Grade", value: display(jobCard.materialGrade) },
            { label: "Rod Type / Size", value: [display(jobCard.rodType), display(jobCard.rodSize)].join(" / ") },
            { label: "Required RM", value: material.requiredKg == null ? "Not entered in Work Order" : quantity(material.requiredKg, 3) + " kg" },
            { label: "Received RM", value: quantity(material.receivedKg, 3) + " kg" },
            { label: "Rejected RM", value: quantity(material.rejectedKg, 3) + " kg" },
            { label: "Pending RM", value: material.pendingKg == null ? "Not entered in Work Order" : quantity(material.pendingKg, 3) + " kg" },
            { label: "RM Status", value: material.pendingKg == null ? "Requirement unavailable"
              : number(material.pendingKg) <= 0.000001 ? "Fully received"
              : material.receiptSufficient ? "Within 5% allowance"
              : material.shortAccepted ? "Short RM accepted by planner" : "Balance awaited" },
          ]} /></CardContent>
        </SectionCard>
        <SectionCard>
          <CardHeader><CardTitle>Raw Material Receipts</CardTitle><CardDescription>Each receipt adds to this Job Card’s received RM total. Pending RM above shows the amount still to be received.</CardDescription></CardHeader>
          <CardContent><div className="rounded-md border min-w-0"><OperationalTable>
            <TableHeader><TableRow>
              <TableHead>Receipt</TableHead><TableHead>Date</TableHead><TableHead>Heat No.</TableHead>
              <TableHead>Supplier</TableHead><TableHead>RM Location</TableHead>
              <TableHead className="text-right">Received Kg</TableHead><TableHead>Timestamp</TableHead>
            </TableRow></TableHeader>
            <TableBody>{receipts.length ? receipts.map((row, index) => (
              <TableRow key={`${text(row.receiptNumber)}-${index}`}>
                <TableCell>{display(row.receiptNumber)}</TableCell><TableCell>{date(row.receivedOn)}</TableCell>
                <TableCell>{display(row.heatNumber)}</TableCell><TableCell>{display(row.supplierName)}</TableCell>
                <TableCell>{display(row.rmLocation)}</TableCell>
                <TableCell className="text-right">{quantity(row.quantityKg, 3)}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{date(row.recordedAt, true)}</TableCell>
              </TableRow>
            )) : <TableRow><TableCell colSpan={7} className="py-10 text-center text-muted-foreground">No linked raw material receipts.</TableCell></TableRow>}</TableBody>
          </OperationalTable></div></CardContent>
        </SectionCard></> : <StandardState title="Returned pieces available" description={`${quantity(rework.quantity)} pieces received for rework. Follow the selected setup sequence with first-piece and in-process inspection.`} />}
      </section> : null}

 {activeTab === "delivery" ? <section className="grid gap-4">
   <DispatchCommitmentForm
     key={`${workspace.selectedRevisionReference}:${text(rework.committedDispatchDate)}`}
     committedDispatchDate={text(rework.committedDispatchDate)}
     floor={floor}
     jobCardNumber={workspace.selectedRevisionReference ?? jobCardNumber}
     onSaved={load}
   />
   <MetricSummary
   scope="Current Job Card · Delivery Rating"
   items={[
     {
       label: "Delivery Rating",
       value: display(delivery.rating),
       description: display(delivery.status),
       tone: "information",
     },
     {
       label: "RM Complete",
       value: date(material.rawMaterialCompleteDate),
       tone: "information",
     },
     {
       label: "Target Date",
       value: date(delivery.targetDate),
       tone: "information",
     },
     {
       label: "Effective Target",
       value: deliveryTarget.effectiveWorkingDays
         ? `${quantity(deliveryTarget.effectiveWorkingDays)} days`
         : "Not set",
       description: title(deliveryTarget.source),
       tone: "information",
     },
   ]}
 /><SectionCard><CardHeader><CardTitle className="flex items-center gap-2"><Truck className="size-4" /> Delivery Target</CardTitle><CardDescription>Working days after full RM receipt. Closed Fridays and holidays follow the Universal Planning Calendar.</CardDescription></CardHeader><CardContent className="grid gap-4"><div className="grid gap-4 md:grid-cols-2"><div className="grid gap-2"><Label htmlFor="product-delivery-days">Product Master default</Label><Input id="product-delivery-days" inputMode="numeric" min={1} max={365} type="number" value={productDays} onChange={(event) => setProductDays(event.target.value)} placeholder="e.g. 20" /><p className="text-xs text-muted-foreground">Applies to Job Cards for {display(jobCard.partCode)} unless overridden.</p></div><div className="grid gap-2"><Label htmlFor="job-card-delivery-days">This Job Card override</Label><Input id="job-card-delivery-days" inputMode="numeric" min={1} max={365} type="number" value={overrideDays} onChange={(event) => setOverrideDays(event.target.value)} placeholder="Leave blank to use Product Master" /><p className="text-xs text-muted-foreground">Optional. Leave blank to use the Product Master default.</p></div></div><div className="flex flex-wrap items-center gap-3"><Button disabled={saving || !productDays} onClick={() => void saveDeliveryTarget()}><Save /> {saving ? "Saving…" : "Save Target"}</Button>{saveMessage ? <p className="text-sm text-muted-foreground" role="status">{saveMessage}</p> : null}</div></CardContent></SectionCard></section> : null}

 {activeTab === "log" ? <SectionCard><CardHeader><CardTitle className="flex items-center gap-2"><History className="size-4" /> Complete Job Card Log</CardTitle></CardHeader><CardContent><EventTable emptyText="No Job Card events recorded." rows={events} showRevision={allRevisions} /></CardContent></SectionCard> : null}
    </> : null}
  </main>
}
