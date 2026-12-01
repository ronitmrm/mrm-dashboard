import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/csv-import-transaction", () => ({
  withCsvImportTransaction: (operation: () => Promise<unknown>) => operation(),
}))

const dashboardMocks = vi.hoisted(() => ({
  latest: vi.fn(),
  rawMaterialInwardTemplateRows: vi.fn(),
  readRequestAuthenticatedSession: vi.fn(),
  readRequestGrantedCapabilitySet: vi.fn(),
  readPostgresDashboardState: vi.fn(),
}))
let telemetryLog: ReturnType<typeof vi.spyOn>

vi.mock("@/lib/production-module", () => ({
  productionModuleIsEnabled: () => true,
}))

vi.mock("@/lib/auth/auth", () => ({
  getAuth: vi.fn(),
  readAuthEnvironment: () => ({ connectionString: "postgres://test" }),
}))

vi.mock("../../lib/auth/request-authorization", () => ({
  readRequestAuthenticatedSession:
    dashboardMocks.readRequestAuthenticatedSession,
  readRequestGrantedCapabilitySet:
    dashboardMocks.readRequestGrantedCapabilitySet,
}))

vi.mock("@/lib/dashboard-api-policy", () => ({
  browserImportPolicy: vi.fn(),
}))

vi.mock("@/lib/dashboard-planning-input", () => ({
  normalizeInterruptedSetups: vi.fn(),
  normalizeQueueBeforeSetups: vi.fn(),
  normalizeQueuePlacements: vi.fn(),
  normalizeRemainingSetups: vi.fn(),
  planningSetupNumber: vi.fn(),
}))

vi.mock("@/lib/planning-master-import", () => ({
  planningImportRowError: vi.fn(),
  planningImportValidationError: vi.fn(),
}))

vi.mock("@/lib/planning-refresh-policy", () => ({
  shouldQueuePlanningRefresh: vi.fn(),
}))

vi.mock("@/lib/postgres-dashboard-read-server", () => ({
  DashboardReadError: class DashboardReadError extends Error {
    status = 500
  },
  readPostgresCorrectionCandidates: vi.fn(),
  readPostgresDashboard: vi.fn(),
  readPostgresDashboardState: dashboardMocks.readPostgresDashboardState,
  readPostgresDashboardStatus: vi.fn(),
  requestPostgresDashboardCorrection: vi.fn(),
  requestPostgresDashboardRefresh: vi.fn(),
  withDashboardReadRepository: vi.fn(async (_request, operation) =>
    operation({
      actorUserId: "user-1",
      organizationId: "organization-1",
      repository: {
        latest: dashboardMocks.latest,
        rawMaterialInwardTemplateRows:
          dashboardMocks.rawMaterialInwardTemplateRows,
      },
    })
  ),
}))

vi.mock("@/lib/postgres-operational-entry-server", () => ({
  executePostgresOperationalEntry: vi.fn(),
  isPostgresOperationalEntryType: vi.fn(),
  OperationalEntryError: class OperationalEntryError extends Error {
    status = 500
  },
  readPostgresEmployeeMaster: vi.fn(),
  readPostgresHourlyQualityPage: vi.fn(),
  readPostgresSetupChecklistPage: vi.fn(),
}))

vi.mock("../../lib/auth/signed-in-machinist", () => ({
  signedInMachinist: vi.fn(),
  signedInEmployee: vi.fn(),
}))

import { GET } from "./[...path]/route"
import { parseTemplateUpload } from "../../lib/template-upload"

describe("dashboard-state route", () => {
  beforeEach(() => {
    for (const mock of Object.values(dashboardMocks)) mock.mockReset()
    telemetryLog = vi.spyOn(console, "info").mockImplementation(() => undefined)
  })

  afterEach(() => telemetryLog.mockRestore())

  it("builds RM Inward CSV from current pending receipts, not stale dashboard rows", async () => {
    dashboardMocks.readRequestAuthenticatedSession.mockResolvedValue({
      user: { id: "user-1" },
    })
    dashboardMocks.readRequestGrantedCapabilitySet.mockResolvedValue(
      new Set(["entries.cnc.rm_inward.read"])
    )
    dashboardMocks.latest.mockResolvedValue({
      productionControl: {
        workOrders: [{ jcNo: "JC-ALREADY-INWARDED", rmStatus: "Waiting" }],
      },
    })
    dashboardMocks.rawMaterialInwardTemplateRows.mockResolvedValue([
      { jcNo: "JC-PENDING", partCode: "PART-1", rmPoNo: "RM-PO-1" },
    ])

    const request = new NextRequest(
      "http://localhost/api/data-template?entryType=rm_inward&floor=cnc"
    )
    const response = await GET(request, {
      params: Promise.resolve({ path: ["data-template"] }),
    })
    const csv = await response.text()

    expect(response.status).toBe(200)
    expect(csv.split(/\r?\n/)[0]).toContain("rmLocation")
    expect(csv).toContain("JC-PENDING")
    expect(csv).not.toContain("JC-ALREADY-INWARDED")
    expect(dashboardMocks.rawMaterialInwardTemplateRows).toHaveBeenCalledWith(
      "organization-1",
      "cnc"
    )
    expect(dashboardMocks.latest).not.toHaveBeenCalled()
    dashboardMocks.readRequestGrantedCapabilitySet.mockResolvedValue(new Set(["entries.cnc.work_order.read"]))
    const workOrderTemplate = await GET(new NextRequest("http://localhost/api/data-template?entryType=work_order&floor=cnc"), {
      params: Promise.resolve({ path: ["data-template"] }),
    })
    expect(workOrderTemplate.status).toBe(200)
    expect((await workOrderTemplate.text()).split(/\r?\n/)[0]).toContain("requiredRmKg")
  })

  it("roundtrips forging tooling headings while preserving CNC's template", async () => {
    dashboardMocks.readRequestAuthenticatedSession.mockResolvedValue({
      user: { id: "user-1" },
    })
    dashboardMocks.readRequestGrantedCapabilitySet.mockResolvedValue(
      new Set(["masters.forging.tooling.read", "masters.cnc.tooling.read"])
    )
    const response = await GET(new NextRequest(
      "http://localhost/api/data-template?entryType=tooling&floor=forging"
    ), { params: Promise.resolve({ path: ["data-template"] }) })
    expect(response.status).toBe(200)
    const header = (await response.text()).trim()
    expect(header).toBe(
      "partNo,optionNumber,setupNo,setupName,Main Die,Trimming Plate,Trimming Punch,remarks"
    )
    const csv = `${header}\nP1,1,1,Forging,MD001,TP001,PU001,\n`
    expect(parseTemplateUpload(
      "tooling", "tooling_template.csv", Buffer.from(csv).toString("base64"),
      new Set(["tooling"])
    ).rows).toEqual([{
      partNo: "P1", optionNumber: 1, setupNo: 1, setupName: "Forging",
      fixture: "MD001", tooling: "TP001", foamTool: "PU001", remarks: "",
    }])
    const cncResponse = await GET(new NextRequest(
      "http://localhost/api/data-template?entryType=tooling&floor=cnc"
    ), { params: Promise.resolve({ path: ["data-template"] }) })
    expect(cncResponse.status).toBe(200)
    expect((await cncResponse.text()).trim()).toBe(
      "partNo,optionNumber,setupNo,setupName,fixture,tooling,foamTool,remarks"
    )
  })

  it("passes floor and known-version bounds to the dashboard state reader", async () => {
    dashboardMocks.readPostgresDashboardState.mockResolvedValue({
      coverage: null,
      dashboard: null,
      notModified: true,
      productionFloorCode: "cnc",
      status: { isRefreshing: false, status: "idle" },
      version: 7,
    })
    const request = new NextRequest(
      "http://localhost/api/dashboard-state?floor=cnc&knownVersion=7&knownLiveVersion=revision-1&month=2026-07&scope=maintenance"
    )

    const response = await GET(request, {
      params: Promise.resolve({ path: ["dashboard-state"] }),
    })

    expect(response.status).toBe(200)
    const responseBody = await response.text()
    expect(Buffer.byteLength(responseBody, "utf8")).toBeLessThanOrEqual(1_024)
    expect(JSON.parse(responseBody)).toEqual({
      coverage: null,
      dashboard: null,
      notModified: true,
      productionFloorCode: "cnc",
      status: { isRefreshing: false, status: "idle" },
      version: 7,
    })
    expect(dashboardMocks.readPostgresDashboardState).toHaveBeenCalledWith(
      request,
      {
        endDate: undefined,
        machine: undefined,
        machineType: undefined,
        month: "2026-07",
        operatorId: undefined,
        startDate: undefined,
      },
      "cnc",
      7,
      "maintenance",
      "revision-1",
      undefined
    )
    expect(
      (telemetryLog.mock.calls as Array<[unknown, ...unknown[]]>)
        .map(
          ([message]) =>
            JSON.parse(String(message)) as {
              event?: string
              operation?: string
            }
        )
        .find((event) => event.event === "performance.operation")
    ).toEqual(
      expect.objectContaining({
        operation: "dashboard.api.get.dashboard_state",
      })
    )
  })

  it("serializes one changed floor below the response ceiling", async () => {
    dashboardMocks.readPostgresDashboardState.mockResolvedValue({
      coverage: {
        corrections: {
          available: 0,
          limit: 5_000,
          returned: 0,
          truncated: false,
          truncatedGroups: [],
        },
        dataEntries: {
          available: 1_000,
          groups: {},
          limit: 1_000,
          returned: 1_000,
          truncated: false,
          truncatedGroups: [],
        },
        physicalRows: {
          available: 0,
          groups: {},
          limit: 0,
          returned: 0,
          truncated: false,
          truncatedGroups: [],
        },
      },
      dashboard: {
        productionControl: {
          machineRows: Array.from({ length: 1_000 }, (_, index) => ({
            machine: `CNC-${index}`,
          })),
        },
        productionFloorCode: "cnc",
        readModelVersion: 8,
      },
      notModified: false,
      productionFloorCode: "cnc",
      status: { isRefreshing: false, status: "complete" },
      version: 8,
    })
    const request = new NextRequest(
      "http://localhost/api/dashboard-state?floor=cnc"
    )

    const response = await GET(request, {
      params: Promise.resolve({ path: ["dashboard-state"] }),
    })
    const bodyText = await response.text()
    const body = JSON.parse(bodyText) as Record<string, unknown>

    expect(response.status).toBe(200)
    expect(Buffer.byteLength(bodyText, "utf8")).toBeLessThanOrEqual(
      2 * 1024 * 1024
    )
    expect(body).toMatchObject({
      dashboard: { productionFloorCode: "cnc", readModelVersion: 8 },
      notModified: false,
      productionFloorCode: "cnc",
      version: 8,
    })
    expect(body.dashboard).not.toHaveProperty("productionFloorSnapshots")
  })
})
