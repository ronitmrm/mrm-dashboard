// Row-level changes between two published dashboard versions, so a client that
// already holds the previous version downloads only what changed. Anything not
// provably equal to the client's copy is sent in full.

type JsonRecord = Record<string, unknown>

// A number item is the index of an unchanged row in the client's copy;
// anything else is a new or changed row.
type RowPatch = { baseLength: number; items: unknown[] }

type SectionDelta = { values: JsonRecord; rows: Record<string, RowPatch> }

export type DashboardStateDelta = {
  baseVersion: number
  keys: string[]
  // null when productionControl is sent whole in `top.values`.
  controlKeys: string[] | null
  top: SectionDelta
  control: SectionDelta
}

type Change = { kind: "same" } | { kind: "value" } | { kind: "rows"; patch: RowPatch }

export type PayloadChanges = {
  top: Map<string, Change>
  control: Map<string, Change> | null
}

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function change(base: unknown, next: unknown): Change {
  if (
    Array.isArray(base) &&
    Array.isArray(next) &&
    next.every((item) => typeof item !== "number")
  ) {
    const indexesByRow = new Map<string, number[]>()
    base.forEach((row, index) => {
      const key = JSON.stringify(row)
      const indexes = indexesByRow.get(key)
      if (indexes) indexes.push(index)
      else indexesByRow.set(key, [index])
    })
    let reused = 0
    let unchanged = base.length === next.length
    const items = next.map((row, position) => {
      const index = indexesByRow.get(JSON.stringify(row))?.shift()
      if (index === undefined) {
        unchanged = false
        return row
      }
      reused += 1
      if (index !== position) unchanged = false
      return index
    })
    if (unchanged) return { kind: "same" }
    return reused * 2 >= next.length
      ? { kind: "rows", patch: { baseLength: base.length, items } }
      : { kind: "value" }
  }
  return JSON.stringify(base) === JSON.stringify(next)
    ? { kind: "same" }
    : { kind: "value" }
}

function changes(base: JsonRecord, next: JsonRecord) {
  return new Map(
    Object.keys(next).map((key) => [key, change(base[key], next[key])])
  )
}

// Expensive (serialises both payloads); compute once per version pair.
export function payloadChanges(base: JsonRecord, next: JsonRecord): PayloadChanges {
  return {
    top: changes(base, next),
    control:
      isRecord(base.productionControl) && isRecord(next.productionControl)
        ? changes(base.productionControl, next.productionControl)
        : null,
  }
}

function sectionDelta(
  sent: JsonRecord,
  published: JsonRecord,
  sectionChanges: Map<string, Change>,
  alwaysSend: ReadonlySet<string>
): SectionDelta {
  const delta: SectionDelta = { values: {}, rows: {} }
  for (const [key, value] of Object.entries(sent)) {
    const known = sectionChanges.get(key)
    // Only objects passed through untouched (same reference) from the
    // published payload are safe to diff. Rewritten values, and primitives
    // (identity says nothing; e.g. version metadata), go whole.
    if (
      !known ||
      alwaysSend.has(key) ||
      typeof value !== "object" ||
      value === null ||
      value !== published[key]
    ) {
      delta.values[key] = value
    } else if (known.kind === "rows") {
      delta.rows[key] = known.patch
    } else if (known.kind === "value") {
      delta.values[key] = value
    }
  }
  return delta
}

const noKeys: ReadonlySet<string> = new Set()

export function dashboardStateDelta({
  baseVersion,
  changes: payloadChanges,
  dashboard,
  liveControlKeys,
  payload,
}: {
  baseVersion: number
  changes: PayloadChanges
  dashboard: JsonRecord
  liveControlKeys: readonly string[]
  payload: JsonRecord
}): DashboardStateDelta {
  const sentControl = dashboard.productionControl
  const publishedControl = payload.productionControl
  const splitControl =
    payloadChanges.control !== null &&
    isRecord(sentControl) &&
    isRecord(publishedControl)
  const top = sectionDelta(
    dashboard,
    payload,
    payloadChanges.top,
    splitControl ? new Set(["productionControl"]) : noKeys
  )
  if (!splitControl) {
    return {
      baseVersion,
      keys: Object.keys(dashboard),
      controlKeys: null,
      top,
      control: { values: {}, rows: {} },
    }
  }
  delete top.values.productionControl
  return {
    baseVersion,
    keys: Object.keys(dashboard),
    controlKeys: Object.keys(sentControl),
    top,
    control: sectionDelta(
      sentControl,
      publishedControl,
      payloadChanges.control!,
      new Set(liveControlKeys)
    ),
  }
}

class DeltaMismatch extends Error {}

function applyRows(base: unknown, patch: RowPatch) {
  if (!Array.isArray(base) || base.length !== patch.baseLength) {
    throw new DeltaMismatch()
  }
  return patch.items.map((item) => {
    if (typeof item !== "number") return item
    if (!Number.isInteger(item) || item < 0 || item >= base.length) {
      throw new DeltaMismatch()
    }
    return base[item]
  })
}

function applySection(keys: string[], current: JsonRecord, delta: SectionDelta) {
  return Object.fromEntries(
    keys.map((key) => {
      if (Object.hasOwn(delta.values, key)) return [key, delta.values[key]]
      if (Object.hasOwn(delta.rows, key)) {
        return [key, applyRows(current[key], delta.rows[key]!)]
      }
      if (!Object.hasOwn(current, key)) throw new DeltaMismatch()
      return [key, current[key]]
    })
  )
}

function isDelta(value: unknown): value is DashboardStateDelta {
  return (
    isRecord(value) &&
    typeof value.baseVersion === "number" &&
    Array.isArray(value.keys) &&
    (value.controlKeys === null || Array.isArray(value.controlKeys)) &&
    isRecord(value.top) &&
    isRecord(value.control)
  )
}

// Rebuilds the next dashboard from the client's copy; null when the delta
// doesn't fit that copy (the caller then asks for the full payload).
export function applyDashboardStateDelta(
  current: JsonRecord,
  currentVersion: number | null,
  delta: unknown
): JsonRecord | null {
  if (!isDelta(delta) || delta.baseVersion !== currentVersion) return null
  try {
    const dashboard = applySection(delta.keys, current, delta.top)
    if (delta.controlKeys) {
      if (!isRecord(current.productionControl)) return null
      dashboard.productionControl = applySection(
        delta.controlKeys,
        current.productionControl,
        delta.control
      )
    }
    return dashboard
  } catch (error) {
    if (error instanceof DeltaMismatch) return null
    throw error
  }
}
