"use client"

import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import {
  productionSessionEfficiency,
  productionSessionOperationalStatus,
  productionFloorUsesMachineCounter,
  productionSessionShiftTarget,
  productionShiftAt,
  type ProductionSessionOperationalStatus,
} from "@workspace/db/production-session-domain"
import type { ProductionBreak } from "@workspace/db/production-breaks"
import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"
import { Badge, StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogFooter } from "@workspace/ui/components/dialog"
import { Field as FormField, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { SectionCard, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { TimeInput } from "@workspace/ui/components/time-input"
import { Textarea } from "@workspace/ui/components/textarea"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { RecordCard, RecordCardList } from "@workspace/ui/components/record-card"
import { useIsPhone } from "@workspace/ui/hooks/use-mobile"
import { Clock3, History, Pencil, Play, Search, Square, TriangleAlert } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { useConditionalRecords } from "@/hooks/use-conditional-records"
import { useDashboardDelivery } from "@/hooks/use-dashboard-delivery"
import { productionSessionEndReasons, sessionTimelineDetail } from "@/lib/production-session-timeline"
import { DataDownloadButton } from "@/components/data-download-button"
import {
  ProductionSessionDetailActions,
  type ProductionSessionDetailAction,
} from "@/components/production-session-detail-actions"
import { WeighingsField } from "@/components/weighings-field"
import { PageHeader, StandardDialogContent, StandardDrawerContent, StandardState } from "@/components/ui/golden-patterns"
import { dashboardPayloadFromState, dashboardPayloadForProductionFloor } from "@/lib/dashboard-view-model"
import {
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  istDateTimeInputParts,
  istDateTimeInputToIso,
  istDateTimeInputValue,
  istDateValue,
} from "@/lib/date-time"
import {
  crateSummary,
  emptyWeighingEntry,
  productionPieceWeightGrams,
  readWeighingsDraft,
  savedWeighings,
  weighingsFromDraft,
  writeWeighingsDraft,
  type WeighingsDraft,
} from "@/lib/production-session-entry"
import {
  carriedDowntimeRows,
  type CarriedDowntimeRow,
} from "@/lib/production-session-downtime"
import {
  productionSessionActionDefaults,
  productionSessionCarriedStartCount,
  productionSessionStartOptions,
  type ProductionSessionMachineOption,
} from "@/lib/production-session-start"
import {
  activeEmployeeForCode,
  productionMachinistOptions,
  productionQualityOptions,
  productionShopFloorOptions,
  productionWorkerOptions,
  workerOptionLabel,
  type WorkerOption,
} from "@/lib/shared-employee-master"

type View = "start" | "register" | "events"
type SessionStatusFilter = "all" | ProductionSessionOperationalStatus
type Action =
  | "start"
  | "carryResolve"
  | ProductionSessionDetailAction
type Row = Record<string, unknown>
type AccidentStoreOptions = {
  units: Array<{ assetCode: string; assetName: string; typeCode: string; status: string; storeCode: string; holderName: string | null }>
  consumables: Array<{ id: string; assetName: string; typeCode: string; unit: string }>
}
type EntryRole = "shop_floor" | "machinist" | "quality" | "authorized_staff"

const entryRoleLabels: Record<EntryRole, string> = {
  authorized_staff: "Authorized Staff",
  shop_floor: "Shop Floor",
  machinist: "Machinist",
  quality: "QC",
}

// Phones show the register as cards, a batch at a time.
const rowBatch = 50
// Register opens on the last week; unfinished older sessions always come along.
const defaultRegisterDays = 7
function daysAgo(days: number) {
  const date = new Date(`${istDateValue()}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}
const text = (value: unknown) => String(value ?? "").trim()
const number = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0
const percent = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 })
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((item): item is Row => Boolean(item) && typeof item === "object" && !Array.isArray(item)) : []
const first = (row: Row, keys: string[]) => keys.map((key) => text(row[key])).find(Boolean) ?? ""

function productionCycleDescription(row: Row) {
  if (row.cycleBasis === "weight_batch") {
    return `${number(row.batchWeightKg)} kg / ${number(row.batchTimeMinutes)} min`
  }
  const seconds = cycleSeconds(row)
  return seconds ? `${seconds} sec` : ""
}
// Plan rows carry machining time plus loading/unloading; session rows hold the total.
const cycleSeconds = (row: Row) =>
  number(first(row, ["cycleTime", "cycleTimeSeconds", "cycleTimeSec"])) + number(row.loadingUnloading)
const machine = (row: Row) => first(row, ["machineNumber", "machineNo", "machine", "machineCode"])
const job = (row: Row) => first(row, ["jobCardNumber", "jobCard", "jcNo", "JC NO."])
const part = (row: Row) => first(row, ["partCode", "partNo", "itemCode", "partUid"])
const setup = (row: Row) => first(row, ["setupNumber", "setupNo", "operationSetupCode"])
const option = (row: Row) => first(row, ["optionNumber", "optionNo"])
const outputPending = (row: Row) => row.outputPending === true
const formatDateTime = (value: unknown) => formatIstDateTime(text(value))
const titleCase = (value: unknown) => text(value).replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()) || "-"
function sessionOperationalStatus(
  row: Row,
  floor: ProductionFloorCode,
  instant: Date
) {
  const status = text(row.status).toLowerCase() === "closed" ? "closed" : "open"
  try {
    return productionSessionOperationalStatus(
      {
        productionDate: text(row.productionDate),
        productionFloorCode: floor,
        shift: text(row.shift),
        status,
      },
      instant
    )
  } catch {
    return status
  }
}

function masterOptions(value: unknown, labelKeys: string[]) {
  return rows(value).map((row) => ({
    code: first(row, ["code", "uid", "id"]),
    label: first(row, labelKeys),
  })).filter((item) => item.code && text(rows(value).find((row) => first(row, ["code", "uid", "id"]) === item.code)?.status).toLowerCase() !== "inactive")
}

function downtimeOptions(control: Row) {
  const fallback = masterOptions(control.rejectionReasonMasterRows, ["rejectionReason", "downtimeReason", "reason", "name", "description"])
  const canonical = masterOptions(control.downtimeReasonMasterRows, ["downtimeReason", "reason", "name", "description"])
  return [...new Map([...fallback, ...canonical].map((option) => [option.code, option])).values()]
}

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", credentials: "same-origin", ...init })
  const body = await response.json().catch(() => ({})) as Row
  if (!response.ok) throw new Error(text(body.error) || text(body.message) || "Request failed.")
  return body
}

export function ProductionSessionsWorkspace({
  canViewBreakSchedule,
  initialFloor,
  initialSessionId,
}: {
  canViewBreakSchedule: boolean
  initialFloor: ProductionFloorCode
  initialSessionId?: string
}) {
  const floor = initialFloor
  const unit = productionFloors.find((item) => item.code === floor)!
  const [view, setView] = useState<View>("start")
  const [sessions, setSessions] = useState<Row[]>([])
  const [breakSchedule, setBreakSchedule] = useState<ProductionBreak[] | null>(null)
  const [eventRows, setEventRows] = useState<Row[]>([])
  const [signedInPerson, setSignedInPerson] = useState<{ code: string; name: string } | null>(null)
  const [signedInStarter, setSignedInStarter] = useState<{ code: string; name: string } | null>(null)
  const [signedInRoles, setSignedInRoles] = useState<EntryRole[]>([])
  const [workerOptions, setWorkerOptions] = useState<WorkerOption[]>([])
  const [machinistOptions, setMachinistOptions] = useState<Array<{ code: string; name: string }>>([])
  const [query, setQuery] = useState("")
  const [fromDate, setFromDate] = useState(() => daysAgo(defaultRegisterDays - 1))
  const [statusFilter, setStatusFilter] = useState<SessionStatusFilter>("all")
  const [now, setNow] = useState(() => new Date())
  const [selectedMachine, setSelectedMachine] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState<Action | null>(null)
  const [target, setTarget] = useState<Row | null>(null)
  const [detail, setDetail] = useState<Row | null>(null)
  const [detailEvents, setDetailEvents] = useState<{ rows: Row[]; loading: boolean; error: string }>({ rows: [], loading: false, error: "" })
  const [saving, setSaving] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [message, setMessage] = useState("")
  const { state } = useDashboardDelivery({ floor })
  const dashboard = dashboardPayloadFromState(state.data)
  const floorPayload = dashboardPayloadForProductionFloor(dashboard, floor)
  const control = useMemo(() => (
    floorPayload.productionControl && typeof floorPayload.productionControl === "object"
      ? floorPayload.productionControl
      : {}
  ) as Row, [floorPayload.productionControl])
  const shift = productionShiftAt(floor, new Date())

  const detailRef = useRef(detail)
  const requestedSessionOpened = useRef(false)
  const employeeRevisionRef = useRef<string | null>(null)
  useEffect(() => { detailRef.current = detail }, [detail])

  const loadEmployees = useCallback(async () => {
    try {
      const employeeBody = await api("/api/employee-master")
      const employeeCode = text(employeeBody.currentEmployeeCode).toLowerCase()
      const employeeRows = rows(employeeBody.rows)
      const shopFloor = productionShopFloorOptions(employeeRows, floor)
      const machinists = productionMachinistOptions(employeeRows, floor)
      setWorkerOptions(productionWorkerOptions(employeeRows, floor))
      setMachinistOptions(machinists)
      const eligibleRoles = ([
        ["shop_floor", shopFloor],
        ["machinist", machinists],
        ["quality", productionQualityOptions(employeeRows, floor)],
      ] as const)
      const assignedRoles = eligibleRoles.flatMap(([role, options]) =>
        options.some((employee) => employee.code.toLowerCase() === employeeCode)
          ? [role]
          : []
      )
      const signedInEmployee = activeEmployeeForCode(employeeRows, employeeCode)
      const accountName = text(employeeBody.currentUserName)
      const signedInPerson = signedInEmployee ?? (accountName ? { code: "", name: accountName } : null)
      setSignedInPerson(signedInPerson)
      setSignedInStarter(signedInPerson)
      setSignedInRoles(assignedRoles.length ? assignedRoles : signedInPerson ? ["authorized_staff"] : [])

    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Employee options could not be loaded.")
    }
  }, [floor])

  const loadDetailEvents = useCallback(async (sessionId: string) => {
    setDetailEvents({ rows: [], loading: true, error: "" })
    try {
      const body = await api(`/api/production-sessions?view=events&floor=${encodeURIComponent(floor)}&sessionId=${encodeURIComponent(sessionId)}&limit=500`)
      if (text(detailRef.current?.id) === sessionId) {
        setDetailEvents({ rows: rows(body.rows), loading: false, error: "" })
      }
    } catch (reason) {
      if (text(detailRef.current?.id) === sessionId) {
        setDetailEvents({ rows: [], loading: false, error: reason instanceof Error ? reason.message : "Session events could not be loaded." })
      }
    }
  }, [floor])

  const reconcileSessions = useCallback((body: Row) => {
    setBreakSchedule(rows(body.breakSchedule).map((row) => ({
      startTime: text(row.startTime), endTime: text(row.endTime),
    })))
    const loadedSessions = rows(body.rows)
    setSessions(loadedSessions)
    setLoading(false)
    setError("")
    setDetail(current => current ? loadedSessions.find(row => text(row.id) === text(current.id)) ?? null : null)
    const requested = !requestedSessionOpened.current && initialSessionId
      ? loadedSessions.find(row => text(row.id) === initialSessionId) : undefined
    if (requested) {
      requestedSessionOpened.current = true
      setView("register")
      setDetail(requested)
      detailRef.current = requested
    } else if (!requestedSessionOpened.current && initialSessionId) {
      // Linked session is older than the window: widen the window to its date.
      requestedSessionOpened.current = true
      void api(`/api/production-sessions?floor=${encodeURIComponent(floor)}&sessionId=${encodeURIComponent(initialSessionId)}&limit=1`)
        .then((linked) => {
          const date = text(rows(linked.rows)[0]?.productionDate)
          if (date) { requestedSessionOpened.current = false; setFromDate((current) => date < current ? date : current) }
        })
        .catch(() => undefined)
    }
    const currentDetail = requested ?? detailRef.current
    if (currentDetail) {
      void loadDetailEvents(text(currentDetail.id))
    }
    const revision = text(body.employeeRevision)
    if (employeeRevisionRef.current !== revision) {
      employeeRevisionRef.current = revision
      void loadEmployees()
    }
  }, [floor, initialSessionId, loadDetailEvents, loadEmployees])
  const clearSessions = useCallback(() => {
    setSessions([])
    setBreakSchedule(null)
    setEventRows([])
    setDetail(null)
    detailRef.current = null
    setDetailEvents({ rows: [], loading: false, error: "" })
  }, [])
  const sessionDelivery = useConditionalRecords(
    `/api/production-sessions?floor=${encodeURIComponent(floor)}&startDate=${fromDate}&unfinished=1&limit=500&conditional=1`,
    reconcileSessions,
    clearSessions,
    true
  )
  const load = sessionDelivery.refresh

  // Event log is fetched only while its tab is open, and again after session changes.
  useEffect(() => {
    if (view !== "events") return
    let current = true
    api(`/api/production-sessions?view=events&floor=${encodeURIComponent(floor)}&startDate=${fromDate}&limit=500`)
      .then((body) => { if (current) setEventRows(rows(body.rows)) })
      .catch((reason) => { if (current) setError(reason instanceof Error ? reason.message : "Event log could not be loaded.") })
    return () => { current = false }
  }, [floor, fromDate, sessions, view])
  const initialLoading = loading || sessionDelivery.loading

  // Register search looks across every date, not just the loaded window.
  const [searchResults, setSearchResults] = useState<{ query: string; rows: Row[] } | null>(null)
  const searchQuery = view === "register" ? query.trim() : ""
  useEffect(() => {
    if (!searchQuery) return
    let current = true
    const timer = window.setTimeout(() => {
      api(`/api/production-sessions?floor=${encodeURIComponent(floor)}&search=${encodeURIComponent(searchQuery)}&limit=500`)
        .then((body) => { if (current) setSearchResults({ query: searchQuery, rows: rows(body.rows) }) })
        .catch((reason) => { if (current) setError(reason instanceof Error ? reason.message : "Sessions could not be searched.") })
    }, 300)
    return () => { current = false; window.clearTimeout(timer) }
  }, [floor, searchQuery, sessions])
  const registerRows = searchQuery
    ? searchResults?.query === searchQuery ? searchResults.rows : null
    : sessions

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const visibleSessions = useMemo(() => registerRows?.filter((row) =>
    statusFilter === "all" || sessionOperationalStatus(row, floor, now) === statusFilter
  ) ?? null, [floor, now, registerRows, statusFilter])
  const closingRequiredSessions = useMemo(
    () => sessions.filter((row) => sessionOperationalStatus(row, floor, now) === "closing_required"),
    [floor, now, sessions]
  )
  const machineOptions = useMemo(() => productionSessionStartOptions({
    planRows: rows(control.machinePlanDetailRows),
    sessions,
  }), [control.machinePlanDetailRows, sessions])
  const carriedDowntime = useMemo(
    () => carriedDowntimeRows(sessions),
    [sessions]
  )
  const selectedOption = useMemo(
    () => machineOptions.find(({ machineNumber }) => machineNumber.toLowerCase() === selectedMachine.toLowerCase()),
    [machineOptions, selectedMachine]
  )
  const selectedRunningIssues = useMemo(
    () => rows(control.maintenanceTaskRows).filter((row) =>
      text(row.maintenanceType).toLowerCase() === "running issue" &&
      text(row.status).toLowerCase() === "open" &&
      text(row.machineNo).toLowerCase() === selectedMachine.toLowerCase()
    ).map((row) => text(row.runningIssue)),
    [control.maintenanceTaskRows, selectedMachine]
  )

  function openAction(next: Action, row: Row) {
    const carriedStartCount = next === "start"
      ? productionSessionCarriedStartCount(row, sessions)
      : undefined
    setTarget(carriedStartCount !== undefined
      ? { ...row, carriedStartCount }
      : row)
    setAction(next)
    setMessage("")
  }

  function openDetail(row: Row) {
    detailRef.current = row
    setDetail(row)
    void loadDetailEvents(text(row.id))
  }

  async function save(entryType: string, payload: Row) {
    setSaving(true)
    setMessage("")
    try {
      const body = await api("/api/data-entry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entryType, key: crypto.randomUUID(), payload: { ...payload, productionFloorCode: floor } }) })
      setMessage(text(body.savedText) || "Saved.")
      if (payload.weighings) writeWeighingsDraft(text(payload.sessionId), null)
      setAction(null)
      await load()
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Entry could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  function exportCsv() {
    const source = view === "events" ? eventRows : visibleSessions ?? []
    if (!source.length) return
    const keys = Object.keys(source[0]!)
    const csv = [keys.join(","), ...source.map((row) => keys.map((key) => `"${text(row[key]).replaceAll('"', '""')}"`).join(","))].join("\n")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    const link = document.createElement("a")
    link.href = url
    link.download = `production-${view}-${floor}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  if (sessionDelivery.accessDenied || state.accessDenied) return <p role="alert">You no longer have access to this production workspace.</p>

  return (
    <div className="grid gap-4">
        <PageHeader title="Production Sessions" actions={<>
            {canViewBreakSchedule ? <Button asChild variant="outline"><Link href={`/masters/production-breaks?floor=${floor}`}>Break-time master</Link></Button> : null}
            <Button variant="outline" disabled={initialLoading || saving} onClick={() => setBulkOpen(true)}><TriangleAlert data-icon="inline-start" />Bulk Breakdown</Button>
            {closingRequiredSessions.length ? <Button className="h-8 px-3" variant="destructive" onClick={() => { setStatusFilter("closing_required"); setView("register") }}><TriangleAlert />Closing Required · {closingRequiredSessions.length}</Button> : null}
            <Badge variant="secondary" className="h-8 px-3">{unit.shortLabel}</Badge>
            <Badge variant="outline" className="h-8 px-3">{shift ? `${shift.shift} · ${formatCalendarDate(shift.productionDate)}` : "Outside production shift"}</Badge>
            {view !== "start" ? <DataDownloadButton label="Download CSV" onClick={exportCsv} /> : null}
        </>} />

 <SectionCard>
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{view === "start" ? "Start a session" : view === "register" ? "Session Register" : "Event Log"}</CardTitle>
              <div className="flex flex-wrap gap-2">
                {([['start','Start Session'],['register','Session Register'],['events','Event Log']] as const).map(([id, label]) => <Button key={id} className="h-11" variant={view === id ? "default" : "outline"} onClick={() => setView(id)}>{id === "start" ? <Play /> : id === "register" ? <History /> : <Clock3 />}{label}</Button>)}
              </div>
            </div>
            {view !== "start" ? <div className="flex flex-wrap gap-2">
              <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" /><Input className="h-11 pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search machine, job, part or operator" /></div>
              <Input className="h-11 w-44" type="date" aria-label="Show sessions from" title="Show sessions from" value={fromDate} max={istDateValue()} onChange={(event) => { if (event.target.value) setFromDate(event.target.value) }} />
              {view === "register" ? <NativeSelect className="h-11 w-52" aria-label="Session status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as SessionStatusFilter)}><NativeSelectOption value="all">All statuses</NativeSelectOption><NativeSelectOption value="closing_required">Closing Required ({closingRequiredSessions.length})</NativeSelectOption><NativeSelectOption value="open">Open</NativeSelectOption><NativeSelectOption value="closed">Closed</NativeSelectOption></NativeSelect> : null}
            </div> : null}
          </CardHeader>
          <CardContent>
            {error || sessionDelivery.error ? <div className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error || sessionDelivery.error}</div> : null}
            {message ? <div className="mb-3 rounded-md border bg-muted p-3 text-sm">{message}</div> : null}
            {(initialLoading && !sessionDelivery.error) ? <StandardState variant="loading" title="Loading sessions…" description="Pick an earlier date to see older sessions." /> : view === "start" ? <StartSessionLookup options={machineOptions} selected={selectedOption} runningIssues={selectedRunningIssues} shift={shift} floor={floor} breakSchedule={breakSchedule} now={now} onSelect={setSelectedMachine} onAction={openAction} onDetail={(row) => void openDetail(row)} /> : view === "register" ? visibleSessions === null ? <StandardState variant="loading" title="Searching all sessions…" description="Looking through every date, not just the loaded ones." /> : <Register rows={visibleSessions} floor={floor} now={now} onAction={openAction} onDetail={(row) => void openDetail(row)} /> : <EventLog rows={eventRows.filter((row) => !query || Object.values(row).some((value) => text(value).toLowerCase().includes(query.toLowerCase())))} />}
          </CardContent>
 </SectionCard>
      {!initialLoading && view === "start" ? <CarriedDowntimeTable rows={carriedDowntime} sessions={sessions} options={machineOptions} onSelect={setSelectedMachine} onAction={openAction} /> : null}
      {bulkOpen ? <BulkBreakdownDialog floor={floor} control={control} signedInPerson={signedInPerson} signedInRoles={signedInRoles} onClose={() => setBulkOpen(false)} onSaved={(savedText) => { setBulkOpen(false); setMessage(savedText); void load() }} /> : null}
      <ActionSheet key={`${action}-${text(target?.id) || machine(target ?? {})}`} action={action} target={target} floor={floor} breakSchedule={breakSchedule} signedInPerson={signedInPerson} signedInStarter={signedInStarter} signedInRoles={signedInRoles} workerOptions={workerOptions} machinistOptions={machinistOptions} control={control} saving={saving} message={message} onOpenChange={(open) => { if (!open) setAction(null) }} onSave={(type, payload) => void save(type, payload)} />
      <DetailSheet session={detail} events={detailEvents} floor={floor} breakSchedule={breakSchedule} now={now} onOpenChange={(open) => { if (!open) setDetail(null) }} onAction={(next, row) => { setDetail(null); openAction(next, row) }} />
    </div>
  )
}

function BulkBreakdownDialog({ floor, control, signedInPerson, signedInRoles, onClose, onSaved }: {
  floor: ProductionFloorCode
  control: Row
  signedInPerson: { code: string; name: string } | null
  signedInRoles: EntryRole[]
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [preview, setPreview] = useState<Row[]>([])
  const [excluded, setExcluded] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [reason, setReason] = useState("")
  const [selectedRole, setSelectedRole] = useState<EntryRole | "">("")
  const role = signedInRoles.includes(selectedRole as EntryRole)
    ? selectedRole
    : signedInRoles.length === 1 ? signedInRoles[0]! : ""
  const [startAt, setStartAt] = useState(() => istDateTimeInputValue(new Date()))
  const reasonOptions = downtimeOptions(control)
  const selectedReason = reasonOptions.find((item) => item.code === reason)
  const unit = productionFloors.find((item) => item.code === floor)!

  const refreshPreview = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const openSessions: Row[] = []
      let page: Row[]
      do {
        const body = await api(`/api/production-sessions?floor=${floor}&status=open&limit=500&offset=${openSessions.length}`)
        page = rows(body.rows)
        openSessions.push(...page)
      } while (page.length === 500)
      const now = new Date()
      const running = openSessions.filter((row) => row.status === "open"
        && sessionOperationalStatus(row, floor, now) === "open"
        && new Date(text(row.startedAt)) <= now && !row.hasOpenDowntime)
      setPreview(running)
      setExcluded(openSessions.length - running.length)
    } catch (cause) {
      setPreview([])
      setError(cause instanceof Error ? cause.message : "Could not load running sessions.")
    } finally {
      setLoading(false)
    }
  }, [floor])

  useEffect(() => { queueMicrotask(() => void refreshPreview()) }, [refreshPreview])

  async function submit() {
    if (!selectedReason || !role || saving || loading || !preview.length) return
    setSaving(true)
    setError("")
    try {
      const result = await api("/api/data-entry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ entryType: "production_session_bulk_downtime_start", payload: {
          productionFloorCode: floor,
          expectedSessionIds: preview.map((row) => text(row.id)),
          enteredRole: role, reasonCode: reason, reasonName: selectedReason.label,
          startedAt: istDateTimeInputToIso(startAt),
        } }),
      })
      onSaved(text(result.savedText))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bulk breakdown could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
    <StandardDialogContent title="Bulk Breakdown" className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl"
      description={`${unit.shortLabel} · Applies to all running sessions, regardless of register filters. Sessions stay open; machine assignments remain unchanged.`}>
      <FieldGroup>
        <FormField><FieldLabel htmlFor="bulk-breakdown-person">Entered by</FieldLabel>
          <Input id="bulk-breakdown-person" readOnly value={signedInPerson ? [signedInPerson.code, signedInPerson.name].filter(Boolean).join(" · ") : "Signed-in account name required"} />
        </FormField>
        <FormField><FieldLabel htmlFor="bulk-breakdown-role">Department / role</FieldLabel>
          {signedInRoles.length === 1 ? (
            <Input id="bulk-breakdown-role" readOnly value={entryRoleLabels[signedInRoles[0]!]} />
          ) : (
            <NativeSelect id="bulk-breakdown-role" value={role} disabled={saving} onChange={(event) => setSelectedRole(event.target.value as EntryRole)}>
              <NativeSelectOption value="">Select your department</NativeSelectOption>
              {signedInRoles.map((option) => <NativeSelectOption key={option} value={option}>{entryRoleLabels[option]}</NativeSelectOption>)}
            </NativeSelect>
          )}
        </FormField>
        <FormField><FieldLabel htmlFor="bulk-breakdown-reason">Breakdown / downtime reason</FieldLabel>
          <NativeSelect id="bulk-breakdown-reason" value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)}>
            <NativeSelectOption value="">Select reason</NativeSelectOption>
            {reasonOptions.map((item) => <NativeSelectOption key={item.code} value={item.code}>{item.code} · {item.label}</NativeSelectOption>)}
          </NativeSelect>
        </FormField>
        <FormField><FieldLabel htmlFor="bulk-breakdown-start">Breakdown starts (IST)</FieldLabel>
          <Input id="bulk-breakdown-start" type="datetime-local" value={startAt} disabled={saving} onChange={(event) => setStartAt(event.target.value)} />
        </FormField>
      </FieldGroup>
      <p className="text-sm text-muted-foreground">Already in downtime and previous-shift sessions awaiting closure are excluded ({excluded}). Close each downtime through its normal session workflow. No Maintenance repair jobs are created.</p>
      {loading ? <StandardState variant="loading" title="Loading running sessions" description="Checking all sessions on this floor." />
        : preview.length ? <><p className="text-sm font-medium">Affected sessions: {preview.length}</p>
          <ScrollableTable headers={["Machine", "Job Card", "Part", "Operator"]}>{preview.map((row) => <TableRow key={text(row.id)}>
            <TableCell>{machine(row)}</TableCell><TableCell>{job(row)}</TableCell><TableCell>{part(row)}</TableCell><TableCell>{text(row.operatorName)}</TableCell>
          </TableRow>)}</ScrollableTable></>
        : <StandardState title="No running sessions available" description="Start a session first, or resolve existing downtime. Previous-shift sessions must be closed separately." />}
      {error ? <StandardState variant="error" title="Bulk breakdown not saved" description={error} /> : null}
      <DialogFooter>
        <Button variant="outline" disabled={loading || saving} onClick={() => void refreshPreview()}>Refresh preview</Button>
        <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button disabled={loading || saving || !preview.length || !selectedReason || !role || !istDateTimeInputToIso(startAt)} onClick={() => void submit()}>
          {saving ? "Saving…" : `Apply to ${preview.length} running sessions`}
        </Button>
      </DialogFooter>
    </StandardDialogContent>
  </Dialog>
}

function CarriedDowntimeTable({ rows: carriedRows, sessions, options, onSelect, onAction }: {
  rows: CarriedDowntimeRow[]
  sessions: Row[]
  options: ProductionSessionMachineOption[]
  onSelect: (machineNumber: string) => void
  onAction: (action: Action, row: Row) => void
}) {
  if (!carriedRows.length) return null
 return <SectionCard><CardHeader><CardTitle>Unresolved downtime</CardTitle><p className="text-sm text-muted-foreground">Problems carried from a previous shift. Off-shift hours are not counted.</p></CardHeader><CardContent><ScrollableTable headers={["Machine", "Reason", "Interval", "Status", "Action"]}>{carriedRows.map((row) => {
    const currentSession = sessions.find((session) => text(session.status) === "open" && machine(session).toLowerCase() === row.machineNumber.toLowerCase())
    const sameSession = currentSession && text(currentSession.id) === text(row.session.id)
    const canSelect = options.some((item) => item.machineNumber.toLowerCase() === row.machineNumber.toLowerCase())
    const carryTarget = {
      ...row.session,
      eventId: row.eventId,
      machineNumber: row.machineNumber,
      reasonCode: row.reasonCode,
      reasonName: row.reasonName,
    }
    return <TableRow key={`${row.machineNumber}-${row.eventId}`}><TableCell className="font-medium">{row.machineNumber}</TableCell><TableCell><div>{row.reasonCode || "Downtime"}</div><div className="text-xs text-muted-foreground">{row.reasonName || "Unresolved machine problem"}</div></TableCell><TableCell className="whitespace-nowrap text-xs">{row.state === "open" ? `Started ${formatDateTime(row.startedAt)}` : `Closed ${formatDateTime(row.endedAt)}`}</TableCell><TableCell><StatusBadge tone={row.breakdownLinked ? "danger" : row.state === "open" ? "information" : "warning"} value={row.breakdownLinked ? "Managed in Maintenance" : row.state === "open" ? "Current downtime" : "Carried unresolved"} /></TableCell><TableCell><div className="flex flex-wrap gap-2">{row.breakdownLinked ? "-" : row.state === "open" && currentSession ? <Button className="h-9" variant="destructive" onClick={() => onAction("downtimeEnd", currentSession)}>Close downtime</Button> : sameSession ? <Button className="h-9" onClick={() => onAction("end", currentSession)}>End session</Button> : currentSession ? <Button className="h-9" onClick={() => onAction("downtime", { ...currentSession, carriedReasonCode: row.reasonCode, carriedReasonName: row.reasonName, carriedStartAt: currentSession.startedAt })}>Continue this shift</Button> : <Button className="h-9" disabled={!canSelect} onClick={() => onSelect(row.machineNumber)}>Select machine</Button>}{row.state === "carried" && !row.breakdownLinked ? <Button className="h-9" variant="outline" onClick={() => onAction("carryResolve", carryTarget)}>Mark resolved</Button> : null}</div></TableCell></TableRow>
  })}</ScrollableTable></CardContent></SectionCard>
}

function StartSessionLookup({ options, selected, runningIssues, shift, floor, breakSchedule, now, onSelect, onAction, onDetail }: { options: ProductionSessionMachineOption[]; selected?: ProductionSessionMachineOption; runningIssues: string[]; shift: ReturnType<typeof productionShiftAt>; floor: ProductionFloorCode; breakSchedule: ProductionBreak[] | null; now: Date; onSelect: (machineNumber: string) => void; onAction: (action: Action, row: Row) => void; onDetail: (row: Row) => void }) {
  const plan = selected?.plan
  const session = selected?.session
  const pieceWeight = plan ? productionPieceWeightGrams(plan) : 0
  const operationalStatus = session ? sessionOperationalStatus(session, floor, now) : null
  return <div className="mx-auto grid w-full max-w-4xl justify-items-center gap-4">
    <div className="w-full max-w-sm"><Field label="Machine number"><NativeSelect value={selected?.machineNumber ?? ""} onChange={(event) => onSelect(event.target.value)}><NativeSelectOption value="">Select running machine</NativeSelectOption>{options.map((option) => <NativeSelectOption key={option.machineNumber} value={option.machineNumber}>{option.machineNumber} · {part(option.plan) || "No planned part"} · JC {job(option.plan) || "-"}</NativeSelectOption>)}</NativeSelect></Field></div>
    {!selected ? <div className="w-full rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{options.length ? "Select a running machine to fetch its current planning information." : "No machines are currently running in this Production Unit."}</div> : null}
    {selected && plan ? <div className="w-full rounded-lg border bg-background p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-lg font-semibold">{selected.machineNumber}</div><div className="text-sm text-muted-foreground">Planning details to verify before entry</div></div><Badge variant={operationalStatus === "closing_required" ? "destructive" : session ? "default" : "secondary"}>{operationalStatus === "closing_required" ? "Closing Required" : session ? (session.hasOpenDowntime ? "Downtime" : "Running") : "Ready to start"}</Badge></div>
      <div className="mt-4 grid gap-x-6 gap-y-3 rounded-md bg-muted/40 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <PlanField label="Job Card" value={job(plan)} />
        <PlanField label="Part" value={part(plan)} />
        <PlanField label="Option / Setup" value={`${option(plan) || "-"} / ${setup(plan) || "-"}`} />
        <PlanField label="Setup" value={first(plan, ["setupName", "operationName"])} />
        <PlanField label="Planned quantity" value={first(plan, ["orderPcs", "plannedQuantity", "quantity"])} />
        <PlanField label="Planning status" value={first(plan, ["runningStatus", "shopFloorStageLabel", "shopFloorStage"])} />
        <PlanField label="Planned run" value={`${formatCalendarDate(first(plan, ["plannedProductionStartDate", "plannedStartDate"])) || "-"} → ${formatCalendarDate(first(plan, ["plannedProductionEndDate", "plannedCompletionDate"])) || "-"}`} />
        <PlanField label={plan.cycleBasis === "weight_batch" ? "Batch standard" : "Cycle time"} value={productionCycleDescription(plan)} />
        <PlanField label="Piece weight" value={pieceWeight ? `${pieceWeight} g` : "Not configured"} />
        {session || plan.cycleBasis !== "weight_batch" ? <PlanField label="Hourly target" value={hourlyTargetLabel(session ?? plan)} /> : null}
        {session ? <PlanField label="Session target" value={sessionTargetLabel(session)} /> : null}
        {session ? idealNowFields(session, floor, breakSchedule, now).map(([label, value]) => <PlanField key={label} label={label} value={value} />) : null}
        {session ? <><PlanField label="Operator" value={`${text(session.operatorCode)} · ${text(session.operatorName)}`} /><PlanField label="Started" value={formatDateTime(session.startedAt)} /><PlanField label="Session" value={text(session.sessionReference)} /></> : null}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">{session ? <><Button className="h-11" variant="outline" onClick={() => onDetail(session)}><History />View Session</Button><Button className="h-11" variant="outline" disabled={session.hasOpenDowntime === true && session.hasOpenBreakdownDowntime !== true} title={session.hasOpenDowntime && !session.hasOpenBreakdownDowntime ? "Close the open downtime before ending this session." : session.hasOpenBreakdownDowntime ? "Shift Ends will carry the open breakdown into Maintenance." : undefined} onClick={() => onAction("end", session)}><Square />End</Button>{session.hasOpenDowntime ? session.hasOpenBreakdownDowntime ? null : <Button className="h-11" variant="destructive" onClick={() => onAction("downtimeEnd", session)}><Clock3 />Close downtime</Button> : <><Button className="h-11" variant="outline" onClick={() => onAction("downtime", session)}><Clock3 />Start downtime</Button><Button className="h-11" variant="outline" onClick={() => onAction("accident", session)}><TriangleAlert />Record accident</Button></>}<Button className="h-11" variant="outline" onClick={() => onAction("rejection", session)}><TriangleAlert />Rejection</Button></> : <Button className="h-11" disabled={!shift || !pieceWeight} onClick={() => onAction("start", plan)}><Play />Enter start details</Button>}</div>
 {session?.hasOpenDowntime ? <p className="mt-2 text-sm text-[var(--color-warning-text)] ">{session.hasOpenBreakdownDowntime ? "End with Shift Ends to carry this breakdown; Maintenance completes it after repair." : "Close the open downtime before ending this production session."}</p> : null}
      {runningIssues.length ? <p className="mt-2 text-sm text-[var(--color-warning-text)]">Running issue (machine can run, Maintenance will fix): {runningIssues.join(" · ")}</p> : null}
      {!session && !shift ? <p className="mt-2 text-sm text-destructive">A session can be started only during the Production Unit&apos;s configured shift.</p> : null}
      {!session && !pieceWeight ? <p className="mt-2 text-sm text-destructive">A positive piece weight is required in the Route or Cycle Time Master.</p> : null}
    </div> : null}
  </div>
}

function PlanField({ label, value }: { label: string; value: unknown }) {
  return <div><div className="text-xs text-muted-foreground">{label}</div><div className="font-medium">{text(value) || "-"}</div></div>
}

function sessionTargetLabel(session: Row) {
  return session.cycleBasis === "weight_batch"
    ? `${Number((number(session.targetPieces) * number(session.pieceWeightGrams) / 1000).toFixed(3))} kg`
    : `${number(session.targetPieces)} pcs`
}

// One hour of running at the total cycle time (machining + loading + unloading).
function hourlyTargetLabel(row: Row) {
  const seconds = cycleSeconds(row)
  return seconds > 0 ? sessionTargetLabel({ ...row, targetPieces: Math.floor(3600 / seconds) }) : "-"
}

// Pieces an open session should have made by `now`: runtime so far minus breaks and recorded downtime.
function idealPiecesNow(session: Row, floor: ProductionFloorCode, breaks: ProductionBreak[] | null, now: Date) {
  const cycleTimeSeconds = cycleSeconds(session)
  if (text(session.status) !== "open" || !breaks || cycleTimeSeconds <= 0) return null
  return productionSessionShiftTarget({
    productionDate: text(session.productionDate), productionFloorCode: floor, shift: text(session.shift),
    startedAt: new Date(text(session.startedAt)), cycleTimeSeconds, breaks, until: now,
    downtime: rows(session.downtimeEvents).map((event) => ({
      startedAt: new Date(text(event.startedAt)),
      endedAt: text(event.endedAt) ? new Date(text(event.endedAt)) : now,
    })),
  }).targetPieces
}

// Supervisors compare these with the machine counter or crate weight on hourly rounds.
function idealNowFields(session: Row, floor: ProductionFloorCode, breaks: ProductionBreak[] | null, now: Date): Array<[string, string]> {
  const pieces = idealPiecesNow(session, floor, breaks, now)
  if (pieces === null) return []
  const at = formatIstTime(now.toISOString())
  if (text(session.measurementMethod).toLowerCase() !== "counter") {
    return [[`Ideal weight at ${at}`, `${Number((pieces * number(session.pieceWeightGrams) / 1000).toFixed(3))} kg`]]
  }
  return [
    [`Ideal count at ${at}`, `${pieces} pcs`],
    ...(session.startCount == null ? [] : [["Machine counter should read", String(number(session.startCount) + pieces)]] as Array<[string, string]>),
  ]
}

function Register({ rows: sessionRows, floor, now, onAction, onDetail }: { rows: Row[]; floor: ProductionFloorCode; now: Date; onAction: (action: Action, row: Row) => void; onDetail: (row: Row) => void }) {
  const phone = useIsPhone()
  const [shown, setShown] = useState(rowBatch)
  const more = sessionRows.length > shown ? <Button className="h-11" variant="outline" onClick={() => setShown(shown + rowBatch)}>Show more ({sessionRows.length - shown} left)</Button> : null
  const sessionView = (row: Row) => {
    const status = sessionOperationalStatus(row, floor, now)
    const closingRequired = status === "closing_required"
    const closeDowntime = Boolean(row.hasOpenDowntime && !row.hasOpenBreakdownDowntime)
    const pending = outputPending(row)
    const badges = <><Badge variant={closingRequired ? "destructive" : status === "open" ? "default" : "secondary"}>{pending ? "Weight Pending" : titleCase(status)}</Badge>{rows(row.downtimeEvents).some((event) => event.accident) ? <StatusBadge tone="warning" value="Accident" /> : null}</>
    const action = closingRequired ? <Button className="h-9 whitespace-nowrap" variant={closeDowntime ? "destructive" : "default"} onClick={(event) => { event.stopPropagation(); onAction(closeDowntime ? "downtimeEnd" : "end", row) }}>{closeDowntime ? "Close downtime" : "Close session"}</Button> : status === "closed" ? <Button className="h-9 whitespace-nowrap" variant={pending ? "default" : "outline"} onClick={(event) => { event.stopPropagation(); onAction("correctClose", row) }}><Pencil />{pending ? "Complete weight" : "Correct"}</Button> : null
    return { closingRequired, pending, badges, action }
  }
  if (phone) return <div className="grid gap-3">
    <RecordCardList>{sessionRows.slice(0, shown).map((row) => {
      const { closingRequired, pending, badges, action } = sessionView(row)
      return <RecordCard key={text(row.id)} tone={closingRequired ? "warning" : "default"} onSelect={() => onDetail(row)} title={machine(row)} badges={badges} description={`${job(row)} · ${part(row)} · Setup ${setup(row)}`} action={action} fields={[
        { label: "Operator", value: text(row.operatorName) || text(row.operatorCode) || "-" },
        { label: "Date · Shift", value: `${formatIstDate(text(row.productionDate))} · ${text(row.shift)}` },
        { label: "Started", value: formatIstTime(text(row.startedAt)) },
        { label: "Good", value: pending ? "Pending" : number(row.goodPieces) },
        { label: "Rejected", value: number(row.rejectedPieces) },
        { label: "Downtime", value: `${number(row.downtimeMinutes)} min` },
      ]} />
    })}</RecordCardList>
    {more}
    {sessionRows.length ? null : <StandardState title="No sessions found" description="Change the search or status filter." />}
  </div>
  return <div className="grid gap-3"><ScrollableTable headers={["Session", "Date", "Machine", "Job Card", "Part Number", "Operator", "Shift", "Start time", "Start count", "Target", "Hourly target", "Produced", "Rejected", "Good", "Downtime", "Action"]}>{sessionRows.slice(0, shown).map((row) => {
    const { closingRequired, pending, badges, action } = sessionView(row)
 return <TableRow key={text(row.id)} className={`cursor-pointer ${closingRequired ? "bg-[var(--color-warning-bg)] hover:bg-[var(--color-warning-bg)] dark:hover:bg-[var(--color-warning-bg)]" : ""}`} onClick={() => onDetail(row)}><TableCell><div className="font-mono text-xs font-medium">{text(row.sessionReference) || text(row.id).slice(0, 8)}</div><div className="mt-1 flex flex-wrap gap-1">{badges}</div></TableCell><TableCell className="whitespace-nowrap">{formatIstDate(text(row.productionDate))}</TableCell><TableCell className="font-medium">{machine(row)}</TableCell><TableCell>{job(row)}</TableCell><TableCell>{part(row)}<div className="text-xs text-muted-foreground">Setup {setup(row)}</div></TableCell><TableCell>{text(row.operatorCode)}<div className="text-xs text-muted-foreground">{text(row.operatorName)}</div></TableCell><TableCell>{text(row.shift)}</TableCell><TableCell className="whitespace-nowrap tabular-nums">{formatIstTime(text(row.startedAt))}</TableCell><TableCell className="text-right tabular-nums">{text(row.measurementMethod).toLowerCase() === "counter" && row.startCount != null ? number(row.startCount) : "-"}</TableCell><TableCell className="text-right tabular-nums">{sessionTargetLabel(row)}</TableCell><TableCell className="text-right tabular-nums">{hourlyTargetLabel(row)}</TableCell><TableCell className="text-right tabular-nums">{pending ? "Pending" : number(row.totalPieces)}</TableCell><TableCell className="text-right tabular-nums">{number(row.rejectedPieces)}</TableCell><TableCell className="text-right font-medium tabular-nums">{pending ? "Pending" : number(row.goodPieces)}</TableCell><TableCell className="text-right tabular-nums">{number(row.downtimeMinutes)} min</TableCell><TableCell>{action ?? "-"}</TableCell></TableRow>
  })}</ScrollableTable>{more}</div>
}

function EventLog({ rows }: { rows: Row[] }) {
  return <ScrollableTable headers={["Time", "Session", "Machine", "Event", "Entered by", "Details", "Qty / Min"]}>{rows.map((row, index) => <TableRow key={`${text(row.eventId)}-${index}`}><TableCell className="whitespace-nowrap text-xs">{formatDateTime(row.eventTime)}</TableCell><TableCell className="font-mono text-xs">{text(row.sessionReference)}</TableCell><TableCell>{text(row.machineNumber)}</TableCell><TableCell><Badge variant="outline">{titleCase(row.eventType)}</Badge></TableCell><TableCell>{titleCase(row.enteredRole)}<div className="text-xs text-muted-foreground">{text(row.enteredByName) || "-"}</div></TableCell><TableCell>{sessionTimelineDetail(row)}</TableCell><TableCell className="text-right tabular-nums">{number(row.quantity) || number(row.durationMinutes) || "-"}</TableCell></TableRow>)}</ScrollableTable>
}

function SessionTimeline({ rows, loading, error }: { rows: Row[]; loading: boolean; error: string }) {
  if (loading) return <StandardState variant="loading" title="Loading session timeline…" description="Retrieving saved production and downtime events." />
  if (error) return <StandardState variant="error" title="Session timeline could not be loaded" description={error} />
  if (!rows.length) {
    return <div className="grid min-h-32 place-items-center rounded-md border text-muted-foreground">No session events yet.</div>
  }
  return <div className="min-h-0 flex-1 overflow-y-auto rounded-md border">{rows.map((row, index) => {
    const detail = sessionTimelineDetail(row)
    const quantity = number(row.quantity) || number(row.durationMinutes)
    return <div key={`${text(row.eventId)}-${index}`} className="grid min-w-0 gap-3 border-b p-3 last:border-b-0 sm:grid-cols-2 lg:grid-cols-[10rem_11rem_minmax(9rem,1fr)_minmax(12rem,1.4fr)_5rem] lg:items-center">
      <div><div className="text-xs text-muted-foreground lg:hidden">Time</div><div className="whitespace-nowrap text-xs">{formatDateTime(row.eventTime)}</div></div>
      <div><div className="text-xs text-muted-foreground lg:hidden">Event</div><Badge variant="outline">{titleCase(row.eventType)}</Badge></div>
      <div className="min-w-0"><div className="text-xs text-muted-foreground lg:hidden">Entered by</div><div>{titleCase(row.enteredRole)}</div><div className="truncate text-xs text-muted-foreground">{text(row.enteredByName) || "-"}</div></div>
      <div className="min-w-0"><div className="text-xs text-muted-foreground lg:hidden">Details</div><div className="break-words">{detail}</div></div>
      <div><div className="text-xs text-muted-foreground lg:hidden">Qty / Min</div><div className="tabular-nums lg:text-right">{quantity || "-"}</div></div>
    </div>
  })}</div>
}

function ScrollableTable({ headers, children }: { headers: string[]; children: React.ReactNode }) {
 return <div className="rounded-md border min-w-0"><OperationalTable containerClassName="max-h-[65vh]"><TableHeader className="sticky top-0 z-10 bg-background"><TableRow>{headers.map((header) => <TableHead key={header}>{header}</TableHead>)}</TableRow></TableHeader><TableBody>{children}</TableBody></OperationalTable></div>
}

function ActionSheet({ action, target, floor, breakSchedule, signedInPerson, signedInStarter, signedInRoles, workerOptions, machinistOptions, control, saving, message, onOpenChange, onSave }: { action: Action | null; target: Row | null; floor: ProductionFloorCode; breakSchedule: ProductionBreak[] | null; signedInPerson: { code: string; name: string } | null; signedInStarter: { code: string; name: string } | null; signedInRoles: EntryRole[]; workerOptions: WorkerOption[]; machinistOptions: Array<{ code: string; name: string }>; control: Row; saving: boolean; message: string; onOpenChange: (open: boolean) => void; onSave: (entryType: string, payload: Row) => void }) {
  const defaults = productionSessionActionDefaults(floor, new Date(), {
    action: action === "downtime" || action === "accident" ? "downtime" : undefined,
    productionDate: text(target?.productionDate),
    shift: text(target?.shift),
  })
  const [operatorCode, setOperatorCode] = useState("")
  const operator = workerOptions.find((worker) => worker.code === operatorCode)
  const storedMethod = text(target?.measurementMethod)
  // Forging has both kinds of machine: the starter must pick one, nothing is pre-selected.
  const pickMethod = action === "start" && floor === "forging"
  const [method, setMethod] = useState<"weight" | "counter" | "">(
    pickMethod ? "" : storedMethod === "weight" || storedMethod === "counter"
      ? storedMethod
      : floor === "cnc" ? "counter" : "weight"
  )
  const actualNow = istDateTimeInputValue(new Date())
  const [startAt, setStartAt] = useState(
    (action === "lateDowntime" || action === "correctStart") && text(target?.startedAt)
      ? istDateTimeInputValue(text(target?.startedAt))
      : text(target?.carriedStartAt)
      ? istDateTimeInputValue(text(target?.carriedStartAt))
      : defaults.startAt
  )
  const [endAt, setEndAt] = useState(
    (action === "correctClose" || action === "lateDowntime") && text(target?.endedAt)
      ? istDateTimeInputValue(text(target?.endedAt))
      : action === "downtimeEnd" || action === "carryResolve"
      ? actualNow
      : defaults.endAt
  )
  const [startCount, setStartCount] = useState(action === "correctStartCount" ? text(target?.startCount) : "")
  const [correctWeight, setCorrectWeight] = useState("")
  const [endCount, setEndCount] = useState(action === "correctClose" ? text(target?.endCount) : "")
  const weighingsPending = action === "end" || (action === "correctClose" && outputPending(target ?? {}))
  const [weighingsDraft, setWeighingsDraft] = useState<WeighingsDraft>(() =>
    (weighingsPending ? readWeighingsDraft(text(target?.id)) : null) ??
    { added: action === "correctClose" ? savedWeighings(target ?? {}) : [], entry: emptyWeighingEntry }
  )
  const changeWeighings = (draft: WeighingsDraft) => {
    setWeighingsDraft(draft)
    if (weighingsPending) writeWeighingsDraft(text(target?.id), draft)
  }
  const [endReason, setEndReason] = useState<string>(action === "correctClose" ? text(target?.endReason) || defaults.endReason : defaults.endReason)
  // Release awaiting material only when RM is received less (or an earlier setup is unfinished).
  const materialReleaseAllowed = !text(target?.materialReleaseBlockedReason)
  const endReasons = productionSessionEndReasons.filter(({ value }) => materialReleaseAllowed || value !== "awaiting_material")
  const correctionEndReasons = text(target?.endReason) === "awaiting_material"
    ? productionSessionEndReasons.filter(({ value }) => value === "awaiting_material" || value === "item_complete")
    : endReasons.filter(({ value }) => text(target?.endReason) !== "item_complete" || value !== "awaiting_material")
  const releasesMachineOnCorrection = action === "correctClose" && endReason === "awaiting_material" && text(target?.endReason) !== "awaiting_material"
  const [downtimeEndOutcome, setDowntimeEndOutcome] = useState<
    "resolved" | "shift_end_unresolved"
  >("resolved")
  const [selectedRole, setSelectedRole] = useState<EntryRole | "">("")
  const departmentRoles = signedInRoles.filter((candidate) =>
    action === "end" ||
    action === "correctClose" ||
    action === "correctStart" ||
    action === "correctStartCount" ||
    action === "correctPieceWeight" ||
    action === "downtime" || action === "accident" ||
    action === "lateDowntime" ||
    candidate === "shop_floor" ||
    candidate === "quality"
  )
  const allowedRoles = signedInPerson && !departmentRoles.length
    ? ["authorized_staff" as const]
    : departmentRoles
  const role = allowedRoles.includes(selectedRole as EntryRole)
    ? selectedRole
    : allowedRoles.length === 1 ? allowedRoles[0]! : ""
  const [reason, setReason] = useState(text(target?.carriedReasonCode))
  const [accidentDescription, setAccidentDescription] = useState("")
  const [accidentRemarks, setAccidentRemarks] = useState("")
  const [accidentOptions, setAccidentOptions] = useState<AccidentStoreOptions>({ units: [], consumables: [] })
  const [accidentOptionsError, setAccidentOptionsError] = useState("")
  const [accidentOptionsLoading, setAccidentOptionsLoading] = useState(action === "accident")
  const [unitToAdd, setUnitToAdd] = useState("")
  const [lostUnitIds, setLostUnitIds] = useState<string[]>([])
  const [consumableToAdd, setConsumableToAdd] = useState("")
  const [consumableQuantity, setConsumableQuantity] = useState("")
  const [usedConsumables, setUsedConsumables] = useState<Array<{ itemTypeId: string; quantity: number }>>([])
  useEffect(() => {
    if (action !== "accident") return
    let active = true
    void api("/api/production-accident-store-options")
      .then((body) => {
        if (active) setAccidentOptions({
          units: Array.isArray(body.units) ? body.units as AccidentStoreOptions["units"] : [],
          consumables: Array.isArray(body.consumables) ? body.consumables as AccidentStoreOptions["consumables"] : [],
        })
      })
      .catch((cause) => { if (active) setAccidentOptionsError(cause instanceof Error ? cause.message : "Store choices could not be loaded.") })
      .finally(() => { if (active) setAccidentOptionsLoading(false) })
    return () => { active = false }
  }, [action])
  const [typeCode, setTypeCode] = useState("")
  const [remark, setRemark] = useState("")
  const [quantity, setQuantity] = useState("")
  const [correctionReason, setCorrectionReason] = useState("")
  const [downtimeEventId, setDowntimeEventId] = useState("")
  const [downtimeChange, setDowntimeChange] = useState<"none" | "edit" | "reverse">("none")
  const [downtimeStart, setDowntimeStart] = useState("")
  const [downtimeEnd, setDowntimeEnd] = useState("")
  const [downtimeReasonCode, setDowntimeReasonCode] = useState("")
  const [resetByCode, setResetByCode] = useState("")
  const [settingIssue, setSettingIssue] = useState("")
  const reasonOptions = masterOptions(control.rejectionReasonMasterRows, ["rejectionReason", "reason", "name", "description"])
  const downtimeReasonOptions = downtimeOptions(control)
  const typeOptions = masterOptions(control.rejectionTypeMasterRows, ["typeOfRejection", "rejectionType", "name"])
  const remarkOptions = masterOptions(control.rejectionRemarkMasterRows, ["rejectionRemark", "remark", "name"])
  if (!target) return null
  const plan = target
  const pieceWeight = productionPieceWeightGrams(plan)
  const sessionId = text(target.id)
  const selectedReason = reasonOptions.find((item) => item.code === reason)
  const selectedDowntimeReason = downtimeReasonOptions.find((item) => item.code === reason)
  const openDowntime = rows(target.downtimeEvents).find((event) => !text(event.endedAt))
  const stopReason = action === "lateDowntime" ? { code: reason, name: selectedDowntimeReason?.label ?? "" }
    : action === "downtimeEnd" ? { code: text(openDowntime?.reasonCode), name: text(openDowntime?.reasonName) }
    : action === "carryResolve" ? { code: text(target.reasonCode), name: text(target.reasonName) }
    : null
  // Machine Setting (DC063) stop = re-setting: record who re-set the machine and what the issue was.
  const needsSettingFix = Boolean(stopReason && (stopReason.code === "DC063" || /machine setting/i.test(stopReason.name))) &&
    !(action === "downtimeEnd" && downtimeEndOutcome !== "resolved")
  const resetBy = machinistOptions.find((person) => person.code === resetByCode)
  const settingFix = needsSettingFix ? { resetByCode, resetByName: resetBy?.name, settingIssue: settingIssue.trim() } : {}
  const settingFixReady = !needsSettingFix || Boolean(resetBy && settingIssue.trim())
  const correctableDowntime = rows(target.downtimeEvents).filter((event) =>
    text(event.endedAt) && text(event.endOutcome) !== "shift_end_unresolved" &&
    !event.breakdownLinked
  )
  const selectedDowntime = correctableDowntime.find((event) => text(event.id) === downtimeEventId)
  const correctedDowntimeReason = downtimeReasonCode === text(selectedDowntime?.reasonCode)
    ? text(selectedDowntime?.reasonName)
    : downtimeReasonOptions.find((item) => item.code === downtimeReasonCode)?.label || ""
  const downtimeCorrection = downtimeChange !== "none" && selectedDowntime
    ? {
        action: downtimeChange,
        eventId: downtimeEventId,
        expectedUpdatedAt: text(selectedDowntime.updatedAt),
        ...(downtimeChange === "edit" ? {
          startedAt: istDateTimeInputToIso(downtimeStart),
          endedAt: istDateTimeInputToIso(downtimeEnd),
          reasonCode: downtimeReasonCode,
          reasonName: correctedDowntimeReason,
        } : {}),
      }
    : undefined
  const selectDowntime = (id: string) => {
    const event = correctableDowntime.find((item) => text(item.id) === id)
    setDowntimeEventId(id)
    setDowntimeChange("none")
    setDowntimeStart(event ? istDateTimeInputValue(text(event.startedAt)) : "")
    setDowntimeEnd(event ? istDateTimeInputValue(text(event.endedAt)) : "")
    setDowntimeReasonCode(text(event?.reasonCode))
  }
  const selectedType = typeOptions.find((item) => item.code === typeCode)
  const selectedRemark = remarkOptions.find((item) => item.code === remark)
  const startAtIso = istDateTimeInputToIso(startAt)
  const endAtIso = istDateTimeInputToIso(endAt)
  const previewShift = startAtIso ? productionShiftAt(floor, new Date(startAtIso)) : null
  const cycleTimeSeconds = cycleSeconds(plan)
  const startTarget = action === "start" && previewShift && startAtIso && breakSchedule && cycleTimeSeconds > 0
    ? productionSessionShiftTarget({
        ...previewShift, productionFloorCode: floor, startedAt: new Date(startAtIso),
        cycleTimeSeconds, breaks: breakSchedule, downtime: [],
      }) : null
  const weighed = weighingsFromDraft(weighingsDraft)
  const hasWeight = !weighed.error && weighed.weighings.length > 0
  const weightBlank = !weighed.error && !weighed.weighings.length
  const submit = () => {
    if (action === "start") onSave("production_session_start", { machine: machine(plan), jobCard: job(plan), setupNo: setup(plan), operatorCode: operator?.code, measurementMethod: method, startCount: method === "counter" && !text(plan.carriedStartCount) ? number(startCount) : undefined, startedAt: startAtIso, cycleTime: cycleTimeSeconds, pieceWeightGrams: pieceWeight })
    if (action === "end") onSave("production_session_close", { sessionId, enteredRole: role, endedAt: endAtIso, endReason, endCount: method === "counter" ? number(endCount) : undefined, weighings: method === "weight" && weighed.weighings.length ? weighed.weighings : undefined })
    if (action === "correctClose") onSave("production_session_correct", { sessionId, correctionReason, enteredRole: role, expectedRowVersion: number(target.rowVersion), endedAt: endAtIso, endReason, endCount: method === "counter" ? number(endCount) : undefined, weighings: method === "weight" && weighed.weighings.length ? weighed.weighings : undefined, downtimeCorrection })
    if (action === "correctStart") onSave("production_session_correct", { sessionId, correctionType: "start", correctionReason, enteredRole: role, expectedRowVersion: number(target.rowVersion), startedAt: startAtIso })
    if (action === "correctStartCount") onSave("production_session_correct", { sessionId, correctionType: "start_count", correctionReason, enteredRole: role, expectedRowVersion: number(target.rowVersion), startCount: Number(startCount) })
    if (action === "correctPieceWeight") onSave("production_session_correct", { sessionId, correctionType: "piece_weight", correctionReason, enteredRole: role, expectedRowVersion: number(target.rowVersion), pieceWeightGrams: correctedWeight })
    if (action === "downtime") onSave("production_session_downtime_start", { sessionId, enteredRole: role, startedAt: startAtIso, reasonCode: reason, reasonName: selectedDowntimeReason?.label || text(target.carriedReasonName) })
    if (action === "accident") onSave("production_session_accident_start", { sessionId, enteredRole: role, startedAt: startAtIso, reasonCode: reason, reasonName: selectedDowntimeReason?.label, accident: { description: accidentDescription.trim(), remarks: accidentRemarks.trim(), lostUnitIds, consumables: usedConsumables } })
    if (action === "lateDowntime") onSave("production_session_downtime", { sessionId, correctionReason, enteredRole: role, startedAt: startAtIso, endedAt: endAtIso, reasonCode: reason, reasonName: selectedDowntimeReason?.label, ...settingFix })
    if (action === "downtimeEnd") onSave("production_session_downtime_end", { sessionId, endedAt: endAtIso, endOutcome: downtimeEndOutcome, ...settingFix })
    if (action === "carryResolve") onSave("production_session_downtime_carry_resolve", { eventId: target.eventId, resolvedAt: endAtIso, ...settingFix })
    if (action === "rejection") onSave("production_session_rejection", { sessionId, quantity: number(quantity), typeCode, typeName: selectedType?.label, reasonCode: reason, reasonName: selectedReason?.label, remarkCode: remark, remarkName: selectedRemark?.label })
    if (action === "lateRejection") onSave("production_session_rejection", { sessionId, correctionReason, quantity: number(quantity), typeCode, typeName: selectedType?.label, reasonCode: reason, reasonName: selectedReason?.label, remarkCode: remark, remarkName: selectedRemark?.label })
  }
  const weightCloseIsValid = hasWeight || (endReason !== "awaiting_material" && weightBlank)
  const correctedStartCount = Number(startCount)
  const correctedTotal = number(target.endCount) - correctedStartCount
  const countError = startCount.trim() === "" || !Number.isSafeInteger(correctedStartCount) || correctedStartCount < 0
    ? "Enter a whole number of 0 or more."
    : text(target.status) === "closed" && correctedTotal < number(target.rejectedPieces)
    ? "Start count cannot exceed the end count minus recorded rejected pieces."
    : ""
  const correctedWeight = Math.round(Number(correctWeight) * 1000) / 1000
  const netKg = text(target.netWeightKg) ? number(target.netWeightKg) : null
  const reweighedTotal = netKg !== null && correctedWeight > 0 ? Math.floor((Math.round(netKg * 1000) * 1000) / Math.round(correctedWeight * 1000)) : 0
  const weightError = !(correctedWeight > 0) || !Number.isFinite(correctedWeight) ? "Enter the correct weight of one piece in grams."
    : correctedWeight === number(target.pieceWeightGrams) ? "This is the weight already saved in this session."
    : netKg !== null && reweighedTotal < number(target.rejectedPieces) ? "This weight gives fewer pieces than the recorded rejected pieces."
    : ""
  const valid = action === "start" ? Boolean(signedInStarter && operator && startAtIso && method && pieceWeight > 0 && (method === "weight" || startCount || text(plan.carriedStartCount)))
    : action === "correctStart" ? Boolean(role && correctionReason.trim() && startAtIso)
    : action === "correctStartCount" ? Boolean(role && correctionReason.trim() && method === "counter" && !countError && correctedStartCount !== number(target.startCount))
    : action === "correctPieceWeight" ? Boolean(role && correctionReason.trim() && !weightError)
    : action === "end" ? Boolean(role && endAtIso && endReason && (method === "counter" ? endCount : weightCloseIsValid))
    : action === "correctClose" ? Boolean(role && correctionReason && endAtIso && endReason && (method === "counter" ? endCount : (hasWeight || (endReason !== "awaiting_material" && outputPending(target) && downtimeCorrection && weightBlank))) && (downtimeChange === "none" || (selectedDowntime && (downtimeChange === "reverse" || (istDateTimeInputToIso(downtimeStart) && istDateTimeInputToIso(downtimeEnd) && correctedDowntimeReason)))))
    : action === "downtime" ? Boolean(reason && startAtIso && role)
    : action === "accident" ? Boolean(reason && startAtIso && role && accidentDescription.trim())
    : action === "lateDowntime" ? Boolean(correctionReason && reason && startAtIso && endAtIso && role && settingFixReady)
    : action === "downtimeEnd" || action === "carryResolve" ? Boolean(endAtIso && settingFixReady)
    : action === "rejection" ? Boolean(typeCode && reason && remark && number(quantity) > 0)
    : action === "lateRejection" ? Boolean(correctionReason && typeCode && reason && remark && number(quantity) > 0)
    : false
  const sheetTitle = action === "downtime" ? "Start downtime"
    : action === "correctStart" ? "Correct start date / time"
    : action === "correctStartCount" ? "Correct start count"
    : action === "correctPieceWeight" ? "Correct piece weight"
    : action === "accident" ? "Record accident"
    : action === "lateDowntime" ? "Add missed downtime"
    : action === "downtimeEnd" ? "Close downtime"
    : action === "carryResolve" ? "Resolve carried downtime"
    : action === "lateRejection" ? "Add missed rejection"
    : action === "correctClose" ? outputPending(target) ? downtimeCorrection ? "Correct downtime" : "Complete session weight" : "Correct closed session"
    : `${titleCase(action)} production session`
  const saveLabel = action === "downtime" ? "Start downtime"
    : action === "correctStart" || action === "correctStartCount" || action === "correctPieceWeight" ? "Save correction"
    : action === "accident" ? "Record accident and start downtime"
    : action === "lateDowntime" ? "Add downtime"
    : action === "downtimeEnd" ? "Close downtime"
    : action === "carryResolve" ? "Mark resolved"
    : action === "lateRejection" ? "Add rejection"
    : action === "correctClose" ? releasesMachineOnCorrection ? "Save correction and release machine" : outputPending(target) && weightBlank ? "Save downtime correction" : "Save correction"
    : action === "end" && endReason === "awaiting_material" ? "End session and release machine"
    : `Save ${titleCase(action)}`
  return <Sheet open={Boolean(action)} onOpenChange={onOpenChange}><StandardDrawerContent side="right" title={sheetTitle} description={`${machine(target)} · ${job(target)} · ${part(target)} · Setup ${setup(target)}`} className="!w-full overflow-y-auto sm:!max-w-2xl"><div className="grid min-w-0 gap-4 px-6 [&_[data-slot=searchable-select]]:w-full">
    {action !== "start" ? <Field label="Entered by"><Input readOnly value={signedInPerson ? [signedInPerson.code, signedInPerson.name].filter(Boolean).join(" · ") : "Signed-in account name required"} /></Field> : null}
    {action === "correctStart" ? <>
      <IstDateTimeField label="Start date / time (IST)" value={startAt} onChange={setStartAt} />
      <EntryRoleField label="Entry role" roles={allowedRoles} value={role} onChange={setSelectedRole} />
      <Field label="Correction reason"><Textarea value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Explain why the start date or time was wrong" /></Field>
      <p className="text-sm text-muted-foreground">Shift and Production Date follow the corrected start. Production quantities, end time and Item Complete status stay unchanged. Runtime, target and efficiency are recalculated; the original Session Reference remains in history.</p>
    </> : null}
    {action === "correctStartCount" ? <FieldGroup>
      <Field label="Current start count"><Input readOnly value={text(target.startCount)} /></Field>
      <Field label="Correct start count">
        <Input type="number" inputMode="numeric" min="0" step="1" value={startCount} aria-invalid={Boolean(countError)} aria-describedby="start-count-preview" onChange={(event) => setStartCount(event.target.value)} />
      </Field>
      <p id="start-count-preview" className="text-sm text-muted-foreground" role="status">
        {countError || (text(target.status) === "closed"
          ? `End count ${number(target.endCount)} − start count ${correctedStartCount} = ${correctedTotal} produced. After ${number(target.rejectedPieces)} rejected: ${correctedTotal - number(target.rejectedPieces)} good pieces.`
          : "Output will be calculated from this start count when the session ends.")}
      </p>
      {text(target.carriedFromSessionId) ? <p className="text-sm text-muted-foreground">This replaces the carried start count for this session only.</p> : null}
      <EntryRoleField label="Entry role" roles={allowedRoles} value={role} onChange={setSelectedRole} />
      <Field label="Correction reason"><Textarea value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Explain why the start count was wrong" /></Field>
    </FieldGroup> : null}
    {action === "correctPieceWeight" ? <FieldGroup>
      <Field label="Piece weight saved in this session (g)"><Input readOnly value={text(target.pieceWeightGrams)} /></Field>
      <Field label="Correct piece weight (g)">
        <Input type="number" inputMode="decimal" min="0.001" step="0.001" value={correctWeight} aria-invalid={Boolean(correctWeight && weightError)} aria-describedby="piece-weight-preview" onChange={(event) => setCorrectWeight(event.target.value)} />
      </Field>
      <p id="piece-weight-preview" className="text-sm text-muted-foreground" role="status">
        {weightError || (netKg === null
          ? "Pieces will be calculated from this weight when the output weight is entered."
          : `${netKg} kg ÷ ${correctedWeight} g = ${reweighedTotal.toLocaleString("en-IN")} produced. Good pieces change from ${number(target.goodPieces).toLocaleString("en-IN")} to ${(reweighedTotal - number(target.rejectedPieces)).toLocaleString("en-IN")}.`)}
      </p>
      <p className="text-sm text-muted-foreground">Only this session changes; the weight on the scale stays as recorded. If earlier setups also need it, correct them first.</p>
      <EntryRoleField label="Entry role" roles={allowedRoles} value={role} onChange={setSelectedRole} />
      <Field label="Correction reason"><Textarea value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Explain why the piece weight was wrong" /></Field>
    </FieldGroup> : null}
    {action === "start" ? <>
      <Field label="Started by">
        <Input readOnly value={signedInStarter
          ? [signedInStarter.code, signedInStarter.name].filter(Boolean).join(" · ")
          : "Signed-in account name required"} />
      </Field>
      <Field label="Operator (Worker)">
        <SearchableSelect value={operatorCode} onChange={(event) => setOperatorCode(event.target.value)}>
          <option value="">{workerOptions.length ? "Select Worker" : "No active Workers in this production unit"}</option>
          {workerOptions.map((worker) => <option key={worker.code} value={worker.code}>{workerOptionLabel(worker)}</option>)}
        </SearchableSelect>
      </Field>
      <IstDateTimeField label="Start time (IST)" value={startAt} onChange={setStartAt} />
      <div className="rounded-md bg-muted p-3 text-sm" role="status">
        <div>Target through shift end: <b>{startTarget ? sessionTargetLabel({ ...plan, ...startTarget, pieceWeightGrams: pieceWeight }) : "Unavailable"}</b></div>
        <p className="mt-1 text-muted-foreground">{startTarget
          ? `${startTarget.targetRuntimeMinutes} productive minutes until ${formatIstTime(startTarget.targetEndAt)} IST, after scheduled breaks. Recorded downtime reduces this target.`
          : "A valid start time, cycle standard and loaded break schedule are required."}</p>
      </div>
      {pickMethod ? <div className="grid gap-1.5 text-sm" role="group" aria-label="Production method">
        <span className="font-medium">Production method</span>
        <div className="grid grid-cols-2 gap-2">
          {([["weight", "By weight"], ["counter", "By counter"]] as const).map(([value, label]) => <Button key={value} type="button" className="h-11" variant={method === value ? "default" : "outline"} aria-pressed={method === value} onClick={() => setMethod(value)}>{label}</Button>)}
        </div>
        {method ? null : <p className="text-muted-foreground">Choose how this session&apos;s output will be recorded.</p>}
      </div> : <Field label="Production method"><NativeSelect value={method} onChange={(event) => setMethod(event.target.value as "weight" | "counter")}><NativeSelectOption value="weight">Weight at session end</NativeSelectOption>{productionFloorUsesMachineCounter(floor) ? <NativeSelectOption value="counter">Machine counter</NativeSelectOption> : null}</NativeSelect></Field>}
      {method === "counter" ? text(plan.carriedStartCount) ? <div className="rounded-md bg-muted p-3 text-sm">Start count carried from the previous matching session: <b>{text(plan.carriedStartCount)}</b></div> : <Field label="Machine start count"><Input inputMode="numeric" type="number" min="0" value={startCount} onChange={(event) => setStartCount(event.target.value)} /></Field> : null}
      <div className="rounded-md bg-muted p-3 text-sm">Shift and production date are automatic: <b>{previewShift?.shift ?? "Outside shift"} · {formatCalendarDate(previewShift?.productionDate) || "-"}</b></div>
    </> : null}
    {action === "end" ? <><IstDateTimeField label="End time (IST)" value={endAt} onChange={setEndAt} /><Field label="End reason"><NativeSelect value={endReason} onChange={(event) => setEndReason(event.target.value)} aria-describedby={endReason === "awaiting_material" ? "session-material-release-help" : undefined}>{endReasons.map(({ label, value }) => <NativeSelectOption key={value} value={value}>{label}</NativeSelectOption>)}</NativeSelect></Field>{endReason === "awaiting_material" ? <p id="session-material-release-help" role="status" className="text-sm text-muted-foreground">Save actual output and release the machine assigned to this setup. Remaining work waits for more RM or upstream good output. The setup stays unfinished and the RM shortage stays recorded.</p> : null}<EntryRoleField label="Entry role" roles={allowedRoles} value={role} onChange={setSelectedRole} /><div className="rounded-md bg-muted p-3 text-sm">Production method: <b>{method === "counter" ? "Machine counter" : "Weight"}</b></div>{method === "counter" ? <Field label="Machine end count"><Input inputMode="numeric" type="number" min="0" value={endCount} onChange={(event) => setEndCount(event.target.value)} /></Field> : <><WeighingsField draft={weighingsDraft} pieceWeightGrams={number(target?.pieceWeightGrams)} onChange={changeWeighings} /><p className="text-sm text-muted-foreground">{endReason === "awaiting_material" ? "Enter the weight before releasing the machine." : "Weighing not ready? Leave the weight blank and close now; add it later with Complete session weight."} More than one load on the scale? Enter each load and press Add.</p></>}</> : null}
    {action === "correctClose" ? <><IstDateTimeField label="End time (IST)" value={endAt} onChange={setEndAt} /><Field label="End reason"><NativeSelect value={endReason} onChange={(event) => setEndReason(event.target.value)} aria-describedby={releasesMachineOnCorrection ? "session-correction-material-release-help" : undefined}>{correctionEndReasons.map(({ label, value }) => <NativeSelectOption key={value} value={value}>{label}</NativeSelectOption>)}</NativeSelect></Field>{text(target?.endReason) === "awaiting_material" && endReason === "item_complete" ? <p role="status" className="text-sm text-muted-foreground">Saving marks this released setup Item Complete. Use this only when Awaiting material was chosen by mistake and the item is finished.</p> : null}{releasesMachineOnCorrection ? <p id="session-correction-material-release-help" role="status" className="text-sm text-muted-foreground">Saving releases this setup&apos;s machine; recorded output and remaining work stay saved. More RM or upstream good output is required to restart. A later session or changed assignment blocks the release.</p> : null}<EntryRoleField label="Entry role" roles={allowedRoles} value={role} onChange={setSelectedRole} /><div className="rounded-md bg-muted p-3 text-sm">Production method: <b>{method === "counter" ? "Machine counter" : "Weight"}</b></div>{method === "counter" ? <Field label="Machine end count"><Input inputMode="numeric" type="number" min="0" value={endCount} onChange={(event) => setEndCount(event.target.value)} /></Field> : <><WeighingsField draft={weighingsDraft} pieceWeightGrams={number(target?.pieceWeightGrams)} onChange={changeWeighings} /><p className="text-sm text-muted-foreground">More than one load on the scale? Enter each load and press Add.</p></>}<Field label="Correction remark"><Input value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Explain the session or downtime correction" /></Field></> : null}
 {action === "downtime" ? <><EntryRoleField label="Department / role" roles={allowedRoles} value={role} onChange={setSelectedRole} />{text(target.carriedReasonName) ? <div className="rounded-md bg-[var(--color-warning-bg)] p-3 text-sm "><div className="text-xs text-muted-foreground">Continuing carried problem</div><div className="font-medium">{reason} · {text(target.carriedReasonName)}</div></div> : <Field label="Downtime reason"><MasterSelect value={reason} options={downtimeReasonOptions} onChange={setReason} placeholder="Select downtime reason" /></Field>}<IstDateTimeField label="Downtime starts (IST)" value={startAt} onChange={setStartAt} /><p className="text-sm text-muted-foreground">Close this downtime with an actual end time before resuming production or ending the session.</p></> : null}
    {action === "accident" ? <>
      <EntryRoleField label="Department / role" roles={allowedRoles} value={role} onChange={setSelectedRole} />
      <Field label="Downtime reason"><MasterSelect value={reason} options={downtimeReasonOptions} onChange={setReason} placeholder="Select downtime reason" /></Field>
      <IstDateTimeField label="Accident / downtime starts (IST)" value={startAt} onChange={setStartAt} />
      <Field label="What happened"><Textarea value={accidentDescription} onChange={(event) => setAccidentDescription(event.target.value)} placeholder="For example, wrong side of the part clamped or operator mistake" rows={3} /></Field>
      <FormField><FieldLabel htmlFor="accident-remarks">Remarks (optional)</FieldLabel><Textarea id="accident-remarks" value={accidentRemarks} onChange={(event) => setAccidentRemarks(event.target.value)} placeholder="Additional notes about the accident" rows={3} /></FormField>
      <div className="grid gap-2 rounded-md border p-3">
        <div className="font-medium">Lost Non Consumable Unit IDs (optional)</div>
        <p className="text-xs text-muted-foreground">Leave blank if nothing was broken or lost. Selected Unit IDs are removed from company stock when this accident is saved.</p>
        {accidentOptionsLoading ? <p className="text-sm text-muted-foreground">Loading Store items…</p> : null}
        {accidentOptionsError ? <p role="alert" className="text-sm text-destructive">{accidentOptionsError} You can still save the report without Store items.</p> : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1"><Field label="Unit ID"><SearchableSelect value={unitToAdd} onChange={(event) => setUnitToAdd(event.target.value)} disabled={accidentOptionsLoading}><option value="">Select Unit ID</option>{accidentOptions.units.filter((unit) => !lostUnitIds.includes(unit.assetCode)).map((unit) => <option key={unit.assetCode} value={unit.assetCode}>{unit.assetCode} · {unit.assetName} · {unit.storeCode}</option>)}</SearchableSelect></Field></div>
          <Button type="button" variant="outline" disabled={!unitToAdd} onClick={() => { setLostUnitIds((ids) => [...ids, unitToAdd]); setUnitToAdd("") }}>Add Unit ID</Button>
        </div>
        {lostUnitIds.map((id) => { const unit = accidentOptions.units.find((item) => item.assetCode === id); return <div key={id} className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm"><span>{id} · {unit?.assetName ?? "Unit ID"}</span><Button type="button" size="sm" variant="ghost" onClick={() => setLostUnitIds((ids) => ids.filter((item) => item !== id))}>Remove</Button></div> })}
      </div>
      <div className="grid gap-2 rounded-md border p-3">
        <div className="font-medium">Consumables involved (optional)</div>
        <p className="text-xs text-muted-foreground">These were already consumed. Listing them here does not deduct Store stock again.</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Field label="Consumable Asset Code"><SearchableSelect value={consumableToAdd} onChange={(event) => setConsumableToAdd(event.target.value)} disabled={accidentOptionsLoading}><option value="">Select consumable</option>{accidentOptions.consumables.filter((item) => !usedConsumables.some((used) => used.itemTypeId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.typeCode} · {item.assetName}</option>)}</SearchableSelect></Field></div>
          <div className="w-28"><Field label="Quantity"><Input type="number" min="0.001" step="any" value={consumableQuantity} onChange={(event) => setConsumableQuantity(event.target.value)} /></Field></div>
          <Button type="button" variant="outline" disabled={!consumableToAdd || !Number.isFinite(Number(consumableQuantity)) || Number(consumableQuantity) <= 0} onClick={() => { setUsedConsumables((items) => [...items, { itemTypeId: consumableToAdd, quantity: Number(consumableQuantity) }]); setConsumableToAdd(""); setConsumableQuantity("") }}>Add consumable</Button>
        </div>
        {usedConsumables.map((used) => { const item = accidentOptions.consumables.find((candidate) => candidate.id === used.itemTypeId); return <div key={used.itemTypeId} className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm"><span>{item?.typeCode} · {item?.assetName} · {used.quantity} {item?.unit}</span><Button type="button" size="sm" variant="ghost" onClick={() => setUsedConsumables((items) => items.filter((item) => item.itemTypeId !== used.itemTypeId))}>Remove</Button></div> })}
      </div>
      <p className="text-sm text-muted-foreground">The session stays open. Close the downtime after the problem is resolved. Required tooling must be replaced before production resumes.</p>
    </> : null}
    {action === "lateDowntime" ? <><EntryRoleField label="Department / role" roles={allowedRoles} value={role} onChange={setSelectedRole} /><Field label="Downtime reason"><MasterSelect value={reason} options={downtimeReasonOptions} onChange={setReason} placeholder="Select downtime reason" /></Field><IstDateTimeField label="Downtime starts (IST)" value={startAt} onChange={setStartAt} /><IstDateTimeField label="Downtime ends (IST)" value={endAt} onChange={setEndAt} /><Field label="Correction reason"><Input value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Why was this downtime entered late?" /></Field></> : null}
 {action === "downtimeEnd" ? <><IstDateTimeField label="Downtime end (IST)" value={endAt} onChange={setEndAt} /><Field label="Closure outcome"><NativeSelect value={downtimeEndOutcome} onChange={(event) => { const outcome = event.target.value as "resolved" | "shift_end_unresolved"; setDowntimeEndOutcome(outcome); setEndAt(outcome === "shift_end_unresolved" ? defaults.endAt : istDateTimeInputValue(new Date())) }}><NativeSelectOption value="resolved">Resolved — Resume production</NativeSelectOption><NativeSelectOption value="shift_end_unresolved">Shift ended — Unresolved</NativeSelectOption></NativeSelect></Field>{downtimeEndOutcome === "shift_end_unresolved" ? <div className="rounded-md bg-[var(--color-warning-bg)] p-3 text-sm ">The interval ends at this shift&apos;s end. The machine problem remains in Unresolved Downtime for the next shift; off-shift hours are excluded.</div> : null}</> : null}
    {action === "carryResolve" ? <><IstDateTimeField label="Problem resolved at (IST)" value={endAt} onChange={setEndAt} /><div className="rounded-md bg-muted p-3 text-sm">Use this when the machine was repaired before another production shift interval was started. No off-shift hours will be counted as production downtime.</div></> : null}
    {needsSettingFix ? <><Field label="Re-set by (machinist)"><SearchableSelect value={resetByCode} onChange={(event) => setResetByCode(event.target.value)}><option value="">Select machinist</option>{machinistOptions.map((person) => <option key={person.code} value={person.code}>{person.code} · {person.name}</option>)}</SearchableSelect></Field><Field label="What was the issue?"><Textarea value={settingIssue} onChange={(event) => setSettingIssue(event.target.value)} placeholder="What went wrong with the setting and what was fixed?" /></Field></> : null}
    {action === "rejection" || action === "lateRejection" ? <><Field label="Rejection type"><MasterSelect value={typeCode} options={typeOptions} onChange={setTypeCode} placeholder="Select rejection type" /></Field><Field label="Rejection reason"><MasterSelect value={reason} options={reasonOptions} onChange={setReason} placeholder="Select rejection reason" /></Field><Field label="Rejection remark"><MasterSelect value={remark} options={remarkOptions} onChange={setRemark} placeholder="Select remark" /></Field><Field label="Rejected pieces"><Input inputMode="numeric" type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></Field>{action === "lateRejection" ? <Field label="Correction reason"><Input value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Why was this rejection entered late?" /></Field> : null}<p className="text-sm text-muted-foreground">Rejected pieces are deducted from good production automatically.</p></> : null}
    {action === "correctClose" && correctableDowntime.length ? <div className="grid gap-3 rounded-md border p-3">
      <div className="font-medium">Correct recorded downtime (optional)</div>
      <Field label="Downtime entry"><NativeSelect value={downtimeEventId} onChange={(event) => selectDowntime(event.target.value)}><NativeSelectOption value="">No downtime change</NativeSelectOption>{correctableDowntime.map((event) => <NativeSelectOption key={text(event.id)} value={text(event.id)}>{text(event.reasonName)} · {formatDateTime(event.startedAt)} to {formatDateTime(event.endedAt)}</NativeSelectOption>)}</NativeSelect></Field>
      {selectedDowntime ? <Field label="Downtime action"><NativeSelect value={downtimeChange} onChange={(event) => setDowntimeChange(event.target.value as "none" | "edit" | "reverse")}><NativeSelectOption value="none">No change</NativeSelectOption><NativeSelectOption value="edit">Edit entry</NativeSelectOption>{selectedDowntime.accident ? null : <NativeSelectOption value="reverse">Reverse entry made in error</NativeSelectOption>}</NativeSelect></Field> : null}
      {downtimeChange === "edit" && selectedDowntime ? <><Field label="Downtime reason"><NativeSelect value={downtimeReasonCode} onChange={(event) => setDowntimeReasonCode(event.target.value)}>{!downtimeReasonOptions.some((option) => option.code === text(selectedDowntime.reasonCode)) ? <NativeSelectOption value={text(selectedDowntime.reasonCode)}>{text(selectedDowntime.reasonCode)} · {text(selectedDowntime.reasonName)}</NativeSelectOption> : null}{downtimeReasonOptions.map((option) => <NativeSelectOption key={option.code} value={option.code}>{option.code} · {option.label}</NativeSelectOption>)}</NativeSelect></Field><IstDateTimeField label="Downtime starts (IST)" value={downtimeStart} onChange={setDowntimeStart} /><IstDateTimeField label="Downtime ends (IST)" value={downtimeEnd} onChange={setDowntimeEnd} /></> : null}
      {downtimeChange === "reverse" && selectedDowntime ? <p className="text-sm text-muted-foreground">This entry will stop counting as downtime. The original values and correction reason remain in the audit log.</p> : null}
    </div> : null}
    {message ? <div className="rounded-md border p-3 text-sm">{message}</div> : null}
  </div><SheetFooter><Button className="h-11" disabled={!valid || saving} onClick={submit}>{saving ? "Saving…" : saveLabel}</Button></SheetFooter></StandardDrawerContent></Sheet>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="grid min-w-0 gap-1.5 text-sm font-medium"><span>{label}</span>{children}</label> }
function EntryRoleField({ label, roles, value, onChange }: {
  label: string
  roles: EntryRole[]
  value: string
  onChange: (role: EntryRole) => void
}) {
  return <Field label={label}>{roles.length === 1
    ? <Input readOnly value={entryRoleLabels[roles[0]!]} />
    : <NativeSelect value={value} onChange={(event) => onChange(event.target.value as EntryRole)}>
        <NativeSelectOption value="">{roles.length ? "Select your department" : "Signed-in account name required"}</NativeSelectOption>
        {roles.map((role) => <NativeSelectOption key={role} value={role}>{entryRoleLabels[role]}</NativeSelectOption>)}
      </NativeSelect>}
  </Field>
}
function IstDateTimeField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const parts = istDateTimeInputParts(value)
  return <fieldset className="grid gap-1.5 text-sm font-medium"><legend>{label}</legend><div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2"><Input aria-label={`${label} date`} type="date" value={parts.date} onChange={(event) => onChange(`${event.target.value}T${parts.time}`)} /><TimeInput aria-label={`${label} in 24-hour format`} value={parts.time} onValueChange={(time) => onChange(`${parts.date}T${time}`)} /></div></fieldset>
}
function MasterSelect({ value, options, onChange, placeholder }: { value: string; options: Array<{ code: string; label: string }>; onChange: (value: string) => void; placeholder: string }) { return <NativeSelect className="w-full" wrapLabels value={value} onChange={(event) => onChange(event.target.value)}><NativeSelectOption value="">{options.length ? placeholder : "No active master values configured"}</NativeSelectOption>{options.map((item) => <NativeSelectOption key={item.code} value={item.code}>{item.code} · {item.label}</NativeSelectOption>)}</NativeSelect> }

function DetailSheet({ session, events, floor, breakSchedule, now, onOpenChange, onAction }: { session: Row | null; events: { rows: Row[]; loading: boolean; error: string }; floor: ProductionFloorCode; breakSchedule: ProductionBreak[] | null; now: Date; onOpenChange: (open: boolean) => void; onAction: (action: Action, row: Row) => void }) {
  if (!session) return null
  const status = sessionOperationalStatus(session, floor, now)
  const pending = outputPending(session)
  const weighings = savedWeighings(session)
  const endedAt = text(session.endedAt)
  const sessionPayload = session.sessionPayload && typeof session.sessionPayload === "object" && !Array.isArray(session.sessionPayload)
    ? session.sessionPayload as Row
    : {}
  const startedBy = [text(sessionPayload.startedByEmployeeCode), text(sessionPayload.startedBy)]
    .filter(Boolean).join(" · ") || text(session.startedByName) || "-"
  const measurementMethod = text(session.measurementMethod).toLowerCase()
  const accidents = rows(session.downtimeEvents).map((downtime) => ({
    downtime,
    report: downtime.accident && typeof downtime.accident === "object" && !Array.isArray(downtime.accident)
      ? downtime.accident as Row : null,
  })).filter((item): item is { downtime: Row; report: Row } => item.report !== null)
  const efficiency = productionSessionEfficiency({
    targetPieces: number(session.targetPieces),
    totalPieces: number(session.totalPieces),
  })
  const summary: Array<[string, string | number]> = [
    ["Status", pending ? "Weight Pending" : titleCase(status)],
    ["Started by", startedBy],
    ["Operator ID", text(session.operatorCode) || "-"],
    ["Operator name", text(session.operatorName) || "-"],
    ["Start date", formatIstDate(text(session.startedAt))],
    ["Start time", formatIstTime(text(session.startedAt))],
    ["End date", endedAt ? formatIstDate(endedAt) : "-"],
    ["End time", endedAt ? formatIstTime(endedAt) : status === "closing_required" ? "Closing required" : "Running"],
    ["Measurement", measurementMethod === "counter" ? "Machine counter" : "Weight"],
    [text(session.status) === "open" ? "Target through shift end" : "Target quantity", sessionTargetLabel(session)],
    ["Productive runtime", `${number(session.runtimeMinutes)} min`],
    ["Scheduled break", `${number(session.breakMinutes)} min`],
    [session.cycleBasis === "weight_batch" ? "Batch standard" : "Cycle time", productionCycleDescription(session)],
    ["Hourly target", hourlyTargetLabel(session)],
    ...idealNowFields(session, floor, breakSchedule, now),
    ["Downtime", `${number(session.downtimeMinutes)} min`],
    ["Total produced", pending ? "Pending" : number(session.totalPieces)],
    ["Efficiency", pending ? "Pending" : efficiency === null ? "-" : `${percent.format(efficiency * 100)}%`],
    ["Rejected", number(session.rejectedPieces)],
    ["Good", pending ? "Pending" : number(session.goodPieces)],
    ...(measurementMethod === "counter"
      ? [
          ["Start count", session.startCount === null ? "-" : number(session.startCount)],
          ["End count", session.endCount === null ? "-" : number(session.endCount)],
        ] as Array<[string, string | number]>
      : [
          ["Weight produced", pending ? "Pending" : session.netWeightKg === null ? "-" : `${number(session.netWeightKg)} kg`],
          ["Gross weight", weighings.length ? weighings.map(({ grossWeightKg }) => `${grossWeightKg} kg`).join(" + ") : "-"],
          ["Crates", weighings.length ? crateSummary(weighings.flatMap(({ crates }) => crates)) : "-"],
        ] as Array<[string, string | number]>),
  ]
  const chooseAction = (action: Action) => {
    onOpenChange(false)
    onAction(action, session)
  }
  return <Sheet open onOpenChange={onOpenChange}><SheetContent side="right" className="h-full !w-full gap-0 overflow-hidden sm:!max-w-4xl xl:!max-w-5xl"><SheetHeader className="shrink-0 border-b"><SheetTitle>{text(session.sessionReference) || "Production session"}</SheetTitle><SheetDescription>{machine(session)} · {job(session)} · {part(session)} · Setup {setup(session)}</SheetDescription></SheetHeader><div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6 lg:overflow-hidden"><ProductionSessionDetailActions session={session} onAction={chooseAction} /><div className="grid shrink-0 grid-cols-2 gap-3 rounded-lg bg-muted/50 p-4 sm:grid-cols-3 lg:grid-cols-4">{summary.map(([label,value]) => <div className="min-w-0" key={label}><div className="text-xs text-muted-foreground">{label}</div><div className="font-medium tabular-nums">{value}</div></div>)}</div>{accidents.length ? <div className="grid max-h-52 shrink-0 gap-2 overflow-y-auto"><h3 className="font-medium">Accident reports</h3>{accidents.map(({ downtime, report }) => <div key={text(downtime.id)} className="grid gap-1 rounded-md border p-3 text-sm"><div className="font-medium">{formatDateTime(downtime.startedAt)} · {text(downtime.reasonName)}</div><div>{text(report.description)}</div>{text(report.remarks) ? <div className="whitespace-pre-wrap"><span className="text-muted-foreground">Remarks: </span>{text(report.remarks)}</div> : null}<div><span className="text-muted-foreground">Lost Unit IDs: </span>{rows(report.lostUnits).map((unit) => `${text(unit.assetCode)} · ${text(unit.assetName)}`).join(", ") || "None"}</div><div><span className="text-muted-foreground">Consumables already used: </span>{rows(report.consumables).map((item) => `${text(item.typeCode)} · ${number(item.quantity)} ${text(item.unit)}`).join(", ") || "None"}</div></div>)}</div> : null}<div className="flex shrink-0 flex-col lg:min-h-0 lg:flex-1"><h3 className="mb-2 shrink-0 font-medium">Session timeline</h3><SessionTimeline {...events} /></div></div></SheetContent></Sheet>
}
