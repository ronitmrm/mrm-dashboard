import { expect, test, vi } from "vitest"
import { buildLegacyDashboardSnapshot } from "./legacy-dashboard-analysis"

test("department tooling capacity sequences shared resources and refreshes after allocation or release", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-21T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-21T05:00:00Z" })
  const allocation = { assetCode: "F1", totalQuantity: 5, storeQuantity: 4, allocatedQuantity: 1,
    pieces: [{ unitId: "F1-1", oldCode: "C1", rack: "A1", itemCodes: "OTHER" }, { unitId: "F1-2", oldCode: "C2", rack: "A2", itemCodes: "X, PART" }] }
  const state = { jcNo: "A", partCode: "PART", optionNumber: "1", setupNo: "1", machine: "CNC-01", stage: "operator_started", toolPieces: {} as Record<string, string> }
  const input: Parameters<typeof buildLegacyDashboardSnapshot>[0] = {
    workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      entry("tooling_availability", allocation),
      entry("shop_floor_status", state),
      ...["A", "B"].map(jcNo => entry("work_order", { jcNo, partCode: "PART", optionNumber: "1", orderPcs: 10000, rmInwardDate: "2026-09-21", rmInwardKg: 100 })),
      entry("route", { partNo: "PART", optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "FAMILY" }),
      entry("cycle", { partNo: "PART", optionNumber: "1", setupNo: "1", cycleTime: 60 }),
      entry("tooling", { partNo: "PART", optionNumber: "1", setupNo: "1", fixture: "F1" }),
      ...["CNC-01", "CNC-02"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "FAMILY", status: "Active" })),
    ],
  }
  const plans = () => {
    const control = buildLegacyDashboardSnapshot(input).productionControl!
    if (!("machinePlanDetailRows" in control)) throw new Error("Missing plan")
    return control.machinePlanDetailRows
  }
  try {
    const rows = plans()
    const first = rows.find(row => row.jcNo === "A" && row.setupNo === "1")!
    const second = rows.find(row => row.jcNo === "B" && row.setupNo === "1")!
    expect(second.machine).toBe("CNC-01")
    expect(second.machineAssignment).toBe("Same-part machine continuity")
    expect(second.toolingPlanStatus).toContain("Waiting for tooling release")
    expect(second.toolingAvailability).toContain("5 usable total / 4 in Store / 1 allocated / 1 occupied / 0 free")
    const day = (value: unknown) => new Date(String(value).split("/").reverse().join("-")).getTime()
    expect(day(second.plannedProductionStartDate)).toBeGreaterThan(day(first.plannedProductionEndDate))
    const waiting = rows.filter(row => row.jcNo === "B")
    expect(waiting.every(row => row.shopFloorTaskReady === false)).toBe(true)
    allocation.allocatedQuantity = 2
    allocation.storeQuantity = 3
    // One piece per task: the running job holds the piece made for its item, the next gets a free one.
    const oldCodes = () => plans().map(row => [row.jcNo, (row.toolingItems as Array<{ pieces: Array<{ oldCode: string }> }>)[0]!.pieces.map(piece => piece.oldCode)])
    expect(oldCodes()).toEqual([["A", ["C2"]], ["B", ["C1"]]])
    // The machinist named another piece at Setting done: that one is in use instead.
    state.toolPieces = { F1: "F1-1" }
    expect(oldCodes()).toEqual([["A", ["C1"]], ["B", ["C2"]]])
    state.toolPieces = {}
    expect(plans().find(row => row.jcNo === "B")?.machine).toBe("CNC-02")
    expect(plans().every(row => !String(row.toolingPlanStatus).includes("Waiting for tooling release"))).toBe(true)
    state.stage = "planned"
    allocation.allocatedQuantity = 1
    expect(plans().every(row => !String(row.toolingPlanStatus).includes("Waiting for tooling release"))).toBe(true)
    // The only piece is away: no dates, and the row says where the tool is instead of just "Planned".
    Object.assign(allocation, { allocatedQuantity: 0, toolName: "CT01 die", whereabouts: "at supplier for renewal" })
    const reason = "Waiting for tooling: CT01 die, at supplier for renewal"
    expect(plans()[0]).toMatchObject({ toolingWait: reason, shopFloorTaskBlocker: reason, shopFloorTaskReady: false, plannedStartDate: "" })
    allocation.allocatedQuantity = 1
    expect(plans()[0]!.toolingWait).toBe("")
    // Ordered in-house: only the first planned job makes the tool; once made, no job makes it again.
    const makers = () => plans().map(row => [row.jcNo, ...(row.toolingItems as Array<Record<string, unknown>>).map(tool => [tool.makeHere, tool.madeInJobCard, tool.made])])
    const { pieces } = allocation
    Object.assign(allocation, { beingMade: true, madeInJobCard: "", pieces: [] })
    expect(makers()).toEqual([["A", [true, "A", false]], ["B", [false, "A", false]]])
    // The unit makes it, so no job is waiting for the piece that is away.
    expect(plans().map(row => [row.toolingWait, row.plannedStartDate !== ""])).toEqual([["", true], ["", true]])
    Object.assign(allocation, { madeInJobCard: "A" })
    expect(makers()).toEqual([["A", [false, "A", true]], ["B", [false, "A", true]]])
    // Another piece ordered for B: both jobs make their own and B no longer waits for A's.
    Object.assign(allocation, { madeInJobCard: "" })
    state.stage = "presetting"
    input.dataEntries!.push(entry("tooling_availability", { assetCode: "F1 (B)", toolCode: "F1", forJobCard: "B", allocatedQuantity: 1, beingMade: true }))
    expect(makers()).toEqual([["A", [true, "A", false]], ["B", [true, "B", false]]])
    expect(plans().find(row => row.jcNo === "B")).toMatchObject({ machine: "CNC-02", toolingPlanStatus: "Ready" })
    state.stage = "planned"
    // Only B's own piece is being made: B stays planned, A waits for the piece that is away.
    Object.assign(allocation, { beingMade: false, allocatedQuantity: 0 })
    expect(plans().map(row => [row.jcNo, row.toolingWait])).toEqual(expect.arrayContaining([["A", reason], ["B", ""]]))
    input.dataEntries!.pop()
    Object.assign(allocation, { beingMade: false, pieces })
    allocation.allocatedQuantity = 0
    expect(plans().every(row => row.plannedProductionStartDate === "" && row.shopFloorTaskReady === false)).toBe(true)
    // An old stop must not reset the later workflow or release its tooling twice.
    allocation.allocatedQuantity = 1
    state.stage = "operator_started"
    input.planOverrides = [{ jobCardNumber: "B", setupNumber: 1, fromMachineNumber: "CNC-02", toMachineNumber: "CNC-01",
      status: "Active", createdAt: "2026-09-20T05:00:00Z", interruptedSetups: [
        { jobCardNumber: "A", setupNumber: 1, machineNumber: "CNC-01", finishedQuantity: 0 },
      ] }]
    expect(plans().find(row => row.jcNo === "A" && row.setupNo === "1")).toMatchObject({
      shopFloorStage: "operator_started", runningStatus: "Running",
    })
    state.stage = "item_complete"
    expect(plans().find(row => row.jcNo === "A" && row.setupNo === "1")).toMatchObject({
      shopFloorStage: "item_complete", runningStatus: "Complete",
    })
  } finally { vi.useRealTimers() }
})
