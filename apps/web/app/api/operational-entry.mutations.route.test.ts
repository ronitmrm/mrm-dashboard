import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { plannerWorkflowResolutionPayload } from "../../lib/planner-workflow-resolution"

vi.mock("@/lib/csv-import-transaction", () => ({
  withCsvImportTransaction: (operation: () => Promise<unknown>) => operation(),
}))

const dependencies = vi.hoisted(() => ({
  close: vi.fn(),
  getSession: vi.fn(),
  listAllGrantedCapabilities: vi.fn(),
  organizationIdForCode: vi.fn(),
  upsertRawMaterialReceipt: vi.fn(),
  upsertRawMaterialReceipts: vi.fn(),
  updateRawMaterialLocations: vi.fn(),
  updateRawMaterialLocation: vi.fn(),
  reverseRawMaterialReceipt: vi.fn(),
  upsertCycleStandard: vi.fn(),
  upsertWorkOrder: vi.fn(),
  updateWorkOrderRequiredRm: vi.fn(),
  startProductionSession: vi.fn(),
  readProductionBreakSchedule: vi.fn(),
  saveProductionBreakSchedule: vi.fn(),
  closeProductionSession: vi.fn(),
  correctProductionSessionStart: vi.fn(),
  correctProductionSessionStartCount: vi.fn(),
  correctProductionSessionPieceWeight: vi.fn(),
  startBulkProductionSessionDowntime: vi.fn(),
  recordShopFloorStage: vi.fn(),
  recordDispatchApproval: vi.fn(),
  signedInEmployee: vi.fn(),
  signedInPerformer: vi.fn(),
  activeProductionWorker: vi.fn(),
  executePostgresOperationalEntry: vi.fn(),
  isPostgresOperationalEntryType: vi.fn(),
  requestRefresh: vi.fn(),
}))

vi.mock("@workspace/db", async (importOriginal) => ({
  DuplicateMasterError: (await importOriginal<typeof import("@workspace/db")>()).DuplicateMasterError,
  ShopFloorConflictError: (await importOriginal<typeof import("@workspace/db")>()).ShopFloorConflictError,
  RouteOptionInputError: (await importOriginal<typeof import("@workspace/db")>()).RouteOptionInputError,
  createAuthorizationRepository: () => ({
    listAllGrantedCapabilities: dependencies.listAllGrantedCapabilities,
  }),
  createDashboardReadModelRepository: () => ({
    close: dependencies.close,
    organizationIdForCode: dependencies.organizationIdForCode,
    requestRefresh: dependencies.requestRefresh,
  }),
  createProductionShopFloorRepository: () => ({
    close: dependencies.close,
    organizationIdForCode: dependencies.organizationIdForCode,
    upsertRawMaterialReceipt: dependencies.upsertRawMaterialReceipt,
    upsertRawMaterialReceipts: dependencies.upsertRawMaterialReceipts,
    updateRawMaterialLocations: dependencies.updateRawMaterialLocations,
    updateRawMaterialLocation: dependencies.updateRawMaterialLocation,
    reverseRawMaterialReceipt: dependencies.reverseRawMaterialReceipt,
    startProductionSession: dependencies.startProductionSession,
    readProductionBreakSchedule: dependencies.readProductionBreakSchedule,
    saveProductionBreakSchedule: dependencies.saveProductionBreakSchedule,
    closeProductionSession: dependencies.closeProductionSession,
    correctProductionSessionStart: dependencies.correctProductionSessionStart,
    correctProductionSessionStartCount: dependencies.correctProductionSessionStartCount,
    correctProductionSessionPieceWeight: dependencies.correctProductionSessionPieceWeight,
    startBulkProductionSessionDowntime: dependencies.startBulkProductionSessionDowntime,
    recordShopFloorStage: dependencies.recordShopFloorStage,
    recordDispatchApproval: dependencies.recordDispatchApproval,
  }),
  createDashboardPlanningRepository: () => ({
    close: dependencies.close,
    organizationIdForCode: dependencies.organizationIdForCode,
    upsertCycleStandard: dependencies.upsertCycleStandard,
    upsertWorkOrder: dependencies.upsertWorkOrder,
    updateWorkOrderRequiredRm: dependencies.updateWorkOrderRequiredRm,
  }),
}))

vi.mock("@/lib/auth/auth", () => ({
  getAuth: () => ({ api: { getSession: dependencies.getSession } }),
  readAuthEnvironment: () => ({ connectionString: "postgres://test" }),
}))

vi.mock("../../lib/auth/signed-in-machinist", () => ({
  signedInEmployee: dependencies.signedInEmployee,
  signedInPerformer: dependencies.signedInPerformer,
  activeProductionWorker: dependencies.activeProductionWorker,
}))
vi.mock("../../lib/auth/auth", () => ({
  getAuth: () => ({ api: { getSession: dependencies.getSession } }),
  readAuthEnvironment: () => ({ connectionString: "postgres://test" }),
}))
vi.mock("../../lib/postgres-runtime", () => ({
  getWebPostgresPool: () => ({ query: vi.fn() }),
}))
vi.mock("@/lib/production-module", () => ({
  productionModuleIsEnabled: () => true,
}))

// Keep route policies and scope authorization real across the app's @ alias.
vi.mock(
  "@/lib/dashboard-api-policy",
  () => import("../../lib/dashboard-api-policy")
)
vi.mock(
  "@/lib/dashboard-planning-input",
  () => import("../../lib/dashboard-planning-input")
)
vi.mock(
  "@/lib/planning-master-import",
  () => import("../../lib/planning-master-import")
)
vi.mock(
  "@/lib/planning-refresh-policy",
  () => import("../../lib/planning-refresh-policy")
)
vi.mock(
  "@/lib/postgres-dashboard-read-server",
  () => import("../../lib/postgres-dashboard-read-server")
)

vi.mock("@/lib/postgres-operational-entry-server", () => ({
  isPostgresOperationalEntryType: dependencies.isPostgresOperationalEntryType,
  executePostgresOperationalEntry: dependencies.executePostgresOperationalEntry,
  OperationalEntryError: class OperationalEntryError extends Error {
    status = 500
  },
}))

import { GET, POST } from "./[...path]/route"
import { ShopFloorConflictError } from "@workspace/db"
import { masterCapability } from "../../lib/auth/master-capabilities"

function post(
  path: "data-entry" | "data-import" | "dispatch-approval" | "rm-inward-delete" | "rm-inward-location" | "production-session-delete" | "production-break-schedule",
  body: Record<string, unknown>
) {
  return POST(
    new NextRequest(`http://localhost/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ path: [path] }) }
  )
}

function importBody(
  csv = "rmPoNo,rmInwardKg,rmInwardDate\nRM-1,12,09-09-2026\n"
) {
  return {
    entryType: "rm_inward",
    productionFloorCode: "cnc",
    fileName: "rm_inward.csv",
    fileBase64: Buffer.from(csv).toString("base64"),
  }
}

describe("production entry mutation API authorization", () => {
  beforeEach(() => {
    for (const mock of Object.values(dependencies)) mock.mockReset()
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    dependencies.getSession.mockResolvedValue({ user: { id: "entry-writer", name: "System Administrator" } })
    dependencies.listAllGrantedCapabilities.mockResolvedValue([])
    dependencies.organizationIdForCode.mockResolvedValue("organization-1")
    dependencies.upsertRawMaterialReceipt.mockResolvedValue({ ok: true })
    dependencies.upsertRawMaterialReceipts.mockResolvedValue({ ok: true })
    dependencies.reverseRawMaterialReceipt.mockResolvedValue({ id: "receipt-1" })
    dependencies.isPostgresOperationalEntryType.mockReturnValue(false)
    dependencies.signedInEmployee.mockResolvedValue({ code: "42", name: "CNC Programmer" })
    dependencies.signedInPerformer.mockResolvedValue({ code: "42", name: "CNC Programmer" })
  })

  afterEach(() => vi.restoreAllMocks())

  it.each(["cnc", "forging", "conventional"] as const)("loads and saves the %s break schedule", async (floor) => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      masterCapability("production_break_schedule", "read", floor),
      masterCapability("production_break_schedule", "save", floor),
    ])
    const breaks = [{ startTime: "11:00", endTime: "11:10" }]
    dependencies.readProductionBreakSchedule.mockResolvedValue({ breaks })
    dependencies.saveProductionBreakSchedule.mockResolvedValue({ breaks })
    const response = await GET(new NextRequest(`http://localhost/api/production-break-schedule?floor=${floor}`), {
      params: Promise.resolve({ path: ["production-break-schedule"] }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ breaks })
    const saved = await post("production-break-schedule", { productionFloorCode: floor, breaks })
    expect({ status: saved.status, body: await saved.json() }).toEqual({ status: 200, body: { breaks } })
    expect(dependencies.saveProductionBreakSchedule).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "organization-1", productionFloorCode: floor, breaks,
    }))
  })

  it.each([
    masterCapability("production_break_schedule", "read", "forging"),
    masterCapability("production_break_schedule", "save", "cnc"),
  ])("denies Forging break changes with only %s", async (capability) => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([capability])
    const response = await post("production-break-schedule", {
      productionFloorCode: "forging", breaks: [],
    })
    expect(response.status).toBe(403)
    expect(dependencies.saveProductionBreakSchedule).not.toHaveBeenCalled()
  })

  it("shows the machine ownership conflict after RM-at-machine authorization succeeds", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.shop_floor.write",
      "operations.floors.cnc.shop_floor_tasks.shop_floor_material.write",
    ])
    const message = "CNC-9 is still assigned to Job Card P1444, Setup 1. Complete the previous item or ask the Planner to release the machine."
    dependencies.recordShopFloorStage.mockRejectedValue(new ShopFloorConflictError(message))

    const response = await post("data-entry", {
      entryType: "shop_floor_status", productionFloorCode: "cnc",
      payload: { jcNo: "P2046", machine: "CNC-9", setupNo: "1", stage: "raw_material_at_machine" },
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: message })
    expect(dependencies.signedInPerformer).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "entry-writer", userName: "System Administrator" })
    )
  })

  it("uses the signed-in employee for dispatch approval", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.dispatch.write",
      "operations.floors.cnc.job_cards.dispatch_approval.write",
    ])
    dependencies.signedInPerformer.mockResolvedValue({ code: "42", name: "Planner One" })
    dependencies.recordDispatchApproval.mockResolvedValue({ ok: true })

    const response = await post("dispatch-approval", {
      jcNo: "P2046", productionFloorCode: "cnc", approvedBy: "Another Employee",
      quantity: 24,
    })
    expect(response.status).toBe(200)
    expect(dependencies.recordDispatchApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approvedBy: "Planner One", actorUserId: "entry-writer", quantity: 24 })
    )
  })

  it("corrects a session start using its floor recording permission and signed-in actor", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write",
      "operations.floors.cnc.production_sessions.production_recording.write",
    ])
    dependencies.correctProductionSessionStart.mockResolvedValue({ id: "session-1", ok: true })
    const body = {
      entryType: "production_session_correct", productionFloorCode: "cnc",
      payload: { productionFloorCode: "cnc", correctionType: "start", sessionId: "session-1",
        enteredRole: "authorized_staff", expectedRowVersion: 2,
        startedAt: "2026-09-29T03:30:00Z", correctionReason: "Wrong start date" },
    }
    expect((await post("data-entry", body)).status).toBe(200)
    expect(dependencies.correctProductionSessionStart).toHaveBeenCalledWith({
      actorUserId: "entry-writer", organizationId: "organization-1", sessionId: "session-1",
      productionFloorCode: "cnc",
      enteredRole: "authorized_staff", expectedRowVersion: 2,
      startedAt: "2026-09-29T03:30:00Z", correctionReason: "Wrong Start Date",
    })
    dependencies.correctProductionSessionStartCount.mockResolvedValue({ id: "session-1", ok: true })
    const countBody = { ...body, payload: { ...body.payload, correctionType: "start_count", startCount: 0 } }
    expect((await post("data-entry", countBody)).status).toBe(200)
    expect(dependencies.correctProductionSessionStartCount).toHaveBeenCalledWith({
      actorUserId: "entry-writer", organizationId: "organization-1", sessionId: "session-1",
      productionFloorCode: "cnc", enteredRole: "authorized_staff", expectedRowVersion: 2,
      startCount: 0, correctionReason: "Wrong Start Date",
    })
    dependencies.correctProductionSessionPieceWeight.mockResolvedValue({ id: "session-1", ok: true })
    const weightBody = { ...body, payload: { ...body.payload, correctionType: "piece_weight", pieceWeightGrams: 46 } }
    expect((await post("data-entry", weightBody)).status).toBe(200)
    expect(dependencies.correctProductionSessionPieceWeight).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "session-1", productionFloorCode: "cnc", pieceWeightGrams: 46 }))
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write", "operations.floors.conventional.production_sessions.production_recording.write",
    ])
    dependencies.correctProductionSessionStart.mockClear()
    dependencies.correctProductionSessionStartCount.mockClear()
    expect((await post("data-entry", body)).status).toBe(403)
    expect((await post("data-entry", countBody)).status).toBe(403)
    expect(dependencies.correctProductionSessionStart).not.toHaveBeenCalled()
    expect(dependencies.correctProductionSessionStartCount).not.toHaveBeenCalled()
  })

  it("no longer exposes session deletion even to a Planner", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "planning.override.write", "operations.floors.cnc.planner_actions.plan_override.write",
    ])
    expect((await post("production-session-delete", {
      sessionId: "session-1", expectedRowVersion: 2, reason: "Entered by mistake", productionFloorCode: "cnc",
    })).status).toBe(404)
  })

  it("records Setting under the signed-in programmer and rejects another person", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.shop_floor.write",
      "operations.floors.cnc.machinist_tasks.machinist_progress.write",
    ])
    dependencies.recordShopFloorStage.mockResolvedValue({ ok: true })
    const payload = {
      jcNo: "P2046", machine: "CNC-9", setupNo: "1",
      productionFloorCode: "cnc", stage: "setting",
    }

    const saved = await post("data-entry", {
      entryType: "shop_floor_status", productionFloorCode: "cnc", payload,
    })
    expect(saved.status).toBe(200)
    expect(dependencies.recordShopFloorStage).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          doneBy: "CNC Programmer", doneByEmployeeCode: "42",
        }),
      })
    )

    dependencies.recordShopFloorStage.mockClear()
    const forged = await post("data-entry", {
      entryType: "shop_floor_status", productionFloorCode: "cnc",
      payload: { ...payload, stage: "SETTING", doneBy: "Another Employee" },
    })
    expect(forged.status).toBe(403)
    expect(dependencies.recordShopFloorStage).not.toHaveBeenCalled()

    dependencies.signedInPerformer.mockResolvedValue({ code: "", name: "System Administrator" })
    expect((await post("data-entry", {
      entryType: "shop_floor_status", productionFloorCode: "cnc", payload,
    })).status).toBe(200)
    expect(dependencies.recordShopFloorStage).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({
        doneBy: "System Administrator", doneByEmployeeCode: null,
      }) })
    )
  })

  it("resolves a workflow exception under the signed-in planner", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.shop_floor.write",
      "operations.floors.cnc.planning_control.planner_workflow_resolution.write",
    ])
    dependencies.signedInPerformer.mockResolvedValue({ code: "42", name: "Planner One" })
    dependencies.recordShopFloorStage.mockResolvedValue({ ok: true })
    const payload = plannerWorkflowResolutionPayload({
      jcNo: "P2046", partCode: "M2164B", optionNumber: "2", setupNo: "1",
      machine: "CNC-9", machineType: "CNC", shopFloorWorker: "Worker Seven",
    }, "cnc")

    expect((await post("data-entry", {
      entryType: "shop_floor_status", productionFloorCode: "cnc", payload,
    })).status).toBe(200)
    expect(dependencies.recordShopFloorStage).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({
        doneBy: "Planner One", doneByEmployeeCode: "42", role: "Planner",
        worker: "Worker Seven", productionFloorCode: "cnc", stage: "operator_started",
      }) })
    )
  })

  it("starts a session under an authorized planner while assigning a selected Worker", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write",
      "operations.floors.cnc.production_sessions.production_recording.write",
    ])
    dependencies.activeProductionWorker.mockResolvedValue({ code: "WORK-7", name: "Worker Seven" })
    dependencies.signedInEmployee.mockResolvedValue({ code: "42", name: "Planner One" })
    dependencies.startProductionSession.mockResolvedValue({ id: "session-1" })
    const body = {
      entryType: "production_session_start", productionFloorCode: "cnc",
      payload: {
        productionFloorCode: "cnc", machine: "CNC-9", jobCard: "P2046",
        setupNo: "1", operatorCode: "WORK-7", startedBy: "Another Employee", startedAt: "2026-09-29T04:00:00Z",
      },
    }

    expect((await post("data-entry", body)).status).toBe(200)
    expect(dependencies.signedInEmployee).toHaveBeenCalledWith(
      expect.objectContaining({ role: "authorized_staff", userId: "entry-writer" })
    )
    expect(dependencies.activeProductionWorker).toHaveBeenCalledWith(
      expect.objectContaining({ employeeCode: "WORK-7", productionFloorCode: "cnc" })
    )
    expect(dependencies.startProductionSession).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: "entry-writer",
        operatorCode: "WORK-7",
        sourcePayload: expect.objectContaining({
          startedBy: "Planner One", startedByEmployeeCode: "42", operatorCode: "WORK-7",
        }),
      })
    )

    dependencies.activeProductionWorker.mockResolvedValue(null)
    dependencies.startProductionSession.mockClear()
    expect((await post("data-entry", body)).status).toBe(400)
    expect(dependencies.startProductionSession).not.toHaveBeenCalled()
  })

  it("uses the signed-in account name when an authorized starter has no Employee link", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write",
      "operations.floors.cnc.production_sessions.production_recording.write",
    ])
    dependencies.signedInEmployee.mockResolvedValue(null)
    dependencies.activeProductionWorker.mockResolvedValue({ code: "WORK-7", name: "Worker Seven" })
    dependencies.startProductionSession.mockResolvedValue({ id: "session-1" })
    const body = {
      entryType: "production_session_start", productionFloorCode: "cnc",
      payload: { productionFloorCode: "cnc", machine: "CNC-9", jobCard: "P2046", setupNo: "1", operatorCode: "WORK-7", startedBy: "Another Employee" },
    }

    expect((await post("data-entry", body)).status).toBe(200)
    expect(dependencies.startProductionSession).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: "entry-writer",
        operatorCode: "WORK-7",
        sourcePayload: expect.objectContaining({
          startedBy: "System Administrator", startedByEmployeeCode: null,
        }),
      })
    )

    dependencies.getSession.mockResolvedValue({ user: { id: "entry-writer", name: "" } })
    dependencies.startProductionSession.mockClear()
    expect((await post("data-entry", body)).status).toBe(403)
    expect(dependencies.startProductionSession).not.toHaveBeenCalled()
  })

  it("closes a session under a permitted linked employee outside Shop Floor and Quality", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write",
      "operations.floors.cnc.production_sessions.production_recording.write",
    ])
    dependencies.closeProductionSession.mockResolvedValue({ id: "session-1" })
    const body = {
      entryType: "production_session_close", productionFloorCode: "cnc",
      payload: { productionFloorCode: "cnc", sessionId: "session-1",
        enteredRole: "authorized_staff", endReason: "shift_end",
        endedAt: "2026-09-29T08:30:00Z", endCount: 65 },
    }

    expect((await post("data-entry", body)).status).toBe(200)
    expect(dependencies.signedInPerformer).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "entry-writer", userName: "System Administrator" })
    )
    expect(dependencies.closeProductionSession).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: "entry-writer", enteredRole: "authorized_staff", endCount: 65 })
    )

    const message = "Session end cannot be before its downtime entries. Review the session timeline."
    dependencies.closeProductionSession.mockRejectedValueOnce(new ShopFloorConflictError(message))
    const conflict = await post("data-entry", body)
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toMatchObject({ error: message })

    dependencies.signedInPerformer.mockResolvedValue(null)
    dependencies.closeProductionSession.mockClear()
    expect((await post("data-entry", body)).status).toBe(403)
    expect(dependencies.closeProductionSession).not.toHaveBeenCalled()
  })

  it("requires the selected floor's recording permission for bulk breakdown", async () => {
    const body = { entryType: "production_session_bulk_downtime_start", payload: {
      productionFloorCode: "cnc", expectedSessionIds: ["abcdefab-abcd-4abc-8abc-abcdefabcdef", "bcdefabc-bcde-4bcd-8bcd-bcdefabcdefa"],
      enteredRole: "shop_floor", reasonCode: "POWER", reasonName: "Power Failure",
      startedAt: "2026-09-22T04:15:00Z",
    } }
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write", "operations.floors.forging.production_sessions.production_recording.write",
    ])
    expect((await post("data-entry", body)).status).toBe(403)
    expect(dependencies.startBulkProductionSessionDowntime).not.toHaveBeenCalled()
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "operations.production.write", "operations.floors.cnc.production_sessions.production_recording.write",
    ])
    dependencies.startBulkProductionSessionDowntime.mockResolvedValue({ rowsUpdated: 2 })
    const response = await post("data-entry", body)
    expect(response.status).toBe(200)
    expect(dependencies.startBulkProductionSessionDowntime).toHaveBeenCalledWith({
      ...body.payload, actorUserId: "entry-writer", organizationId: "organization-1",
    })
    dependencies.signedInEmployee.mockResolvedValue(null)
    dependencies.startBulkProductionSessionDowntime.mockClear()
    expect((await post("data-entry", body)).status).toBe(403)
    expect(dependencies.startBulkProductionSessionDowntime).not.toHaveBeenCalled()

    const authorizedStaff = { ...body, payload: { ...body.payload, enteredRole: "authorized_staff" } }
    expect((await post("data-entry", authorizedStaff)).status).toBe(200)
    expect(dependencies.startBulkProductionSessionDowntime).toHaveBeenCalledWith(
      expect.objectContaining({ enteredRole: "authorized_staff", actorUserId: "entry-writer" })
    )
    const message = "Running sessions changed or none are available. Refresh the bulk breakdown preview before saving."
    dependencies.startBulkProductionSessionDowntime.mockRejectedValueOnce(new ShopFloorConflictError(message))
    const stalePreview = await post("data-entry", authorizedStaff)
    expect(stalePreview.status).toBe(409)
    expect(await stalePreview.json()).toEqual({ error: message })
  })

  it("passes the edited cycle record identity and queues recalculation", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue(["masters.cnc.cycle.save"])
    dependencies.upsertCycleStandard.mockResolvedValue({ id: "cycle-1" })
    const response = await post("data-entry", {
      entryType: "cycle", id: "cycle-source-1", productionFloorCode: "cnc",
      payload: { partNo: "M2162B", optionNumber: "1", setupNo: "1", cycleTime: "30" },
    })
    expect(response.status).toBe(200)
    expect(dependencies.upsertCycleStandard).toHaveBeenCalledWith(expect.objectContaining({
      recordId: "cycle-source-1", cycleTimeSeconds: 30, productionFloorCode: "cnc", rejectDuplicates: true,
    }))
    expect(dependencies.requestRefresh).toHaveBeenCalledWith("organization-1", {})
  })

  it("refreshes after the last checklist upload row using the import permission alone", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue(["masters.cnc.setup_checklist_master.import"])
    dependencies.isPostgresOperationalEntryType.mockReturnValue(true)
    dependencies.executePostgresOperationalEntry.mockResolvedValue({ code: "SC001" })
    dependencies.requestRefresh.mockResolvedValue({ queued: true })
    const response = await post("data-import", {
      entryType: "setup_checklist_master", productionFloorCode: "cnc",
      fileName: "checklist.csv",
      fileBase64: Buffer.from("checklistTitle,sequence,stepDescription\nSetup,1,Clean\nSetup,2,Check\n").toString("base64"),
    })
    expect(response.status).toBe(200)
    expect(dependencies.executePostgresOperationalEntry).toHaveBeenCalledTimes(2)
    expect(dependencies.requestRefresh).toHaveBeenCalledWith("organization-1", {})
    expect(dependencies.requestRefresh.mock.invocationCallOrder[0]).toBeGreaterThan(
      dependencies.executePostgresOperationalEntry.mock.invocationCallOrder[1]!
    )
    expect(await response.json()).toMatchObject({ inserted: 2, planningRefresh: { mode: "queued", ok: true } })
  })

  it("requires authentication and the matching action, entry and unit before either mutation", async () => {
    dependencies.getSession.mockResolvedValue(null)
    expect(
      (
        await post("data-entry", {
          entryType: "rm_inward",
          productionFloorCode: "cnc",
        })
      ).status
    ).toBe(401)
    dependencies.getSession.mockResolvedValue({ user: { id: "entry-writer" } })

    for (const path of ["data-entry", "data-import"] as const) {
      for (const entryType of ["work_order", "rm_inward", "software_raw"]) {
        const action = path === "data-entry" ? "save" : "import"
        for (const granted of [
          ["operations.shop_floor.write", "operations.production.write"],
          [`entries.cnc.${entryType}.read`],
          [`entries.forging.${entryType}.${action}`],
          [
            `entries.cnc.${entryType === "work_order" ? "rm_inward" : "work_order"}.${action}`,
          ],
          [`entries.cnc.${entryType}.${action === "save" ? "import" : "save"}`],
        ]) {
          dependencies.listAllGrantedCapabilities.mockResolvedValue(granted)
          expect(
            (await post(path, { entryType, productionFloorCode: "cnc" })).status
          ).toBe(403)
        }
      }
    }
    expect(dependencies.organizationIdForCode).not.toHaveBeenCalled()
    expect(dependencies.upsertRawMaterialReceipt).not.toHaveBeenCalled()
    expect(dependencies.upsertRawMaterialReceipts).not.toHaveBeenCalled()
  })

  it("saves and imports with their separate leaf actions without legacy write permissions", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.rm_inward.read",
      "entries.cnc.rm_inward.save",
    ])
    const saved = await post("data-entry", {
      entryType: "rm_inward",
      productionFloorCode: "cnc",
      payload: { rmPoNo: "RM-1", rmInwardKg: 12, rmInwardDate: "2026-09-09", rmLocation: "Rack A3" },
    })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ ok: true, rowsUpdated: 1 })
    expect(dependencies.upsertRawMaterialReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ rmLocation: "Rack A3" }),
        productionFloorCode: "cnc",
        requiredProductionFloorCode: "cnc",
        quantityKg: 12,
      })
    )

    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.rm_inward.read",
      "entries.cnc.rm_inward.import",
    ])
    const imported = await post("data-import", importBody('Rm Po No.,Rm Inward Kg,Rm Inward Date,RM Location\nRM-1,"1,015.90",09-09-2026,001\n'))
    expect(imported.status).toBe(200)
    expect(await imported.json()).toMatchObject({ ok: true, inserted: 1 })
    expect(dependencies.upsertRawMaterialReceipts).toHaveBeenCalledWith([
      expect.objectContaining({
        payload: expect.objectContaining({ rmLocation: "001" }),
        productionFloorCode: "cnc",
        requiredProductionFloorCode: "cnc",
        quantityKg: 1015.9,
        sourceId: expect.stringMatching(/^csv:/),
      }),
    ])
    dependencies.upsertRawMaterialReceipts.mockClear()
    dependencies.requestRefresh.mockClear()
    dependencies.updateRawMaterialLocations.mockResolvedValue({ updated: 1 })
    const locations = await post("data-import", { ...importBody('Job Card / Revision / Activity,Rm Inward Kg,Rm Inward Date,RM Location\nP1479,"1,015.90",09-09-2026,001\n'), importMode: "update_locations" })
    expect(locations.status).toBe(200)
    expect(await locations.json()).toMatchObject({ ok: true, rowsUpdated: 1 })
    expect(dependencies.updateRawMaterialLocations).toHaveBeenCalledWith({
      actorUserId: "entry-writer", organizationId: "organization-1", productionFloorCode: "cnc",
      rows: [{ jobCardNumber: "P1479", receivedOn: "2026-09-09", location: "001" }],
    })
    expect(dependencies.upsertRawMaterialReceipts).not.toHaveBeenCalled()
    expect(dependencies.requestRefresh).not.toHaveBeenCalled()
    dependencies.upsertRawMaterialReceipts.mockRejectedValue(new ShopFloorConflictError('RM receipt rejected: Work Order for Job Card "P1479" is cancelled.'))
    const cancelled = await post("data-import", importBody())
    expect(cancelled.status).toBe(409)
    expect(await cancelled.json()).toMatchObject({ error: expect.stringContaining('P1479" is cancelled') })
  })

  it("saves entered Work Order required RM from the form and CSV", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.work_order.save", "entries.cnc.work_order.import",
    ])
    dependencies.upsertWorkOrder.mockResolvedValue({ id: "work-order-1" })
    const saved = await post("data-entry", {
      entryType: "work_order", productionFloorCode: "cnc",
      payload: { jcNo: "JC-1", partCode: "P-1", orderPcs: 1000, requiredRmKg: 125.5 },
    })
    expect(saved.status).toBe(200)
    expect(dependencies.upsertWorkOrder).toHaveBeenLastCalledWith(expect.objectContaining({
      sourcePayload: expect.objectContaining({ requiredRmKg: 125.5 }),
    }))
    const body = { entryType: "work_order", productionFloorCode: "cnc", fileName: "work_order.csv",
      fileBase64: Buffer.from('Jc No.,Part Code,Order Pcs,Required RM (kg)\nJC-2,P-1,"1,000","1,300.25"\n').toString("base64") }
    expect((await post("data-import", body)).status).toBe(200)
    expect(dependencies.upsertWorkOrder).toHaveBeenLastCalledWith(expect.objectContaining({
      sourcePayload: expect.objectContaining({ requiredRmKg: 1300.25 }),
    }))
    dependencies.upsertWorkOrder.mockClear()
    const invalid = await post("data-import", { ...body,
      fileBase64: Buffer.from("Jc No.,Part Code,Order Pcs,Required RM (kg)\nJC-3,P-1,1000,125\nJC-4,P-1,1000,-1\n").toString("base64") })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: expect.stringContaining("CSV row 3: Required RM (kg) must be a positive number.") })
    expect(dependencies.upsertWorkOrder).not.toHaveBeenCalled()
  })

  it("updates only Required RM for existing Work Orders without planning or full saves", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue(["entries.cnc.work_order.import"])
    dependencies.updateWorkOrderRequiredRm.mockResolvedValue({ updated: 1, unchanged: 0, skipped: 1 })
    const body = { entryType: "work_order", productionFloorCode: "cnc", importMode: "update_required_rm",
      fileName: "work_order.csv", fileBase64: Buffer.from('Jc No.,Required RM (kg)\nP1479,"1,300.25"\nUNKNOWN,20\nBLANK,\n').toString("base64") }
    const response = await post("data-import", body)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, rowsUpdated: 1, rowsUnchanged: 0, rowsSkipped: 1 })
    expect(dependencies.updateWorkOrderRequiredRm).toHaveBeenCalledWith({
      actorUserId: "entry-writer", organizationId: "organization-1", productionFloorCode: "cnc",
      rows: [{ jobCardNumber: "P1479", requiredRmKg: 1300.25 }, { jobCardNumber: "UNKNOWN", requiredRmKg: 20 }],
    })
    expect(dependencies.upsertWorkOrder).not.toHaveBeenCalled()
    expect(dependencies.requestRefresh).not.toHaveBeenCalled()

    dependencies.updateWorkOrderRequiredRm.mockClear()
    const invalid = await post("data-import", { ...body,
      fileBase64: Buffer.from("Jc No.,Required RM (kg)\nP1479,12\nP0556,-1\n").toString("base64") })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: expect.stringContaining("CSV row 3: Required RM (kg) must be a positive number.") })
    expect(dependencies.updateWorkOrderRequiredRm).not.toHaveBeenCalled()
    expect(dependencies.upsertWorkOrder).not.toHaveBeenCalled()
    expect(dependencies.requestRefresh).not.toHaveBeenCalled()

    dependencies.listAllGrantedCapabilities.mockResolvedValue(["entries.cnc.work_order.save"])
    expect((await post("data-import", body)).status).toBe(403)
    expect(dependencies.updateWorkOrderRequiredRm).not.toHaveBeenCalled()
  })

  it("rejects a different unit inside manual and imported payloads", async () => {
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.rm_inward.save",
      "entries.cnc.rm_inward.import",
    ])
    const manual = await post("data-entry", {
      entryType: "rm_inward",
      productionFloorCode: "cnc",
      payload: {
        productionFloorCode: "forging",
        rmPoNo: "RM-1",
        rmInwardKg: 12,
      },
    })
    expect(manual.status).toBe(400)
    const imported = await post(
      "data-import",
      importBody("productionFloorCode,rmPoNo,rmInwardKg\nforging,RM-1,12\n")
    )
    expect(imported.status).toBe(400)
    expect(dependencies.upsertRawMaterialReceipt).not.toHaveBeenCalled()
    expect(dependencies.upsertRawMaterialReceipts).not.toHaveBeenCalled()
  })

  it("saves one receipt location with unit save access and no planning refresh", async () => {
    const body = { productionFloorCode: "cnc", sourceId: "receipt-source-1", location: "Rack A3" }
    dependencies.listAllGrantedCapabilities.mockResolvedValue(["entries.cnc.rm_inward.read", "entries.forging.rm_inward.save"])
    expect((await post("rm-inward-location", body)).status).toBe(403)
    expect(dependencies.updateRawMaterialLocation).not.toHaveBeenCalled()
    dependencies.listAllGrantedCapabilities.mockResolvedValue(["entries.cnc.rm_inward.save"])
    expect((await post("rm-inward-location", { ...body, location: "  " })).status).toBe(400)
    dependencies.updateRawMaterialLocation.mockResolvedValue({ updated: 1 })
    const response = await post("rm-inward-location", body)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, rowsUpdated: 1 })
    expect(dependencies.updateRawMaterialLocation).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "organization-1", ...body,
    }))
    expect(dependencies.upsertRawMaterialReceipt).not.toHaveBeenCalled()
    expect(dependencies.requestRefresh).not.toHaveBeenCalled()
  })

  it("requires RM Inward delete access for the selected unit", async () => {
    const body = {
      productionFloorCode: "cnc", sourceId: "receipt-source-1", reason: "Entered by mistake",
    }
    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.rm_inward.save", "entries.cnc.rm_inward.read",
    ])
    expect((await post("rm-inward-delete", body)).status).toBe(403)
    expect(dependencies.reverseRawMaterialReceipt).not.toHaveBeenCalled()

    dependencies.listAllGrantedCapabilities.mockResolvedValue([
      "entries.cnc.rm_inward.delete",
    ])
    const deleted = await post("rm-inward-delete", body)
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toMatchObject({ planningRefresh: { mode: "queued" } })
    expect(dependencies.reverseRawMaterialReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "organization-1", productionFloorCode: "cnc",
        sourceId: "receipt-source-1", reason: "Entered By Mistake",
      })
    )
  })
})
