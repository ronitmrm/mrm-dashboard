import { Pool, type PoolClient } from "pg"
import { afterEach, expect, test, vi } from "vitest"
import { createCommercialMasterRepository } from "./commercial-masters"
import { createStoreRepository } from "./store"
import { createDashboardPlanningRepository } from "./dashboard-planning"
import { createQualityRepository } from "./quality"
import { createRecruitmentRepository } from "./recruitment"
import { createMaintenanceRepository } from "./maintenance"

afterEach(() => vi.restoreAllMocks())

test("saving a maintenance definition queues its master table refresh before commit", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({ rows: [{ id: "saved", inserted: true }] }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await createMaintenanceRepository({ pool }).upsertDefinition({
    organizationId: "organization", code: "MM001", name: "Monthly Maintenance",
    frequencyDays: 30, items: [], payload: { maintenanceCode: "MM001" },
  })
  expect(query).toHaveBeenCalledWith(expect.stringContaining("'mrm-dashboard', 'dataEntries'"), expect.any(Array))
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO derived.refresh_jobs"), expect.any(Array))
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO derived.outbox_events"), expect.any(Array))
  expect(query).toHaveBeenLastCalledWith("COMMIT")
  await pool.end()
})

test("saving a maintenance checklist queues its master table refresh before commit", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({ rows: [{ id: "saved", inserted: true }] }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await createMaintenanceRepository({ pool }).upsertChecklistItem({
    organizationId: "organization", checklistCode: "MC001", checklistTitle: "Monthly",
    item: { itemKey: "1", sequence: 1, prompt: "Clean", inputType: "checkbox", required: true },
    payload: { checklistCode: "MC001", sequence: 1 },
  })
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO derived.refresh_jobs"), expect.any(Array))
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO derived.outbox_events"), expect.any(Array))
  expect(query).toHaveBeenLastCalledWith("COMMIT")
  await pool.end()
})

test("route setup saves fetch Machine Type from the selected unit's Machine Master", async () => {
  const pool = new Pool()
  const query = vi.fn(async (sql: string, values?: unknown[]) => ({
    rows: sql.includes("FROM catalog.machines")
      ? [{ machineFamily: String(values?.[2]), machineType: "Drilling" }]
      : [{ id: "existing" }],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await createDashboardPlanningRepository({ pool }).upsertRouteOption({
    organizationId: "organization", itemUid: "P1", routeCode: "1",
    productionFloorCode: "cnc", machineFamily: "D5",
    sourcePayload: { machineType: "Incorrect" },
    setups: [{ setupNumber: 1, sequence: 1, operationCode: "Drill" }],
  })
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("FROM catalog.machines"), ["organization", "existing", "D5"]
  )
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE manufacturing.operation_setups"),
    expect.arrayContaining([expect.objectContaining({ machineFamily: "D5", machineType: "Drilling" })])
  )
  await pool.end()
})

test("Website Field options reject case variants within the same field", async () => {
  const pool = new Pool()
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("RETURNING id")
      ? [{ id: "new", inserted: true }]
      : [{ id: "existing" }],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await expect(
    createCommercialMasterRepository({ pool }).upsertNamed({
      organizationId: "organization",
      kind: "websiteField",
      fieldType: "material",
      name: " brass ",
      sortOrder: 1,
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  await pool.end()
})

test("tooling can explicitly record that no special asset is required", async () => {
  const pool = new Pool()
  const query = vi.fn(async (sql: string) => ({ rows:
    sql.includes("FROM manufacturing.operation_tooling") ? [] : [{ id: "saved", operation_setup_id: "setup", inserted: true }],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await expect(createDashboardPlanningRepository({ pool }).upsertToolingBatch([{
    organizationId: "organization", itemUid: "part", routeCode: "1",
    setupNumber: 1, productionFloorCode: "cnc", toolCode: null,
    rejectDuplicates: true, sourcePayload: { fixture: "", tooling: "", foamTool: "" },
  }])).resolves.toMatchObject([{ id: "saved" }])
  expect(query).not.toHaveBeenCalledWith(expect.stringContaining("FROM store.item_types"), expect.anything())
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO manufacturing.operation_tooling"), expect.arrayContaining([null, { fixture: "", tooling: "", foamTool: "" }]))
  expect(query).toHaveBeenCalledWith("COMMIT")
  await pool.end()
})

test("completing a setup saved as TO MAKE may re-send the tools it already has", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({ rows: [{
    id: "existing", type_code: "NC1259", operation_setup_id: "setup",
    source_payload: { fixture: "TO MAKE", tooling: "NC1259" },
  }] }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await expect(createDashboardPlanningRepository({ pool }).upsertToolingBatch([{
    organizationId: "organization", itemUid: "part", routeCode: "1", setupNumber: 1,
    productionFloorCode: "conventional-02", toolCode: "NC1259", rejectDuplicates: true,
  }])).resolves.toMatchObject([{ id: "existing" }])
  await pool.end()
})

test("a tooling save rolls back all its lines when a later tool already exists", async () => {
  const pool = new Pool()
  let toolingReads = 0
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("FROM manufacturing.operation_tooling")
      ? ++toolingReads === 1
        ? []
        : [{ id: "existing" }]
      : [{ id: "setup", type_code: "TOOL", operation_setup_id: "setup" }],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const input = {
    organizationId: "organization",
    itemUid: "part",
    routeCode: "1",
    setupNumber: 1,
    productionFloorCode: "cnc",
    rejectDuplicates: true,
  }
  await expect(
    createDashboardPlanningRepository({ pool }).upsertToolingBatch([
      { ...input, toolCode: "FIRST" },
      { ...input, toolCode: "SECOND" },
    ])
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  expect(query).not.toHaveBeenCalledWith("COMMIT")
  await pool.end()
})

test.each([true, false])(
  "new Commercial entries still save (duplicate protection: %s)",
  async (rejectDuplicates) => {
    const pool = new Pool()
    const query = vi.fn(async (sql: string) => ({
      rows: sql.includes("RETURNING id") ? [{ id: "new", inserted: true }] : [],
    }))
    vi.spyOn(pool, "connect").mockImplementation(
      async () => ({ query, release: vi.fn() }) as unknown as PoolClient
    )
    await expect(
      createCommercialMasterRepository({ pool }).upsertNamed({
        organizationId: "organization",
        kind: "rodSize",
        name: "16 Round",
        rejectDuplicates,
      })
    ).resolves.toEqual({ id: "new", inserted: true })
    expect(query).toHaveBeenCalledWith("COMMIT")
    await pool.end()
  }
)

test("master workbook imports still accept existing entries", async () => {
  const pool = new Pool()
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("RETURNING id")
      ? [{ id: "existing", inserted: false }]
      : [],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  await expect(
    createCommercialMasterRepository({ pool }).importSnapshot({
      organizationId: "organization",
      snapshot: {
        applications: [],
        categories: [],
        certifications: [],
        commercialTerms: [],
        customers: [],
        machineTypes: [],
        materialGrades: [],
        materialRates: [],
        packagingOptions: [],
        processes: [],
        quoteTerms: [],
        rodTypes: [],
        rodSizes: [{ name: "14.29 Hex SC" }],
        shippingTerms: [],
        subcategories: [],
        websiteFields: [],
      },
    })
  ).resolves.toMatchObject({ created: 0, updated: 1 })
  expect(query).toHaveBeenCalledWith("COMMIT")
  await pool.end()
})

test("manual HR template creation rejects an existing template name", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({ rows: [{ id: "existing" }] }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const repository = createRecruitmentRepository({ pool })
  await expect(
    repository.upsertTemplate({
      organizationId: "organization",
      name: " Turner ",
      templateCode: "NEW",
      designationCode: "OP",
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  await pool.end()
})

test("manual rejection types reject the same name even with a different code", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({
    rows: [{ id: "existing", code: "RT001" }],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const repository = createQualityRepository({ pool })
  await expect(
    repository.upsertRejectionType({
      organizationId: "organization",
      name: " Burr ",
      code: "RT002",
      payload: {},
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  await pool.end()
})

test("a duplicate manual master save fails and rolls back instead of accepting it", async () => {
  const pool = new Pool()
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("RETURNING id")
      ? [{ id: "existing", inserted: false }]
      : [],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const repository = createCommercialMasterRepository({ pool })
  await expect(
    repository.upsertNamed({
      organizationId: "organization",
      kind: "rodSize",
      name: " 14.29 hex sc ",
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  expect(query).not.toHaveBeenCalledWith("COMMIT")
  await pool.end()
})

test("manual Setup Name saves reject an existing name in the selected unit", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({ rows: [{ id: "existing" }] }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const repository = createDashboardPlanningRepository({ pool })
  await expect(
    repository.upsertSetupName({
      organizationId: "organization",
      name: " Turning ",
      productionFloorCode: "cnc",
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  await pool.end()
})

test("manual Cycle Time saves update the selected route setup without an edit record id", async () => {
  const pool = new Pool()
  const routePayload = { machineType: "CNC", stageWeight: 200 }
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("FROM catalog.items")
      ? [{ id: "item" }]
      : sql.includes("FROM manufacturing.route_options")
        ? [{ id: "route" }]
        : sql.includes("FROM manufacturing.operation_setups")
          ? [{ id: "setup", source_payload: routePayload }]
          : sql.includes("FROM manufacturing.operation_cycle_standards")
            ? [{ id: "cycle", pieces_per_cycle: "1", setup_time_minutes: "0", source_id: "cycle-source" }]
            : sql.includes("UPDATE manufacturing.operation_cycle_standards")
              ? [{ id: "cycle" }]
              : sql.includes("INSERT INTO derived.refresh_jobs")
                ? [{ id: "refresh", inserted: false }]
                : [],
  }))
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )

  await expect(createDashboardPlanningRepository({ pool }).upsertCycleStandard({
    cycleTimeSeconds: 80, itemUid: "R131", organizationId: "organization",
    productionFloorCode: "cnc", rejectDuplicates: true, routeCode: "1", setupNumber: 1,
    sourcePayload: { cycleTime: 80, loading: 12, unloading: "8" },
  })).resolves.toEqual({ id: "cycle" })
  // Total cycle = machining + loading + unloading; payload keeps machining only.
  expect(query).toHaveBeenCalledWith(
    expect.stringMatching(/UPDATE manufacturing\.operation_cycle_standards[\s\S]*cycleRevisionEffectiveAt/),
    expect.arrayContaining([100, "cycle", expect.objectContaining({
      cycleTime: 80, loading: 12, unloading: 8, loadingUnloading: 20, totalTime: 100,
    })])
  )
  expect(query).toHaveBeenCalledWith(
    expect.stringMatching(/UPDATE manufacturing\.production_sessions[\s\S]*status = 'open'/),
    ["organization", "setup", 100, {
      cycleBasis: "piece", batchWeightKg: null, batchTimeMinutes: null,
    }]
  )
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("INSERT INTO derived.refresh_jobs"),
    expect.any(Array)
  )
  expect(query).toHaveBeenLastCalledWith("COMMIT")
  routePayload.machineType = "Blasting Machine"
  await createDashboardPlanningRepository({ pool }).upsertCycleStandard({
    itemUid: "R131", organizationId: "organization", routeCode: "1", setupNumber: 1,
    cycleTimeSeconds: 999,
    sourcePayload: { batchWeightKg: 100, batchTimeMinutes: 20, stageWeight: 999, cycleTime: 999 },
  })
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE manufacturing.operation_cycle_standards"),
    expect.arrayContaining([2.4, expect.objectContaining({
      cycleBasis: "weight_batch", batchWeightKg: 100, batchTimeMinutes: 20,
      cycleTime: 2.4, stageWeight: 200, operationWeight: 0,
    })])
  )
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("piece_weight_grams"),
    ["organization", "setup", 2.4, {
      cycleBasis: "weight_batch", batchWeightKg: 100, batchTimeMinutes: 20,
    }]
  )
  await pool.end()
})

test("manual Store category creation rejects a duplicate instead of reactivating it", async () => {
  const pool = new Pool()
  const query = vi.fn(async () => ({
    rows: [{ id: "existing", inserted: false }],
  }))
  vi.spyOn(pool, "query").mockImplementation(query)
  vi.spyOn(pool, "connect").mockImplementation(
    async () => ({ query, release: vi.fn() }) as unknown as PoolClient
  )
  const repository = createStoreRepository({ pool })
  await expect(
    repository.createAssetCategory({
      organizationId: "organization",
      name: " Tools ",
      rejectDuplicates: true,
    })
  ).rejects.toThrow(
    "This entry already exists. Please edit the existing record."
  )
  await pool.end()
})
