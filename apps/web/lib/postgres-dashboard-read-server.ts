import {
  createDashboardReadModelRepository,
  dashboardLiveOverlayControlKeys,
} from "@workspace/db"
import { normalizeProductionFloorCode } from "@workspace/db/production-floors"
import type { NextRequest } from "next/server"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { authorizationRequestTelemetryForCurrentScope } from "./auth/authorization-request-telemetry"
import {
  readRequestAuthenticatedSession,
  readRequestGrantedCapabilitySet,
} from "./auth/request-authorization"
import { telemetryRequestId } from "./request-telemetry"
import {
  dashboardStateDelta,
  liveControlPatch,
  payloadChanges,
  type PayloadChanges,
} from "./dashboard-state-delta"
import { liveControlChanges, parseLiveTokens } from "./dashboard-live-delta"
import {
  dashboardPageControl,
  dashboardPageFilteredLists,
  dashboardPageLists,
  dashboardPagePayload,
  type DashboardPageScope,
} from "./dashboard-page-scope"
import { hasProductionFloorAccess } from "./auth/production-floor-capabilities"

export class DashboardReadError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
  }
}

function maintenanceDashboard(payload: Record<string, unknown>) {
  const control = payload.productionControl
  const rows =
    control && typeof control === "object" && !Array.isArray(control)
      ? (control as Record<string, unknown>)
      : {}
  const machinePlanningRows = Array.isArray(rows.machinePlanningRows)
    ? rows.machinePlanningRows.map((value) => {
        const row = value && typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {}
        return Object.fromEntries(
          [
            "machineNo", "machine", "machineFamily", "machineType",
            "machineName", "location", "productionFloorCode", "status",
          ].map((key) => [key, row[key]])
        )
      })
    : []
  const productionRunRows = Array.isArray(rows.productionRunRows)
    ? rows.productionRunRows.map((value) => {
        const row = value && typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {}
        return {
          machine: row.machine,
          machineNo: row.machineNo,
          prodDate: row.prodDate,
          productionDate: row.productionDate,
          date: row.date,
        }
      })
    : []

  return {
    productionFloorCode: payload.productionFloorCode,
    readModelVersion: payload.readModelVersion,
    snapshotCacheUpdatedAt: payload.snapshotCacheUpdatedAt,
    productionControl: {
      machinePlanningRows,
      productionRunRows,
      maintenanceScheduleRows: rows.maintenanceScheduleRows ?? [],
      maintenanceTaskRows: rows.maintenanceTaskRows ?? [],
      maintenanceMasterRows: rows.maintenanceMasterRows ?? [],
      maintenanceChecklistMasterRows: rows.maintenanceChecklistMasterRows ?? [],
      rejectionReasonMasterRows: rows.rejectionReasonMasterRows ?? [],
    },
  }
}

export async function withDashboardReadRepository<T>(
  request: NextRequest,
  operation: (context: {
    actorUserId: string
    granted: ReadonlySet<string>
    organizationId: string
    repository: ReturnType<typeof createDashboardReadModelRepository>
  }) => Promise<T>,
  capability = "operations.dashboard.read",
  requestedProductionFloor?: string | null
) {
  const authorizationTelemetry = authorizationRequestTelemetryForCurrentScope({
    requestId: telemetryRequestId(request),
  })
  const { telemetry } = authorizationTelemetry
  let connectionString = ""
  let granted: ReadonlySet<string> = new Set()
  let session: Awaited<ReturnType<typeof readRequestAuthenticatedSession>>
  try {
    session = await readRequestAuthenticatedSession(request.headers, telemetry)
    if (!session) {
      telemetry.setOutcome("unauthenticated")
      throw new DashboardReadError(
        401,
        "Authentication is required to access the dashboard API."
      )
    }

    connectionString = readAuthEnvironment().connectionString
    granted = await readRequestGrantedCapabilitySet(
      session.user.id,
      telemetry
    )
    const floor = requestedProductionFloor
      ? normalizeProductionFloorCode(requestedProductionFloor)
      : null
    const hasFloorGrant = floor && hasProductionFloorAccess(granted, floor)
    const authorized =
      granted.has(capability) &&
      (!floor ||
        capability !== "operations.dashboard.read" ||
        hasFloorGrant ||
        granted.has("operations.production_dashboard.read"))
    if (!authorized) {
      telemetry.setOutcome("unauthorized")
      throw new DashboardReadError(
        403,
        "You do not have permission to perform this dashboard action."
      )
    }
    telemetry.setOutcome("allowed")
  } finally {
    authorizationTelemetry.finish()
  }

  const repository = createDashboardReadModelRepository({ connectionString })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    return await operation({
      actorUserId: session.user.id,
      granted,
      organizationId,
      repository,
    })
  } finally {
    await repository.close()
  }
}

export async function readPostgresDashboard(
  request: NextRequest,
  filters: Record<string, string | undefined>,
  requestedProductionFloor?: string | null,
  scope?: "maintenance"
) {
  return withDashboardReadRepository(
    request,
    async ({ organizationId, repository }) => {
      const payload = await repository.latest(
        organizationId,
        filters,
        normalizeProductionFloorCode(requestedProductionFloor)
      )
      if (payload) return scope === "maintenance" ? maintenanceDashboard(payload) : payload
      await repository.requestRefresh(organizationId)
      return { cacheStatus: "missing", filters }
    },
    scope === "maintenance" ? "maintenance.workspace.read" : "operations.dashboard.read",
    requestedProductionFloor
  )
}

type DashboardPayload = Record<string, unknown>

// Version pair → row changes, shared by every open tab moving between the same
// two published versions. Small: only the latest few pairs are ever requested.
const payloadChangesCache = new Map<string, Promise<PayloadChanges | null>>()

function cachedPayloadChanges(
  key: string,
  payload: DashboardPayload | Promise<DashboardPayload | null>,
  readBase: () => Promise<DashboardPayload | null>
) {
  const cached = payloadChangesCache.get(key)
  if (cached) return cached
  const pending = Promise.all([readBase(), payload])
    .then(([base, next]) => (base && next ? payloadChanges(base, next) : null))
    // Any failure here just means the client gets the full payload.
    .catch(() => {
      payloadChangesCache.delete(key)
      return null
    })
  payloadChangesCache.set(key, pending)
  for (const oldest of payloadChangesCache.keys()) {
    if (payloadChangesCache.size <= 4) break
    payloadChangesCache.delete(oldest)
  }
  return pending
}

// Latest published payload per floor, read from Postgres once per version and
// shared by every tab, including tabs asking while that read is in flight.
const latestPayloads = new Map<
  string,
  { version: number; payload: Promise<DashboardPayload | null> }
>()

function latestPayload(
  floorKey: string,
  version: number,
  read: () => Promise<DashboardPayload | null>
) {
  const held = latestPayloads.get(floorKey)
  if (held?.version === version) return held.payload
  const payload = read()
  if (held && held.version > version) return payload
  latestPayloads.set(floorKey, { version, payload })
  const forget = () => {
    if (latestPayloads.get(floorKey)?.payload === payload) latestPayloads.delete(floorKey)
  }
  payload.then((value) => { if (!value) forget() }, forget)
  // Open tabs ask for this step next; diff before the previous payload is let go.
  if (held) {
    void cachedPayloadChanges(`${floorKey}:${held.version}:${version}`, payload, () => held.payload)
  }
  return payload
}

export async function readPostgresDashboardState(
  request: NextRequest,
  filters: Record<string, string | undefined>,
  requestedProductionFloor?: string | null,
  knownVersion?: number,
  scope?: "maintenance" | DashboardPageScope,
  knownLiveVersion?: string,
  // Sent only by clients that understand row patches ("key:token,...").
  knownLiveTokensParam?: string
) {
  const knownLiveTokens = parseLiveTokens(knownLiveTokensParam ?? null)
  const pageScope = scope === "maintenance" ? undefined : scope
  const liveKeys = pageScope
    ? [...new Set([...dashboardLiveOverlayControlKeys, ...dashboardPageFilteredLists])]
    : dashboardLiveOverlayControlKeys
  const patchable = scope !== "maintenance" && knownLiveTokens !== undefined
  const liveChanges = (value: unknown, keys?: readonly string[]) => {
    if (!patchable || !value || typeof value !== "object" || Array.isArray(value)) return null
    const control = value as Record<string, unknown>
    return {
      control,
      ...liveControlChanges(control, keys ?? Object.keys(control), knownLiveTokens),
    }
  }
  return withDashboardReadRepository(
    request,
    async ({ organizationId, repository }) => {
      const productionFloorCode = normalizeProductionFloorCode(
        requestedProductionFloor
      )
      const floorKey = `${organizationId}:${productionFloorCode}`
      const state = await repository.state(
        organizationId,
        filters,
        productionFloorCode,
        knownVersion,
        knownLiveVersion,
        (version) => latestPayload(floorKey, version, () =>
          repository.payloadAtVersion(organizationId, productionFloorCode, version)),
        pageScope && dashboardPageLists[pageScope]
      )
      const envelope = {
        productionFloorCode,
        status: state.status,
        version: state.version,
        liveVersion: state.liveVersion,
      }
      if (state.notModified) {
        return {
          ...envelope,
          coverage: null,
          dashboard: null,
          notModified: true,
        }
      }
      if (state.dashboard) {
        const dashboard = pageScope
          ? dashboardPagePayload(state.dashboard, pageScope)
          : state.dashboard
        const live = liveChanges(
          (dashboard as Record<string, unknown>).productionControl,
          liveKeys
        )
        const changes =
          live &&
          knownVersion !== undefined &&
          state.payload &&
          state.version !== null &&
          state.version > knownVersion
            ? await cachedPayloadChanges(
                `${floorKey}:${knownVersion}:${state.version}`,
                state.payload,
                () => repository.payloadAtVersion(organizationId, productionFloorCode, knownVersion)
              )
            : null
        if (live && changes && state.payload && knownVersion !== undefined) {
          return {
            ...envelope,
            coverage: state.coverage,
            dashboard: null,
            delta: dashboardStateDelta({
              baseVersion: knownVersion,
              changes,
              dashboard,
              liveChanges: live.changes,
              liveControlKeys: liveKeys,
              payload: state.payload,
            }),
            liveTokens: live.tokens,
            notModified: false,
          }
        }
        return {
          ...envelope,
          coverage: state.coverage,
          dashboard:
            scope === "maintenance"
              ? maintenanceDashboard(state.dashboard)
              : dashboard,
          ...(live ? { liveTokens: live.tokens } : {}),
          notModified: false,
        }
      }
      if (state.patch) {
        if (scope === "maintenance") {
          return { ...envelope, coverage: null, dashboard: null, notModified: true }
        }
        const patch = pageScope
          ? { productionControl: dashboardPageControl(state.patch.productionControl as Record<string, unknown>, pageScope) }
          : state.patch
        const live = liveChanges(patch.productionControl)
        return {
          ...envelope,
          coverage: null,
          dashboard: null,
          ...(live
            ? { liveTokens: live.tokens, patch: liveControlPatch(live.control, live.changes) }
            : { patch }),
          notModified: false,
        }
      }
      await repository.requestRefresh(organizationId)
      return {
        ...envelope,
        coverage: null,
        dashboard: {
          cacheStatus: "missing",
          filters,
          productionFloorCode,
        },
        notModified: false,
        status: { ...state.status, isRefreshing: true },
      }
    },
    scope === "maintenance" ? "maintenance.workspace.read" : "operations.dashboard.read",
    requestedProductionFloor
  )
}

export async function readPostgresDashboardStatus(request: NextRequest) {
  return withDashboardReadRepository(
    request,
    ({ organizationId, repository }) => repository.status(organizationId)
  )
}

export async function requestPostgresDashboardRefresh(request: NextRequest, capability = "operations.dashboard.read", options: { force?: boolean } = {}) {
  return withDashboardReadRepository(
    request,
    ({ organizationId, repository }) =>
      repository.requestRefresh(organizationId, options),
    capability
  )
}

export async function readPostgresCorrectionCandidates(
  request: NextRequest,
  limit: number
) {
  return withDashboardReadRepository(
    request,
    ({ organizationId, repository }) =>
      repository.correctionCandidates(organizationId, limit)
  )
}

export async function requestPostgresDashboardCorrection(
  request: NextRequest,
  input: {
    correctionKind: string
    reason: string
    recordId: string
  }
) {
  try {
    return await withDashboardReadRepository(
      request,
      ({ actorUserId, organizationId, repository }) =>
        repository.reverseEntry({
          ...input,
          actorUserId,
          organizationId,
        }),
      "operations.corrections.write"
    )
  } catch (error) {
    const correctableMessages = new Set([
      "Active correction target was not found.",
      "Correction actor is required.",
      "Correction kind is required.",
      "Correction reason is required.",
      "Correction record id is required.",
    ])
    if (error instanceof Error && correctableMessages.has(error.message)) {
      throw new DashboardReadError(400, error.message)
    }
    throw error
  }
}
