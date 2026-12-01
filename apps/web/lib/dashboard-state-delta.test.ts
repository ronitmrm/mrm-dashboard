import { describe, expect, it } from "vitest"

import {
  applyDashboardStateDelta,
  dashboardStateDelta,
  payloadChanges,
} from "./dashboard-state-delta"

const rows = (count: number, tag = "") =>
  Array.from({ length: count }, (_, index) => ({ id: index, tag }))

function published(version: number, productionRows: unknown[]) {
  return {
    machineRows: rows(20),
    summary: { version },
    productionControl: {
      productionOutputRows: productionRows,
      routeMasterRows: rows(30),
      machinePlanDetailRows: rows(5),
    },
  }
}

// What the server sends: the published payload plus per-read overlays.
function sent(payload: ReturnType<typeof published>, version: number, live: string) {
  return {
    ...payload,
    readModelVersion: version,
    productionControl: {
      ...payload.productionControl,
      machinePlanDetailRows: rows(5, live),
    },
  }
}

describe("dashboard state delta", () => {
  it("rebuilds the exact next dashboard from the client's copy, sending changed rows only", () => {
    const base = published(1, rows(100))
    const next = published(2, [...rows(100).slice(1), { id: 999, tag: "new" }])
    const client = sent(base, 1, "live-a")
    const full = sent(next, 2, "live-b")

    const delta = dashboardStateDelta({
      baseVersion: 1,
      changes: payloadChanges(base, next),
      dashboard: full,
      liveControlKeys: ["machinePlanDetailRows"],
      payload: next,
    })

    expect(applyDashboardStateDelta(client, 1, JSON.parse(JSON.stringify(delta)))).toEqual(full)
    expect(Object.keys(delta.top.values).sort()).toEqual(["readModelVersion", "summary"])
    expect(delta.control.rows.productionOutputRows?.items.filter((item) => typeof item !== "number")).toHaveLength(1)
    expect(Object.keys(delta.control.values)).toEqual(["machinePlanDetailRows"])
  })

  it("refuses a delta that does not fit the client's copy", () => {
    const base = published(1, rows(100))
    const next = published(2, [...rows(100), { id: 999, tag: "new" }])
    const delta = dashboardStateDelta({
      baseVersion: 1,
      changes: payloadChanges(base, next),
      dashboard: sent(next, 2, "live"),
      liveControlKeys: ["machinePlanDetailRows"],
      payload: next,
    })

    expect(applyDashboardStateDelta(sent(base, 1, "live"), 0, delta)).toBeNull()
    expect(applyDashboardStateDelta(sent(published(1, rows(99)), 1, "live"), 1, delta)).toBeNull()
  })
})
