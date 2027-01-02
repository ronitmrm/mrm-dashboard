import { randomUUID } from "node:crypto"
import type { PoolClient } from "pg"
import {
  dashboardPlannerActionSourceGroups,
  readDashboardSourceRevision,
  readDirectDashboardFacts,
  readToolingAssetCodes,
} from "./dashboard-direct-facts"
import {
  activeCorrectionTargetKeys,
  dataEntryCorrectionTargetsWithWorkflowCascade,
  type CorrectionTargetRow,
  type DataEntryCorrectionRow,
} from "./dashboard-corrections"
import { normalizeSourceCoverage } from "./dashboard-coverage"
import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { readJobCardMaterialBalances } from "./production-material"
import { releaseReversedParallelMachineClaim } from "./production-shop-floor"
import {
  readCorrectionCandidateSource,
  type CorrectionCandidateSource,
} from "./dashboard-read-model"
import {
  repositoryPool,
  withTransaction as transaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import {
  defaultProductionFloorCode,
  type ProductionFloorCode,
} from "./production-floors"

type JsonRecord = Record<string, unknown>

function text(value: unknown) {
  return String(value ?? "").trim()
}

function payloadRecord(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {}
}

type LiveSetupStage = {
  machine: string
  stage: string
  active: boolean
  payload: JsonRecord
  completedAt: string | null
}

function setupKey(row: JsonRecord, machine: string) {
  return [
    row.jcNo ?? row.jobCardNumber,
    row.partCode,
    row.optionNumber,
    row.setupNo,
    machine,
  ].map((value) => text(value).toLowerCase()).join("|")
}

const liveControlKeys = [
  "setupChecklistSessionRows",
  "firstPieceInspectionReportRows",
  "hourlyQualityCheckRows",
  "plannerActionLog",
] as const

const liveEntryTypeByControlKey = {
  setupChecklistSessionRows: "setup_checklist_session",
  firstPieceInspectionReportRows: "first_piece_inspection_report",
  hourlyQualityCheckRows: "hourly_quality_check",
} as const

// productionControl keys rewritten from live facts on every read, so a client's
// copy of them never equals the published payload.
export const dashboardLiveOverlayControlKeys: readonly string[] = [
  ...liveControlKeys,
  "machinePlanDetailRows",
  "workOrders",
  "rmInwardRows",
]

function withLiveSetupStages(
  dashboard: JsonRecord,
  states: LiveSetupStage[] | null
) {
  if (!states?.length) return dashboard
  const control = payloadRecord(dashboard.productionControl)
  if (!Array.isArray(control.machinePlanDetailRows)) return dashboard
  const byKey = new Map(states.map((state) => [
    setupKey(state.payload, state.machine), state,
  ]))
  const rows = control.machinePlanDetailRows.map((value) => {
    const row = payloadRecord(value)
    const state = byKey.get(setupKey(row, text(row.machine)))
    if (!state) return value
    const returnedToPlanning = state.stage === "planned" && !state.active
    const updatedAt = returnedToPlanning
      ? state.payload.releasedAt ?? state.payload.reopenedAt ?? state.completedAt ?? state.payload.completedAt
      : state.completedAt ?? state.payload.completedAt
    const runningStatus = returnedToPlanning
      ? "Planned"
      : state.stage === "item_complete"
        ? "Complete"
        : state.stage === "operator_started"
          ? "Running"
          : ["setting", "quality_approval", "trial_pieces", "trial_approval"].includes(state.stage)
            ? "Setup complete"
            : row.runningStatus
    return {
      ...row,
      shopFloorStage: state.stage,
      setupChecklistSessionKey: text(state.payload.setupChecklistSessionKey),
      setupChecklistCode: text(state.payload.setupChecklistCode),
      shopFloorStageLabel: returnedToPlanning ? "Planned" : text(state.payload.stageLabel) || state.stage,
      shopFloorDoneBy: text(state.payload.doneBy),
      shopFloorWorker: text(state.payload.worker),
      shopFloorRemark: text(state.payload.remark),
      shopFloorUpdatedAt: text(updatedAt),
      runningStatus,
      ...(returnedToPlanning
        ? { shopFloorTaskReady: false, shopFloorTaskBlocker: "Setup returned to planning. Wait for the updated machine plan." }
        : state.active && state.stage !== "item_complete"
          ? { shopFloorTaskReady: true, shopFloorTaskBlocker: "" }
          : {}),
    }
  })
  return {
    ...dashboard,
    productionControl: { ...control, machinePlanDetailRows: rows },
  }
}

// Quality saves this per setup without a plan refresh, so it is added on every read.
// Setups nobody has recorded yet keep no value.
async function withMeasuringPrograms(
  client: Pick<PoolClient, "query">,
  organizationId: string,
  floor: ProductionFloorCode,
  dashboard: JsonRecord
) {
  const control = payloadRecord(dashboard.productionControl)
  if (!Array.isArray(control.machinePlanDetailRows)) return dashboard
  const recorded = await client.query<{ part: string; option: string; setup: string; available: boolean }>(
    `SELECT item.uid AS part, route.route_code AS option, setup.setup_number::text AS setup,
       program.available = 'true' AS available
     FROM manufacturing.operation_setups setup
     JOIN manufacturing.route_options route ON route.id = setup.route_option_id
     JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
     JOIN catalog.items item ON item.id = route.item_id
     CROSS JOIN LATERAL (SELECT COALESCE(setup.source_payload->'payload'->>'measuringProgramAvailable',
       setup.source_payload->>'measuringProgramAvailable') AS available) program
     WHERE setup.organization_id = $1 AND floor.code = $2 AND setup.active
       AND program.available IS NOT NULL`,
    [organizationId, floor]
  )
  const key = (...values: unknown[]) => values.map((value) => text(value).toLowerCase()).join("|")
  const bySetup = new Map(recorded.rows.map((row) => [key(row.part, row.option, row.setup), row.available]))
  return { ...dashboard, productionControl: { ...control,
    machinePlanDetailRows: control.machinePlanDetailRows.map((value) => {
      const row = payloadRecord(value)
      const available = bySetup.get(key(row.partCode, row.optionNumber, row.routeSetupNo ?? row.setupNo))
      return available === undefined ? value : { ...row, measuringProgramAvailable: available }
    }) } }
}

function withLiveRawMaterialLocations(dashboard: JsonRecord, liveControl: JsonRecord) {
  const receipts = liveControl.rmInwardRows
  if (!Array.isArray(receipts)) return dashboard
  const locations = new Map<string, Set<string>>()
  for (const value of receipts) {
    const receipt = payloadRecord(value)
    const key = text(receipt.jcNo).toLowerCase()
    const location = text(receipt.rmLocation)
    if (!key || !location) continue
    const values = locations.get(key) ?? new Set<string>()
    values.add(location)
    locations.set(key, values)
  }
  const control = payloadRecord(dashboard.productionControl)
  const refreshed = Object.fromEntries(["machinePlanDetailRows", "workOrders"].flatMap(key => {
    const rows = control[key]
    return Array.isArray(rows) ? [[key, rows.map(value => {
      const row = payloadRecord(value)
      return { ...row, rmLocation: [...(locations.get(text(row.jcNo).toLowerCase()) ?? [])].join(" · ") }
    })]] : []
  }))
  return { ...dashboard, productionControl: { ...control, ...refreshed, rmInwardRows: receipts } }
}

function correctionKeyFor(table: string, row: JsonRecord, payload: JsonRecord) {
  const values =
    table === "dataEntries"
      ? [
          payload.jcNo,
          payload.partCode || payload.partNo,
          payload.optionNumber,
          payload.setupNo,
          payload.machine || payload.machineNo,
        ]
      : [row.jcNo, row.target, row.machineNo, row.toMachine, row.newOption]
  return values.map(text).filter(Boolean).join(" | ")
}

function correctionCandidate(table: string, row: JsonRecord) {
  const payload = payloadRecord(row.payload)
  const entryType = typeof row.entryType === "string" ? row.entryType : table
  const targetKey =
    typeof row.key === "string" && row.key
      ? row.key
      : correctionKeyFor(table, row, payload)
  const targetLabel =
    table === "dataEntries"
      ? entryType === "shop_floor_status"
        ? `${text(payload.stageLabel) || text(payload.stage) || "Workflow task"} - ${text(payload.machine)} - ${text(payload.partCode)} - setup ${text(payload.setupNo)}`
        : `${entryType || "Data entry"} - ${targetKey || text(row.key)}`
      : `${table} - ${targetKey || text(row._id)}`
  return {
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
    details: table === "dataEntries" ? payload : row,
    entryType,
    productionFloorCode: text(
      row.productionFloorCode || payload.productionFloorCode
    ),
    targetId: String(row._id),
    targetKey,
    targetLabel,
    targetTable: table,
  }
}

function activeCorrectionCandidates(source: CorrectionCandidateSource) {
  const corrections = source.corrections as CorrectionTargetRow[]
  const directTargets = activeCorrectionTargetKeys(corrections)
  const dataEntryTargets = dataEntryCorrectionTargetsWithWorkflowCascade(
    source.allDataEntries as DataEntryCorrectionRow[],
    directTargets,
    corrections
  )
  const groups: Array<[string, JsonRecord[]]> = [
    ["routeSelections", source.routeSelections],
    ["plannerPriorities", source.plannerPriorities],
    ["machineConstraints", source.machineConstraints],
    ["planOverrides", source.planOverrides],
    ["routeChanges", source.routeChanges],
    ["dispatchApprovals", source.dispatchApprovals],
    ["setupCompletions", source.setupCompletions],
    ["dataEntries", source.allDataEntries],
  ]
  return groups
    .flatMap(([table, rows]) =>
      rows
        .filter((row) => {
          const targets =
            table === "dataEntries" ? dataEntryTargets : directTargets
          return !targets.has(`${table}:${String(row._id)}`)
        })
        .map((row) => correctionCandidate(table, row))
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
}

export function createDashboardReadModelRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        `SELECT id FROM core.organizations WHERE lower(code) = lower($1)`,
        [code]
      )
      if (!result.rows[0])
        throw new Error(`Organization ${code} was not found.`)
      return result.rows[0].id
    },

    async rawMaterialInwardTemplateRows(
      organizationId: string,
      productionFloorCode: ProductionFloorCode
    ) {
      const result = await pool.query<{
        jcNo: string
        partCode: string
        rmPoNo: string | null
      }>(
        `
          WITH receipt_totals AS (
            SELECT lower(receipt.job_card_number) AS job_card_key,
              sum(receipt.quantity_kg) AS received_kg
            FROM manufacturing.raw_material_receipts receipt
            WHERE receipt.organization_id = $1
              AND receipt.reversed_at IS NULL
            GROUP BY lower(receipt.job_card_number)
          ), rejection_totals AS (
            SELECT rejection.work_order_id,
              sum(rejection.rejected_kg) AS rejected_kg
            FROM manufacturing.raw_material_rejection_events rejection
            WHERE rejection.organization_id = $1
            GROUP BY rejection.work_order_id
          )
          SELECT work_order.job_card_number AS "jcNo",
            item.uid AS "partCode",
            COALESCE(
              NULLIF(btrim(work_order.source_payload->>'rmPoNo'), ''),
              NULLIF(btrim(work_order.source_payload->>'RM PO NO.'), ''),
              NULLIF(btrim(work_order.source_payload->>'RM PO NO'), '')
            ) AS "rmPoNo"
          FROM manufacturing.work_orders work_order
          JOIN catalog.items item ON item.id = work_order.item_id
          LEFT JOIN receipt_totals receipt
            ON receipt.job_card_key = lower(work_order.job_card_number)
          LEFT JOIN rejection_totals rejection
            ON rejection.work_order_id = work_order.id
          CROSS JOIN LATERAL (
            SELECT COALESCE(NULLIF(btrim(
              work_order.source_payload->>'requiredRmKg'
            ), ''), '0') AS required_kg_text
          ) source
          CROSS JOIN LATERAL (
            SELECT CASE
              WHEN source.required_kg_text ~ '^[+]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
                THEN source.required_kg_text::numeric
              ELSE 0
            END AS required_kg
          ) requested
          WHERE work_order.organization_id = $1
            AND lower(btrim(work_order.status)) <> 'cancelled'
            AND derived.dashboard_production_floor_code(
              work_order.source_payload
            ) = $2
            AND (
              COALESCE(receipt.received_kg, 0) = 0
              OR (
                COALESCE(rejection.rejected_kg, 0) > 0
                AND (
                  requested.required_kg <= 0
                  OR COALESCE(receipt.received_kg, 0)
                    - rejection.rejected_kg < requested.required_kg
                )
              )
            )
          ORDER BY work_order.created_at, work_order.job_card_number
        `,
        [organizationId, productionFloorCode]
      )
      return result.rows
    },

    async latest(
      organizationId: string,
      filters: JsonRecord = {},
      productionFloorCode: ProductionFloorCode = defaultProductionFloorCode
    ) {
      const result = await pool.query<{
        created_at: Date
        published_at: Date | null
        payload: JsonRecord
        source_watermark: JsonRecord
        version: string
      }>(
        `
          SELECT version::text AS version, payload,
            jsonb_build_object('changedAt', source_watermark->'changedAt',
              'sourceCoverage', COALESCE(payload->'sourceCoverage', '{}'::jsonb)) AS source_watermark,
            created_at, published_at
          FROM derived.dashboard_floor_read_models
          WHERE organization_id = $1 AND production_floor_code = $2
            AND publication_version = (
              SELECT version FROM derived.dashboard_read_model_heads
              WHERE organization_id = $1 ORDER BY version DESC LIMIT 1
            )
          ORDER BY publication_version DESC LIMIT 1
        `,
        [organizationId, productionFloorCode]
      )
      const row = result.rows[0]
      if (!row) return null
      const sourceCoverage = normalizeSourceCoverage(row.payload.sourceCoverage)
      const live = await readDirectDashboardFacts(pool, organizationId, productionFloorCode, ["rm_inward"])
      return {
        ...withLiveRawMaterialLocations(row.payload, payloadRecord(live.productionControl)),
        filters,
        productionFloorCode,
        readModelVersion: Number(row.version),
        snapshotCacheUpdatedAt: row.created_at.toISOString(),
        publishedAt: row.published_at?.toISOString() ?? null,
        sourceCoverage,
        sourceWatermark: {
          ...row.source_watermark,
          sourceCoverage,
        },
      }
    },

    async state(
      organizationId: string,
      filters: JsonRecord = {},
      productionFloorCode: ProductionFloorCode = defaultProductionFloorCode,
      knownVersion?: number,
      knownLiveVersion?: string,
      // Supplies the published payload so callers can keep a version in memory
      // instead of reading tens of MB from Postgres on every call.
      loadPayload?: (version: number) => Promise<JsonRecord | null>,
      // The only productionControl lists the caller will use. Live lists left
      // out are not read, so their copies in the result may be out of date.
      wantedLists?: readonly string[]
    ) {
      const wantedLiveKeys = liveControlKeys.filter(
        (key) => !wantedLists || wantedLists.includes(key)
      )
      const plannerHistory = wantedLiveKeys.includes("plannerActionLog")
      const liveEntryTypes = wantedLiveKeys.flatMap((key) =>
        key === "plannerActionLog" ? [] : [liveEntryTypeByControlKey[key]]
      )
      const sourceGroups = plannerHistory ? dashboardPlannerActionSourceGroups : []
      const result = await pool.query<{
        attempts: number | null
        completed_at: Date | null
        job_status: string | null
        last_error: string | null
        live_setup_stages: LiveSetupStage[] | null
        live_version: string | null
        model_created_at: Date | null
        model_published_at: Date | null
        model_payload: JsonRecord | null
        model_source_watermark: JsonRecord | null
        model_version: string | null
        requested_at: Date | null
        started_at: Date | null
      }>(
        `
          SELECT model.version::text AS model_version,
            CASE
              WHEN $3::bigint IS NOT NULL AND model.version = $3::bigint
                AND live.version = $4::text
                THEN NULL
              WHEN $6::boolean THEN NULL
              WHEN model.version = $3::bigint THEN jsonb_build_object(
                'productionControl', jsonb_build_object('machinePlanDetailRows',
                  model.payload #> '{productionControl,machinePlanDetailRows}'))
              ELSE model.payload
            END AS model_payload,
            CASE
              WHEN $3::bigint IS NOT NULL AND model.version = $3::bigint
                AND live.version = $4::text
                THEN NULL
              ELSE jsonb_build_object('changedAt', model.source_watermark -> 'changedAt')
            END AS model_source_watermark,
            model.created_at AS model_created_at, model.published_at AS model_published_at,
            live_stages.stages AS live_setup_stages,
            live.version AS live_version,
            job.status AS job_status, job.attempts,
            job.created_at AS requested_at, job.started_at,
            job.completed_at, job.last_error
          FROM (SELECT $1::uuid AS organization_id) requested
          LEFT JOIN LATERAL (
            SELECT version, payload, source_watermark, created_at, published_at
            FROM derived.dashboard_floor_read_models
            WHERE organization_id = requested.organization_id AND production_floor_code = $2
              AND publication_version = (
                SELECT version FROM derived.dashboard_read_model_heads
                WHERE organization_id = $1 ORDER BY version DESC LIMIT 1
              )
            ORDER BY publication_version DESC
            LIMIT 1
          ) model ON true
          LEFT JOIN LATERAL (
            SELECT COALESCE(string_agg(
              revision.production_floor_code || ':' || revision.source_key || ':' || revision.revision,
              ',' ORDER BY revision.production_floor_code, revision.source_key), '0') AS version
            FROM derived.dashboard_source_revisions revision
            WHERE revision.organization_id = requested.organization_id
              AND revision.source_key = ANY($5::text[])
              AND (revision.production_floor_code IN ($2, '*') OR revision.source_key = 'corrections')
          ) live ON true
          LEFT JOIN LATERAL (
            SELECT jsonb_agg(jsonb_build_object(
              'machine', machine.machine_number, 'stage', state.stage,
              'active', state.active, 'payload', state.source_payload,
              'completedAt', state.completed_at
            )) AS stages
            FROM manufacturing.shop_floor_setup_state state
            JOIN catalog.machines machine ON machine.id = state.machine_id
            JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
            WHERE state.organization_id = requested.organization_id AND floor.code = $2
              AND state.updated_at > model.created_at AND state.source_payload IS NOT NULL
              AND NOT ($3::bigint IS NOT NULL AND model.version = $3::bigint
                AND live.version = $4::text)
          ) live_stages ON true
          LEFT JOIN LATERAL (
            SELECT status, attempts, created_at, started_at,
              completed_at, last_error
            FROM derived.refresh_jobs
            WHERE organization_id = requested.organization_id
              AND (queue_key = 'dashboard' OR queue_key LIKE 'dashboard:%')
            ORDER BY (status IN ('pending', 'running')) DESC,
              updated_at DESC, created_at DESC
            LIMIT 1
          ) job ON true
        `,
        [organizationId, productionFloorCode, knownVersion ?? null,
          knownLiveVersion ?? null,
          ["setup_state", "corrections", "shop_floor_status", "rm_inward", "route", ...liveEntryTypes,
            ...sourceGroups],
          loadPayload !== undefined]
      )
      const row = result.rows[0]!
      const version = row.model_version ? Number(row.model_version) : null
      const sameVersion = knownVersion !== undefined && row.model_version === String(knownVersion)
      const notModified = sameVersion && knownLiveVersion !== undefined
        && row.live_version === knownLiveVersion
      let modelPayload = row.model_payload
      if (loadPayload && version !== null && !notModified) {
        const loaded = await loadPayload(version)
        if (!loaded) throw new Error(`Dashboard version ${version} was removed while it was being read.`)
        modelPayload = sameVersion
          ? { productionControl: { machinePlanDetailRows:
              payloadRecord(loaded.productionControl).machinePlanDetailRows ?? null } }
          : loaded
      }
      const coverage = modelPayload
        ? normalizeSourceCoverage(modelPayload.sourceCoverage)
        : null
      const liveFacts = modelPayload
        ? await readDirectDashboardFacts(
            pool, organizationId, productionFloorCode,
            [...liveEntryTypes, ...(plannerHistory ? ["shop_floor_status"] : []), "rm_inward"],
            sourceGroups
          )
        : null
      const liveControl = liveFacts ? Object.fromEntries(
        wantedLiveKeys.map(key => [key, payloadRecord(liveFacts.productionControl)[key]])
      ) : {}
      const liveDashboard = modelPayload
        ? await withMeasuringPrograms(pool, organizationId, productionFloorCode,
          withLiveRawMaterialLocations(withLiveSetupStages({ ...modelPayload, productionControl: {
            ...payloadRecord(modelPayload.productionControl), ...liveControl,
          } }, row.live_setup_stages), payloadRecord(liveFacts?.productionControl)))
        : null
      const patch = sameVersion && liveDashboard
        ? { productionControl: liveDashboard.productionControl } : null
      return {
        coverage,
        patch,
        // Published payload before live overlays; lets callers diff against an older version.
        payload: patch ? null : modelPayload,
        dashboard:
          !patch && row.model_version && liveDashboard && row.model_created_at
            ? {
                ...liveDashboard,
                filters,
                productionFloorCode,
                readModelVersion: version,
                snapshotCacheUpdatedAt: row.model_created_at.toISOString(),
                publishedAt: row.model_published_at?.toISOString() ?? null,
                sourceCoverage: coverage,
                sourceWatermark: {
                  ...(row.model_source_watermark ?? {}),
                  sourceCoverage: coverage,
                },
              }
            : null,
        notModified,
        liveVersion: row.live_version,
        productionFloorCode,
        status: row.job_status
          ? {
              attempts: row.attempts ?? 0,
              completedAtMs: row.completed_at?.getTime(),
              isRefreshing:
                row.job_status === "pending" || row.job_status === "running",
              lastError: row.last_error ?? undefined,
              requestedAtMs: row.requested_at?.getTime(),
              startedAtMs: row.started_at?.getTime(),
              status: row.job_status,
            }
          : {
              attempts: 0,
              completedAtMs: undefined,
              isRefreshing: false,
              lastError: undefined,
              requestedAtMs: undefined,
              startedAtMs: undefined,
              status: "idle",
            },
        version,
      }
    },

    // A retained published floor payload; null once that version is no longer kept.
    async payloadAtVersion(
      organizationId: string,
      productionFloorCode: ProductionFloorCode,
      version: number
    ) {
      const result = await pool.query<{ payload: JsonRecord }>(
        `
          SELECT payload FROM derived.dashboard_floor_read_models
          WHERE organization_id = $1 AND production_floor_code = $2 AND version = $3
          ORDER BY publication_version DESC LIMIT 1
        `,
        [organizationId, productionFloorCode, version]
      )
      return result.rows[0]?.payload ?? null
    },

    async requestRefresh(organizationId: string, options: { force?: boolean } = {}) {
      return transaction(pool, async (client) => {
        const result = await queueDashboardRefresh(client, organizationId)
        if (options.force) await client.query(
          "UPDATE derived.refresh_jobs SET force_full = true WHERE id = $1", [result.jobId])
        return result
      })
    },

    async scopedFactsState(input: {
      organizationId: string
      productionFloorCode: ProductionFloorCode
      entryTypes: readonly string[]
      identity: readonly string[]
      knownSourceRevision?: string | null
      knownVersion?: number
      toolingAssetCodes?: boolean
    }) {
      return transaction(pool, async client => {
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        const sourceRevision = await readDashboardSourceRevision(client, input.organizationId,
          input.productionFloorCode, [...input.entryTypes,
            ...(input.toolingAssetCodes ? ["tooling_asset_codes"] : []),
            ...(input.entryTypes.includes("rm_inward") ? ["rawMaterialRejections"] : []),
            ...(input.entryTypes.includes("software_raw") ? ["productionEntries", "sessions"] : [])], input.identity)
        const metadata = await client.query<{ version: string | null; status: string | null }>(
          `SELECT model.version::text, job.status FROM (SELECT $1::uuid AS organization_id) requested
           LEFT JOIN LATERAL (SELECT version FROM derived.dashboard_floor_read_models
             WHERE organization_id = requested.organization_id AND production_floor_code = $2
               AND publication_version = (
                 SELECT version FROM derived.dashboard_read_model_heads
                 WHERE organization_id = $1 ORDER BY version DESC LIMIT 1
               )
             ORDER BY publication_version DESC LIMIT 1) model ON true
           LEFT JOIN LATERAL (SELECT status FROM derived.refresh_jobs
             WHERE organization_id = requested.organization_id
               AND (queue_key = 'dashboard' OR queue_key LIKE 'dashboard:%')
             ORDER BY (status IN ('pending','running')) DESC, updated_at DESC LIMIT 1) job ON true`,
          [input.organizationId, input.productionFloorCode])
        const row = metadata.rows[0]!
        const version = Number(row.version ?? 0)
        const envelope = { productionFloorCode: input.productionFloorCode, version, sourceRevision,
          coverage: null, status: { isRefreshing: row.status === "pending" || row.status === "running", status: row.status ?? "idle" } }
        if (input.knownSourceRevision === sourceRevision && input.knownVersion === version)
          return { ...envelope, notModified: true, dashboard: null }
        const facts = await readDirectDashboardFacts(client, input.organizationId, input.productionFloorCode, input.entryTypes)
        const productionControl: JsonRecord = facts.productionControl
        if (input.entryTypes.includes("work_order")) {
          const published = await client.query<{ rows: JsonRecord[] | null }>(
            `SELECT payload #> '{productionControl,workOrderRegisterRows}' AS rows
             FROM derived.dashboard_floor_read_models WHERE organization_id = $1 AND production_floor_code = $2
               AND publication_version = (
                 SELECT version FROM derived.dashboard_read_model_heads
                 WHERE organization_id = $1 ORDER BY version DESC LIMIT 1
               )
             ORDER BY publication_version DESC LIMIT 1`, [input.organizationId, input.productionFloorCode])
          const key = (row: JsonRecord) => text(row.jcNo).toLowerCase()
          const prior = new Map((published.rows[0]?.rows ?? []).map(row => [key(row), row]))
          // RM Inward hides Job Cards whose RM is already full, so it needs the live balance.
          const balances = new Map(input.entryTypes.includes("rm_inward")
            ? (await readJobCardMaterialBalances(client, input.organizationId, input.productionFloorCode))
              .map(row => [row.jobCardNumber.toLowerCase(), { rmUsableKg: row.usableKg, rmFull: row.receiptSufficient }])
            : [])
          productionControl.workOrders = facts.productionControl.workOrders.map(row =>
            ({ ...prior.get(key(row)), ...row, ...balances.get(key(row)) }))
        }
        if (input.toolingAssetCodes) productionControl.toolingAssetCodes = await readToolingAssetCodes(client, input.organizationId)
        return { ...envelope, notModified: false, dashboard: {
          ...facts, productionControl, productionFloorCode: input.productionFloorCode,
          readModelVersion: version, cacheStatus: "ready",
        } }
      })
    },

    async status(organizationId: string) {
      const result = await pool.query<{
        attempts: number
        completed_at: Date | null
        last_error: string | null
        requested_at: Date
        started_at: Date | null
        status: string
      }>(
        `
          SELECT status, attempts, created_at AS requested_at, started_at,
            completed_at, last_error
          FROM derived.refresh_jobs
          WHERE organization_id = $1
            AND (queue_key = 'dashboard' OR queue_key LIKE 'dashboard:%')
          ORDER BY (status IN ('pending', 'running')) DESC,
            updated_at DESC, created_at DESC
          LIMIT 1
        `,
        [organizationId]
      )
      const row = result.rows[0]
      if (!row) {
        return {
          attempts: 0,
          completedAtMs: undefined,
          isRefreshing: false,
          lastError: undefined,
          requestedAtMs: undefined,
          startedAtMs: undefined,
          status: "idle",
        }
      }
      return {
        attempts: row.attempts,
        completedAtMs: row.completed_at?.getTime(),
        isRefreshing: row.status === "pending" || row.status === "running",
        lastError: row.last_error ?? undefined,
        requestedAtMs: row.requested_at.getTime(),
        startedAtMs: row.started_at?.getTime(),
        status: row.status,
      }
    },

    async reverseEntry(input: {
      actorUserId: string
      correctionKind: string
      organizationId: string
      reason: string
      recordId: string
    }) {
      const correctionKind = text(input.correctionKind)
      const recordId = text(input.recordId)
      const reason = text(input.reason)
      const actorUserId = text(input.actorUserId)
      if (!correctionKind) throw new Error("Correction kind is required.")
      if (!recordId) throw new Error("Correction record id is required.")
      if (!reason) throw new Error("Correction reason is required.")
      if (!actorUserId) throw new Error("Correction actor is required.")

      return transaction(pool, async (client) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`${input.organizationId}:${correctionKind}:${recordId}`]
        )
        const source = await readCorrectionCandidateSource(
          client,
          input.organizationId
        )
        const candidate = activeCorrectionCandidates(source).find(
          (row) =>
            row.targetTable === correctionKind && row.targetId === recordId
        )
        if (!candidate) {
          throw new Error("Active correction target was not found.")
        }

        const createdAt = new Date().toISOString()
        const sourceId = `correction-${randomUUID()}`
        await client.query(
          `INSERT INTO audit.legacy_convex_corrections (
             organization_id, source_id, target_source_table, target_source_id,
             correction_type, reason, legacy_actor, original_timestamp,
             resolved, source_payload
           ) VALUES ($1, $2, $3, $4, 'reverse', $5, $6, $7, true, $8)`,
          [
            input.organizationId,
            sourceId,
            candidate.targetTable,
            candidate.targetId,
            reason,
            actorUserId,
            createdAt,
            {
              action: "reverse",
              actorUserId,
              createdAt,
              reason,
              target: {
                id: candidate.targetId,
                kind: candidate.targetTable,
              },
              targetId: candidate.targetId,
              targetTable: candidate.targetTable,
            },
          ]
        )
        if (candidate.targetTable === "planOverrides") {
          await releaseReversedParallelMachineClaim(client, {
            actorUserId,
            organizationId: input.organizationId,
            overrideSourceId: candidate.targetId,
            reason,
          })
          // Shop-floor and planner checks read reversed_at, not dashboard corrections.
          await client.query(
            `UPDATE manufacturing.plan_override_events SET reversed_at = now()
             WHERE organization_id = $1 AND reversed_at IS NULL
               AND (source_id = $2 OR source_payload->>'_id' = $2)`,
            [input.organizationId, candidate.targetId]
          )
        }
        await queueDashboardRefresh(client, input.organizationId)
        return { reversed: true }
      })
    },

    async correctionCandidates(organizationId: string, limit = 200) {
      const client = await pool.connect()
      try {
        const source = await readCorrectionCandidateSource(
          client,
          organizationId
        )
        return activeCorrectionCandidates(source).slice(
          0,
          Math.min(Math.max(Math.floor(limit), 1), 200)
        )
      } finally {
        client.release()
      }
    },
  }
}
