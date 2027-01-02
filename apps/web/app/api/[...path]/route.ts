import { normalizeProductionFloorCode } from "@workspace/db/production-floors"
import { DuplicateMasterError, RouteOptionInputError, ShopFloorConflictError } from "@workspace/db"
import { CycleStandardInputError } from "@workspace/db/production-cycle"
import {
  createDashboardPlanningRepository,
  createMasterDataLifecycleRepository,
  createProductionShopFloorRepository,
  isMasterDataKind,
} from "@workspace/db"
import {
  parseProductionFloorCode,
  ProductionUnitAccessError,
} from "@workspace/db/production-floors"
import { validConfirmedPrioritySetupNumbers } from "@workspace/db/planning-rules"
import { productionWeighingTotals } from "@workspace/db/production-session-domain"
import { validateProductionBreaks } from "@workspace/db/production-breaks"
import { isIsoCalendarDate } from "@workspace/ui/lib/calendar-date"
import { NextResponse, type NextRequest } from "next/server"

import { dashboardPageScope } from "../../../lib/dashboard-page-scope"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { withCsvImportTransaction } from "@/lib/csv-import-transaction"
import { formatCsvDates } from "../../../lib/csv-date"
import {
  activeProductionWorker,
  signedInEmployee,
  signedInPerformer,
  type SignedInWorkRole,
} from "../../../lib/auth/signed-in-machinist"
import { productionMasterCapability } from "../../../lib/auth/production-master-access"
import { masterCapability } from "../../../lib/auth/master-capabilities"
import { qualityParameterControlKey } from "../../../lib/auth/quality-parameter-controls"
import {
  isProductionOperationalEntry,
  operationalEntryWriteScope,
  OperationalEntryAccessError,
} from "../../../lib/auth/operational-entry-access"
import { operationalEntryCapability } from "../../../lib/auth/operational-entry-capabilities"
import { masterRecordCapability } from "../../../lib/auth/master-record-access"
import { hasProductionFloorTaskCapability, productionFloorTaskCapabilities } from "../../../lib/auth/production-floor-task-capabilities"
import { productionFloorPageCapabilities } from "../../../lib/auth/production-floor-capabilities"
import { istDateValue } from "../../../lib/date-time"
import { planningProductionFloorPayload } from "../../../lib/planning-production-floor"
import { toolingFields, toolingRequirement } from "../../../lib/planning-master-contract"
import { hasToolingToMake, toolingToMake } from "@workspace/db/tooling-requirement"
import {
  authorizationRequestTelemetryForCurrentScope,
  withAuthorizationRequestTelemetry,
} from "../../../lib/auth/authorization-request-telemetry"
import {
  readRequestAuthenticatedSession,
  readRequestGrantedCapabilitySet,
} from "../../../lib/auth/request-authorization"
import { browserImportPolicy } from "@/lib/dashboard-api-policy"
import {
  autoCodedMasterTemplateFields,
  csvImportRowSourceId,
  importAutoCodedMasterRows,
} from "../../../lib/auto-coded-master-import"
import {
  dashboardErrorResponse,
  dashboardMutationCapabilities,
  DashboardRequestPolicyError,
  requiredDashboardText,
  readDashboardJsonBody,
} from "../../../lib/dashboard-route-policy"
import { executeBoundedImport } from "../../../lib/bounded-import"
import {
  normalizeInterruptedSetups,
  normalizeQueueBeforeSetups,
  normalizeQueuePlacements,
  normalizeRemainingSetups,
  planningSetupNumber,
} from "@/lib/dashboard-planning-input"
import {
  machineMasterImportPayload,
  planningImportRowError,
  planningImportValidationError,
  workOrderNumberForPayload,
} from "@/lib/planning-master-import"
import { reviewParallelMachineInThread } from "../../../parallel-machine-review"
import { shouldQueuePlanningRefresh } from "@/lib/planning-refresh-policy"
import { productionModuleIsEnabled } from "@/lib/production-module"
import { withHttpPerformanceOperation } from "../../../lib/http-operation-telemetry"
import { normalizeUserEnteredPayload } from "@workspace/db/user-entry-text"
import {
  DashboardReadError,
  readPostgresCorrectionCandidates,
  readPostgresDashboard,
  readPostgresDashboardState,
  readPostgresDashboardStatus,
  requestPostgresDashboardCorrection,
  requestPostgresDashboardRefresh,
  withDashboardReadRepository,
} from "@/lib/postgres-dashboard-read-server"
import {
  executePostgresOperationalEntry,
  isPostgresOperationalEntryType,
  OperationalEntryError,
  readPostgresEmployeeMaster,
  readPostgresHourlyQualityPage,
  readPostgresSetupChecklistPage,
  readPostgresMachineSetupChecklistAssignments,
  savePostgresMachineSetupChecklistAssignment,
  savePostgresMeasuringProgramAvailability,
  savePostgresQualityParameterSet,
} from "@/lib/postgres-operational-entry-server"
import { telemetryRequestId } from "../../../lib/request-telemetry"
import {
  isCompanyWideMasterEntryType,
  masterPayloadForScope,
} from "../../../lib/master-data-navigation"
import {
  parseTemplateUpload,
  rmCrateColumns,
  rmInwardRowLabel,
  TemplateUploadError,
} from "../../../lib/template-upload"

class RouteError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
  }
}

function requiredProductionFloor(value: unknown) {
  const floor = parseProductionFloorCode(value)
  if (!floor) throw new RouteError(400, "Select a production unit.")
  return floor
}

async function requireOwnProductionRole({
  actorUserId,
  actorUserName,
  allowAuthorizedStaff = false,
  enteredRole,
  organizationId,
  productionFloorCode,
}: {
  actorUserId: string
  actorUserName: string
  allowAuthorizedStaff?: boolean
  enteredRole: string
  organizationId: string
  productionFloorCode: unknown
}) {
  if (!["shop_floor", "machinist", "quality", ...(allowAuthorizedStaff ? ["authorized_staff"] : [])].includes(enteredRole)) {
    throw new RouteError(400, "Select your assigned production department.")
  }
  const floor = requiredProductionFloor(productionFloorCode)
  const identity = {
    connectionString: readAuthEnvironment().connectionString,
    organizationId,
    userId: actorUserId,
  }
  const performer = enteredRole === "authorized_staff"
    ? await signedInPerformer({ ...identity, userName: actorUserName })
    : await signedInEmployee({
        ...identity,
        productionFloorCode: floor,
        role: enteredRole as SignedInWorkRole,
      })
  if (!performer) {
    throw new RouteError(403, enteredRole === "authorized_staff"
      ? "Your account needs a name to record this session."
      : "Your Employee ID is not active in the selected production department and unit.")
  }
  return enteredRole
}

type RouteContext = {
  params: Promise<{ path: string[] }>
}

function json(payload: unknown, status = 200) {
  const body = JSON.stringify(payload) ?? ""
  // Content-Length lets response telemetry read the size instead of copying
  // the body (full dashboard states are tens of MB).
  return new NextResponse(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Length": String(Buffer.byteLength(body)),
      "Content-Type": "application/json",
    },
  })
}

function routeErrorStatus(err: unknown) {
  return err instanceof DuplicateMasterError
      ? 409
      : err instanceof RouteError ||
          err instanceof ShopFloorConflictError ||
          err instanceof CycleStandardInputError ||
          err instanceof RouteOptionInputError ||
          err instanceof OperationalEntryAccessError ||
          err instanceof ProductionUnitAccessError ||
          err instanceof OperationalEntryError ||
          err instanceof DashboardReadError ||
          err instanceof DashboardRequestPolicyError ||
          err instanceof TemplateUploadError
        ? err.status
        : 500
}

const uniqueViolationMessages: Record<string, string> = {
  production_session_one_open_downtime_unique: "Downtime is already open for this session. Refresh and close it first.",
  parameter_definitions_active_name_spec_unique: "A quality parameter with the same name and specification already exists for this setup.",
}

function dashboardRouteError(err: unknown) {
  // A double tap or stale form can hit a unique constraint; that is a conflict, not a crash.
  if (err && typeof err === "object" && "code" in err && err.code === "23505") {
    const constraint = "constraint" in err ? String(err.constraint) : ""
    console.warn("Dashboard API request rejected", 409, constraint)
    return json({ error: uniqueViolationMessages[constraint] ?? new DuplicateMasterError().message }, 409)
  }
  const status = routeErrorStatus(err)
  if (status >= 500) console.error("Dashboard API request failed", err)
  else console.warn("Dashboard API request rejected", status, err instanceof Error ? err.message : err)
  const response = dashboardErrorResponse(err, status)
  return json({ error: response.error }, response.status)
}

const dataEntryTemplateFields: Record<string, string[]> = {
  setup_name_master: ["setupName"],
  route: [
    "partNo",
    "optionNumber",
    "setupNo",
    "numberOfSetups",
    "setupName",
    "machineFamily",
    "machineType",
    "stageWeight",
  ],
  cycle: ["partNo", "optionNumber", "setupNo", "cycleTime", "loading", "unloading", "Setup Time Min", "Quality Approval Time Min", "batchWeightKg", "batchTimeMinutes"],
  tooling: [
    "partNo",
    "optionNumber",
    "setupNo",
    "setupName",
    "fixture",
    "tooling",
    "foamTool",
    "remarks",
  ],
  work_order: [
    "jcNo",
    "partCode",
    "fgPoNo",
    "rmPoNo",
    "poDate",
    "orderPcs",
    "orderKg",
    "requiredRmKg",
    "machiningLocation",
  ],
  rm_inward: ["jcNo", "rmPoNo", "partCode", "rmInwardDate", "rmInwardKg", "rmLocation"],
  machine_master: [
    "machineNo",
    "productionUnit",
    "machineFamily",
    "machineType",
    "Machine Size",
    "location",
    "Machine Model No.",
    "Machine Make",
    "Machine Load",
    "Machine Serial No.",
    "Machine Installation Date",
    "Machine Stabiliser No.",
    "Machine MCB No.",
    "Machine Warranty",
    "status",
    "remarks",
  ],
  maintenance_master: [
    "maintenanceCode",
    "maintenanceTitle",
    "frequencyDays",
    "frequencyBasis",
    "checklistCode",
    "estimatedMinutes",
    "status",
    "remark",
  ],
  maintenance_checklist_master: [
    "checklistCode",
    "checklistTitle",
    "sequence",
    "stepDescription",
    "inputType",
    "remark",
  ],
  setup_checklist_master: [
    "checklistCode",
    "checklistTitle",
    "sequence",
    "checkPoint",
    "inputType",
    "required",
    "section",
    "effectiveFrom",
    "status",
    "remark",
  ],
  rejection_type_master: ["code", "typeOfRejection", "status", "remark"],
  parameter_master: ["name", "status"],
  measuring_instrument_master: ["name", "status"],
  rejection_remark_master: ["code", "rejectionRemark", "status", "remark"],
  rejection_reason_master: ["code", "rejectionReason", "status", "remark"],
  quality_parameter_master: [
    "partNo",
    "optionNumber",
    "setupNo",
    "sequence",
    "parameterName",
    "specification",
    "instrumentUsed",
    "tolerancePlus",
    "toleranceMinus",
    "inputType",
    "remark",
  ],
  first_piece_inspection_master: [
    "jcNo",
    "uid",
    "optionNumber",
    "setupNo",
    "description",
    "specification",
    "instrumentUsed",
    "tolerancePlus",
    "toleranceMinus",
  ],
  setup_checklist: [
    "jcNo",
    "setupDate",
    "machineNo",
    "partNo",
    "optionNumber",
    "setupNo",
    "shift",
    "setterCode",
    "helperCode",
    "settingStartTime",
    "settingEndTime",
    "qcController",
    "rimmerAvailability",
    "modhiyu",
    "remarks",
  ],
  software_raw: [
    "prodDate",
    "operatorId",
    "operatorName",
    "machineType",
    "machine",
    "partCode",
    "jobCard",
    "setupNo",
    "outputQty",
    "actualQty",
    "targetQty",
    "rejectQty",
    "rejectionType",
    "rejectionRemark",
    "downtimeMinutes",
    "downtimeReason",
  ],
}
const dataEntryTemplateTypes = new Set(Object.keys(dataEntryTemplateFields))

async function dataTemplateResponse(entryType: string, request: NextRequest) {
  const fields = dataEntryTemplateFields[entryType]
  if (!fields) {
    throw new RouteError(400, `Unknown data template entry type: ${entryType}`)
  }
  if (isProductionOperationalEntry(entryType)) {
    const floor = parseProductionFloorCode(
      request.nextUrl.searchParams.get("floor")
    )
    if (!floor)
      throw new RouteError(400, "A valid Production Unit is required.")
    await authorizedDashboardSession(
      request,
      operationalEntryCapability(entryType, "read", floor)
    )
  }
  if (entryType === "quality_parameter_master") {
    const floor = parseProductionFloorCode(
      request.nextUrl.searchParams.get("floor")
    )
    if (!floor)
      throw new RouteError(400, "A valid Production Unit is required.")
    await authorizedDashboardSession(
      request,
      qualityParameterControlKey(floor, "download")
    )
  }
  if (entryType === "rm_inward") {
    return rmInwardTemplateResponse(request, fields)
  }
  const templateFields = autoCodedMasterTemplateFields(entryType, fields).filter(
    (field) => field !== "machiningLocation" || request.nextUrl.searchParams.get("floor") === "forging"
  ).map(
    (field) =>
      entryType === "tooling" && request.nextUrl.searchParams.get("floor") === "forging"
        ? toolingFields("forging").find((tool) => tool.name === field)?.label ?? field
        : field
  )
  return csvResponse(
    `${entryType}_template.csv`,
    `${templateFields.map(csvCell).join(",")}\n`
  )
}

async function rmInwardTemplateResponse(
  request: NextRequest,
  fields: string[]
) {
  const floor = parseProductionFloorCode(
    request.nextUrl.searchParams.get("floor")
  )
  if (!floor) throw new RouteError(400, "A valid Production Unit is required.")
  const pendingRows = await withDashboardReadRepository(
    request,
    ({ organizationId, repository }) =>
      repository.rawMaterialInwardTemplateRows(organizationId, floor),
    operationalEntryCapability("rm_inward", "read", floor),
    floor
  )
  return csvResponse(
    "rm_inward_template.csv",
    csvRows(
      floor === "cnc" || floor === "conventional-02" ? [...fields, ...rmCrateColumns] : fields,
      pendingRows.map((row) => ({
        jcNo: row.jcNo,
        rmPoNo: row.rmPoNo,
        partCode: row.partCode,
        rmInwardDate: "",
        rmInwardKg: "",
        rmLocation: "",
      }))
    )
  )
}

function csvResponse(filename: string, body: string) {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  })
}

function csvCell(value: unknown) {
  const textValue = String(value ?? "")
  return /[",\r\n]/.test(textValue)
    ? `"${textValue.replaceAll('"', '""')}"`
    : textValue
}

function csvRows(fields: string[], rows: Array<Record<string, unknown>>) {
  return (
    [
      fields.map(csvCell).join(","),
      ...rows.map(formatCsvDates).map((row) =>
        fields.map((field) => csvCell(row[field])).join(",")
      ),
    ].join("\n") + "\n"
  )
}

async function authorizedDashboardSession(
  request: NextRequest,
  capability: string
) {
  const authorizationTelemetry = authorizationRequestTelemetryForCurrentScope({
    requestId: telemetryRequestId(request),
  })
  const { telemetry } = authorizationTelemetry
  try {
    const session = await readRequestAuthenticatedSession(
      request.headers,
      telemetry
    )
    if (!session) {
      telemetry.setOutcome("unauthenticated")
      throw new RouteError(
        401,
        "Authentication is required to access the dashboard API."
      )
    }
    const connectionString = readAuthEnvironment().connectionString
    const granted = await readRequestGrantedCapabilitySet(
      session.user.id,
      telemetry
    )
    if (!granted.has(capability)) {
      telemetry.setOutcome("unauthorized")
      throw new RouteError(
        403,
        "You do not have permission to perform this dashboard action."
      )
    }
    telemetry.setOutcome("allowed")
    return { connectionString, session }
  } catch (error) {
    if (!(error instanceof RouteError)) telemetry.setOutcome("error")
    throw error
  } finally {
    authorizationTelemetry.finish()
  }
}

async function preauthorizeDashboardMutation(
  request: NextRequest,
  path: string,
  body: Record<string, unknown>
) {
  if (path === "production-break-schedule") {
    const floor = requiredProductionFloor(body.productionFloorCode)
    await authorizedDashboardSession(
      request,
      masterCapability("production_break_schedule", "save", floor)
    )
    return
  }
  if (path === "setup-checklist-assignment") {
    const floor = requiredProductionFloor(body.productionFloorCode)
    await authorizedDashboardSession(request,
      productionMasterCapability("setup_checklist_master", "save", floor)!)
    return
  }
  if (path === "quality-measuring-program") {
    const floor = parseProductionFloorCode(body.productionFloorCode)
    if (!floor) throw new RouteError(400, "A valid Production Unit is required.")
    if (typeof body.available !== "boolean")
      throw new RouteError(400, "Select Available or Not available.")
    await authorizedDashboardSession(
      request,
      masterCapability("quality_parameter_master", "save", floor)
    )
    return
  }
  if (path === "quality-parameter-set") {
    const changes = body.changes
    if (!Array.isArray(changes) || !changes.length || changes.length > 500) {
      throw new RouteError(400, "Supply 1 to 500 quality parameter changes.")
    }
    const floors = changes.map((change) =>
      parseProductionFloorCode(
        plainRecord(plainRecord(change).payload).productionFloorCode ??
          body.productionFloorCode
      )
    )
    const floor = floors[0]
    if (!floor || floors.some((candidate) => candidate !== floor))
      throw new RouteError(400, "A valid Production Unit is required.")
    await authorizedDashboardSession(
      request,
      masterCapability("quality_parameter_master", "save", floor)
    )
    return
  }
  if (path === "work-order-cancellation") {
    const scope = operationalEntryWriteScope(
      "work_order",
      "save",
      body.productionFloorCode,
      { productionFloorCode: body.productionFloorCode }
    )
    await authorizedDashboardSession(request, scope.capability)
    return
  }
  if (path === "master-delete") {
    const capability = productionMasterCapability(
      String(body.kind || ""),
      "delete",
      body.productionFloorCode
    )
    if (!capability)
      throw new RouteError(
        400,
        "This endpoint only deletes production masters."
      )
    await authorizedDashboardSession(request, capability)
    return
  }
  if (path === "rm-inward-delete" || path === "rm-inward-location") {
    const floor = requiredProductionFloor(body.productionFloorCode)
    await authorizedDashboardSession(
      request,
      operationalEntryCapability("rm_inward", path === "rm-inward-delete" ? "delete" : "save", floor)
    )
    return
  }
  if (path === "data-entry" || path === "data-import") {
    const entry = String(body.entryType || "")
    const payload = plainRecord(body.payload)
    if (isProductionOperationalEntry(entry)) {
      const scope = operationalEntryWriteScope(
        entry,
        path === "data-import" ? "import" : "save",
        body.productionFloorCode,
        payload
      )
      await authorizedDashboardSession(request, scope.capability)
      return
    }
    const capability = productionMasterCapability(
      entry,
      path === "data-import" ? "import" : "save",
      payload.productionFloorCode ?? body.productionFloorCode
    )
    if (capability) {
      await authorizedDashboardSession(request, capability)
      return
    }
  }
  const capabilities = dashboardMutationCapabilities(path)
  if (!capabilities) throw new RouteError(404, "Not found")
  const authorizationTelemetry = authorizationRequestTelemetryForCurrentScope({
    requestId: telemetryRequestId(request),
  })
  const { telemetry } = authorizationTelemetry
  try {
    const session = await readRequestAuthenticatedSession(
      request.headers,
      telemetry
    )
    if (!session) {
      telemetry.setOutcome("unauthenticated")
      throw new RouteError(
        401,
        "Authentication is required to access the dashboard API."
      )
    }
    const granted = await readRequestGrantedCapabilitySet(
      session.user.id,
      telemetry
    )
    const hasTaskCapability = capabilities.some((capability) =>
      granted.has(capability)
    )
    const hasFloorTaskCapability = hasProductionFloorTaskCapability(
      granted,
      path,
      body
    )
    if (!hasTaskCapability || !hasFloorTaskCapability) {
      telemetry.setOutcome("unauthorized")
      throw new RouteError(
        403,
        "You do not have permission to perform this dashboard action."
      )
    }
    telemetry.setOutcome("allowed")
  } catch (error) {
    if (!(error instanceof RouteError)) telemetry.setOutcome("error")
    throw error
  } finally {
    authorizationTelemetry.finish()
  }
}

async function authenticatedPlanningContext(
  request: NextRequest,
  capability: string
) {
  const { connectionString, session } = await authorizedDashboardSession(
    request,
    capability
  )
  const repository = createDashboardPlanningRepository({
    connectionString,
    calculateParallelReview: reviewParallelMachineInThread,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    return { actorUserId: session.user.id, organizationId, repository }
  } catch (error) {
    await repository.close()
    throw error
  }
}

async function withPlanningRepository<T>(
  request: NextRequest,
  capability: string,
  operation: (
    context: Awaited<ReturnType<typeof authenticatedPlanningContext>>
  ) => Promise<T>
) {
  const context = await authenticatedPlanningContext(request, capability)
  try {
    return await operation(context)
  } finally {
    await context.repository.close()
  }
}

async function authenticatedProductionContext(
  request: NextRequest,
  capability: string
) {
  const { connectionString, session } = await authorizedDashboardSession(
    request,
    capability
  )
  const repository = createProductionShopFloorRepository({ connectionString })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    return { actorUserId: session.user.id, actorUserName: session.user.name, organizationId, repository }
  } catch (error) {
    await repository.close()
    throw error
  }
}

async function withProductionRepository<T>(
  request: NextRequest,
  capability: string,
  operation: (
    context: Awaited<ReturnType<typeof authenticatedProductionContext>>
  ) => Promise<T>
) {
  const context = await authenticatedProductionContext(request, capability)
  try {
    return await operation(context)
  } catch (error) {
    // Business-rule failures are plain Errors; show their message instead of
    // a generic 500. Database/system errors carry a `code` and stay 500.
    if (routeErrorStatus(error) >= 500 && error instanceof Error && !("code" in error)) {
      throw new RouteError(400, error.message)
    }
    throw error
  } finally {
    await context.repository.close()
  }
}

const postgresMasterEntryTypes = new Set([
  "cycle",
  "machine_master",
  "planning_holiday",
  "route",
  "setup_name_master",
  "tooling",
  "work_order",
])

type PlanningContext = Awaited<ReturnType<typeof authenticatedPlanningContext>>

async function savePlanningMasterEntry(
  { actorUserId, organizationId, repository }: PlanningContext,
  entryType: string,
  payload: Record<string, unknown>,
  rejectDuplicates = false,
  recordId?: string
) {
  if (entryType === "setup_name_master") {
    return repository.upsertSetupName({
      rejectDuplicates,
      actorUserId,
      name: text(payload.setupName),
      organizationId,
      productionFloorCode: text(payload.productionFloorCode),
      sourcePayload: payload,
    })
  }

  if (entryType === "machine_master") {
    const requestedFloor = parseProductionFloorCode(payload.productionFloorCode)
    if (!requestedFloor) {
      throw new RouteError(
        400,
        "A valid Production Unit is required. Use Conventional-01, Conventional-02, CNC-01, or Forging."
      )
    }
    const location = text(payload.location)
    if (!location) {
      throw new RouteError(400, "Machine location is required.")
    }
    return repository.upsertMachine({
      rejectDuplicates,
      recordId,
      actorUserId,
      machineNumber: text(payload.machineNo),
      name: optionalText(payload.machineName),
      organizationId,
      productionFloorCode: requestedFloor,
      sourcePayload: payload,
    })
  }

  if (entryType === "work_order") {
    const { floor } = operationalEntryWriteScope(
      entryType,
      "save",
      payload.productionFloorCode,
      payload
    )
    return repository.upsertWorkOrder({
      actorUserId,
      dueDate: optionalText(payload.deliveryDate),
      itemUid: text(payload.partCode),
      jobCardNumber: text(payload.jcNo),
      orderedQuantity: numeric(payload.orderPcs),
      organizationId,
      requiredProductionFloorCode: floor,
      sourcePayload: payload,
      workOrderNumber: workOrderNumberForPayload(payload),
    })
  }

  const setupNumber = planningSetupNumber(payload.setupNo)
  if (!setupNumber && ["route", "cycle", "tooling"].includes(entryType)) {
    throw new RouteError(400, "A positive setup number is required.")
  }
  const itemUid = text(payload.partNo)
  const routeCode = text(payload.optionNumber) || "1"

  if (entryType === "route") {
    const sourcePayload = {
      ...payload,
      machineUsed: text(payload.machineFamily) || payload.machineUsed,
    }
    return repository.upsertRouteOption({
      rejectDuplicates,
      recordId,
      actorUserId,
      itemUid,
      organizationId,
      productionFloorCode: text(payload.productionFloorCode),
      replaceSetups: false,
      requireSetupNameMaster: true,
      machineFamily: text(payload.machineFamily),
      routeCode,
      setups: [
        {
          legacySetupCode: text(payload.setupNo),
          operationCode: text(payload.setupName) || `SETUP-${setupNumber}`,
          operationName: optionalText(payload.setupName),
          sequence: setupNumber!,
          setupNumber: setupNumber!,
        },
      ],
      sourcePayload,
    })
  }

  if (entryType === "cycle") {
    const cycleTime = numeric(payload.cycleTime)
    return repository.upsertCycleStandard({
      rejectDuplicates,
      recordId,
      actorUserId,
      cycleTimeSeconds: cycleTime,
      itemUid,
      organizationId,
      productionFloorCode: text(payload.productionFloorCode),
      routeCode,
      setupNumber: setupNumber!,
      sourcePayload: payload,
    })
  }

  if (entryType === "tooling") {
    const sourcePayload = {
      ...payload,
      fixture: toolingRequirement(payload.fixture),
      tooling: toolingRequirement(payload.tooling),
      foamTool: toolingRequirement(payload.foamTool),
    }
    const toolingRows = [
      { code: sourcePayload.fixture, type: "Fixture" },
      { code: sourcePayload.tooling, type: "Tooling" },
      { code: sourcePayload.foamTool, type: "Foam tool" },
    ].filter((row) => row.code && row.code !== toolingToMake)
    const requirements = toolingRows.length
      ? toolingRows
      : [
          {
            code: null,
            type: hasToolingToMake(sourcePayload)
              ? "Tooling to make"
              : "No special tooling required",
          },
        ]
    const inputs = requirements.map((row) => ({
      rejectDuplicates,
      actorUserId,
      description: optionalText(payload.remarks) || row.type,
      itemUid,
      organizationId,
      productionFloorCode: text(payload.productionFloorCode),
      quantity: 1,
      routeCode,
      setupNumber: setupNumber!,
      sourcePayload,
      toolCode: row.code,
    }))
    let results
    try {
      if (rejectDuplicates) {
        results = await repository.upsertToolingBatch(inputs)
      } else {
        results = []
        for (const input of inputs)
          results.push(await repository.upsertTooling(input))
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Create the tooling Asset Code in Store first")
      )
        throw new RouteError(400, error.message)
      throw error
    }
    return { id: results[0]!.id, ids: results.map((result) => result.id) }
  }

  // Off days come only from the Company Calendar, which writes the planner's calendar itself.
  if (entryType === "planning_holiday")
    throw new RouteError(400, "Holidays and weekly offs are set only in Company Calendar.")

  throw new RouteError(
    400,
    `Unsupported PostgreSQL master entry type: ${entryType}`
  )
}

async function get(request: NextRequest, context: RouteContext) {
  if (!productionModuleIsEnabled()) {
    return json({ error: "Production module is temporarily disabled" }, 404)
  }

  const path = (await context.params).path.join("/")
  const search = request.nextUrl.searchParams

  try {
    if (path === "hourly-quality") {
      return json(
        await readPostgresHourlyQualityPage(
          request,
          search.get("checkKey"),
          search.get("floor")
        )
      )
    }

    if (path === "setup-checklist") {
      return json(
        await readPostgresSetupChecklistPage(
          request,
          search.get("sessionId"),
          search.get("floor"),
          {
            jobCardNumber: search.get("jcNo") || undefined,
            machineNumber: search.get("machine") || undefined,
            operationSetupCode: search.get("setupNo") || undefined,
          }
        )
      )
    }

    if (path === "setup-checklist-assignments") {
      return json(await readPostgresMachineSetupChecklistAssignments(request, search.get("floor")))
    }

    if (path === "employee-master") {
      return json(await readPostgresEmployeeMaster(request))
    }

    if (path.startsWith("job-cards/")) {
      return json(
        await withProductionRepository(
          request,
          "operations.dashboard.read",
          ({ organizationId, repository }) =>
            repository.readJobCardWorkspace({
              jobCardNumber: path.slice("job-cards/".length),
              revisionReference: search.get("revision") || undefined,
              organizationId,
              productionFloorCode: search.get("floor") || undefined,
            })
        )
      )
    }

    if (path === "raw-material-review" || path === "setup-release") {
      const floor = requiredProductionFloor(search.get("floor"))
      return json(await withProductionRepository(request,
        path === "setup-release" ? productionFloorTaskCapabilities[floor].plan_override : productionFloorPageCapabilities[floor].planningControlTab,
        async ({ organizationId, repository }) => path === "setup-release"
          ? repository.readReleasableSetups({ organizationId, productionFloorCode: floor })
          : repository.readRawMaterialReviews({ organizationId, productionFloorCode: floor })))
    }

    if (path === "setup-reopen") {
      const floor = requiredProductionFloor(search.get("floor"))
      return json(await withProductionRepository(request,
        productionFloorTaskCapabilities[floor].plan_override,
        ({ organizationId, repository }) => repository.readCompletedSetups({ organizationId, productionFloorCode: floor })))
    }

    if (path === "production-sessions") {
      return json(
        await withProductionRepository(
          request,
          "operations.dashboard.read",
          ({ organizationId, repository }) => {
            const input = {
              endDate: search.get("endDate") || undefined,
              limit: optionalNumeric(search.get("limit")),
              offset: optionalNumeric(search.get("offset")),
              organizationId,
              productionFloorCode: search.get("floor") || undefined,
              sessionId: search.get("sessionId") || undefined,
              startDate: search.get("startDate") || undefined,
            }
            return search.get("view") === "events"
              ? repository.readProductionSessionEvents(input)
              : repository.readProductionSessions({
                  ...input,
                  status:
                    search.get("status") === "open" ||
                    search.get("status") === "closed"
                      ? (search.get("status") as "open" | "closed")
                      : undefined,
                })
          }
        )
      )
    }

    if (path === "production-accident-store-options") {
      return json(await withProductionRepository(
        request,
        "operations.production.write",
        ({ organizationId, repository }) =>
          repository.readAccidentStoreOptions(organizationId)
      ))
    }

    if (path === "production-break-schedule") {
      const floor = parseProductionFloorCode(search.get("floor"))
      if (!floor)
        throw new RouteError(400, "A valid production unit is required.")
      return json(
        await withProductionRepository(
          request,
          masterCapability("production_break_schedule", "read", floor),
          ({ organizationId, repository }) =>
            repository.readProductionBreakSchedule({
              organizationId,
              productionFloorCode: floor,
            })
        )
      )
    }

    if (path === "dashboard") {
      return json(
        await readPostgresDashboard(
          request,
          {
            endDate: search.get("endDate") || undefined,
            machine: search.get("machine") || undefined,
            machineType: search.get("machineType") || undefined,
            month: search.get("month") || undefined,
            operatorId: search.get("operatorId") || undefined,
            startDate: search.get("startDate") || undefined,
          },
          search.get("floor"),
          search.get("scope") === "maintenance" ? "maintenance" : undefined
        )
      )
    }

    if (path === "dashboard-state") {
      return json(
        await readPostgresDashboardState(
          request,
          {
            endDate: search.get("endDate") || undefined,
            machine: search.get("machine") || undefined,
            machineType: search.get("machineType") || undefined,
            month: search.get("month") || undefined,
            operatorId: search.get("operatorId") || undefined,
            startDate: search.get("startDate") || undefined,
          },
          search.get("floor"),
          (() => {
            const value = Number(search.get("knownVersion"))
            return Number.isSafeInteger(value) && value > 0 ? value : undefined
          })(),
          search.get("scope") === "maintenance"
            ? "maintenance"
            : dashboardPageScope(search.get("scope")),
          search.get("knownLiveVersion") || undefined,
          search.get("knownLiveTokens") ?? undefined
        )
      )
    }

    if (path === "correction-candidates") {
      return json({
        rows: await readPostgresCorrectionCandidates(
          request,
          Number(search.get("limit") || 200)
        ),
      })
    }

    if (path === "status") {
      return json({
        appVersion: "design-system-dashboard",
        source: "postgresql",
        workbook: "PostgreSQL",
        ...(await readPostgresDashboardStatus(request)),
      })
    }

    if (path === "data-template") {
      const entryType = search.get("entryType") || "template"
      return await dataTemplateResponse(entryType, request)
    }

    return json({ error: "Not found" }, 404)
  } catch (err) {
    return dashboardRouteError(err)
  }
}

async function post(request: NextRequest, context: RouteContext) {
  if (!productionModuleIsEnabled()) {
    return json({ error: "Production module is temporarily disabled" }, 404)
  }

  const path = (await context.params).path.join("/")

  try {
    const body = normalizeUserEnteredPayload(
      plainRecord(await readDashboardJsonBody(request))
    )
    await preauthorizeDashboardMutation(request, path, plainRecord(body))

    if (path === "setup-checklist-assignment") {
      return json(await savePostgresMachineSetupChecklistAssignment(request, {
        productionFloorCode: body.productionFloorCode,
        machineNumber: requiredDashboardText(body.machineNumber, "Machine"),
        checklistCode: text(body.checklistCode),
      }))
    }

    if (path === "dashboard-refresh") {
      return json(await requestPostgresDashboardRefresh(request, "operations.dashboard.read", { force: true }))
    }

    if (path === "quality-measuring-program") {
      if (typeof body.available !== "boolean")
        throw new RouteError(400, "Select Available or Not available.")
      const result = await savePostgresMeasuringProgramAvailability(request, {
        partNo: requiredDashboardText(body.partNo, "Item Code"),
        optionNumber: requiredDashboardText(body.optionNumber, "Option No."),
        setupNo: requiredDashboardText(body.setupNo, "Setup No."),
        available: body.available,
        productionFloorCode: body.productionFloorCode,
      })
      return json({
        ...result,
        savedText: "Measuring machine program availability saved.",
      })
    }

    if (path === "quality-parameter-set") {
      const rawChanges = body.changes
      if (
        !Array.isArray(rawChanges) ||
        !rawChanges.length ||
        rawChanges.length > 500
      ) {
        throw new RouteError(400, "Supply 1 to 500 quality parameter changes.")
      }
      const changes = rawChanges.map((value) => {
        const change = plainRecord(value)
        return {
          payload: productionFloorPayload(
            plainRecord(change.payload),
            body.productionFloorCode
          ),
          reviseParameter: change.reviseParameter === true,
        }
      })
      const result = await savePostgresQualityParameterSet(request, changes)
      return json({
        ...result,
        savedText: "Quality inspection parameter set saved.",
        planningRefresh: { mode: "queued", ok: true },
      })
    }

    if (path === "attendance" || path === "training") {
      const result = await executePostgresOperationalEntry(
        request,
        path,
        plainRecord(body)
      )
      return json({
        ...result,
        rowsUpdated: 1,
        savedText: "Saved to PostgreSQL.",
      })
    }

    if (path === "job-card-dispatch-commitment") {
      const floor = requiredProductionFloor(body.productionFloorCode)
      const committedDispatchDate = requiredDashboardText(body.committedDispatchDate, "Committed dispatch date")
      if (!isIsoCalendarDate(committedDispatchDate)) throw new RouteError(400, "Enter a valid committed dispatch date.")
      const result = await withProductionRepository(request,
        productionFloorTaskCapabilities[floor].job_card_delivery_target,
        ({ actorUserId, organizationId, repository }) => repository.saveJobCardDispatchCommitment({
          actorUserId, organizationId, productionFloorCode: floor,
          jobCardNumber: requiredDashboardText(body.jcNo, "Job Card"),
          committedDispatchDate,
          expectedCommittedDispatchDate: optionalText(body.expectedCommittedDispatchDate) ?? null,
        }))
      return json({ ...result, message: "Dispatch commitment saved. Planning Control will show it until dispatch is complete." })
    }

    if (path === "job-card-delivery-target") {
      const result = await withProductionRepository(
        request,
        "planning.override.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.saveJobCardDeliveryTarget({
            actorUserId,
            jobCardNumber: text(body.jcNo),
            jobCardOverrideWorkingDays:
              body.jobCardOverrideWorkingDays === null ||
              body.jobCardOverrideWorkingDays === ""
                ? null
                : numeric(body.jobCardOverrideWorkingDays),
            organizationId,
            productDefaultWorkingDays:
              body.productDefaultWorkingDays === null ||
              body.productDefaultWorkingDays === ""
                ? null
                : numeric(body.productDefaultWorkingDays),
          })
      )
      return json({ ...result, message: "Delivery target saved." })
    }

    if (path === "rework-route") {
      const setups = Array.isArray(body.setups) ? body.setups.map(value => {
        const setup = plainRecord(value)
        return { setupName: text(setup.setupName), machineFamily: text(setup.machineFamily),
          cycleTimeSeconds: Number(setup.cycleTimeSeconds), setupTimeMinutes: Number(setup.setupTimeMinutes),
          stageWeight: Number(setup.stageWeight), operationWeight: optionalNumeric(setup.operationWeight),
          fixture: optionalText(setup.fixture), tooling: optionalText(setup.tooling), foamTool: optionalText(setup.foamTool),
          inspectionChecks: Array.isArray(setup.inspectionChecks) ? setup.inspectionChecks.map(value => {
            const check = plainRecord(value)
            return { parameterName: text(check.parameterName), specification: text(check.specification),
              instrumentUsed: text(check.instrumentUsed), tolerancePlus: text(check.tolerancePlus),
              toleranceMinus: text(check.toleranceMinus), inputType: text(check.inputType), remark: text(check.remark) }
          }) : [] }
      }) : []
      const result = await withPlanningRepository(request, "operations.route_selection.write",
        ({ actorUserId, organizationId, repository }) => repository.createReworkRoute({
          actorUserId, organizationId, productionFloorCode: normalizeProductionFloorCode(body.productionFloorCode),
          jobCardNumber: text(body.jcNo), setups,
        }))
      return json(await withPlanningRefresh(request, path, body, { ...result, rowsUpdated: 1, message: "Job-specific rework route saved and selected." }))
    }

    if (path === "route-selection") {
      const result = await withPlanningRepository(
        request,
        "operations.route_selection.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.selectRoute({
            actorUserId,
            jobCardNumber: String(body.jcNo || ""),
            organizationId,
            productionFloorCode: text(body.productionFloorCode),
            routeCode: String(body.optionNumber || ""),
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          rowsUpdated: 1,
          message: "Route option saved.",
        })
      )
    }

    if (path === "planner-priority") {
      const confirmedSetupNumbers = validConfirmedPrioritySetupNumbers(
        body.confirmedSetupNumbers
      )
      if (!confirmedSetupNumbers) {
        throw new RouteError(
          400,
          "Confirm every priority setup in sequence before applying the priority."
        )
      }
      const result = await withPlanningRepository(
        request,
        "planning.priority.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.recordPlannerPriority({
            actorUserId,
            approvalMode: optionalText(body.approvalMode),
            confirmedSetupNumbers,
            interruptedFinishedQuantity:
              body.interruptedFinishedQty === undefined ||
              body.interruptedFinishedQty === ""
                ? undefined
                : numeric(body.interruptedFinishedQty),
            interruptedJobCardNumber: optionalText(body.interruptedJcNo),
            interruptedMachineNumber: optionalText(body.interruptedMachine),
            interruptedSetupNumber: planningSetupNumber(
              body.interruptedSetupNo
            ),
            interruptedSetups: normalizeInterruptedSetups(
              body.interruptedSetups
            ),
            jobCardNumber: String(body.target || body.jcNo || ""),
            organizationId,
            partCode: optionalText(body.partCode),
            priority: String(body.priority || "Normal"),
            productionFloorCode: text(body.productionFloorCode),
            queueBeforeSetups: normalizeQueueBeforeSetups(
              body.queueBeforeSetups
            ),
            remark: body.remark ? String(body.remark) : undefined,
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          rowsUpdated: 1,
          jobCards: body.target ? [body.target] : [],
        })
      )
    }

    if (path === "machine-constraint") {
      const result = await withPlanningRepository(
        request,
        "planning.constraint.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.recordMachineConstraint({
            actorUserId,
            interruptedSetups: normalizeInterruptedSetups(
              body.interruptedSetups
            ),
            machineNumber: String(body.machineNo || ""),
            organizationId,
            planningMode: optionalText(body.planningMode),
            productionFloorCode: text(body.productionFloorCode),
            queuePlacements: normalizeQueuePlacements(body.queuePlacements),
            reason: String(body.reason || ""),
            remark: optionalText(body.remark),
            rescheduleAction: optionalText(body.rescheduleAction),
            unavailableFrom: String(body.unavailableFrom || ""),
            unavailableTo: body.unavailableTo
              ? String(body.unavailableTo)
              : undefined,
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message: "Machine issue saved.",
        })
      )
    }

    if (path === "machine-constraint-review") {
      const action = text(body.action).toLowerCase()
      if (action !== "available" && action !== "extend") {
        throw new RouteError(400, "Choose Mark Available or Extend.")
      }
      const result = await withPlanningRepository(
        request,
        "planning.constraint.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.reviewMachineConstraint({
            actorUserId,
            organizationId,
            action,
            constraintId: text(body.constraintId),
            productionFloorCode: text(body.productionFloorCode),
            unavailableTo: optionalText(body.unavailableTo),
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message:
            action === "available"
              ? "Machine marked available."
              : "Machine issue end date extended.",
        })
      )
    }

    if (path === "raw-material-rejection") {
      const planningAction = text(body.planningAction)
      if (
        planningAction !== "continue_accepted_quantity" &&
        planningAction !== "wait_for_replacement"
      ) {
        throw new RouteError(
          400,
          "Choose Continue Accepted Quantity or Wait For Replacement."
        )
      }
      const result = await withPlanningRepository(
        request,
        "planning.raw_material_rejection.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.recordRawMaterialRejection({
            actorUserId,
            jobCardNumber: text(body.jcNo),
            organizationId,
            planningAction,
            productionFloorCode: text(body.productionFloorCode),
            reason: text(body.reason),
            rejectedKg: numeric(body.rejectedKg),
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message: "Raw Material rejection saved.",
          rowsUpdated: 1,
        })
      )
    }

    if (path === "work-order-cancellation") {
      const scope = operationalEntryWriteScope(
        "work_order",
        "save",
        body.productionFloorCode,
        { productionFloorCode: body.productionFloorCode }
      )
      const result = await withPlanningRepository(
        request,
        scope.capability,
        ({ actorUserId, organizationId, repository }) =>
          repository.cancelWorkOrder({
            actorUserId,
            jobCardNumber: text(body.jcNo),
            organizationId,
            productionFloorCode: scope.floor,
            reason: text(body.reason),
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message: "Work Order line cancelled and removed from planning.",
          rowsUpdated: 1,
        })
      )
    }

    if (path === "raw-material-short-accept" || path === "setup-release") {
      const result = await withProductionRepository(request, "planning.override.write",
        async ({ actorUserId, organizationId, repository }) => path === "setup-release"
          ? repository.releaseSetupAwaitingMaterial({ actorUserId, organizationId,
            productionFloorCode: requiredProductionFloor(body.productionFloorCode),
            setupStateId: requiredDashboardText(body.setupStateId, "Setup"),
            expectedRowVersion: numeric(body.expectedRowVersion), reason: text(body.reason) })
          : repository.acceptShortRawMaterial({ actorUserId, organizationId,
            productionFloorCode: requiredProductionFloor(body.productionFloorCode),
            jobCardNumber: requiredDashboardText(body.jobCardNumber, "Job Card"),
            expectedRowVersion: numeric(body.expectedRowVersion), reason: text(body.reason) }))
      return json(await withPlanningRefresh(request, path, body, { ...result, rowsUpdated: 1,
        message: path === "setup-release" ? "Machine released. Remaining work waits for more RM or WIP." : "Short RM accepted. Item Complete is allowed for this Job Card." }))
    }

    if (path === "in-house-tool") {
      const result = await withProductionRepository(request, "planning.override.write",
        async ({ actorUserId, organizationId, repository }) => {
          const scope = { actorUserId, organizationId, floor: requiredProductionFloor(body.productionFloorCode) }
          const action = text(body.action).toLowerCase()
          if (action === "order") {
            const { tool } = await repository.orderToolInHouse({ ...scope, tool: requiredDashboardText(body.toolCode, "Tool") })
            return { message: `Tool ${tool} ordered in-house. The plan will not stop for it.` }
          }
          const orderId = requiredDashboardText(body.orderId, "In-house order")
          if (action === "own-piece") {
            const { tool, jobCard } = await repository.orderOwnPieceInHouse({ ...scope, orderId,
              workOrderId: requiredDashboardText(body.workOrderId, "Job Card") })
            return { message: `Another piece of ${tool} will be made for Job Card ${jobCard}. It does not wait for the first one.` }
          }
          if (action === "made") {
            const { tool, unitId } = await repository.confirmToolMade({ ...scope, orderId, rackId: optionalText(body.rackId) })
            return { message: `Tool ${tool} is in stock as Unit ID ${unitId}. Mark this number on the tool.` }
          }
          if (action !== "cancel") throw new RouteError(400, "Choose what to do with this tool.")
          const { tool } = await repository.cancelInHouseTool({ ...scope, orderId, reason: requiredDashboardText(body.reason, "Reason") })
          return { message: `In-house order for tool ${tool} cancelled.` }
        })
      return json(await withPlanningRefresh(request, path, body, { ...result, rowsUpdated: 1 }))
    }

    if (path === "finished-short-reason") {
      const result = await withProductionRepository(request, "planning.override.write",
        ({ actorUserId, organizationId, repository }) => repository.saveFinishedShortReason({
          actorUserId, organizationId, productionFloorCode: requiredProductionFloor(body.productionFloorCode),
          jobCardNumber: requiredDashboardText(body.jobCardNumber, "Job Card"),
          reason: requiredDashboardText(body.reason, "Reason"),
        }))
      return json({ ...result, rowsUpdated: 1, message: "Reason saved." })
    }

    if (path === "production-session-efficiency-flag-close") {
      const result = await withProductionRepository(request, "operations.shop_floor.write",
        ({ actorUserId, organizationId, repository }) => repository.closeProductionSessionEfficiencyFlag({
          actorUserId, organizationId, productionFloorCode: requiredProductionFloor(body.productionFloorCode),
          sessionId: requiredDashboardText(body.sessionId, "Production session"),
          expectedRowVersion: numeric(body.expectedRowVersion),
          comment: requiredDashboardText(body.comment, "Closure comment"),
        }))
      return json({ ...result, message: "Efficiency flag closed. Comment saved in the session timeline." })
    }

    if (path === "setup-reopen") {
      const result = await withProductionRepository(request, "planning.override.write",
        ({ actorUserId, organizationId, repository }) => repository.reopenSetup({
          actorUserId, organizationId, productionFloorCode: requiredProductionFloor(body.productionFloorCode),
          setupStateId: requiredDashboardText(body.setupStateId, "Completed setup"),
          expectedRowVersion: numeric(body.expectedRowVersion), reason: text(body.reason),
        }))
      return json(await withPlanningRefresh(request, path, body, {
        ...result, message: "Setup reopened to Planned. Assign its remaining work through Planner Actions.", rowsUpdated: 1,
      }))
    }

    if (path === "plan-override") {
      if (body.assignmentMode === "add_parallel_machine" && body.preview === true) {
        const review = await withPlanningRepository(request, "planning.override.write",
          ({ organizationId, repository }) => repository.reviewParallelMachine({
            organizationId, productionFloorCode: requiredProductionFloor(body.productionFloorCode),
            jobCardNumber: requiredDashboardText(body.target, "Job Card"),
            setupNumber: planningSetupNumber(body.setupNo) || 0,
            toMachineNumber: requiredDashboardText(body.toMachine, "Machine"),
            interruptedSetups: normalizeInterruptedSetups(body.interruptedSetups),
            queuePlacements: normalizeQueuePlacements(body.queuePlacements),
          }))
        return json({ review })
      }
      if (body.assignmentMode === "add_parallel_machine" && !text(body.parallelReviewFingerprint))
        throw new RouteError(400, "Calculate and review the parallel plan before saving.")
      const result = await withPlanningRepository(
        request,
        "planning.override.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.recordPlanOverride({
            actorUserId,
            assignmentMode:
              body.assignmentMode === "add_parallel_machine" || body.assignmentMode === "early_downstream"
                ? body.assignmentMode
                : "move",
            fromMachineNumber: body.fromMachine
              ? String(body.fromMachine)
              : undefined,
            interruptedSetups: normalizeInterruptedSetups(
              body.interruptedSetups
            ),
            jobCardNumber: String(body.target || ""),
            organizationId,
            productionFloorCode: text(body.productionFloorCode),
            queuePlacements: normalizeQueuePlacements(body.queuePlacements),
            reason: String(body.reason || "Planner machine override"),
            setupNumber: planningSetupNumber(body.setupNo),
            toMachineNumber: String(body.toMachine || ""),
            parallelReviewFingerprint: text(body.parallelReviewFingerprint) || undefined,
            parallelWipDecision: body.parallelWipDecision === "queue" || body.parallelWipDecision === "start_early"
              ? body.parallelWipDecision : undefined,
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message:
            body.assignmentMode === "add_parallel_machine"
              ? "Parallel machine added and planning recalculated."
              : body.assignmentMode === "early_downstream"
                ? `Setup ${planningSetupNumber(body.setupNo)} reserved for early production; recorded WIP still limits output.`
                : "Plan override saved.",
        })
      )
    }

    if (path === "route-change") {
      const result = await withPlanningRepository(
        request,
        "planning.route_change.write",
        ({ actorUserId, organizationId, repository }) =>
          repository.recordRouteChange({
            actorUserId,
            applyFromSetup: planningSetupNumber(body.applyFromSetup),
            changeAfterSetup: planningSetupNumber(body.changeAfterSetup),
            jobCardNumber: String(body.target || ""),
            newRouteCode: String(body.newOption || ""),
            organizationId,
            productionFloorCode: text(body.productionFloorCode),
            remainingSetups: normalizeRemainingSetups(body.remainingSetups),
            reason: String(body.reason || "Planner route change"),
            wipQuantity:
              body.wipQty === undefined || body.wipQty === ""
                ? undefined
                : numeric(body.wipQty),
          })
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          oldOption: body.changeAfterSetup || "",
          newOption: body.newOption || "",
          message: "Route change saved.",
        })
      )
    }

    if (path === "production-break-schedule") {
      const floor = parseProductionFloorCode(body.productionFloorCode)
      if (!floor)
        throw new RouteError(400, "A valid production unit is required.")
      if (!Array.isArray(body.breaks) || body.breaks.length > 24) {
        throw new RouteError(400, "Enter up to 24 production breaks.")
      }
      const rawBreaks: unknown[] = body.breaks
      let breaks: ReturnType<typeof validateProductionBreaks>
      try {
        breaks = validateProductionBreaks(
          rawBreaks.map((item) => {
            const row = plainRecord(item)
            return {
              startTime: text(row.startTime),
              endTime: text(row.endTime),
            }
          })
        )
      } catch (error) {
        throw new RouteError(
          400,
          error instanceof Error ? error.message : "Invalid break times."
        )
      }
      return json(
        await withProductionRepository(
          request,
          masterCapability("production_break_schedule", "save", floor),
          ({ actorUserId, organizationId, repository }) =>
            repository.saveProductionBreakSchedule({
              actorUserId,
              breaks,
              organizationId,
              productionFloorCode: floor,
            })
        )
      )
    }

    if (path === "dispatch-approval") {
      const result = await withProductionRepository(
        request,
        "operations.dispatch.write",
        async ({ actorUserId, actorUserName, organizationId, repository }) => {
          const approver = await signedInPerformer({
            connectionString: readAuthEnvironment().connectionString,
            organizationId,
            userId: actorUserId,
            userName: actorUserName,
          })
          if (!approver) throw new RouteError(403, "Your account needs a name to dispatch a Job Card.")
          return repository.recordDispatchApproval({
            actorUserId,
            approvedBy: approver.name,
            jobCardNumber: text(body.jcNo),
            organizationId,
            productionFloorCode: text(body.productionFloorCode),
            quantity: typeof body.quantity === "number" ? body.quantity : Number.NaN,
            remark: optionalText(body.remark),
          })
        }
      )
      return json({ ...result, message: "Job Card dispatched." })
    }

    if (path === "mark-complete") {
      const result = await withProductionRepository(
        request,
        "operations.shop_floor.write",
        async ({ actorUserId, actorUserName, organizationId, repository }) => {
          const performer = await signedInPerformer({
            connectionString: readAuthEnvironment().connectionString,
            organizationId,
            userId: actorUserId,
            userName: actorUserName,
          })
          if (!performer) throw new RouteError(403, "Your account needs a name to complete this setup.")
          return repository.recordSetupCompletion({
            actorUserId,
            completedBy: performer.name,
            jobCardNumber: text(body.jcNo),
            machineNumber: optionalText(body.machine),
            operationSetupCode: optionalText(body.setupNo),
            organizationId,
            productionFloorCode: text(body.productionFloorCode),
            remark: optionalText(body.remark),
          })
        }
      )
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message: "Job card completion saved.",
        })
      )
    }

    if (path === "reverse-entry") {
      const result = await requestPostgresDashboardCorrection(request, {
        correctionKind: text(body.correctionKind || body.targetTable),
        reason: requiredDashboardText(body.reason, "Reversal reason"),
        recordId: text(body.recordId || body.targetId),
      })
      return json(
        await withPlanningRefresh(request, path, body, {
          ...result,
          message: "Entry reversed. Live status recalculated.",
        })
      )
    }

    if (path === "master-delete") {
      try {
        const kind = text(body.kind)
        const deleteCapability = productionMasterCapability(
          kind,
          "delete",
          body.productionFloorCode
        )
        if (!deleteCapability)
          throw new RouteError(
            400,
            "This endpoint only deletes production masters."
          )
        if (!isMasterDataKind(kind)) {
          throw new RouteError(400, "This master does not support deletion.")
        }
        const machineAction = text(body.machineAction).toLowerCase()
        if (machineAction) {
          if (kind !== "machine_master" || !["scrap", "shift"].includes(machineAction))
            throw new RouteError(400, "Select Scrap or Shift for the machine.")
          const shiftTo = machineAction === "shift"
            ? {
                floor: requiredProductionFloor(body.toProductionFloorCode),
                location: requiredDashboardText(body.location, "Machine location"),
              }
            : null
          if (shiftTo)
            await authorizedDashboardSession(
              request,
              masterCapability("machine_master", "save", shiftTo.floor)
            )
          const retired = await withMasterDataLifecycleRepository(
            request,
            ({ actorUserId, organizationId, repository }) =>
              repository.retireMachine({
                ...(shiftTo
                  ? {
                      action: "shift" as const,
                      productionFloorCode: shiftTo.floor,
                      location: shiftTo.location,
                    }
                  : { action: "scrap" as const }),
                authorize: (record) =>
                  authorizedDashboardSession(
                    request,
                    masterRecordCapability(record, "delete")
                  ),
                actorUserId,
                organizationId,
                reason: requiredDashboardText(body.reason, "Reason"),
                recordId: requiredDashboardText(body.recordId, "Machine"),
              }),
            deleteCapability
          )
          return json(
            await withPlanningRefresh(request, path, body, {
              ...retired,
              message: shiftTo
                ? `${retired.machineNumber} shifted. Check its Machine Family and choose its setup checklist in the new unit.`
                : `${retired.machineNumber} scrapped. Its old records are kept.${retired.storeItems
                    ? ` ${retired.storeItems} Store item${retired.storeItems === 1 ? " is" : "s are"} still on it; return ${retired.storeItems === 1 ? "it" : "them"} in Store.`
                    : ""}`,
            })
          )
        }
        const result = await withMasterDataLifecycleRepository(
          request,
          ({ actorUserId, organizationId, repository }) =>
            repository.deleteMaster({
              authorize: (record) =>
                authorizedDashboardSession(
                  request,
                  masterRecordCapability(record, "delete")
                ),
              actorUserId,
              kind,
              organizationId,
              reason: requiredDashboardText(body.reason, "Deletion reason"),
              recordId: requiredDashboardText(body.recordId, "Master record"),
              replacementRecordId: optionalText(body.replacementRecordId),
            }),
          deleteCapability
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            message: result.replacementId
              ? "Master references moved and the duplicate was deleted."
              : "Unused master deleted.",
          })
        )
      } catch (error) {
        throw new RouteError(
          400,
          error instanceof Error ? error.message : "Master deletion failed."
        )
      }
    }

    if (path === "rm-inward-location") {
      const floor = requiredProductionFloor(body.productionFloorCode)
      const result = await withProductionRepository(
        request,
        operationalEntryCapability("rm_inward", "save", floor),
        ({ actorUserId, organizationId, repository }) => repository.updateRawMaterialLocation({
          actorUserId,
          organizationId,
          productionFloorCode: floor,
          sourceId: requiredDashboardText(body.sourceId, "RM Inward entry"),
          location: requiredDashboardText(body.location, "RM Location"),
        })
      )
      return json({ ok: true, rowsUpdated: result.updated, message: "RM location saved." })
    }

    if (path === "rm-inward-delete") {
      const floor = requiredProductionFloor(body.productionFloorCode)
      const result = await withProductionRepository(
        request,
        operationalEntryCapability("rm_inward", "delete", floor),
        async ({ actorUserId, organizationId, repository }) => {
          try {
            return await repository.reverseRawMaterialReceipt({
              actorUserId,
              organizationId,
              productionFloorCode: floor,
              reason: requiredDashboardText(body.reason, "Deletion reason"),
              sourceId: requiredDashboardText(body.sourceId, "RM Inward entry"),
            })
          } catch (error) {
            if (error instanceof ProductionUnitAccessError || error instanceof RouteError) throw error
            throw new RouteError(400, error instanceof Error ? error.message : "RM Inward deletion failed.")
          }
        }
      )
      return json(await withPlanningRefresh(request, path, body, {
        ...result,
        message: "RM Inward entry deleted. Planning recalculation queued.",
      }))
    }

    if (path === "data-entry") {
      const entryType = String(body.entryType || "")
      const rawPayload = masterPayloadForScope(
        entryType,
        plainRecord(body.payload)
      )
      const payload = isCompanyWideMasterEntryType(entryType)
        ? rawPayload
        : productionFloorPayload(rawPayload, body.productionFloorCode)
      if (isPostgresOperationalEntryType(entryType)) {
        const result = await executePostgresOperationalEntry(
          request,
          entryType,
          payload,
          "save",
          typeof body.id === "string" ? body.id : undefined,
          entryType === "quality_parameter_master" &&
            body.reviseParameter === true
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Saved to PostgreSQL.",
          })
        )
      }
      if (entryType === "production_session_start") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const floor = requiredProductionFloor(payload.productionFloorCode)
            const starter = await signedInEmployee({
              connectionString: readAuthEnvironment().connectionString,
              organizationId,
              role: "authorized_staff",
              userId: actorUserId,
            })
            const starterName = starter?.name ?? text(actorUserName)
            if (!starterName) throw new RouteError(403, "Your account needs a name to start a production session.")
            const operator = await activeProductionWorker({
              connectionString: readAuthEnvironment().connectionString,
              employeeCode: text(payload.operatorCode || payload.operatorId),
              organizationId,
              productionFloorCode: floor,
            })
            if (!operator) throw new RouteError(400, "Select an active Worker in this production unit as operator.")
            return repository.startProductionSession({
              actorUserId,
              cycleTimeSeconds: optionalNumeric(payload.cycleTime),
              jobCardNumber: text(payload.jobCard || payload.jcNo),
              machineNumber: text(payload.machine || payload.machineNo),
              measurementMethod: text(payload.measurementMethod),
              operationSetupCode: text(payload.setupNo),
              operatorCode: operator.code,
              organizationId,
              pieceWeightGrams: firstNumeric(
                payload.pieceWeightGrams,
                payload.pieceWeight
              ),
              productionDate: text(payload.productionDate || payload.prodDate),
              productionFloorCode: text(payload.productionFloorCode),
              shift: text(payload.shift),
              sourcePayload: {
                ...payload,
                operatorCode: operator.code,
                operatorName: operator.name,
                startedBy: starterName,
                startedByEmployeeCode: starter?.code ?? null,
              },
              startCount: optionalNumeric(payload.startCount),
              startedAt: text(payload.startedAt),
            })
          }
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Production session started.",
          })
        )
      }
      if (entryType === "production_session_close") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const enteredRole = await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: text(payload.enteredRole) || "authorized_staff",
              organizationId,
              productionFloorCode: payload.productionFloorCode,
            })
            return repository.closeProductionSession({
              actorUserId,
              crateCount: optionalNumeric(
                payload.crateCount ?? payload.cratesUsed
              ),
              crateWeightKg: optionalNumeric(payload.crateWeightKg),
              endCount: optionalNumeric(payload.endCount),
              endedAt: text(payload.endedAt),
              endReason: text(payload.endReason),
              enteredRole,
              grossWeightKg: optionalNumeric(
                payload.grossWeightKg ?? payload.grossWeight
              ),
              weighings: productionWeighings(payload.weighings),
              organizationId,
              productionFloorCode: requiredProductionFloor(payload.productionFloorCode),
              sessionId: text(payload.sessionId),
            })
          }
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: text(payload.endReason) === "awaiting_material"
              ? "Production session closed. Machine released awaiting material; remaining work stays open."
              : result.outputPending
                ? "Production session closed. Weight is pending."
                : "Production session closed.",
          })
        )
      }
      if (entryType === "production_session_correct") {
        const downtimeCorrection = payload.downtimeCorrection === undefined
          ? undefined
          : plainRecord(payload.downtimeCorrection)
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const enteredRole = await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: text(payload.enteredRole) || "authorized_staff",
              organizationId,
              productionFloorCode: payload.productionFloorCode,
            })
            if (text(payload.correctionType).toLowerCase() === "start_count") {
              return repository.correctProductionSessionStartCount({
                actorUserId, organizationId, enteredRole,
                productionFloorCode: requiredProductionFloor(payload.productionFloorCode),
                sessionId: requiredDashboardText(payload.sessionId, "Production session"),
                startCount: Number(requiredDashboardText(String(payload.startCount ?? ""), "Start count")),
                expectedRowVersion: numeric(payload.expectedRowVersion),
                correctionReason: text(payload.correctionReason),
              })
            }
            if (text(payload.correctionType).toLowerCase() === "piece_weight") {
              return repository.correctProductionSessionPieceWeight({
                actorUserId, organizationId, enteredRole,
                productionFloorCode: requiredProductionFloor(payload.productionFloorCode),
                sessionId: requiredDashboardText(payload.sessionId, "Production session"),
                pieceWeightGrams: Number(requiredDashboardText(String(payload.pieceWeightGrams ?? ""), "Piece weight")),
                expectedRowVersion: numeric(payload.expectedRowVersion),
                correctionReason: text(payload.correctionReason),
              })
            }
            if (text(payload.correctionType).toLowerCase() === "start") {
              return repository.correctProductionSessionStart({
                actorUserId, organizationId, enteredRole,
                productionFloorCode: requiredProductionFloor(payload.productionFloorCode),
                sessionId: requiredDashboardText(payload.sessionId, "Production session"),
                startedAt: requiredDashboardText(payload.startedAt, "Session start"),
                expectedRowVersion: numeric(payload.expectedRowVersion),
                correctionReason: text(payload.correctionReason),
              })
            }
            return repository.correctProductionSession({
              actorUserId,
              correctionReason: text(payload.correctionReason),
              downtimeCorrection: downtimeCorrection
                ? {
                    action: text(downtimeCorrection.action) as "edit" | "reverse",
                    eventId: text(downtimeCorrection.eventId),
                    expectedUpdatedAt: text(downtimeCorrection.expectedUpdatedAt),
                    startedAt: text(downtimeCorrection.startedAt),
                    endedAt: text(downtimeCorrection.endedAt),
                    reasonCode: text(downtimeCorrection.reasonCode),
                    reasonName: text(downtimeCorrection.reasonName),
                  }
                : undefined,
              crateCount: optionalNumeric(
                payload.crateCount ?? payload.cratesUsed
              ),
              crateWeightKg: optionalNumeric(payload.crateWeightKg),
              endCount: optionalNumeric(payload.endCount),
              endedAt: text(payload.endedAt),
              endReason: text(payload.endReason),
              enteredRole,
              expectedRowVersion: optionalNumeric(payload.expectedRowVersion),
              grossWeightKg: optionalNumeric(
                payload.grossWeightKg ?? payload.grossWeight
              ),
              weighings: productionWeighings(payload.weighings),
              organizationId,
              sessionId: text(payload.sessionId),
            })
          }
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Production session corrected.",
          })
        )
      }
      if (entryType === "production_session_downtime") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const enteredRole = await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: text(payload.enteredRole),
              organizationId,
              productionFloorCode: payload.productionFloorCode,
            })
            return repository.recordProductionSessionDowntime({
              actorUserId,
              correctionReason: text(payload.correctionReason) || undefined,
              endedAt: text(payload.endedAt),
              enteredRole,
              organizationId,
              reasonCode: text(payload.reasonCode || payload.downtimeCode),
              reasonName: text(payload.reasonName || payload.downtimeReason),
              sessionId: text(payload.sessionId),
              settingFix: { issue: text(payload.settingIssue), resetByCode: text(payload.resetByCode), resetByName: text(payload.resetByName) },
              startedAt: text(payload.startedAt),
            })
          }
        )
        return json({ ...result, rowsUpdated: 1, savedText: "Downtime saved." })
      }
      if (entryType === "production_session_bulk_downtime_start") {
        const floor = parseProductionFloorCode(payload.productionFloorCode)
        if (!floor) throw new RouteError(400, "Select a production floor.")
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const enteredRole = await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: text(payload.enteredRole),
              organizationId,
              productionFloorCode: floor,
            })
            return repository.startBulkProductionSessionDowntime({
              actorUserId,
              organizationId,
              productionFloorCode: floor,
              expectedSessionIds: Array.isArray(payload.expectedSessionIds)
                ? payload.expectedSessionIds.filter(
                    (id): id is string => typeof id === "string"
                  )
                : [],
              enteredRole,
              reasonCode: text(payload.reasonCode),
              reasonName: text(payload.reasonName),
              startedAt: text(payload.startedAt),
            })
          }
        )
        return json({
          ...result,
          savedText: `Bulk breakdown started on ${result.rowsUpdated} running sessions.`,
        })
      }
      if (entryType === "production_session_downtime_start" ||
        entryType === "production_session_accident_start") {
        const accident = plainRecord(payload.accident)
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const enteredRole = await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: text(payload.enteredRole),
              organizationId,
              productionFloorCode: payload.productionFloorCode,
            })
            return repository.startProductionSessionDowntime({
              actorUserId,
              ...(entryType === "production_session_accident_start" ? { accident: {
                description: text(accident.description),
                remarks: text(accident.remarks),
                lostUnitIds: Array.isArray(accident.lostUnitIds)
                  ? accident.lostUnitIds.filter((value): value is string => typeof value === "string")
                  : [],
                consumables: Array.isArray(accident.consumables)
                  ? accident.consumables.map((value) => {
                      const item = plainRecord(value)
                      return { itemTypeId: text(item.itemTypeId), quantity: Number(item.quantity) }
                    })
                  : [],
              } } : {}),
              enteredRole,
              organizationId,
              reasonCode: text(payload.reasonCode || payload.downtimeCode),
              reasonName: text(payload.reasonName || payload.downtimeReason),
              sessionId: text(payload.sessionId),
              startedAt: text(payload.startedAt),
            })
          }
        )
        return json({
          ...result,
          rowsUpdated: 1,
          savedText: entryType === "production_session_accident_start"
            ? "Accident and downtime recorded."
            : "Downtime started.",
        })
      }
      if (entryType === "production_session_downtime_end") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          ({ actorUserId, organizationId, repository }) =>
            repository.endProductionSessionDowntime({
              actorUserId,
              endOutcome: text(payload.endOutcome),
              endedAt: text(payload.endedAt),
              organizationId,
              sessionId: text(payload.sessionId),
              settingFix: { issue: text(payload.settingIssue), resetByCode: text(payload.resetByCode), resetByName: text(payload.resetByName) },
            })
        )
        return json({
          ...result,
          rowsUpdated: 1,
          savedText:
            result.endOutcome === "shift_end_unresolved"
              ? "Downtime closed and carried to the next shift."
              : "Downtime closed; production can resume.",
        })
      }
      if (entryType === "production_session_downtime_carry_resolve") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          ({ actorUserId, organizationId, repository }) =>
            repository.resolveCarriedProductionSessionDowntime({
              actorUserId,
              eventId: text(payload.eventId),
              organizationId,
              resolvedAt: text(payload.resolvedAt),
              settingFix: { issue: text(payload.settingIssue), resetByCode: text(payload.resetByCode), resetByName: text(payload.resetByName) },
            })
        )
        return json({
          ...result,
          rowsUpdated: 1,
          savedText: "Carried machine problem resolved.",
        })
      }
      if (entryType === "production_session_rejection") {
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const qualityPerformer = await signedInEmployee({
              connectionString: readAuthEnvironment().connectionString,
              organizationId,
              productionFloorCode: requiredProductionFloor(payload.productionFloorCode),
              role: "quality",
              userId: actorUserId,
            })
            const enteredRole = qualityPerformer ? "quality" : await requireOwnProductionRole({
              actorUserId,
              actorUserName,
              allowAuthorizedStaff: true,
              enteredRole: "authorized_staff",
              organizationId,
              productionFloorCode: payload.productionFloorCode,
            })
            return repository.recordProductionSessionRejection({
              actorUserId,
              correctionReason: text(payload.correctionReason) || undefined,
              enteredRole,
              organizationId,
              quantity: firstNumeric(payload.quantity, payload.rejectQty),
              reasonCode: text(
                payload.reasonCode || payload.rejectionReasonCode
              ),
              reasonName: text(payload.reasonName || payload.rejectionReason),
              remarkCode: text(
                payload.remarkCode || payload.rejectionRemarkCode
              ),
              remarkName: text(payload.remarkName || payload.rejectionRemark),
              sessionId: text(payload.sessionId),
              typeCode: text(payload.typeCode || payload.rejectionTypeCode),
              typeName: text(payload.typeName || payload.rejectionType),
            })
          }
        )
        return json({
          ...result,
          rowsUpdated: 1,
          savedText: "Rejection saved.",
        })
      }
      if (entryType === "production_card") {
        const cardNumber =
          text(payload.cardId) || dataEntryKey(entryType, payload) || ""
        const result = await withProductionRepository(
          request,
          "operations.production.write",
          ({ actorUserId, organizationId, repository }) =>
            repository.upsertProductionCard({
              actorUserId,
              cardNumber,
              jobCardNumber: text(payload.jobCard || payload.jcNo),
              organizationId,
              payload,
              productionFloorCode: text(payload.productionFloorCode),
            })
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Saved production card.",
          })
        )
      }
      if (entryType === "rm_inward") {
        const scope = operationalEntryWriteScope(
          entryType,
          "save",
          body.productionFloorCode,
          payload
        )
        const weighings = productionWeighings(payload.weighings)
        const quantityKg = weighings
          ? productionWeighingTotals(weighings).netWeightKg
          : firstNumeric(payload.rmInwardKg)
        const result = await withProductionRepository(
          request,
          scope.capability,
          ({ actorUserId, organizationId, repository }) =>
            repository.upsertRawMaterialReceipt({
              actorUserId,
              organizationId,
              payload: weighings ? { ...payload, rmInwardKg: quantityKg, weighings } : payload,
              productionFloorCode: text(payload.productionFloorCode),
              requiredProductionFloorCode: scope.floor,
              quantityKg,
              receiptNumber: text(payload.rmPoNo) || text(payload.jcNo),
              receivedOn: text(payload.rmInwardDate) || istDateValue(),
            })
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Saved raw-material receipt.",
          })
        )
      }
      if (entryType === "shop_floor_status") {
        const result = await withProductionRepository(
          request,
          "operations.shop_floor.write",
          async ({ actorUserId, actorUserName, organizationId, repository }) => {
            const performerStage = new Set([
              "raw_material_at_machine", "shop_floor_rm", "presetting",
              "tools_drawing", "setting", "quality_approval", "qc_approval",
              "resetting", "trial_pieces", "trial_approval",
              "operator_started", "worker_start",
            ]).has(text(payload.stage).toLowerCase())
            const performer = performerStage
              ? await signedInPerformer({
                  connectionString: readAuthEnvironment().connectionString,
                  organizationId,
                  userId: actorUserId,
                  userName: actorUserName,
                })
              : null
            if (performerStage && !performer) {
              throw new RouteError(
                403,
                "Your account needs a name to record this task."
              )
            }
            if (
              performer &&
              text(payload.doneBy) &&
              text(payload.doneBy) !== performer.name
            ) {
              throw new RouteError(403, "You can record this task only under your own Employee ID.")
            }
            return repository.recordShopFloorStage({
              actorUserId,
              jobCardNumber: text(payload.jcNo || payload.jobCard),
              machineNumber: text(payload.machine || payload.machineNo),
              operationSetupCode: text(payload.setupNo),
              organizationId,
              payload: performer
                ? {
                    ...payload,
                    doneBy: performer.name,
                    doneByEmployeeCode: performer.code || null,
                  }
                : payload,
              productionFloorCode: text(payload.productionFloorCode),
              stage: text(payload.stage),
            })
          }
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Saved shop-floor status.",
          })
        )
      }
      if (entryType === "software_raw") {
        const scope = operationalEntryWriteScope(
          entryType,
          "save",
          body.productionFloorCode,
          payload
        )
        const result = await withProductionRepository(
          request,
          scope.capability,
          ({ actorUserId, organizationId, repository }) =>
            repository.recordProductionEntry({
              actorUserId,
              jobCardNumber: text(payload.jobCard || payload.jcNo),
              machineNumber: optionalText(payload.machine),
              operationSetupCode: optionalText(payload.setupNo),
              operatorCode: optionalText(payload.operatorId),
              organizationId,
              payload,
              productionFloorCode: text(payload.productionFloorCode),
              requiredProductionFloorCode: scope.floor,
              productionDate: text(payload.prodDate) || istDateValue(),
              quantityGood: firstNumeric(payload.outputQty, payload.actualQty),
              quantityRejected: firstNumeric(payload.rejectQty),
              shift: optionalText(payload.shift),
            })
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText: "Saved production output.",
          })
        )
      }
    }

    if (
      path === "data-import" && body.importMode !== undefined &&
      !(
        (body.entryType === "rm_inward" && body.importMode === "update_locations") ||
        (body.entryType === "work_order" && body.importMode === "update_required_rm")
      )
    ) {
      throw new RouteError(400, "Unknown CSV import action for this entry type.")
    }

    if (
      path === "data-import" &&
      ["rm_inward", "software_raw"].includes(String(body.entryType || ""))
    ) {
      const entryType = String(body.entryType || "")
      const fileName = String(body.fileName || "")
      const fileBase64 = String(body.fileBase64 || "")
      const scope = operationalEntryWriteScope(
        entryType,
        "import",
        body.productionFloorCode,
        {}
      )
      const importBatch = parseTemplateUpload(
        entryType,
        fileName,
        fileBase64,
        dataEntryTemplateTypes
      )
      const importedRows = importBatch.rows.map((payload) => {
        operationalEntryWriteScope(entryType, "import", scope.floor, payload)
        return productionFloorPayload(payload, scope.floor)
      })
      const importPolicy = browserImportPolicy(entryType, importedRows.length)
      if (!importPolicy.ok) {
        throw new RouteError(importPolicy.status, importPolicy.error)
      }
      if (body.importMode === "update_locations") {
        if (entryType !== "rm_inward") throw new RouteError(400, "Location updates require an RM Inward CSV.")
        const result = await withCsvImportTransaction(() => withProductionRepository(
          request,
          scope.capability,
          ({ actorUserId, organizationId, repository }) => repository.updateRawMaterialLocations({
            actorUserId,
            organizationId,
            productionFloorCode: scope.floor,
            rows: importedRows.map(payload => ({
              jobCardNumber: text(payload.jcNo),
              receivedOn: text(payload.rmInwardDate),
              location: text(payload.rmLocation),
            })),
          })
        ))
        return json({ ok: true, rowsUpdated: result.updated, message: `Updated ${result.updated} receipt locations. Received quantities unchanged.` })
      }
      let earlierRmRows: string[] = []
      const inserted = await withCsvImportTransaction(() => withProductionRepository(
        request,
        scope.capability,
        async ({ actorUserId, organizationId, repository }) => {
          if (entryType === "rm_inward") {
            const receipts = await repository.upsertRawMaterialReceipts(
              importedRows.map((payload) => ({
                actorUserId,
                organizationId,
                payload,
                productionFloorCode: text(payload.productionFloorCode),
                requiredProductionFloorCode: scope.floor,
                quantityKg: firstNumeric(payload.rmInwardKg),
                receiptNumber: text(payload.rmPoNo) || text(payload.jcNo),
                receivedOn: text(payload.rmInwardDate) || istDateValue(),
                sourceId: csvImportRowSourceId(entryType, payload),
              }))
            )
            earlierRmRows = importedRows.filter((_, index) => receipts[index]?.alreadySaved).map(rmInwardRowLabel)
            return importedRows.length - earlierRmRows.length
          }
          let count = 0
          for (const payload of importedRows) {
            await repository.recordProductionEntry({
              actorUserId,
              jobCardNumber: text(payload.jobCard || payload.jcNo),
              machineNumber: optionalText(payload.machine),
              operationSetupCode: optionalText(payload.setupNo),
              operatorCode: optionalText(payload.operatorId),
              organizationId,
              payload,
              productionFloorCode: text(payload.productionFloorCode),
              requiredProductionFloorCode: scope.floor,
              productionDate: text(payload.prodDate) || istDateValue(),
              quantityGood: firstNumeric(payload.outputQty, payload.actualQty),
              quantityRejected: firstNumeric(payload.rejectQty),
              shift: optionalText(payload.shift),
              sourceId: csvImportRowSourceId(entryType, payload),
            })
            count += 1
          }
          return count
        }
      ))
      return json(
        await withPlanningRefresh(request, path, body, {
          inserted,
          duplicatesSkipped: importBatch.duplicateCount,
          message: importMessage(
            entryType,
            inserted,
            entryType === "rm_inward" ? 0 : importBatch.duplicateCount
          ) + duplicateRmMessage(importBatch.duplicateRmRows, earlierRmRows),
          ok: true,
          rowsUpdated: inserted,
        })
      )
    }

    if (path === "data-entry") {
      const entryType = String(body.entryType || "")
      if (entryType === "rework_rejected") {
        const payload = plainRecord(body.payload)
        const scope = operationalEntryWriteScope(entryType, "save", body.productionFloorCode, payload)
        const result = await withPlanningRepository(request, scope.capability,
          ({ actorUserId, organizationId, repository }) => repository.rejectRework({
            actorUserId, organizationId, productionFloorCode: scope.floor,
            jobCardNumber: text(payload.jobCardNumber), quantity: Number(payload.quantity),
            rejectedOn: text(payload.rejectedOn), reason: text(payload.reason),
            replacementRequiredRmKg: Number(payload.replacementRequiredRmKg), replacementRmPoNo: optionalText(payload.replacementRmPoNo),
          }))
        return json(await withPlanningRefresh(request, path, body, { ...result, ok: true, rowsUpdated: 1,
          savedText: `${result.replacementJobCardNumber} created. Receive new RM and select the full route in Part Readiness. Return Reference: ${result.receiptReference}.`,
        }))
      }
      if (entryType === "rework_received") {
        const payload = plainRecord(body.payload)
        const scope = operationalEntryWriteScope(entryType, "save", body.productionFloorCode, payload)
        const result = await withPlanningRepository(request, scope.capability,
          ({ actorUserId, organizationId, repository }) => repository.receiveRework({
            actorUserId, organizationId, productionFloorCode: scope.floor,
            originalJobCardNumber: text(payload.originalJobCardNumber), quantity: Number(payload.quantity),
            replacementQuantity: Number(payload.replacementQuantity || 0),
            replacementRequiredRmKg: optionalNumeric(payload.replacementRequiredRmKg),
            replacementRmPoNo: optionalText(payload.replacementRmPoNo),
            receivedOn: text(payload.receivedOn), reason: text(payload.reason),
          }))
        return json(await withPlanningRefresh(request, path, body, {
          ...result, ok: true, rowsUpdated: 1,
          savedText: `${result.rootJobCardNumber} · Rev ${result.revisionNumber} received. Return Reference: ${result.receiptReference}. Reworkable pieces await route selection; replacement pieces await new RM.`,
        }))
      }
      if (postgresMasterEntryTypes.has(entryType)) {
        const rawPayload = plainRecord(body.payload)
        const payload =
          entryType === "machine_master"
            ? machineMasterImportPayload(rawPayload, body.productionFloorCode)
            : productionFloorPayload(rawPayload, body.productionFloorCode)
        const result = await withPlanningRepository(
          request,
          entryType === "work_order"
            ? operationalEntryWriteScope(
                entryType,
                "save",
                body.productionFloorCode,
                payload
              ).capability
            : (productionMasterCapability(
                entryType,
                "save",
                payload.productionFloorCode
              ) ?? "operations.shop_floor.write"),
          (planningContext) =>
            savePlanningMasterEntry(
              planningContext,
              entryType,
              payload,
              true,
              typeof body.id === "string" ? body.id : undefined
            )
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            ...result,
            rowsUpdated: 1,
            savedText:
              entryType === "work_order"
                ? "Work Order accepted. Missing masters are held in Part Readiness for planner action."
                : "Saved to PostgreSQL.",
          })
        )
      }
    }

    if (path === "data-import") {
      const entryType = String(body.entryType || "")
      if (isPostgresOperationalEntryType(entryType)) {
        const fileName = String(body.fileName || "")
        const fileBase64 = String(body.fileBase64 || "")
        const importBatch = parseTemplateUpload(
          entryType,
          fileName,
          fileBase64,
          dataEntryTemplateTypes
        )
        const importedRows = importBatch.rows.map((payload) => {
          const rawPayload = masterPayloadForScope(entryType, payload)
          if (isCompanyWideMasterEntryType(entryType)) return rawPayload
          return entryType === "machine_master"
            ? machineMasterImportPayload(rawPayload, body.productionFloorCode)
            : productionFloorPayload(rawPayload, body.productionFloorCode)
        })
        const importPolicy = browserImportPolicy(entryType, importedRows.length)
        if (!importPolicy.ok) {
          throw new RouteError(importPolicy.status, importPolicy.error)
        }
        for (const payload of importedRows) {
          const capability = productionMasterCapability(
            entryType,
            "import",
            payload.productionFloorCode
          )
          if (capability) await authorizedDashboardSession(request, capability)
        }
        await withCsvImportTransaction(() =>
          importAutoCodedMasterRows(entryType, importedRows, async (payload, index) => {
            try {
              return await executePostgresOperationalEntry(request, entryType, payload, "import")
            } catch (error) {
              if (routeErrorStatus(error) < 500) throw error
              throw new RouteError(400, planningImportRowError(entryType, index, payload, error))
            }
          })
        )
        return json(
          await withPlanningRefresh(request, path, body, {
            inserted: importedRows.length,
            duplicatesSkipped: importBatch.duplicateCount,
            message: importMessage(
              entryType,
              importedRows.length,
              importBatch.duplicateCount
            ),
            ok: true,
            rowsUpdated: importedRows.length,
          })
        )
      }
      if (postgresMasterEntryTypes.has(entryType)) {
        const fileName = String(body.fileName || "")
        const fileBase64 = String(body.fileBase64 || "")
        const importBatch = parseTemplateUpload(
          entryType,
          fileName,
          fileBase64,
          dataEntryTemplateTypes
        )
        const importedRows = importBatch.rows.map((payload) => {
          if (entryType === "work_order") {
            operationalEntryWriteScope(
              entryType,
              "import",
              body.productionFloorCode,
              payload
            )
          }
          return entryType === "machine_master"
            ? machineMasterImportPayload(payload, body.productionFloorCode)
            : productionFloorPayload(payload, body.productionFloorCode)
        })
        const importPolicy = browserImportPolicy(entryType, importedRows.length)
        if (!importPolicy.ok) {
          throw new RouteError(importPolicy.status, importPolicy.error)
        }
        for (const payload of importedRows) {
          const capability = productionMasterCapability(
            entryType,
            "import",
            payload.productionFloorCode
          )
          if (capability) await authorizedDashboardSession(request, capability)
        }
        if (entryType === "work_order" && body.importMode === "update_required_rm") {
          const rows = importedRows.flatMap((payload, index) => {
            if (!text(payload.requiredRmKg)) return []
            const requiredRmKg = Number(payload.requiredRmKg)
            if (!Number.isFinite(requiredRmKg) || requiredRmKg <= 0) {
              throw new RouteError(400, `CSV row ${index + 2}: Required RM (kg) must be a positive number. No values saved.`)
            }
            if (!text(payload.jcNo)) {
              throw new RouteError(400, `CSV row ${index + 2}: Job Card is required. No values saved.`)
            }
            return [{ jobCardNumber: text(payload.jcNo), requiredRmKg }]
          })
          const scope = operationalEntryWriteScope(entryType, "import", body.productionFloorCode, {})
          const result = await withCsvImportTransaction(() => withPlanningRepository(
            request,
            scope.capability,
            ({ actorUserId, organizationId, repository }) => repository.updateWorkOrderRequiredRm({
              actorUserId,
              organizationId,
              productionFloorCode: scope.floor,
              rows,
            })
          ))
          return json({
            ok: true,
            rowsUpdated: result.updated,
            rowsUnchanged: result.unchanged,
            rowsSkipped: result.skipped,
            message: `Required RM: ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped (no matching Job Card in this unit). Order quantities and planning unchanged.`,
          })
        }
        const inserted = await withCsvImportTransaction(() => withPlanningRepository(
          request,
          entryType === "work_order"
            ? operationalEntryWriteScope(
                entryType,
                "import",
                body.productionFloorCode,
                {}
              ).capability
            : (productionMasterCapability(
                entryType,
                "import",
                importedRows[0]?.productionFloorCode ?? body.productionFloorCode
              ) ?? "operations.shop_floor.write"),
          async (planningContext) => {
            if (
              ["route", "cycle", "tooling", "work_order"].includes(entryType)
            ) {
              const missingItemUids = ["cycle", "tooling"].includes(entryType)
                ? await planningContext.repository.missingItemUids(
                    planningContext.organizationId,
                    importedRows.map((payload) => text(payload.partNo))
                  )
                : []
              const validationError = planningImportValidationError(
                entryType,
                importedRows,
                missingItemUids
              )
              if (validationError) {
                throw new RouteError(400, validationError)
              }
            }
            await executeBoundedImport(
              importedRows,
              async (payload, index) => {
                try {
                  await savePlanningMasterEntry(
                    planningContext,
                    entryType,
                    payload
                  )
                } catch (error) {
                  throw new RouteError(
                    400,
                    planningImportRowError(entryType, index, payload, error)
                  )
                }
              },
              1
            )
            return importedRows.length
          }
        ))
        return json(
          await withPlanningRefresh(request, path, body, {
            inserted,
            duplicatesSkipped: importBatch.duplicateCount,
            message:
              entryType === "work_order"
                ? `${importMessage(entryType, inserted, importBatch.duplicateCount)} Missing masters are held in Part Readiness for planner action.`
                : importMessage(
                    entryType,
                    inserted,
                    importBatch.duplicateCount
                  ),
            ok: true,
            rowsUpdated: inserted,
          })
        )
      }
    }

    if (path === "reschedule") {
      throw new RouteError(501, "Reschedule is not implemented.")
    }

    if (path === "data-entry" || path === "data-import") {
      throw new RouteError(
        400,
        `Unsupported PostgreSQL entry type: ${String(body.entryType || "")}`
      )
    }

    return json({ error: "Not found" }, 404)
  } catch (err) {
    return dashboardRouteError(err)
  }
}

async function withPlanningRefresh(
  request: NextRequest,
  path: string,
  body: Record<string, unknown>,
  payload: Record<string, unknown>
) {
  if (!shouldQueuePlanningRefresh(path, body)) return payload
  if (path === "data-entry" || path === "data-import") {
    const masterCapability = productionMasterCapability(
      String(body.entryType || ""),
      path === "data-import" ? "import" : "save",
      plainRecord(body.payload).productionFloorCode ?? body.productionFloorCode
    )
    if (masterCapability)
      await requestPostgresDashboardRefresh(request, masterCapability)
  }
  return {
    ...payload,
    planningRefresh: {
      mode: "queued",
      ok: true,
    },
  }
}

function plainRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

function productionFloorPayload(
  payload: Record<string, unknown>,
  requestedFloor: unknown
): Record<string, unknown> {
  const scopedPayload = planningProductionFloorPayload(payload, requestedFloor)
  if (!scopedPayload) {
    throw new RouteError(
      400,
      "A valid Production Unit is required. Use Conventional-01, Conventional-02, CNC-01, or Forging."
    )
  }
  return scopedPayload
}

function text(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : value === undefined || value === null
      ? ""
      : String(value)
}

function optionalText(value: unknown) {
  const cleaned = text(value)
  return cleaned || undefined
}

async function withMasterDataLifecycleRepository<T>(
  request: NextRequest,
  operation: (context: {
    actorUserId: string
    organizationId: string
    repository: ReturnType<typeof createMasterDataLifecycleRepository>
  }) => Promise<T>,
  capability = "operations.corrections.write"
) {
  const { connectionString, session } = await authorizedDashboardSession(
    request,
    capability
  )
  const repository = createMasterDataLifecycleRepository({ connectionString })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    return await operation({
      actorUserId: session.user.id,
      organizationId,
      repository,
    })
  } finally {
    await repository.close()
  }
}

function duplicateRmMessage(repeated: string[], earlier: string[]) {
  if (!repeated.length && !earlier.length) return ""
  const list = (rows: string[]) =>
    rows.slice(0, 10).join("; ") + (rows.length > 10 ? ` and ${rows.length - 10} more` : "")
  return " Duplicate weight found." +
    (repeated.length ? ` Skipped, repeated in this file: ${list(repeated)}.` : "") +
    (earlier.length ? ` Skipped, already uploaded earlier: ${list(earlier)}.` : "") +
    " If it is really a second load, enter it in the RM Inward form."
}

function importMessage(
  entryType: string,
  importedCount: number,
  duplicateCount: number
) {
  const imported = `Imported ${importedCount} ${entryType.replaceAll("_", " ")} rows.`
  if (!duplicateCount) return imported
  const noun = duplicateCount === 1 ? "row" : "rows"
  return `${imported} Skipped ${duplicateCount} repeated ${noun}.`
}

function dataEntryKey(entryType: string, payload: Record<string, unknown>) {
  if (entryType === "quality_parameter_master") {
    return [
      payload.partNo || payload.partCode,
      payload.optionNumber,
      payload.setupNo,
      payload.code || payload.parameterCode,
    ]
      .map(text)
      .join("|")
  }
  if (entryType === "hourly_quality_check") {
    return (
      text(payload.checkId) ||
      [
        payload.prodDate || payload.date,
        payload.shift,
        payload.hourSlot,
        payload.machine || payload.machineNo,
        payload.partCode || payload.partNo,
        payload.optionNumber,
        payload.setupNo,
      ]
        .map(text)
        .join("|")
    )
  }
  if (["route", "cycle", "tooling"].includes(entryType)) {
    return [payload.partNo, payload.optionNumber, payload.setupNo]
      .map(text)
      .join("|")
  }
  if (
    entryType === "work_order" ||
    entryType === "rm_inward" ||
    entryType === "setup_checklist"
  ) {
    return text(payload.jcNo)
  }
  if (entryType === "employee") {
    return text(payload.empId)
  }
  if (entryType === "machine_master") {
    return text(payload.machineNo)
  }
  return undefined
}

function numeric(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function firstNumeric(...values: unknown[]) {
  for (const value of values) {
    if (value === undefined || value === null || value === "") continue
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function productionWeighings(value: unknown) {
  if (!Array.isArray(value) || !value.length) return undefined
  return value.map((item) => {
    const weighing = plainRecord(item)
    return {
      grossWeightKg: Number(weighing.grossWeightKg ?? NaN),
      crates: (Array.isArray(weighing.crates) ? weighing.crates : []).map((entry) => {
        const crate = plainRecord(entry)
        return { count: Number(crate.count ?? NaN), weightKg: Number(crate.weightKg ?? NaN) }
      }),
    }
  })
}

function optionalNumeric(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

const knownDashboardApiPaths = new Set([
  "attendance",
  "correction-candidates",
  "dashboard",
  "dashboard-refresh",
  "dashboard-state",
  "data-entry",
  "data-import",
  "data-template",
  "dispatch-approval",
  "employee-master",
  "hourly-quality",
  "job-card-delivery-target",
  "job-card-dispatch-commitment",
  "job-cards",
  "machine-constraint",
  "machine-constraint-review",
  "mark-complete",
  "plan-override",
  "setup-reopen",
  "setup-release",
  "raw-material-review",
  "raw-material-short-accept",
  "finished-short-reason",
  "in-house-tool",
  "production-session-efficiency-flag-close",
  "planner-priority",
  "raw-material-rejection",
  "rm-inward-delete",
  "rm-inward-location",
  "production-sessions",
  "production-accident-store-options",
  "production-break-schedule",
  "quality-measuring-program",
  "quality-parameter-set",
  "reschedule",
  "reverse-entry",
  "route-change",
  "route-selection",
  "rework-route",
  "setup-checklist",
  "setup-checklist-assignment",
  "setup-checklist-assignments",
  "status",
  "training",
  "work-order-cancellation",
])

function dashboardApiOperation(method: "get" | "post", path: string) {
  const canonicalPath = path.startsWith("job-cards/") ? "job-cards" : path
  const operation = knownDashboardApiPaths.has(canonicalPath)
    ? canonicalPath.replaceAll(/[-/]/g, "_")
    : "not_found"
  return `dashboard.api.${method}.${operation}`
}

function withRequestTelemetry(
  request: NextRequest,
  operation: string,
  execute: () => Promise<Response>
) {
  const requestId = telemetryRequestId(request)
  return withAuthorizationRequestTelemetry({ requestId }, () =>
    withHttpPerformanceOperation(
      { operation, request, subsystem: "dashboard" },
      execute
    )
  )
}

export async function GET(request: NextRequest, context: RouteContext) {
  const path = (await context.params).path.join("/")
  return withRequestTelemetry(request, dashboardApiOperation("get", path), () =>
    get(request, context)
  )
}

export async function POST(request: NextRequest, context: RouteContext) {
  const path = (await context.params).path.join("/")
  return withRequestTelemetry(
    request,
    dashboardApiOperation("post", path),
    () => post(request, context)
  )
}
