import { createHash } from "node:crypto"

import {
  indexRows,
  patchRows,
  serializeRows,
  type Change,
  type RowIndex,
} from "./dashboard-state-delta"

// Live lists are rebuilt on every read, so they can't be compared with a
// published version. Instead each list sent carries a token of its content; the
// client returns the tokens it holds and gets only what changed since.

export type LiveTokens = Record<string, string>

// Rows of lists recently sent, by token. Bounded: clients are rarely more than
// a version or two behind.
const sentRows = new Map<string, RowIndex>()
const sentRowsLimit = 48

function remember(token: string, rows: string[]) {
  const index = sentRows.get(token) ?? indexRows(rows)
  sentRows.delete(token)
  sentRows.set(token, index)
  for (const oldest of sentRows.keys()) {
    if (sentRows.size <= sentRowsLimit) break
    sentRows.delete(oldest)
  }
}

export function parseLiveTokens(value: string | null): LiveTokens | undefined {
  if (value === null) return undefined
  return Object.fromEntries(
    value.split(",").flatMap((pair) => {
      const [key, token] = pair.split(":")
      return key && token ? [[key, token]] : []
    })
  )
}

export function liveControlChanges(
  control: Record<string, unknown>,
  keys: readonly string[],
  known: LiveTokens = {}
) {
  const tokens: LiveTokens = {}
  const changes = new Map<string, Change>()
  for (const key of keys) {
    if (!Object.hasOwn(control, key)) continue
    const value = control[key]
    const rows = Array.isArray(value) ? serializeRows(value) : null
    const token = createHash("sha1")
      .update(rows ? `[${rows.join(",")}]` : (JSON.stringify(value) ?? "null"))
      .digest("base64url")
    tokens[key] = token
    const base = known[key] ? sentRows.get(known[key]) : undefined
    changes.set(
      key,
      known[key] === token
        ? { kind: "same" }
        : base && Array.isArray(value) && rows
          ? patchRows(base, value, rows)
          : { kind: "value" }
    )
    if (rows) remember(token, rows)
  }
  return { changes, tokens }
}
