import { buildJobCardProgress } from "./job-card-progress"

export type JobCardPlanRow = {
  plannedProductionEndDate?: string | null
  plannedProductionStartDate?: string | null
  setupNumber?: string | null
}

export type JobCardSessionRow = {
  downtimeMinutes?: number | null
  endedAt?: string | null
  goodPieces?: number | null
  rejectedPieces?: number | null
  runtimeMinutes?: number | null
  setupNumber?: string | null
  startedAt?: string | null
  totalPieces?: number | null
}

export type JobCardDowntimeRow = {
  durationMinutes?: number | null
  reasonCode?: string | null
  reasonName?: string | null
  setupNumber?: string | null
}

export type PlannerMovementRecordInput = {
  actionType: "machine_delayed" | "machine_shift" | "machine_shift_interruption" | "machine_unavailable" | "priority_interruption" | "priority_changed" | "queue_replanned"
  activeSessionReference?: string | null
  decisionId: string
  downtimeOpen?: boolean | null
  eventTime: string
  fromMachineNumber?: string | null
  reason?: string | null
  recordedByName?: string | null
  sessionReferences?: string[] | null
  settledAt?: string | null
  settledGoodPieces?: number | string | null
  setupNumber?: string | number | null
  toMachineNumber?: string | null
}

const plannerMovementLabels: Record<PlannerMovementRecordInput["actionType"], string> = {
  machine_delayed: "Delayed on machine",
  machine_shift: "Machine shifted",
  machine_shift_interruption: "Interrupted by machine shift",
  machine_unavailable: "Machine unavailable",
  priority_changed: "Priority changed",
  priority_interruption: "Interrupted for priority",
  queue_replanned: "Queue replanned",
}

export function normalizePlannerMovementActionType(value: unknown): PlannerMovementRecordInput["actionType"] {
  switch (value) {
    case "machine_delayed":
    case "machine_shift":
    case "machine_shift_interruption":
    case "machine_unavailable":
    case "priority_changed":
    case "priority_interruption":
    case "queue_replanned":
      return value
    default:
      return "queue_replanned"
  }
}

export function buildPlannerMovementRecord(input: PlannerMovementRecordInput) {
  return {
    activeSessionReference: input.activeSessionReference?.trim() || null,
    actionLabel: plannerMovementLabels[input.actionType],
    actionType: input.actionType,
    decisionId: input.decisionId,
    downtimeOpen: input.downtimeOpen === true,
    eventTime: input.eventTime,
    fromMachineNumber: input.fromMachineNumber?.trim() || null,
    reason: input.reason?.trim() || null,
    recordedByName: input.recordedByName?.trim() || null,
    sessionReferences: [...new Set(input.sessionReferences ?? [])]
      .map((reference) => reference.trim())
      .filter(Boolean),
    settledAt: input.settledAt?.trim() || null,
    settledGoodPieces: finite(Number(input.settledGoodPieces ?? 0)),
    setupNumber: String(input.setupNumber ?? "").trim() || null,
    toMachineNumber: input.toMachineNumber?.trim() || null,
  }
}

function finite(value: number | null | undefined) {
  return Number.isFinite(value) ? Number(value) : 0
}

function percent(value: number, total: number) {
  if (!(total > 0)) return 0
  return Math.round((value / total) * 10_000) / 100
}

function progressPercent(value: number, total: number) {
  return Math.min(percent(value, total), 100)
}

function dateOnly(value: string | null | undefined) {
  if (!value) return null
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T ])/)
  const dayFirst = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  const date = iso?.[1] ?? (dayFirst ? `${dayFirst[3]}-${dayFirst[2]}-${dayFirst[1]}` : "")
  if (!date || Number(date.slice(0, 4)) < 1) return null
  const parsed = new Date(`${date}T00:00:00.000Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : parsed
}

function formatDateOnly(value: Date) {
  return value.toISOString().slice(0, 10)
}

function calendarDateValue(value: string | null | undefined) {
  const date = dateOnly(value)
  return date ? formatDateOnly(date) : null
}

function isWorkingDay(value: Date, holidays: Set<string>, workingDates: Set<string>) {
  const date = formatDateOnly(value)
  return (workingDates.has(date) || value.getUTCDay() !== 5) && !holidays.has(date)
}

function addWorkingDays(start: Date, days: number, holidays: Set<string>, workingDates: Set<string>) {
  const result = new Date(start)
  let remaining = days
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1)
    if (isWorkingDay(result, holidays, workingDates)) remaining -= 1
  }
  return result
}

function workingDaysBetween(start: Date, end: Date, holidays: Set<string>, workingDates: Set<string>) {
  if (end <= start) return 0
  const cursor = new Date(start)
  let total = 0
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    if (cursor <= end && isWorkingDay(cursor, holidays, workingDates)) total += 1
  }
  return total
}

function wholeWorkingDays(value: number | null | undefined, label: string) {
  if (value === null || value === undefined) return null
  if (!Number.isSafeInteger(value) || value < 1 || value > 365) {
    throw new Error(`${label} must be between 1 and 365 working days.`)
  }
  return value
}

export function normalizeDeliveryTargets(input: {
  jobCardOverrideWorkingDays?: number | null
  productDefaultWorkingDays?: number | null
}) {
  const productDefaultWorkingDays = wholeWorkingDays(
    input.productDefaultWorkingDays,
    "Product default"
  )
  const jobCardOverrideWorkingDays = wholeWorkingDays(
    input.jobCardOverrideWorkingDays,
    "Job Card override"
  )
  return {
    effectiveWorkingDays: jobCardOverrideWorkingDays ?? productDefaultWorkingDays,
    jobCardOverrideWorkingDays,
    productDefaultWorkingDays,
    source: jobCardOverrideWorkingDays !== null
      ? "job_card_override" as const
      : productDefaultWorkingDays !== null
        ? "product_master" as const
        : "not_set" as const,
  }
}

export function readRequiredRawMaterialKg(value: unknown) {
  const kg = typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value) : NaN
  return Number.isFinite(kg) && kg > 0 ? kg : null
}

export function buildMaterialYield(input: {
  actualGoodPieces: number
  actualProducedPieces: number
  blankPieceWeightGrams: number
  orderedQuantity: number
  receivedKg: number
  rejectedPieces: number
  remainingKg: number
}) {
  const orderedQuantity = finite(input.orderedQuantity)
  const goodPieces = finite(input.actualGoodPieces)
  const totalProduced = finite(input.actualProducedPieces)
  const blankPieceWeightGrams = finite(input.blankPieceWeightGrams)
  if (!(blankPieceWeightGrams > 0)) {
    return {
      available: false,
      expectedPiecesFromMaterial: null,
      materialCapacityShortPieces: null,
      orderShortPieces: Math.max(orderedQuantity - goodPieces, 0),
      productionProgressPercent: progressPercent(goodPieces, orderedQuantity),
      remainingMaterialEquivalentPieces: null,
      rejectedPieces: finite(input.rejectedPieces),
      unexplainedLossPieces: null,
    }
  }
  const piecesPerKgOfRawMaterial = 1000 / blankPieceWeightGrams
  const expectedPiecesFromMaterial = Math.max(
    Math.round(finite(input.receivedKg) * piecesPerKgOfRawMaterial),
    0
  )
  const remainingMaterialEquivalentPieces = Math.max(
    Math.round(finite(input.remainingKg) * piecesPerKgOfRawMaterial),
    0
  )
  return {
    available: true,
    expectedPiecesFromMaterial,
    materialCapacityShortPieces: Math.max(orderedQuantity - expectedPiecesFromMaterial, 0),
    orderShortPieces: Math.max(orderedQuantity - goodPieces, 0),
    productionProgressPercent: progressPercent(goodPieces, orderedQuantity),
    remainingMaterialEquivalentPieces,
    rejectedPieces: finite(input.rejectedPieces),
    unexplainedLossPieces: Math.max(
      expectedPiecesFromMaterial - remainingMaterialEquivalentPieces - totalProduced,
      0
    ),
  }
}

function elapsedMinutes(startValue: string | null | undefined, endValue: string | null | undefined) {
  if (!startValue || !endValue) return null
  const start = new Date(startValue)
  const end = new Date(endValue)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return null
  return Math.round((end.getTime() - start.getTime()) / 60_000)
}

export function buildSetupTiming(input: {
  productionStartedAt?: string | null
  qualityApprovedAt?: string | null
  settingCompletedAt?: string | null
  settingStartedAt?: string | null
  targetSetupMinutes?: number | null
}) {
  // 0 means no setup time entered in Cycle Time Master, not a zero-minute target.
  const targetSetupMinutes = finite(input.targetSetupMinutes) > 0
    ? finite(input.targetSetupMinutes)
    : null
  const machinistSetupMinutes = elapsedMinutes(
    input.settingStartedAt,
    input.settingCompletedAt
  )
  return {
    machinistSetupMinutes,
    machineStartWaitMinutes: elapsedMinutes(
      input.qualityApprovedAt,
      input.productionStartedAt
    ),
    qcWaitMinutes: elapsedMinutes(
      input.settingCompletedAt,
      input.qualityApprovedAt
    ),
    setupVarianceMinutes: machinistSetupMinutes === null || targetSetupMinutes === null
      ? null
      : machinistSetupMinutes - targetSetupMinutes,
    targetSetupMinutes,
  }
}

export function buildDeliveryPerformance(input: {
  actualOrProjectedDate?: string | null
  asOfDate: string
  holidayDates?: string[]
  workingDates?: string[]
  rawMaterialCompleteDate?: string | null
  targetWorkingDays?: number | null
}) {
  const rawMaterialCompleteDate = dateOnly(input.rawMaterialCompleteDate)
  const targetWorkingDays = input.targetWorkingDays ?? null
  if (targetWorkingDays === null) {
    return { daysLate: null, rating: "-", status: "Target not set", targetDate: null }
  }
  if (!rawMaterialCompleteDate) {
    return {
      daysLate: null,
      rating: "-",
      status: "Waiting for full RM receipt",
      targetDate: null,
    }
  }
  const holidays = new Set(input.holidayDates ?? [])
  const workingDates = new Set(input.workingDates ?? [])
  const targetDate = addWorkingDays(rawMaterialCompleteDate, targetWorkingDays, holidays, workingDates)
  const comparisonDate = dateOnly(input.actualOrProjectedDate) ?? dateOnly(input.asOfDate)
  if (!comparisonDate || comparisonDate <= targetDate) {
    return {
      daysLate: 0,
      rating: "A",
      status: "On time",
      targetDate: formatDateOnly(targetDate),
    }
  }
  const daysLate = workingDaysBetween(targetDate, comparisonDate, holidays, workingDates)
  const rating = daysLate <= 2 ? "B" : daysLate <= 5 ? "C" : "D"
  return {
    daysLate,
    rating,
    status: `${daysLate} working day${daysLate === 1 ? "" : "s"} late`,
    targetDate: formatDateOnly(targetDate),
  }
}

function firstDate(values: Array<string | null | undefined>) {
  return values.filter((value): value is string => Boolean(value)).sort()[0] ?? null
}

function lastDate(values: Array<string | null | undefined>) {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1) ?? null
}

export function buildJobCardAnalytics(input: {
  downtimeEvents: JobCardDowntimeRow[]
  finalSetupNumber: string | null
  firstSetupNumber: string | null
  orderedQuantity: number
  planRows: JobCardPlanRow[]
  setupNumbers: string[]
  sessions: JobCardSessionRow[]
}) {
  const orderedQuantity = finite(input.orderedQuantity)
  const finalSetupNumber = input.finalSetupNumber?.trim() || null
  const firstSetupNumber = input.firstSetupNumber?.trim() || null
  const outputRows = input.sessions
  const operationProducedPieces = outputRows.reduce(
    (total, row) => total + finite(row.totalPieces),
    0
  )
  const operationGoodPieces = outputRows.reduce(
    (total, row) => total + finite(row.goodPieces),
    0
  )
  const finishedSessions = finalSetupNumber
    ? outputRows.filter((row) => row.setupNumber?.trim() === finalSetupNumber)
    : []
  const actualProducedPieces = finishedSessions.reduce(
    (total, row) => total + finite(row.totalPieces),
    0
  )
  const actualGoodPieces = finishedSessions.reduce(
    (total, row) => total + finite(row.goodPieces),
    0
  )
  const materialOutputPieces = firstSetupNumber
    ? outputRows
      .filter((row) => row.setupNumber?.trim() === firstSetupNumber)
      .reduce((total, row) => total + finite(row.totalPieces), 0)
    : 0
  const rejectedPieces = outputRows.reduce(
    (total, row) => total + finite(row.rejectedPieces),
    0
  )
  const downtimeMinutes = input.sessions.reduce(
    (total, row) => total + finite(row.downtimeMinutes),
    0
  )
  const runtimeMinutes = input.sessions.reduce(
    (total, row) => total + finite(row.runtimeMinutes),
    0
  )

  const reasonGroups = new Map<
    string,
    { code: string; minutes: number; name: string; occurrences: number }
  >()
  const setupGroups = new Map<
    string,
    { minutes: number; occurrences: number; setupNumber: string }
  >()
  for (const event of input.downtimeEvents) {
    const code = event.reasonCode?.trim() || "Uncoded"
    const reason = reasonGroups.get(code) ?? {
      code,
      minutes: 0,
      name: event.reasonName?.trim() || code,
      occurrences: 0,
    }
    reason.minutes += finite(event.durationMinutes)
    reason.occurrences += 1
    reasonGroups.set(code, reason)

    const setupNumber = event.setupNumber?.trim() || "Unassigned"
    const setup = setupGroups.get(setupNumber) ?? {
      minutes: 0,
      occurrences: 0,
      setupNumber,
    }
    setup.minutes += finite(event.durationMinutes)
    setup.occurrences += 1
    setupGroups.set(setupNumber, setup)
  }

  const progress = buildJobCardProgress(orderedQuantity,
    [...new Set(input.setupNumbers)].map((setupNumber) => ({
      setupNumber,
      goodPieces: outputRows
        .filter((row) => row.setupNumber?.trim() === setupNumber)
        .reduce((total, row) => total + finite(row.goodPieces), 0),
    })),
  )

  return {
    actualEndAt: lastDate(input.sessions.map((row) => row.endedAt)),
    actualGoodPieces,
    actualProducedPieces,
    actualStartAt: firstDate(input.sessions.map((row) => row.startedAt)),
    ...progress,
    finishedCompletionPercent: progressPercent(actualGoodPieces, orderedQuantity),
    downtimeByReason: [...reasonGroups.values()].sort(
      (left, right) => right.minutes - left.minutes || left.code.localeCompare(right.code)
    ),
    downtimeBySetup: [...setupGroups.values()].sort((left, right) =>
      left.setupNumber.localeCompare(right.setupNumber, undefined, { numeric: true })
    ),
    downtimeMinutes,
    finalSetupNumber,
    materialOutputPieces,
    operationGoodPieces,
    operationProducedPieces,
    orderedQuantity,
    plannedEndDate: lastDate(
      input.planRows.map((row) => calendarDateValue(row.plannedProductionEndDate))
    ),
    plannedStartDate: firstDate(
      input.planRows.map((row) => calendarDateValue(row.plannedProductionStartDate))
    ),
    rejectedPieces,
    rejectionPercent: percent(rejectedPieces, operationProducedPieces),
    runtimeMinutes,
    sessionCount: input.sessions.length,
  }
}
