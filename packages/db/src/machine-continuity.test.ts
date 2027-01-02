import { afterEach, expect, test, vi } from "vitest"
import { buildLegacyDashboardSnapshot, stableMachineAssignmentCandidates } from "./legacy-dashboard-analysis"
import { floorSourceFingerprint } from "./dashboard-floor-segments"

afterEach(() => vi.useRealTimers())

test("retains an earlier assigned machine despite a lighter post-outage queue", () => {
  const earlier = { machine: "CNC-10" }
  const later = { machine: "CNC-11" }
  const candidates = stableMachineAssignmentCandidates([later, earlier], ["CNC-10"], {
    machineLoad: new Map([["cnc-10", 4], ["cnc-11", 1]]),
    machineNextSetupDate: new Map([["cnc-10", "2026-10-07"], ["cnc-11", "2026-09-29"]]),
    machinePlannedDays: new Map([["cnc-10", 6], ["cnc-11", 1]]),
    machinePlannedQty: new Map([["cnc-10", 5_000], ["cnc-11", 100]]),
    machineUnavailableWindows: [{ machine: "cnc-11", fromDate: "2026-09-22", toDate: "2026-10-22", action: "shift_all", reason: "Breakdown", interruptedSetups: [], queuePlacements: [] }],
    orderPcs: 12_000,
    cycle: { cycleTime: 83 },
    plannedQtyBand: 1_000,
    readyDate: "2026-09-29",
    planningCalendar: { holidayDates: new Set<string>(), productiveHoursPerDay: 22.5 },
  })
  expect(candidates[0]).toBe(earlier)
})

function inputFor(good: number) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-21T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-20T06:00:00Z" })
  return {
    workbookName: "PostgreSQL", productionFloorCode: "cnc" as const,
    productionEntries: [{ jobCard: "A", partCode: "M5551", setupNo: "1", machine: "CNC-1", machineType: "CNC", operatorId: "OP", prodDate: "2026-09-20", outputQty: good, actualQty: good, rejectQty: 0, targetQty: 10_000 }],
    dataEntries: [
      entry("work_order", { jcNo: "A", partCode: "M5551", optionNumber: "1", orderPcs: 10_000, rmInwardDate: "2026-09-20", rmInwardKg: 1 }),
      ...["1", "2"].flatMap(setupNo => [
        entry("route", { partNo: "M5551", optionNumber: "1", setupNo, machineType: "CNC", machineFamily: "JT" }),
        entry("cycle", { partNo: "M5551", optionNumber: "1", setupNo, cycleTime: setupNo === "1" ? 60 : 120 }),
      ]),
      entry("shop_floor_status", { jcNo: "A", partCode: "M5551", optionNumber: "1", setupNo: "1", machine: "CNC-1", stage: good === 10_000 ? "item_complete" : "operator_started", completedAt: "2026-09-20T06:00:00Z" }),
      ...["CNC-1", "CNC-2"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "JT", status: "Active" })),
    ],
    previousMachinePlanDetailRows: [{ jcNo: "A", partCode: "M5551", optionNumber: "1", setupNo: "2", routeMachine: "JT", machine: "CNC-2" }],
  }
}

test("allows setup starts on weekly and festive offs while finish forecasts skip them", () => {
  const input = inputFor(0)
  input.productionEntries = []
  input.dataEntries = input.dataEntries.filter(row => row.payload.setupNo !== "2")
  input.dataEntries.find(row => row.entryType === "work_order")!.payload.orderPcs = 600
  input.dataEntries.find(row => row.entryType === "shop_floor_status")!.payload.stage = "raw_material_at_machine"
  const plan = () => buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows[0]

  vi.setSystemTime(new Date("2026-10-08T22:00:00+05:30"))
  const shiftFingerprint = floorSourceFingerprint(input, "shift-boundary", "cnc")
  expect(plan()).toMatchObject({ plannedStartDate: "08/10/2026", shopFloorTaskReady: true })
  vi.setSystemTime(new Date("2026-10-09T05:59:59+05:30"))
  expect(floorSourceFingerprint(input, "shift-boundary", "cnc")).toBe(shiftFingerprint)
  expect(plan()).toMatchObject({ plannedStartDate: "08/10/2026", shopFloorTaskReady: true, shopFloorTaskBlocker: "" })
  vi.setSystemTime(new Date("2026-10-09T06:00:00+05:30"))
  expect(floorSourceFingerprint(input, "shift-boundary", "cnc")).not.toBe(shiftFingerprint)
  // An unstarted setup is also available on the off; this is not a stage override.
  input.dataEntries = input.dataEntries.filter(row => row.entryType !== "shop_floor_status")
  expect(plan()).toMatchObject({ plannedStartDate: "09/10/2026", shopFloorTaskReady: true, plannedProductionEndDate: "10/10/2026" })
  input.dataEntries.push({ entryType: "planning_holiday", payload: { date: "2026-10-10", reason: "Festive off" }, createdAt: "2026-10-08T06:00:00Z" })
  expect(plan()).toMatchObject({ plannedStartDate: "09/10/2026", shopFloorTaskReady: true, plannedProductionEndDate: "11/10/2026" })
  input.dataEntries.push({ entryType: "planning_holiday", payload: { date: "2026-10-09", dayType: "Working Friday", reason: "Extra machining day" }, createdAt: "2026-10-08T06:00:00Z" })
  expect(plan()).toMatchObject({ plannedStartDate: "09/10/2026", shopFloorTaskReady: true, plannedProductionEndDate: "09/10/2026" })
  input.dataEntries = input.dataEntries.filter(row => row.payload.dayType !== "Working Friday")
  expect(plan()).toMatchObject({ plannedProductionEndDate: "11/10/2026" })
  vi.setSystemTime(new Date("2026-10-10T06:00:00+05:30"))
  expect(plan()).toMatchObject({ plannedStartDate: "10/10/2026", shopFloorTaskReady: true, plannedProductionEndDate: "11/10/2026" })
})

test("keeps a future CNC plan blocked during the preceding overnight shift", () => {
  const input = inputFor(0)
  input.productionEntries = []
  input.dataEntries = input.dataEntries.filter(row => row.entryType !== "shop_floor_status" && row.payload.setupNo !== "2")
  input.dataEntries.find(row => row.entryType === "work_order")!.payload.rmInwardDate = "2026-10-10"
  vi.setSystemTime(new Date("2026-10-09T05:59:59+05:30"))
  expect(buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows[0]).toMatchObject({
    plannedStartDate: "10/10/2026", shopFloorTaskReady: false,
    shopFloorTaskBlocker: "Planned date not due until 10/10/2026",
  })
})

test("releases a moved setup's zero-remaining source machine for the next ready job", () => {
  const fixture = inputFor(179)
  fixture.dataEntries = fixture.dataEntries.filter(row => row.payload.setupNo !== "2")
  fixture.dataEntries.find(row => row.entryType === "shop_floor_status")!.payload.stage = "planned"
  const input: Parameters<typeof buildLegacyDashboardSnapshot>[0] = fixture
  input.planOverrides = [{ jobCardNumber: "A", setupNumber: 1, fromMachineNumber: "CNC-1", toMachineNumber: "CNC-2", status: "Active", createdAt: "2026-09-20T12:00:00Z",
    interruptedSetups: [{ jobCardNumber: "A", setupNumber: 1, machineNumber: "CNC-1", finishedQuantity: 179 }], reason: "Move remaining work" }]
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-20T06:00:00Z" })
  fixture.dataEntries.push(
    entry("work_order", { jcNo: "B", partCode: "NEXT", optionNumber: "1", orderPcs: 1000, rmInwardDate: "2026-09-20", rmInwardKg: 1 }),
    entry("route", { partNo: "NEXT", optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
    entry("cycle", { partNo: "NEXT", optionNumber: "1", setupNo: "1", cycleTime: 60 }),
  )
  input.previousMachinePlanDetailRows = [{ jcNo: "B", partCode: "NEXT", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-1" }]
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  expect(rows.find(row => row.jcNo === "A" && row.machine === "CNC-1")).toMatchObject({ rawActualQty: 179, pendingGoodQty: 0, runningStatus: "Planner stopped", machineUnavailableSplitRole: "produced_on_unavailable_machine", plannedProductionEndDate: "20/09/2026" })
  expect(rows.find(row => row.jcNo === "A" && row.machine === "CNC-2")).toMatchObject({ pendingGoodQty: 9821 })
  expect(rows.find(row => row.jcNo === "B")).toMatchObject({ machine: "CNC-1", setupPlannedDate: "21/09/2026", shopFloorTaskReady: true })
  input.previousMachinePlanDetailRows = rows
  vi.setSystemTime(new Date("2026-09-22T06:00:00Z"))
  expect(buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows.find(row => row.jcNo === "B"))
    .toMatchObject({ machine: "CNC-1", setupPlannedDate: "22/09/2026", shopFloorTaskReady: true })
})

test("scopes shift holidays and reduces only the affected CNC production capacity", () => {
  const input = inputFor(0)
  input.productionEntries = []
  input.dataEntries = input.dataEntries.filter(row => row.entryType !== "shop_floor_status" && row.payload.setupNo !== "2")
  Object.assign(input.dataEntries.find(row => row.entryType === "work_order")!.payload, { orderPcs: 1000, rmInwardDate: "2026-09-21" })
  const plan = () => buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows[0]
  expect(plan()).toMatchObject({ plannedProductionEndDate: "21/09/2026" })
  for (const calendarScope of ["cnc", "factory", "conventional"]) {
    input.dataEntries.push({ entryType: "planning_holiday", payload: { date: "2026-09-21", calendarScope, shift: calendarScope === "conventional" ? "All" : "A", reason: "Shift holiday" }, createdAt: "2026-09-20T06:00:00Z" })
  }
  expect(plan()).toMatchObject({ plannedProductionEndDate: "22/09/2026", plannedProductionEndWorkingHours: 1.6667 })
  input.dataEntries.push({ entryType: "planning_holiday", payload: { date: "2026-09-22", shift: "All", reason: "Factory holiday" }, createdAt: "2026-09-20T06:00:00Z" })
  expect(plan()).toMatchObject({ plannedProductionEndDate: "23/09/2026" })
})

test("plans available WIP after an upstream setup completes below its order", () => {
  const input = inputFor(992)
  vi.setSystemTime(new Date("2026-09-20T09:00:00Z"))
  input.dataEntries.find(row => row.entryType === "work_order")!.payload.orderPcs = 1_100
  input.dataEntries.find(row => row.entryType === "shop_floor_status")!.payload.stage = "item_complete"
  input.productionEntries[0]!.targetQty = 1_100
  const unstarted = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
    .find(row => row.setupNo === "2")
  expect(unstarted).toMatchObject({
    physicalWipQty: 992, plannedStartDate: "20/09/2026",
    shopFloorTaskReady: true, shopFloorTaskBlocker: "",
  })
  input.dataEntries.push({
    entryType: "shop_floor_status",
    payload: { jcNo: "A", partCode: "M5551", optionNumber: "1", setupNo: "2", machine: "CNC-1", stage: "raw_material_at_machine" },
    createdAt: "2026-09-20T06:00:00Z",
  })

  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  expect(rows.find(row => row.setupNo === "2")).toMatchObject({
    physicalWipQty: 992, totalOrderPcs: 992, pendingGoodQty: 992, customerOrderPcs: 1_100,
    plannedStartDate: "20/09/2026",
    shopFloorTaskReady: true, shopFloorTaskBlocker: "",
  })
})

test("returns a sequential compatible setup to its preceding machine without a shared tool", () => {
  const input = inputFor(10_000)
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-19T06:00:00Z" })
  input.dataEntries.push(
    entry("work_order", { jcNo: "B", partCode: "OTHER", optionNumber: "1", orderPcs: 3_000, rmInwardDate: "2026-09-19", rmInwardKg: 1 }),
    entry("route", { partNo: "OTHER", optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
    entry("cycle", { partNo: "OTHER", optionNumber: "1", setupNo: "1", cycleTime: 60 }),
  )
  input.previousMachinePlanDetailRows.push({ jcNo: "B", partCode: "OTHER", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-1" })
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  expect(rows.find(row => row.setupNo === "2")).toMatchObject({
    machine: "CNC-1", machineAssignment: "Same-part machine continuity", physicalWipQty: 10_000,
  })
  expect(rows.find(row => row.jcNo === "B")?.machine).toBe("CNC-2")
  const repeated = buildLegacyDashboardSnapshot({ ...input, previousMachinePlanDetailRows: rows }).productionControl.machinePlanDetailRows
  expect(repeated.find(row => row.setupNo === "2")?.machine).toBe("CNC-1")
})

test("keeps a WIP-ready second setup on another machine when overlap finishes earlier", () => {
  const rows = buildLegacyDashboardSnapshot(inputFor(3_000)).productionControl.machinePlanDetailRows
  const first = rows.find(row => row.setupNo === "1")!
  const second = rows.find(row => row.setupNo === "2")!
  expect(first).toMatchObject({ machine: "CNC-1", runningStatus: "Running" })
  expect(second.machine).toBe("CNC-2")
  expect(new Date(String(second.plannedProductionStartDate).split("/").reverse().join("-")).getTime()).toBeLessThan(new Date(String(first.plannedProductionEndDate).split("/").reverse().join("-")).getTime())
})

test("releases a downstream setup when recorded WIP covers its buffer", () => {
  const input = inputFor(4_218)
  vi.setSystemTime(new Date("2026-10-06T06:00:00Z"))
  for (const row of input.dataEntries) {
    if (row.entryType === "cycle") row.payload.cycleTime = row.payload.setupNo === "1" ? 160 : 63
  }
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  const second = rows.find(row => row.setupNo === "2")
  expect(second).toMatchObject({
    machine: "CNC-2", physicalWipQty: 4_218,
    plannedStartDate: "06/10/2026", shopFloorTaskReady: true, shopFloorTaskBlocker: "",
  })
})

test("WIP-ready Setup 2 goes before all new Setup 1 work, then oldest RM first without PO dates", () => {
  const input = inputFor(10_000)
  vi.setSystemTime(new Date("2026-10-06T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-25T06:00:00Z" })
  // Setup 1 ran elsewhere; CNC-2 is busy. B and D got RM before A's WIP, but
  // A is half-processed; D's RM came before B's, even though B is bigger.
  input.dataEntries = input.dataEntries.filter(row => row.payload.machineNo !== "CNC-1")
  input.dataEntries.push(
    entry("work_order", { jcNo: "B", partCode: "NEXT", optionNumber: "1", orderPcs: 20_000, rmInwardDate: "2026-09-10", rmInwardKg: 1 }),
    entry("work_order", { jcNo: "D", partCode: "SMALL", optionNumber: "1", orderPcs: 100, rmInwardDate: "2026-09-05", rmInwardKg: 1 }),
    entry("work_order", { jcNo: "C", partCode: "BUSY", optionNumber: "1", orderPcs: 5000, rmInwardDate: "2026-09-01", rmInwardKg: 1 }),
    entry("shop_floor_status", { jcNo: "C", partCode: "BUSY", optionNumber: "1", setupNo: "1", machine: "CNC-2", stage: "operator_started", completedAt: "2026-10-05T06:00:00Z" }),
    ...["NEXT", "SMALL", "BUSY"].flatMap(partNo => [
      entry("route", { partNo, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
      entry("cycle", { partNo, optionNumber: "1", setupNo: "1", cycleTime: 60 }),
    ]),
  )
  input.productionEntries.push({ jobCard: "C", partCode: "BUSY", setupNo: "1", machine: "CNC-2", machineType: "CNC", operatorId: "OP", prodDate: "2026-10-05", outputQty: 100, actualQty: 100, rejectQty: 0, targetQty: 5_000 })
  input.previousMachinePlanDetailRows = []
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  const start = (jcNo: string) => String(rows.find(row => row.jcNo === jcNo && row.machine === "CNC-2")?.plannedStartDate)
  const isoStart = (jcNo: string) => start(jcNo).split("/").reverse().join("-")
  expect(isoStart("C") < isoStart("A")).toBe(true)
  expect(isoStart("A") < isoStart("D")).toBe(true)
  expect(isoStart("D") < isoStart("B")).toBe(true)
})

test.each(["planned", "raw_material_at_machine"])("older PO whose RM came later against a newer PO at stage %s", stage => {
  const input = inputFor(0)
  vi.setSystemTime(new Date("2026-10-06T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-10-05T06:00:00Z" })
  input.productionEntries = []
  input.previousMachinePlanDetailRows = []
  input.dataEntries = [
    entry("machine_master", { machineNo: "CNC-2", machineType: "CNC", machineFamily: "JT", status: "Active" }),
    entry("work_order", { jcNo: "NEW", partCode: "NEWPART", optionNumber: "1", orderPcs: 5_000, poDate: "2026-09-20", rmInwardDate: "2026-09-25", rmInwardKg: 1 }),
    entry("work_order", { jcNo: "OLD", partCode: "OLDPART", optionNumber: "1", orderPcs: 5_000, poDate: "2026-08-01", rmInwardDate: "2026-10-06", rmInwardKg: 1 }),
    ...["NEWPART", "OLDPART"].flatMap(partNo => [
      entry("route", { partNo, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
      entry("cycle", { partNo, optionNumber: "1", setupNo: "1", cycleTime: 60 }),
    ]),
    ...(stage === "planned" ? [] : [entry("shop_floor_status", { jcNo: "NEW", partCode: "NEWPART", optionNumber: "1", setupNo: "1", machine: "CNC-2", stage, completedAt: "2026-10-05T06:00:00Z" })]),
  ]
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  const start = (jcNo: string) => String(rows.find(row => row.jcNo === jcNo)?.plannedStartDate).split("/").reverse().join("-")
  expect(start("OLD") < start("NEW")).toBe(stage === "planned")
})

test.each(["Normal", "Urgent"])("older PO on a busier machine against a newer %s PO on a compatible machine", priority => {
  const input = inputFor(0)
  vi.setSystemTime(new Date("2026-10-06T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-10-05T06:00:00Z" })
  const job = (jcNo: string, orderPcs: number, poDate: string) => [
    entry("work_order", { jcNo, partCode: `${jcNo}-PART`, optionNumber: "1", orderPcs, poDate, rmInwardDate: "2026-09-25", rmInwardKg: 1 }),
    entry("route", { partNo: `${jcNo}-PART`, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
    entry("cycle", { partNo: `${jcNo}-PART`, optionNumber: "1", setupNo: "1", cycleTime: 60 }),
  ]
  const running = (jcNo: string, machine: string) => entry("shop_floor_status", { jcNo, partCode: `${jcNo}-PART`, optionNumber: "1", setupNo: "1", machine, stage: "operator_started", completedAt: "2026-10-05T06:00:00Z" })
  input.productionEntries = []
  input.dataEntries = [
    ...["CNC-1", "CNC-2"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "JT", status: "Active" })),
    ...job("RUN1", 2_600, "2026-07-01"), ...job("RUN2", 2_800, "2026-07-01"),
    ...job("OLD", 2_000, "2026-08-01"), ...job("NEW", 2_000, "2026-09-20"),
    running("RUN1", "CNC-1"), running("RUN2", "CNC-2"),
  ]
  input.previousMachinePlanDetailRows = [{ jcNo: "OLD", machine: "CNC-2" }, { jcNo: "NEW", machine: "CNC-1" }].map(({ jcNo, machine }) => ({ jcNo, partCode: `${jcNo}-PART`, optionNumber: "1", setupNo: "1", routeMachine: "JT", machine }))
  const plannerPriorities = priority === "Urgent" ? [{ jcNo: "NEW", partCode: "NEW-PART", priority, approvalMode: "idle_queue_only", createdAt: "2026-10-05T06:00:00Z" }] : []
  const rows = buildLegacyDashboardSnapshot({ ...input, plannerPriorities })
    .productionControl.machinePlanDetailRows
  const find = (jcNo: string) => rows.find(row => row.jcNo === jcNo)!
  const start = (jcNo: string) => String(find(jcNo).plannedStartDate).split("/").reverse().join("-")
  expect([find("RUN1").machine, find("RUN2").machine]).toEqual(["CNC-1", "CNC-2"])
  expect(start("OLD") < start("NEW")).toBe(priority === "Normal")
  // The next refresh, fed with this plan, keeps every job on its machine.
  const again = buildLegacyDashboardSnapshot({ ...input, plannerPriorities, previousMachinePlanDetailRows: rows as never })
    .productionControl.machinePlanDetailRows
  expect(again.map(row => [row.jcNo, row.machine, row.plannedStartDate])).toEqual(rows.map(row => [row.jcNo, row.machine, row.plannedStartDate]))
})

test.each([["1", ""], ["2", ""], ["1", "stopped there by the planner"]])("older PO's Setup %s behind a long job is planned first on the compatible machine that frees sooner %s", (setupNo, stopped) => {
  const input = inputFor(0)
  vi.setSystemTime(new Date("2026-10-06T06:00:00Z"))
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-10-05T06:00:00Z" })
  const status = (jcNo: string, machine: string, stage: string) => entry("shop_floor_status", { jcNo, partCode: `${jcNo}-PART`, optionNumber: "1", setupNo: "1", machine, stage, completedAt: "2026-10-05T06:00:00Z" })
  const waiting = ["OLD", "NEW"], setups = (jcNo: string) => waiting.includes(jcNo) && setupNo === "2" ? ["1", "2"] : ["1"]
  const jobs = [["LONG", 22_000, "2026-09-20"], ["SHORT", 3_500, "2026-07-01"], ["OLD", 5_000, "2026-08-01"], ["NEW", 5_000, "2026-09-25"]] as const
  input.dataEntries = [
    ...["CNC-1", "CNC-2", "CNC-9"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: machineNo === "CNC-9" ? "FIRST" : "JT", status: "Active" })),
    ...jobs.flatMap(([jcNo, orderPcs, poDate]) => [
      entry("work_order", { jcNo, partCode: `${jcNo}-PART`, optionNumber: "1", orderPcs, poDate, rmInwardDate: "2026-09-25", rmInwardKg: 1 }),
      ...setups(jcNo).flatMap((no, index, all) => [
        entry("route", { partNo: `${jcNo}-PART`, optionNumber: "1", setupNo: no, machineType: "CNC", machineFamily: index === all.length - 1 ? "JT" : "FIRST" }),
        entry("cycle", { partNo: `${jcNo}-PART`, optionNumber: "1", setupNo: no, cycleTime: 60 }),
      ]),
    ]),
    status("LONG", "CNC-1", "operator_started"), status("SHORT", "CNC-2", "operator_started"),
    ...(setupNo === "2" ? waiting.map(jcNo => status(jcNo, "CNC-9", "item_complete")) : []),
  ]
  input.productionEntries = setupNo === "2" ? waiting.map(jcNo => ({ jobCard: jcNo, partCode: `${jcNo}-PART`, setupNo: "1", machine: "CNC-9", machineType: "CNC", operatorId: "OP", prodDate: "2026-10-04", outputQty: 5_000, actualQty: 5_000, rejectQty: 0, targetQty: 5_000 })) : []
  input.previousMachinePlanDetailRows = [["OLD", "CNC-1"], ["NEW", "CNC-2"]].map(([jcNo, machine]) => ({ jcNo: jcNo!, partCode: `${jcNo}-PART`, optionNumber: "1", setupNo, routeMachine: "JT", machine: machine! }))
  const planOverrides = stopped ? [{ jobCardNumber: "SHORT", setupNumber: 1, fromMachineNumber: "CNC-1", toMachineNumber: "CNC-2", assignmentMode: "move", status: "Active", createdAt: "2026-10-04T06:00:00Z",
    interruptedSetups: [{ jobCardNumber: "OLD", setupNumber: 1, machineNumber: "CNC-2", finishedQuantity: 0 }] }] : []
  const rows = buildLegacyDashboardSnapshot({ ...input, planOverrides }).productionControl.machinePlanDetailRows
  const find = (jcNo: string) => rows.find(row => row.jcNo === jcNo && row.setupNo === setupNo)!
  const start = (jcNo: string) => String(find(jcNo).plannedStartDate).split("/").reverse().join("-")
  expect(find("OLD")).toMatchObject({ machine: stopped ? "CNC-1" : "CNC-2", runningStatus: "Planned" })
  if (stopped) return
  expect(start("OLD") < start("NEW")).toBe(true)
})

test("delays a WIP-ready Setup 2 that a slower Setup 1 would starve mid-run", () => {
  const input = inputFor(8_100)
  input.dataEntries.find(row => row.entryType === "work_order")!.payload.orderPcs = 30_000
  for (const row of input.dataEntries.filter(row => row.entryType === "cycle"))
    row.payload.cycleTime = row.payload.setupNo === "1" ? 120 : 30
  const setup2 = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows.find(row => row.setupNo === "2")
  // 8,100 recorded covers the 3-day buffer, but Setup 1 adds 675/day against 2,700/day use.
  expect(String(setup2?.plannedStartDate).split("/").reverse().join("-") > "2026-10-10").toBe(true)
})

test("reserves Setup 2 early and releases machine start on the first recorded WIP", () => {
  const decision = {
    target: "A", setupNo: "2", toMachine: "CNC-2",
    assignmentMode: "early_downstream", reason: "Approved overlap",
    createdAt: "2026-09-20T05:00:00Z",
  }
  const plannedInput = inputFor(0)
  plannedInput.productionEntries = []
  plannedInput.dataEntries = plannedInput.dataEntries.filter((row) => row.entryType !== "shop_floor_status")
  const planned = buildLegacyDashboardSnapshot({ ...plannedInput, planOverrides: [decision] })
    .productionControl.machinePlanDetailRows.find((row) => row.setupNo === "2")
  expect(planned).toMatchObject({
    machine: "CNC-2", earlyDownstreamWipException: true,
    physicalWipQty: 0, machineAssignment: "Planner-approved early downstream setup",
    shopFloorTaskReady: true,
  })
  plannedInput.dataEntries.push({
    entryType: "shop_floor_status",
    payload: { jcNo: "A", partCode: "M5551", optionNumber: "1", setupNo: "2", machine: "CNC-2", stage: "quality_approval" },
    createdAt: "2026-09-20T06:00:00Z",
  })
  const awaitingWip = buildLegacyDashboardSnapshot({ ...plannedInput, planOverrides: [decision] })
    .productionControl.machinePlanDetailRows.find((row) => row.setupNo === "2")
  expect(awaitingWip).toMatchObject({ shopFloorTaskReady: false })
  expect(awaitingWip?.shopFloorTaskBlocker).toContain("No recorded Setup 1 WIP")

  const runningInput = inputFor(100)
  vi.setSystemTime(new Date("2026-09-21T06:00:00Z"))
  const running = buildLegacyDashboardSnapshot({ ...runningInput, planOverrides: [decision] })
    .productionControl.machinePlanDetailRows.find((row) => row.setupNo === "2")
  expect(running).toMatchObject({
    machine: "CNC-2", physicalWipQty: 100,
    earlyDownstreamWipException: true, shopFloorTaskReady: true,
  })

  for (const row of plannedInput.dataEntries) {
    if (row.entryType === "route") row.payload.machineType = ""
    if (row.entryType === "machine_master") row.payload.machineType = "Blasting Machine"
    if (row.entryType === "shop_floor_status") row.payload.stage = "raw_material_at_machine"
  }
  const blastingPlan = () => buildLegacyDashboardSnapshot({ ...plannedInput, planOverrides: [decision] })
    .productionControl.machinePlanDetailRows.find((row) => row.setupNo === "2")
  expect(blastingPlan()).toMatchObject({ machineType: "Blasting Machine", physicalWipQty: 0, shopFloorTaskReady: false })
  plannedInput.productionEntries = runningInput.productionEntries
  expect(blastingPlan()).toMatchObject({ physicalWipQty: 100, shopFloorTaskReady: true })
})

test("continues the next setup after another Job Card's matching tool work", () => {
  const input = inputFor(1_064)
  vi.setSystemTime(new Date("2026-09-26T06:00:00Z"))
  for (const row of input.dataEntries) {
    if (row.entryType === "work_order") row.payload.orderPcs = 1_064
    if (row.entryType === "shop_floor_status") {
      row.payload.stage = "item_complete"
      row.payload.completedAt = "2026-09-24T06:00:00Z"
    }
  }
  input.productionEntries[0] = { ...input.productionEntries[0]!, prodDate: "2026-09-24", outputQty: 1_064, actualQty: 1_064 }
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-25T06:00:00Z" })
  input.dataEntries.push(
    entry("work_order", { jcNo: "B", partCode: "M5551", optionNumber: "1", orderPcs: 1_100, rmInwardDate: "2026-09-25", rmInwardKg: 1 }),
    entry("shop_floor_status", { jcNo: "B", partCode: "M5551", optionNumber: "1", setupNo: "1", machine: "CNC-1", stage: "item_complete", completedAt: "2026-09-26T06:00:00Z" }),
    ...["1", "2"].map(setupNo => entry("tooling", { partNo: "M5551", optionNumber: "1", setupNo, tooling: "NC284" })),
    entry("tooling_availability", { assetCode: "NC284", totalQuantity: 1, storeQuantity: 0, allocatedQuantity: 1 }),
  )
  input.productionEntries.push({ ...input.productionEntries[0]!, jobCard: "B", prodDate: "2026-09-26", outputQty: 992, actualQty: 992 })
  input.previousMachinePlanDetailRows.push({ jcNo: "B", partCode: "M5551", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-1" })

  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  expect(rows.find(row => row.jcNo === "A" && row.setupNo === "2")).toMatchObject({
    machine: "CNC-1", machineAssignment: "Same-part machine continuity", physicalWipQty: 1_064,
    machineContinuityReason: "Follow B setup 1 on CNC-1 to retain compatible settings",
  })
})

test("keeps matching work next when completing a setup releases the next route step", () => {
  const input = inputFor(10_000)
  vi.setSystemTime(new Date("2026-09-24T06:00:00Z"))
  input.productionEntries[0] = { ...input.productionEntries[0]!, prodDate: "2026-09-24", outputQty: 1_064, actualQty: 1_064 }
  for (const row of input.dataEntries) {
    if (row.entryType === "work_order") row.payload.orderPcs = 1_064
    if (row.entryType === "cycle") row.payload.cycleTime = row.payload.setupNo === "1" ? 70 : 55
    if (row.entryType === "shop_floor_status") row.payload.completedAt = "2026-09-24T01:40:00Z"
  }
  input.previousMachinePlanDetailRows[0]!.machine = "CNC-1"
  input.dataEntries = input.dataEntries.filter(row => row.entryType !== "machine_master" || row.payload.machineNo === "CNC-1")
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt: "2026-09-20T06:00:00Z" })
  input.dataEntries.push(
    entry("work_order", { jcNo: "B", partCode: "M5551", optionNumber: "1", orderPcs: 1_100, rmInwardDate: "2026-09-20", rmInwardKg: 1 }),
    entry("tooling_availability", { assetCode: "F1", totalQuantity: 1, storeQuantity: 0, allocatedQuantity: 1 }),
    ...["1", "2"].map(setupNo => entry("tooling", { partNo: "M5551", optionNumber: "1", setupNo, fixture: "F1" })),
  )
  input.previousMachinePlanDetailRows.push({ jcNo: "B", partCode: "M5551", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-1" })
  const rows = buildLegacyDashboardSnapshot(input).productionControl.machinePlanDetailRows
  const next = rows.filter(row => row.machine === "CNC-1" && row.runningStatus === "Planned")
    .sort((a, b) => String(a.plannedProductionStartDate).split("/").reverse().join("").localeCompare(String(b.plannedProductionStartDate).split("/").reverse().join("")))[0]
  expect(next).toMatchObject({ jcNo: "B", setupNo: "1", plannedProductionStartDate: "24/09/2026", shopFloorTaskReady: true })
  const repeated = buildLegacyDashboardSnapshot({ ...input, previousMachinePlanDetailRows: rows }).productionControl.machinePlanDetailRows
  expect(repeated.find(row => row.jcNo === "B" && row.setupNo === "1"))
    .toMatchObject({ machine: "CNC-1", plannedProductionStartDate: "24/09/2026", shopFloorTaskReady: true })
})
