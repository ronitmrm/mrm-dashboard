import { afterEach, expect, test, vi } from "vitest"

import { buildLegacyDashboardSnapshot, buildLegacyDashboardSnapshotWithPlanning } from "./legacy-dashboard-analysis"

afterEach(() => {
  vi.useRealTimers()
})

test("uses 22.5 productive hours per day only for CNC-01 cycle-based planning", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-21T05:00:00.000Z"))

  const createdAt = "2026-09-21T05:00:00.000Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({
    entryType,
    payload,
    createdAt,
  })
  const planFor = (productionFloorCode: "cnc" | "conventional") => {
    const input = {
      productionFloorCode,
      workbookName: "PostgreSQL",
      productionEntries: [],
      dataEntries: [
        entry("work_order", {
          jcNo: "CAPACITY-CHECK",
          partCode: "CAPACITY-PART",
          optionNumber: "1",
          orderPcs: 200,
          rmInwardDate: "2026-09-21",
          rmInwardKg: 1,
        }),
        entry("route", {
          partNo: "CAPACITY-PART",
          optionNumber: "1",
          setupNo: "1",
          machineType: "CNC",
          machineFamily: "CAPACITY-FAMILY",
        }),
        entry("cycle", {
          partNo: "CAPACITY-PART",
          optionNumber: "1",
          setupNo: "1",
          cycleTime: 288,
        }),
        entry("tooling", {
          partNo: "CAPACITY-PART",
          optionNumber: "1",
          setupNo: "1",
        }),
        entry("machine_master", {
          machineNo: "CAPACITY-01",
          machineType: "CNC",
          machineFamily: "CAPACITY-FAMILY",
          status: "Active",
        }),
      ],
    }
    const control = buildLegacyDashboardSnapshot(input).productionControl
    if (!("machinePlanDetailRows" in control)) throw new Error("Missing plan")
    return control.machinePlanDetailRows.find(
      (row) => row.jcNo === "CAPACITY-CHECK"
    )
  }

  expect(planFor("cnc")).toMatchObject({
    plannedProductionStartDate: "21/09/2026",
    plannedProductionEndDate: "21/09/2026",
    planningAssumption: expect.stringContaining("22.5 hrs/day"),
  })
  expect(planFor("conventional")).toMatchObject({
    plannedProductionStartDate: "21/09/2026",
    plannedProductionEndDate: "22/09/2026",
    planningAssumption: expect.stringContaining("8 hrs/day"),
  })
})

test("planner can add an idle parallel machine without stopping current machines", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-21T05:00:00.000Z"))

  const createdAt = "2026-09-21T05:00:00.000Z"
  const dataEntries = [
    {
      entryType: "work_order",
      payload: {
        jcNo: "PARALLEL-CHECK",
        partCode: "PARALLEL-PART",
        optionNumber: "1",
        orderPcs: 50_000,
        rmInwardDate: "2026-09-21",
        rmInwardKg: 1,
      },
      createdAt,
    },
    {
      entryType: "route",
      payload: {
        partNo: "PARALLEL-PART",
        optionNumber: "1",
        setupNo: "1",
        machineType: "CNC",
        machineFamily: "PARALLEL-FAMILY",
      },
      createdAt,
    },
    {
      entryType: "cycle",
      payload: {
        partNo: "PARALLEL-PART",
        optionNumber: "1",
        setupNo: "1",
        cycleTime: 60,
      },
      createdAt,
    },
    {
      entryType: "tooling",
      payload: {
        partNo: "PARALLEL-PART",
        optionNumber: "1",
        setupNo: "1",
      },
      createdAt,
    },
    ...["CNC-01", "CNC-02", "CNC-05"].map((machineNo) => ({
      entryType: "machine_master",
      payload: {
        machineNo,
        machineType: "CNC",
        machineFamily: "PARALLEL-FAMILY",
        status: "Active",
      },
      createdAt,
    })),
  ]
  const productionFor = (rows: { machine: string; actualQty: number }[]) => rows.map(({ machine, actualQty }) => ({
    jobCard: "PARALLEL-CHECK",
    partCode: "PARALLEL-PART",
    setupNo: "1",
    machine,
    machineType: "CNC",
    operatorId: "OP",
    prodDate: "2026-09-21",
    outputQty: actualQty,
    actualQty,
    rejectQty: 0,
    targetQty: 25_000,
  }))
  const productionEntries = productionFor([
    { machine: "CNC-01", actualQty: 20_000 },
    { machine: "CNC-02", actualQty: 1_000 },
  ])
  const plan = (planOverrides: Record<string, unknown>[] = [], entries = productionEntries, currentShopFloorStatusRows?: Record<string, unknown>[]) =>
    buildLegacyDashboardSnapshot({
      productionFloorCode: "cnc",
      workbookName: "PostgreSQL",
      productionEntries: entries,
      dataEntries,
      planOverrides,
      currentShopFloorStatusRows,
    }).productionControl.machinePlanDetailRows.filter(
      (row) => row.jcNo === "PARALLEL-CHECK" && row.setupNo === "1"
    )

  expect(plan().map((row) => row.machine).sort()).toEqual(["CNC-01", "CNC-02"])

  const replanned = plan([{
    assignmentMode: "add_parallel_machine",
    target: "PARALLEL-CHECK",
    setupNo: "1",
    toMachine: "CNC-05",
    reason: "Use idle capacity",
    status: "Active",
    createdAt,
  }])

  expect(replanned.map((row) => row.machine).sort()).toEqual([
    "CNC-01",
    "CNC-02",
    "CNC-05",
  ])
  expect(replanned).toEqual(expect.arrayContaining([
    expect.objectContaining({
      machine: "CNC-05",
      machineAssignment: "Planner-added parallel machine",
      parallelMachineCount: 3,
      plannerParallelMachineAdded: true,
    }),
  ]))
  expect(replanned.reduce((total, row) => total + Number(row.pendingGoodQty), 0))
    .toBe(29_001)

  // Setup finished on the original machines: the unused parallel machine drops off.
  const finished = plan([{
    assignmentMode: "add_parallel_machine",
    target: "PARALLEL-CHECK",
    setupNo: "1",
    toMachine: "CNC-05",
    reason: "Use idle capacity",
    status: "Active",
    createdAt,
  }], productionFor([{ machine: "CNC-01", actualQty: 50_000 }]))
  expect(finished.map((row) => row.machine)).toEqual(["CNC-01"])

  // Marked Item Complete short of the order (e.g. RM short): the unused parallel machine still drops off.
  const finishedShort = plan([{
    assignmentMode: "add_parallel_machine",
    target: "PARALLEL-CHECK",
    setupNo: "1",
    toMachine: "CNC-05",
    reason: "Use idle capacity",
    status: "Active",
    createdAt,
  }], productionFor([{ machine: "CNC-01", actualQty: 20_000 }]), [
    { jcNo: "PARALLEL-CHECK", partCode: "PARALLEL-PART", optionNumber: "1", setupNo: "1", machine: "CNC-01", stage: "item_complete", hasRecordedStart: true, createdAt },
  ])
  expect(finishedShort.map((row) => row.machine)).toEqual(["CNC-01"])
})

test("planner-added first-position parallel work is ready today ahead of older unstarted work", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-22T12:30:00Z"))
  const createdAt = "2026-09-22T12:09:00Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const dataEntries = [
    ...[
      { jcNo: "P2132", partCode: "R131", orderPcs: 6750, rmInwardDate: "2026-09-21", cycleTime: 87 },
      { jcNo: "P2275", partCode: "M2123B", orderPcs: 1100, rmInwardDate: "2026-09-01", cycleTime: 87 },
    ].flatMap(({ cycleTime, ...job }) => [
      entry("work_order", { ...job, optionNumber: "1", rmInwardKg: 1 }),
      entry("route", { partNo: job.partCode, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "T42" }),
      entry("cycle", { partNo: job.partCode, optionNumber: "1", setupNo: "1", cycleTime }),
    ]),
    ...["CNC-39", "CNC-40"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "T42", status: "Active" })),
    entry("shop_floor_status", { jcNo: "P2132", partCode: "R131", optionNumber: "1", setupNo: "1", machine: "CNC-40", stage: "operator_started", completedAt: "2026-09-21T13:24:00Z" }),
  ]
  const rows = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc", workbookName: "PostgreSQL", productionEntries: [], dataEntries,
    previousMachinePlanDetailRows: [
      { jcNo: "P2132", partCode: "R131", optionNumber: "1", setupNo: "1", machine: "CNC-40", routeMachine: "T42" },
      { jcNo: "P2275", partCode: "M2123B", optionNumber: "1", setupNo: "1", machine: "CNC-39", routeMachine: "T42" },
    ],
    planOverrides: [{
      target: "P2132", setupNo: "1", toMachine: "CNC-39", assignmentMode: "add_parallel_machine", createdAt,
      queuePlacements: [{ targetJobCardNumber: "P2132", targetPartCode: "R131", targetSetupNumber: 1, targetSourceMachineNumber: "CNC-40", targetMachineNumber: "CNC-39" }],
    }],
  }).productionControl.machinePlanDetailRows
  const added = rows.find(row => row.jcNo === "P2132" && row.machine === "CNC-39")
  expect(added).toMatchObject({ plannedProductionStartDate: "22/09/2026", shopFloorTaskReady: true })
  expect(rows.find(row => row.jcNo === "P2132" && row.machine === "CNC-40"))
    .toMatchObject({ runningStatus: "Running", shopFloorStage: "operator_started" })
  expect(rows.find(row => row.jcNo === "P2275")?.plannedProductionStartDate).toBe("27/09/2026")
})

test("move setup honors first position when its source interruption has no output", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-28T12:30:00Z"))
  const createdAt = "2026-09-28T10:28:25Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const dataEntries = [
    ...[
      { jcNo: "P2262", partCode: "M2159B", orderPcs: 50, rmInwardDate: "2026-09-20" },
      { jcNo: "P1428", partCode: "M269", orderPcs: 500, rmInwardDate: "2026-09-01" },
    ].flatMap((job) => [
      entry("work_order", { ...job, optionNumber: "1", rmInwardKg: 1 }),
      entry("route", { partNo: job.partCode, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "T42" }),
      entry("cycle", { partNo: job.partCode, optionNumber: "1", setupNo: "1", cycleTime: 87 }),
    ]),
    ...["CNC-1", "CNC-2"].map((machineNo) => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "T42", status: "Active" })),
  ]
  const rows = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc", workbookName: "PostgreSQL", productionEntries: [], dataEntries,
    previousMachinePlanDetailRows: [
      { jcNo: "P2262", partCode: "M2159B", optionNumber: "1", setupNo: "1", machine: "CNC-1", routeMachine: "T42" },
      { jcNo: "P1428", partCode: "M269", optionNumber: "1", setupNo: "1", machine: "CNC-2", routeMachine: "T42" },
    ],
    planOverrides: [{
      target: "P2262", setupNo: "1", fromMachine: "CNC-1", toMachine: "CNC-2", assignmentMode: "move", createdAt,
      interruptedSetups: [{ jobCardNumber: "P2262", machineNumber: "CNC-1", setupNumber: 1, finishedQuantity: 0 }],
      queuePlacements: [{ targetJobCardNumber: "P2262", targetPartCode: "M2159B", targetSetupNumber: 1, targetSourceMachineNumber: "CNC-1", targetMachineNumber: "CNC-2" }],
    }],
  }).productionControl.machinePlanDetailRows
  const moved = rows.find((row) => row.jcNo === "P2262")
  expect(moved).toMatchObject({ machine: "CNC-2", plannedProductionStartDate: "28/09/2026", shopFloorTaskReady: true })
  expect(rows.filter((row) => row.machine === "CNC-2").sort((a, b) =>
    String(a.plannedProductionStartDate).localeCompare(String(b.plannedProductionStartDate))
  )[0]?.jcNo).toBe("P2262")
})

test("machine moves keep original and replacement job cards separate for the same part", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-29T06:30:00Z"))
  const replacement = "P2263 · Rev 1 · Replacement"
  const partCode = "M2160B"
  const createdAt = "2026-10-28T14:07:45Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const rows = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc", workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      ...["P2263", replacement].map(jcNo => entry("work_order", { jcNo, partCode, optionNumber: "1", orderPcs: 60, rmInwardDate: "2026-10-28", rmInwardKg: 1 })),
      entry("route", { partNo: partCode, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "T25" }),
      entry("cycle", { partNo: partCode, optionNumber: "1", setupNo: "1", cycleTime: 50 }),
      ...["CNC-10", "CNC-13", "CNC-15"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "T25", status: "Active" })),
    ],
    previousMachinePlanDetailRows: [{ jcNo: replacement, partCode, optionNumber: "1", setupNo: "1", machine: "CNC-15", routeMachine: "T25" }],
    planOverrides: [
      { jobCardNumber: "P2263", partCode, setupNumber: 1, fromMachineNumber: "CNC-13", toMachineNumber: "CNC-10", assignmentMode: "move", reason: "Original move", createdAt: "2026-09-29T05:54:15Z" },
      { jobCardNumber: replacement, partCode, setupNumber: 1, fromMachineNumber: "CNC-10", toMachineNumber: "CNC-13", assignmentMode: "move", reason: "Npd Item", createdAt },
    ],
  }).productionControl.machinePlanDetailRows

  expect(rows.find(row => row.jcNo === "P2263")).toMatchObject({ machine: "CNC-10", plannerActionConflict: "", planOverrideReason: "Original move" })
  expect(rows.find(row => row.jcNo === replacement)).toMatchObject({ machine: "CNC-13", plannerActionConflict: "", planOverrideReason: "Npd Item" })
})

test("newer first-position move takes precedence over an older breakdown placement", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-21T13:42:00Z"))
  const createdAt = "2026-10-01T06:00:00Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const input = {
    productionFloorCode: "cnc" as const, workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      ...[
        { jcNo: "P2288", partCode: "M870", orderPcs: 300, cycleTime: 70 },
        { jcNo: "P2061", partCode: "R160", orderPcs: 800, cycleTime: 60 },
      ].flatMap(({ cycleTime, ...job }) => [
        entry("work_order", { ...job, optionNumber: "1", rmInwardDate: "2026-10-01", rmInwardKg: 1 }),
        entry("route", { partNo: job.partCode, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
        entry("cycle", { partNo: job.partCode, optionNumber: "1", setupNo: "1", cycleTime }),
      ]),
      ...["CNC-1", "CNC-2"].map(machineNo => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "JT", status: "Active" })),
    ],
    previousMachinePlanDetailRows: [
      { jcNo: "P2288", partCode: "M870", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-2" },
      { jcNo: "P2061", partCode: "R160", optionNumber: "1", setupNo: "1", routeMachine: "JT", machine: "CNC-1" },
    ],
    plannerPriorities: [{ jcNo: "P2288", partCode: "M870", priority: "Urgent", approvalMode: "idle_queue_only", createdAt: "2026-10-21T12:58:00Z" }],
    planOverrides: [{
      jobCardNumber: "P2288", setupNumber: 1, fromMachineNumber: "CNC-2", toMachineNumber: "CNC-1", assignmentMode: "move", createdAt: "2026-10-21T12:35:00Z",
      interruptedSetups: [{ jobCardNumber: "P2288", machineNumber: "CNC-2", setupNumber: 1, finishedQuantity: 0 }],
      queuePlacements: [{ targetJobCardNumber: "P2288", targetPartCode: "M870", targetSetupNumber: 1, targetSourceMachineNumber: "CNC-2", targetMachineNumber: "CNC-1", queueBeforeSetups: [] }],
    }],
    machineConstraints: [{
      machineNo: "CNC-11", unavailableFrom: "2026-09-22", unavailableTo: "2026-10-22", availableOn: "2026-09-29", status: "Available", rescheduleAction: "shift_all", createdAt: "2026-09-22T06:00:00Z",
      queuePlacements: [{ targetJobCardNumber: "P2061", targetPartCode: "R160", targetSetupNumber: 1, targetSourceMachineNumber: "CNC-11", targetMachineNumber: "CNC-1", queueBeforeSetups: [] }],
    }],
  }
  const plan = (prepared = false) => buildLegacyDashboardSnapshot({
    ...input,
    dataEntries: [...input.dataEntries, ...(prepared ? [entry("shop_floor_status", {
      jcNo: "P2061", partCode: "R160", optionNumber: "1", setupNo: "1", machine: "CNC-1", stage: "raw_material_at_machine", completedAt: "2026-10-21T10:52:00Z",
    })] : [])],
  }).productionControl.machinePlanDetailRows.filter(row => row.machine === "CNC-1")

  const rows = plan()
  expect(rows.find(row => row.jcNo === "P2288")).toMatchObject({ plannedProductionStartDate: "21/10/2026", shopFloorTaskReady: true })
  expect(rows.find(row => row.jcNo === "P2061")?.plannedProductionStartDate).toBe("22/10/2026")

  const preparedRows = plan(true)
  expect(preparedRows.find(row => row.jcNo === "P2061")).toMatchObject({ plannedProductionStartDate: "21/10/2026", shopFloorStage: "raw_material_at_machine" })
  expect(preparedRows.find(row => row.jcNo === "P2288")?.plannedProductionStartDate).toBe("22/10/2026")
})

test("newer urgent request precedes older urgent unstarted work on the same machine", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-22T08:00:00Z"))
  const createdAt = "2026-10-01T06:00:00Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const input = {
    productionFloorCode: "cnc" as const, workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      ...[
        { jcNo: "P2134", partCode: "M1368B" },
        { jcNo: "P2258", partCode: "M2102" },
      ].flatMap(job => [
        entry("work_order", { ...job, optionNumber: "1", orderPcs: 100, rmInwardDate: "2026-10-01", rmInwardKg: 1 }),
        entry("route", { partNo: job.partCode, optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "HX" }),
        entry("cycle", { partNo: job.partCode, optionNumber: "1", setupNo: "1", cycleTime: 60 }),
      ]),
      entry("machine_master", { machineNo: "HX-01", machineType: "CNC", machineFamily: "HX", status: "Active" }),
    ],
    previousMachinePlanDetailRows: [
      { jcNo: "P2134", partCode: "M1368B", optionNumber: "1", setupNo: "1", routeMachine: "HX", machine: "HX-01" },
      { jcNo: "P2258", partCode: "M2102", optionNumber: "1", setupNo: "1", routeMachine: "HX", machine: "HX-01" },
    ],
    plannerPriorities: [
      { jobCardNumber: "P2134", partCode: "M1368B", priority: "Urgent", approvalMode: "allow_started_not_running", createdAt: "2026-10-11T10:23:35.478Z",
        interruptedSetups: [{ jobCardNumber: "P2057", machineNumber: "HX-01", setupNumber: 1, finishedQuantity: 0 }] },
      { jobCardNumber: "P2258", partCode: "M2102", priority: "Urgent", approvalMode: "idle_queue_only", createdAt: "2026-10-22T06:54:51.162Z" },
    ],
  }
  const plan = (prepared = false) => buildLegacyDashboardSnapshot({
    ...input,
    dataEntries: [...input.dataEntries, ...(prepared ? [entry("shop_floor_status", {
      jcNo: "P2134", partCode: "M1368B", optionNumber: "1", setupNo: "1", machine: "HX-01", stage: "raw_material_at_machine", completedAt: "2026-10-22T06:00:00Z",
    })] : [])],
  }).productionControl.machinePlanDetailRows

  const rows = plan()
  expect(rows.find(row => row.jcNo === "P2258")).toMatchObject({ machine: "HX-01", plannedProductionStartDate: "22/10/2026", shopFloorTaskReady: true })
  expect(rows.find(row => row.jcNo === "P2134")?.plannedProductionStartDate).toBe("23/10/2026")

  const preparedRows = plan(true)
  expect(preparedRows.find(row => row.jcNo === "P2134")).toMatchObject({ plannedProductionStartDate: "22/10/2026", shopFloorStage: "raw_material_at_machine" })
  expect(preparedRows.find(row => row.jcNo === "P2258")?.plannedProductionStartDate).toBe("23/10/2026")
})

test("move setup honors a target machine after its past outage", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-10-03T11:27:00Z"))
  const createdAt = "2026-10-03T09:25:56Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const rows = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc", workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      entry("work_order", { jcNo: "P1447", partCode: "M2066B", orderPcs: 1000, rmInwardDate: "2026-09-28", rmInwardKg: 1 }),
      entry("route", { partNo: "M2066B", optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
      entry("cycle", { partNo: "M2066B", optionNumber: "1", setupNo: "1", cycleTime: 60 }),
      ...["CNC-3", "CNC-14"].map((machineNo) => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: "JT", status: "Active" })),
    ],
    previousMachinePlanDetailRows: [{ jcNo: "P1447", partCode: "M2066B", optionNumber: "1", setupNo: "1", machine: "CNC-3", routeMachine: "JT" }],
    machineConstraints: [{ machineNo: "CNC-14", unavailableFrom: "2026-09-28", unavailableTo: "2026-10-03", availableOn: "2026-09-29", rescheduleAction: "shift_all", status: "Available" }],
    planOverrides: [{ jobCardNumber: "P1447", setupNumber: 1, fromMachineNumber: "CNC-3", toMachineNumber: "CNC-14", assignmentMode: "move", createdAt,
      interruptedSetups: [{ jobCardNumber: "P1447", setupNumber: 1, machineNumber: "CNC-3", finishedQuantity: 0 }],
      queuePlacements: [{ targetJobCardNumber: "P1447", targetPartCode: "M2066B", targetSetupNumber: 1, targetSourceMachineNumber: "CNC-3", targetMachineNumber: "CNC-14" }],
    }],
  }).productionControl.machinePlanDetailRows.filter((row) => row.jcNo === "P1447")

  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ machine: "CNC-14", optionNumber: "1", setupNo: "1" })
})

test("revised cycle time forecasts only the remaining quantity after recorded production", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-09-07T05:00:00.000Z"))

  const entry = (entryType: string, payload: Record<string, unknown>, createdAt = "2026-09-07T05:00:00.000Z") => ({
    entryType,
    payload,
    createdAt,
  })
  const dataEntries = [
    entry("work_order", {
      jcNo: "CYCLE-REVISION-CHECK",
      partCode: "CYCLE-REVISION-PART",
      optionNumber: "1",
      orderPcs: 10_000,
      rmInwardDate: "2026-09-01",
      rmInwardKg: 1,
    }, "2026-09-01T05:00:00.000Z"),
    ...[
      { setupNo: "1", machineFamily: "REVISION-UPSTREAM", cycleTime: 20 },
      { setupNo: "2", machineFamily: "REVISION-DOWNSTREAM", cycleTime: 40 },
    ].flatMap(({ setupNo, machineFamily, cycleTime }) => [
      entry("route", {
        partNo: "CYCLE-REVISION-PART",
        optionNumber: "1",
        setupNo,
        machineType: "CNC",
        machineFamily,
      }, "2026-09-01T05:00:00.000Z"),
      entry("cycle", {
        partNo: "CYCLE-REVISION-PART",
        optionNumber: "1",
        setupNo,
        cycleTime,
        ...(setupNo === "1" ? { cycleRevisionEffectiveAt: "2026-09-07T05:00:00.000Z" } : {}),
      }, "2026-09-01T05:00:00.000Z"),
      entry("tooling", {
        partNo: "CYCLE-REVISION-PART",
        optionNumber: "1",
        setupNo,
      }, "2026-09-01T05:00:00.000Z"),
      entry("machine_master", {
        machineNo: `REVISION-${setupNo}`,
        machineType: "CNC",
        machineFamily,
        status: "Active",
      }, "2026-09-01T05:00:00.000Z"),
    ]),
  ]
  const productionEntries = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-05", "2026-09-06"].map((prodDate) => ({
    jobCard: "CYCLE-REVISION-CHECK",
    partCode: "CYCLE-REVISION-PART",
    setupNo: "1",
    machine: "REVISION-1",
    machineType: "CNC",
    operatorId: "OP",
    prodDate,
    outputQty: 1_000,
    actualQty: 1_000,
    rejectQty: 0,
    targetQty: 10_000,
  }))

  const plan = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc",
    workbookName: "PostgreSQL",
    productionEntries,
    dataEntries,
  }).productionControl.machinePlanDetailRows.filter(
    (row) => row.jcNo === "CYCLE-REVISION-CHECK"
  )

  expect(plan).toEqual(expect.arrayContaining([
    expect.objectContaining({
      setupNo: "1",
      rawActualQty: 5_000,
      pendingGoodQty: 5_000,
      plannedProductionEndDate: "08/09/2026",
    }),
    expect.objectContaining({
      setupNo: "2",
      plannedProductionStartDate: "07/09/2026",
    }),
  ]))
})

test("job-card priority saved as jobCardNumber stays on that job card, not every job of the part", () => {
  const createdAt = "2026-10-01T06:00:00Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const rows = buildLegacyDashboardSnapshot({
    productionFloorCode: "cnc", workbookName: "PostgreSQL", productionEntries: [],
    dataEntries: [
      ...["P2230", "P3365"].map(jcNo => entry("work_order", { jcNo, partCode: "M356B", optionNumber: "1", orderPcs: 100, rmInwardDate: "2026-10-01", rmInwardKg: 1 })),
      entry("route", { partNo: "M356B", optionNumber: "1", setupNo: "1", machineType: "CNC", machineFamily: "JT" }),
      entry("cycle", { partNo: "M356B", optionNumber: "1", setupNo: "1", cycleTime: 60 }),
      entry("machine_master", { machineNo: "CNC-4", machineType: "CNC", machineFamily: "JT", status: "Active" }),
    ],
    plannerPriorities: [{ jobCardNumber: "P2230", partCode: "M356B", priority: "Urgent", approvalMode: "idle_queue_only", createdAt: "2026-10-21T12:58:00Z" }],
  }).productionControl.machinePlanDetailRows

  expect(rows.find(row => row.jcNo === "P2230")?.plannerPriority).toBe("Urgent")
  expect(rows.find(row => row.jcNo === "P3365")?.plannerPriority).not.toBe("Urgent")
})

test("a later setup waiting at its machine lets its own earlier setup run there first", () => {
  const createdAt = "2026-12-01T06:00:00Z"
  const entry = (entryType: string, payload: Record<string, unknown>) => ({ entryType, payload, createdAt })
  const rows = buildLegacyDashboardSnapshotWithPlanning({
    productionFloorCode: "cnc", workbookName: "PostgreSQL",
    productionEntries: [{ jobCard: "P-LOOP", partCode: "LOOP", optionNumber: "1", setupNo: "1", machine: "AC-01", machineType: "CNC",
      operatorId: "OP", prodDate: "2026-12-05", outputQty: 2000, actualQty: 2000, rejectQty: 0, targetQty: 2000 }],
    dataEntries: [
      entry("work_order", { jcNo: "P-LOOP", partCode: "LOOP", optionNumber: "1", orderPcs: 2000, rmInwardDate: "2026-12-01", rmInwardKg: 1 }),
      ...[1, 2, 3].flatMap((setupNo) => [
        entry("route", { partNo: "LOOP", optionNumber: "1", setupNo, machineType: "CNC", machineFamily: setupNo === 1 ? "AC" : "T42" }),
        entry("cycle", { partNo: "LOOP", optionNumber: "1", setupNo, cycleTime: 60 }),
      ]),
      ...["AC-01", "CNC-X"].map((machineNo) => entry("machine_master", { machineNo, machineType: "CNC", machineFamily: machineNo === "AC-01" ? "AC" : "T42", status: "Active" })),
    ],
    currentShopFloorStatusRows: [
      { jcNo: "P-LOOP", partCode: "LOOP", optionNumber: "1", setupNo: "1", machine: "AC-01", stage: "item_complete", hasRecordedStart: true, createdAt },
      { jcNo: "P-LOOP", partCode: "LOOP", optionNumber: "1", setupNo: "3", machine: "CNC-X", stage: "raw_material_at_machine", hasRecordedStart: false, createdAt },
    ],
  }, { calculationTime: Date.parse("2026-12-12T06:30:00Z"), forceFullCalculation: true }).snapshot.productionControl.machinePlanDetailRows
  const setup = (setupNo: string) => rows.find((row) => row.jcNo === "P-LOOP" && row.setupNo === setupNo)
  expect(setup("2")).toMatchObject({ machine: "CNC-X", plannedProductionStartDate: "12/12/2026" })
  // Before: setup 3 held CNC-X waiting for setup 2 behind it, and both drifted months out.
  expect(setup("3")).toMatchObject({ machine: "CNC-X", plannedProductionStartDate: "14/12/2026" })
})
