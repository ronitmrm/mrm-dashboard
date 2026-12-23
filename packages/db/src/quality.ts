import { assertMasterAvailable } from "./master-duplicate"
import { assertSettingChecklistComplete, resolveSetupChecklistTemplate } from "./setup-checklist-validation"
import { randomUUID } from "node:crypto"
import { queueDashboardRefresh } from "./dashboard-refresh-queue"
// Quality errors are user-facing checks; 409 lets the route show their message.
import { ShopFloorConflictError } from "./production-shop-floor"

import type { PoolClient } from "pg"

import {
  repositoryPool,
  withTransaction as transaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import {
  normalizeProductionFloorCode,
  type ProductionFloorCode,
} from "./production-floors"


type QualityContext = {
  item_id: string
  operation_setup_id: string
  route_option_id: string
  work_order_id: string
}

type SetupChecklistSnapshotItem = {
  itemId: string
  itemKey: string
  checkPoint: string
  inputType: string
  required: boolean
  sequence: number
  section: string
  checklistCode: string
  version: string
}

async function setupChecklistSnapshot(
  client: Pick<PoolClient, "query">,
  templateId: string
) {
  const items = await client.query<SetupChecklistSnapshotItem>(
    `SELECT item.id AS "itemId", item.item_key AS "itemKey",
       item.prompt AS "checkPoint", item.response_type AS "inputType",
       item.required, item.sequence, 'Setting' AS section,
       template.code AS "checklistCode", template.code AS version
     FROM quality.setup_checklist_template_items item
     JOIN quality.setup_checklist_templates template ON template.id = item.template_id
     WHERE item.template_id = $1 AND item.active
     ORDER BY item.sequence, item.item_key`,
    [templateId]
  )
  return items.rows
}

type ParameterRow = {
  data_type: "boolean" | "numeric" | "text"
  id: string
  lower_limit: string | null
  upper_limit: string | null
  parameter_code: string
  name: string
  nominal_value: string | null
  sequence: number
  source_payload: Record<string, unknown> | null
}

type ParameterDefinitionInput = {
  rejectDuplicates?: boolean
  reviseExisting?: boolean
  actorUserId?: string | null
  dataType: "boolean" | "numeric" | "text"
  inputType?: string | null
  itemUid: string
  lowerLimit?: number | null
  name: string
  nominalValue?: number | null
  operationSetupCode: string
  organizationId: string
  parameterCode: string
  payload: Record<string, unknown>
  productionFloorCode?: string
  routeCode: string
  sequence?: number
  unit?: string | null
  upperLimit?: number | null
  active?: boolean
}

function parameterDetails(parameter: ParameterRow) {
  const payload = payloadRecord(parameter.source_payload)
  return {
    ...payload,
    code: parameter.parameter_code,
    parameterCode: parameter.parameter_code,
    parameterName: parameter.name,
    specification: payload.specification ?? parameter.nominal_value ?? "",
    inputType: payload.inputType ?? (
      parameter.data_type === "boolean" ? "pass_fail"
        : parameter.data_type === "numeric" ? "number" : "text"
    ),
    sequence: parameter.sequence,
  }
}

async function savedParameters(
  client: PoolClient,
  table: "first_piece_readings" | "hourly_check_readings",
  column: "inspection_id" | "hourly_check_id",
  id: string
) {
  const result = await client.query<{ parameter: ParameterRow }>(
    `SELECT COALESCE(reading.parameter_snapshot, to_jsonb(parameter)) AS parameter
     FROM quality.${table} reading
     JOIN quality.parameter_definitions parameter ON parameter.id = reading.parameter_definition_id
     WHERE reading.${column} = $1`,
    [id]
  )
  return new Map(result.rows.map(({ parameter }) => [
    parameter.parameter_code.toLowerCase(), parameter,
  ]))
}

type ChecklistItemInput = {
  active?: boolean
  inputType: string
  itemKey: string
  prompt: string
  required: boolean
  sequence: number
}

type ResultInput = {
  itemKey: string
  itemPrompt?: string | null
  notes?: string | null
  passed?: boolean | null
  sequence?: number | null
  value: boolean | number | string | null
}

function requiredText(value: unknown, label: string) {
  const result = String(value ?? "").trim()
  if (!result) throw new ShopFloorConflictError(`${label} is required.`)
  return result
}

async function generatedQualityMasterCode(
  client: PoolClient,
  organizationId: string,
  requestedCode: string,
  kind:
    | "rejection-reason"
    | "rejection-remark"
    | "rejection-type"
    | "setup-checklist",
  dedupeValue?: string,
  productionFloorId?: string
) {
  const cleaned = requestedCode.trim()
  if (cleaned && kind !== "setup-checklist") return cleaned
  const definition = {
    "rejection-type": { identityColumn: "name", prefix: "RT", table: "quality.rejection_types" },
    "rejection-reason": { identityColumn: "name", prefix: "DC", table: "quality.rejection_reasons" },
    "rejection-remark": { identityColumn: "remark", prefix: "RR", table: "quality.rejection_remarks" },
    "setup-checklist": { identityColumn: "name", prefix: "SC", table: "quality.setup_checklist_templates" },
  }[kind]
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('quality.master-code'), hashtext($1))",
    [`${organizationId}:${kind}`]
  )
  if (cleaned) {
    const owner = await client.query(
      `SELECT 1 FROM quality.setup_checklist_templates
       WHERE organization_id = $1 AND lower(btrim(code)) = lower($2)
         AND production_floor_id <> $3 LIMIT 1`,
      [organizationId, cleaned, productionFloorId]
    )
    if (owner.rows.length) throw new ShopFloorConflictError("This checklist code belongs to another production unit. Create a new checklist to receive a unique code.")
    return cleaned
  }
  const identity = dedupeValue?.trim()
  if (identity) {
    const existing = await client.query<{ code: string }>(
      `
        SELECT code FROM ${definition.table}
        WHERE organization_id = $1
          AND lower(btrim(${definition.identityColumn})) = lower(btrim($2))
          AND code ~* $3
          ${productionFloorId ? "AND production_floor_id = $4" : ""}
        ORDER BY created_at, code
        LIMIT 1
        FOR UPDATE
      `,
      [organizationId, identity, `^${definition.prefix}[0-9]+$`, ...(productionFloorId ? [productionFloorId] : [])]
    )
    if (existing.rows[0]) return existing.rows[0].code
  }
  const result = await client.query<{ nextNumber: number }>(
    `
      SELECT COALESCE(MAX(
        CASE WHEN code ~* $2 THEN substring(code from '([0-9]+)$')::integer END
      ), 0) + 1 AS "nextNumber"
      FROM ${definition.table}
      WHERE organization_id = $1
    `,
    [organizationId, `^${definition.prefix}[0-9]+$`]
  )
  return `${definition.prefix}${String(result.rows[0]?.nextNumber ?? 1).padStart(3, "0")}`
}


function numericOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function valueColumns(
  value: boolean | number | string | null,
  dataType?: ParameterRow["data_type"]
) {
  if (dataType === "boolean" || typeof value === "boolean") {
    const normalized =
      typeof value === "boolean"
        ? value
        : ["true", "yes", "ok", "pass", "passed", "1"].includes(
            String(value ?? "")
              .trim()
              .toLowerCase()
          )
    return { booleanValue: normalized, numericValue: null, textValue: null }
  }
  const numericValue = numericOrNull(value)
  if (dataType === "numeric" || typeof value === "number") {
    return { booleanValue: null, numericValue, textValue: null }
  }
  return {
    booleanValue: null,
    numericValue: null,
    textValue: value === null ? null : String(value),
  }
}

function readingResult(parameter: ParameterRow, value: unknown) {
  if (parameter.data_type === "boolean") {
    if (value === null || value === undefined || value === "") return "Pending"
    return valueColumns(value as boolean | number | string | null, "boolean")
      .booleanValue
      ? "OK"
      : "Not OK"
  }
  const numericValue = numericOrNull(value)
  if (parameter.data_type !== "numeric" || numericValue === null) {
    return value === null || value === "" ? "Pending" : "OK"
  }
  const lower = numericOrNull(parameter.lower_limit)
  const upper = numericOrNull(parameter.upper_limit)
  if (lower !== null && numericValue < lower) return "Not OK"
  if (upper !== null && numericValue > upper) return "Not OK"
  return "OK"
}

async function routeAndSetupFor(
  client: PoolClient,
  organizationId: string,
  itemUid: string,
  routeCode: string,
  operationSetupCode: string,
  productionFloorCode: ProductionFloorCode
) {
  const result = await client.query<{
    item_id: string
    operation_setup_id: string
    route_option_id: string
  }>(
    `
      SELECT item.id AS item_id, route.id AS route_option_id,
        setup.id AS operation_setup_id
      FROM catalog.items item
      JOIN manufacturing.route_options route ON route.item_id = item.id
      JOIN manufacturing.production_floors floor
        ON floor.id = route.production_floor_id
      JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id
      WHERE item.organization_id = $1 AND lower(item.uid) = lower($2)
        AND (
          lower(route.route_code) = lower($3)
          OR lower(COALESCE(route.legacy_option_number, '')) = lower($3)
        )
        AND floor.code = $4
        AND (
          lower(COALESCE(setup.legacy_setup_code, '')) = lower($5)
          OR setup.setup_number = CASE
            WHEN $5 ~ '^[0-9]+$' THEN $5::integer ELSE -1 END
        )
        AND route.active AND route.work_order_id IS NULL AND setup.active
      ORDER BY route.revision DESC
      LIMIT 1
    `,
    [
      organizationId,
      requiredText(itemUid, "Item"),
      requiredText(routeCode, "Route"),
      productionFloorCode,
      requiredText(operationSetupCode, "Operation setup"),
    ]
  )
  if (!result.rows[0]) {
    throw new ShopFloorConflictError(
      "The quality item, route, or operation setup was not found."
    )
  }
  return result.rows[0]
}

async function qualityContextFor(
  client: PoolClient,
  organizationId: string,
  jobCardNumber: string,
  operationSetupCode: string,
  productionFloorCode: ProductionFloorCode
) {
  const requiredJobCard = requiredText(jobCardNumber, "Job card")
  // Route changes lock the work order first. Read its current route only after
  // that lock is acquired, so a concurrent change cannot attach new evidence
  // to the superseded setup.
  await client.query(
    `SELECT id FROM manufacturing.work_orders
     WHERE organization_id = $1 AND lower(job_card_number) = lower($2)
     FOR UPDATE`,
    [organizationId, requiredJobCard]
  )
  const result = await client.query<QualityContext>(
    `
      SELECT work_order.id AS work_order_id, work_order.item_id,
        COALESCE(route_change.to_route_option_id,
          CASE WHEN imported.route_code IS NOT NULL THEN imported_route.id
            ELSE COALESCE(selection.route_option_id, automatic_route.route_option_id)
          END) AS route_option_id,
        setup.id AS operation_setup_id
      FROM manufacturing.work_orders work_order
      LEFT JOIN LATERAL (
        SELECT to_route_option_id
        FROM manufacturing.route_change_events
        WHERE work_order_id = work_order.id AND reversed_at IS NULL
        ORDER BY occurred_at DESC, id DESC LIMIT 1
      ) route_change ON true
      LEFT JOIN LATERAL (
        SELECT COALESCE(
          NULLIF(btrim(work_order.source_payload->>'OPTION NUMBER'), ''),
          NULLIF(btrim(work_order.source_payload->>'optionNumber'), '')
        ) AS route_code
      ) imported ON true
      LEFT JOIN LATERAL (
        SELECT route.id
        FROM manufacturing.route_options route
        JOIN manufacturing.production_floors floor
          ON floor.id = route.production_floor_id
        WHERE route.organization_id = work_order.organization_id
          AND route.item_id = work_order.item_id AND route.active AND route.work_order_id IS NULL
          AND floor.code = $4
          AND (lower(route.route_code) = lower(imported.route_code)
            OR lower(COALESCE(route.legacy_option_number, '')) = lower(imported.route_code))
        ORDER BY route.revision DESC LIMIT 1
      ) imported_route ON imported.route_code IS NOT NULL
      LEFT JOIN LATERAL (
        SELECT route_option_id
        FROM manufacturing.route_selections
        WHERE work_order_id = work_order.id AND reversed_at IS NULL
        ORDER BY selected_at DESC, id DESC LIMIT 1
      ) selection ON true
      LEFT JOIN LATERAL (
        SELECT CASE WHEN count(*) = 1
          THEN (array_agg(candidate.id))[1]
          ELSE NULL
        END AS route_option_id
        FROM manufacturing.route_options candidate
        JOIN manufacturing.production_floors candidate_floor
          ON candidate_floor.id = candidate.production_floor_id
        WHERE candidate.organization_id = work_order.organization_id
          AND candidate.item_id = work_order.item_id
          AND candidate.active AND candidate.work_order_id IS NULL
          AND candidate_floor.code = $4
      ) automatic_route ON selection.route_option_id IS NULL
        AND COALESCE(work_order.source_payload->>'isRevision', 'false') <> 'true'
        AND imported.route_code IS NULL
        AND route_change.to_route_option_id IS NULL
      JOIN manufacturing.operation_setups setup
        ON setup.route_option_id = COALESCE(route_change.to_route_option_id,
          CASE WHEN imported.route_code IS NOT NULL THEN imported_route.id
            ELSE COALESCE(selection.route_option_id, automatic_route.route_option_id)
          END)
      JOIN manufacturing.route_options route
        ON route.id = setup.route_option_id
      JOIN manufacturing.production_floors floor
        ON floor.id = route.production_floor_id
      WHERE work_order.organization_id = $1
        AND lower(work_order.job_card_number) = lower($2)
        AND work_order.status NOT IN ('Cancelled', 'Rejected')
        AND floor.code = $4
        AND (
          lower(COALESCE(setup.legacy_setup_code, '')) = lower($3)
          OR setup.setup_number = CASE
            WHEN $3 ~ '^[0-9]+$' THEN $3::integer ELSE -1 END
        )
        AND setup.active
      LIMIT 1
    `,
    [
      organizationId,
      requiredJobCard,
      requiredText(operationSetupCode, "Operation setup"),
      productionFloorCode,
    ]
  )
  if (!result.rows[0]) {
    throw new ShopFloorConflictError("The selected quality work-order setup was not found.")
  }
  return result.rows[0]
}

async function machineIdFor(
  client: PoolClient,
  organizationId: string,
  machineNumber: string | null | undefined,
  productionFloorCode: ProductionFloorCode
) {
  if (!machineNumber) return null
  const result = await client.query<{ id: string }>(
    `
      SELECT machine.id FROM catalog.machines machine
      JOIN manufacturing.production_floors floor
        ON floor.id = machine.production_floor_id
      WHERE machine.organization_id = $1
        AND lower(machine.machine_number) = lower($2)
        AND floor.code = $3
    `,
    [organizationId, machineNumber, productionFloorCode]
  )
  if (!result.rows[0]) throw new ShopFloorConflictError("Machine was not found.")
  return result.rows[0].id
}

async function parameterFor(
  client: PoolClient,
  organizationId: string,
  operationSetupId: string,
  parameterCode: string,
  parameterName?: string | null
) {
  const result = await client.query<ParameterRow>(
    `
      SELECT *
      FROM quality.parameter_definitions
      WHERE organization_id = $1 AND operation_setup_id = $2
        AND (
          lower(parameter_code) = lower($3)
          OR (NULLIF($4, '') IS NOT NULL AND lower(name) = lower($4))
        )
        AND active
      ORDER BY CASE WHEN lower(parameter_code) = lower($3) THEN 0 ELSE 1 END
      LIMIT 1
    `,
    [organizationId, operationSetupId, parameterCode, parameterName ?? null]
  )
  if (!result.rows[0]) {
    throw new ShopFloorConflictError(`Quality parameter ${parameterCode} was not found.`)
  }
  return result.rows[0]
}

async function replaceFirstPieceReadings(
  client: PoolClient,
  input: {
    correcting?: boolean
    dimensions: Array<{
      parameterCode: string
      parameterName?: string | null
      readings: Array<boolean | number | string | null>
    }>
    inspectionId: string
    operationSetupId: string
    organizationId: string
  }
) {
  const saved = await savedParameters(client, "first_piece_readings", "inspection_id", input.inspectionId)
  if (input.correcting && (new Set(input.dimensions.map((dimension) =>
    dimension.parameterCode.toLowerCase())).size !== saved.size ||
    input.dimensions.some((dimension) => !saved.has(dimension.parameterCode.toLowerCase())))) {
    throw new ShopFloorConflictError("A correction must keep the saved inspection parameters.")
  }
  const dimensions = []
  await client.query(
    "DELETE FROM quality.first_piece_readings WHERE inspection_id = $1",
    [input.inspectionId]
  )
  for (const [dimensionIndex, dimension] of input.dimensions.entries()) {
    const parameter = saved.get(dimension.parameterCode.toLowerCase()) ?? await parameterFor(
      client,
      input.organizationId,
      input.operationSetupId,
      requiredText(dimension.parameterCode, "Quality parameter code"),
      dimension.parameterName
    )
    const results = dimension.readings.map((value) =>
      readingResult(parameter, value)
    )
    const first = valueColumns(
      dimension.readings[0] ?? null,
      parameter.data_type
    )
    const reading = await client.query<{ id: string }>(
      `
        INSERT INTO quality.first_piece_readings (
          organization_id, inspection_id, parameter_definition_id,
          numeric_value, text_value, boolean_value, result, sequence, parameter_snapshot
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id
      `,
      [
        input.organizationId,
        input.inspectionId,
        parameter.id,
        first.numericValue,
        first.textValue,
        first.booleanValue,
        results.every((result) => result === "OK") ? "OK" : "Not OK",
        dimensionIndex + 1,
        parameter,
      ]
    )
    dimensions.push({ ...dimension, ...parameterDetails(parameter) })
    for (const [sampleIndex, value] of dimension.readings.entries()) {
      const columns = valueColumns(value, parameter.data_type)
      await client.query(
        `
          INSERT INTO quality.first_piece_reading_samples (
            organization_id, reading_id, sample_number, numeric_value,
            text_value, boolean_value, result, source_payload
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          input.organizationId,
          reading.rows[0]!.id,
          sampleIndex + 1,
          columns.numericValue,
          columns.textValue,
          columns.booleanValue,
          results[sampleIndex],
          { value },
        ]
      )
    }
  }
  return dimensions
}

function correctionHistory(payload: Record<string, unknown>) {
  return Array.isArray(payload.correctionHistory)
    ? payload.correctionHistory
    : []
}

function sameQualityReadings(
  saved: Record<string, unknown>[],
  submitted: Array<{ parameterCode: string; readings?: unknown[]; actualReading?: unknown }>
) {
  return saved.length === submitted.length && saved.every((row, index) => {
    const current = submitted[index]!
    if (String(row.parameterCode ?? row.code ?? "").toLowerCase() !==
      current.parameterCode.toLowerCase()) return false
    const oldValues = Array.isArray(row.readings)
      ? row.readings
      : [row.actualReading]
    const newValues = current.readings ?? [current.actualReading]
    return oldValues.length === newValues.length && oldValues.every(
      (value, reading) => String(value ?? "") === String(newValues[reading] ?? "")
    )
  })
}

async function auditQualityCorrection(
  client: PoolClient,
  input: {
    actorUserId?: string | null
    after: Record<string, unknown>
    before: Record<string, unknown>
    organizationId: string
    reason: string
    targetId: string
    targetTable: "first_piece_inspections" | "hourly_checks"
  }
) {
  await client.query(
    `INSERT INTO audit.events (
       organization_id, event_type, target_schema, target_table, target_id,
       actor_user_id, reason, before_state, after_state, metadata,
       source_system, source_table, source_id
     ) VALUES ($1, $2, 'quality', $3, $4, $5, $6, $7, $8,
       '{}'::jsonb, 'mrm-dashboard', 'quality_inspection_correction', $9)`,
    [
      input.organizationId,
      `quality.${input.targetTable}.corrected`,
      input.targetTable,
      input.targetId,
      input.actorUserId ?? null,
      input.reason,
      input.before,
      input.after,
      randomUUID(),
    ]
  )
}

async function replaceHourlyReadings(
  client: PoolClient,
  input: {
    correcting?: boolean
    hourlyCheckId: string
    operationSetupId: string
    organizationId: string
    readings: Array<{
      actualReading: boolean | number | string | null
      parameterCode: string
      parameterName?: string | null
      result?: string | null
    }>
  }
) {
  const saved = await savedParameters(client, "hourly_check_readings", "hourly_check_id", input.hourlyCheckId)
  if (input.correcting && (new Set(input.readings.map((reading) =>
    reading.parameterCode.toLowerCase())).size !== saved.size ||
    input.readings.some((reading) => !saved.has(reading.parameterCode.toLowerCase())))) {
    throw new ShopFloorConflictError("A correction must keep the saved inspection parameters.")
  }
  const readings = []
  await client.query(
    "DELETE FROM quality.hourly_check_readings WHERE hourly_check_id = $1",
    [input.hourlyCheckId]
  )
  for (const [index, reading] of input.readings.entries()) {
    const parameter = saved.get(reading.parameterCode.toLowerCase()) ?? await parameterFor(
      client,
      input.organizationId,
      input.operationSetupId,
      requiredText(reading.parameterCode, "Quality parameter code"),
      reading.parameterName
    )
    const columns = valueColumns(reading.actualReading, parameter.data_type)
    const result = readingResult(parameter, reading.actualReading)
    await client.query(
      `
        INSERT INTO quality.hourly_check_readings (
          organization_id, hourly_check_id, parameter_definition_id,
          numeric_value, text_value, boolean_value, result, sequence, parameter_snapshot
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        input.organizationId,
        input.hourlyCheckId,
        parameter.id,
        columns.numericValue,
        columns.textValue,
        columns.booleanValue,
        result,
        index + 1,
        parameter,
      ]
    )
    readings.push({ ...reading, ...parameterDetails(parameter), result })
  }
  return readings
}

async function upsertChecklistItems(
  client: PoolClient,
  input: {
    actorUserId?: string | null
    items: ChecklistItemInput[]
    organizationId: string
    payload: Record<string, unknown>
    templateId: string
  }
) {
  for (const item of input.items) {
    await client.query(
      `
        INSERT INTO quality.setup_checklist_template_items (
          organization_id, template_id, item_key, prompt, response_type,
          required, sequence, active, created_by_user_id,
          updated_by_user_id, source_system, source_table, source_id,
          source_payload
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9,
          'mrm-dashboard', 'setup_checklist_master', $10, $11)
        ON CONFLICT (template_id, item_key)
        DO UPDATE SET prompt = EXCLUDED.prompt,
          response_type = EXCLUDED.response_type,
          required = EXCLUDED.required,
          sequence = EXCLUDED.sequence,
          active = EXCLUDED.active,
          updated_by_user_id = EXCLUDED.updated_by_user_id,
          source_payload = EXCLUDED.source_payload,
          updated_at = now(), row_version = quality.setup_checklist_template_items.row_version + 1
      `,
      [
        input.organizationId,
        input.templateId,
        requiredText(item.itemKey, "Checklist item key"),
        requiredText(item.prompt, "Checklist prompt"),
        requiredText(item.inputType, "Checklist response type"),
        item.required,
        item.sequence,
        item.active ?? true,
        input.actorUserId ?? null,
        randomUUID(),
        { ...input.payload, ...item },
      ]
    )
  }
}

function resultValueColumns(value: ResultInput["value"]) {
  if (typeof value === "boolean") {
    return { booleanValue: value, numericValue: null, textValue: null }
  }
  if (typeof value === "number") {
    return { booleanValue: null, numericValue: value, textValue: null }
  }
  return {
    booleanValue: null,
    numericValue: null,
    textValue: value === null ? null : String(value),
  }
}

function payloadRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const nested = record.payload
  return nested && typeof nested === "object" && !Array.isArray(nested)
    ? (nested as Record<string, unknown>)
    : record
}

function payloadRows(value: unknown) {
  return Array.isArray(value)
    ? value.filter(
        (row): row is Record<string, unknown> =>
          Boolean(row) && typeof row === "object" && !Array.isArray(row)
      )
    : []
}

function relationalValue(input: {
  booleanValue: boolean | null
  numericValue: string | null
  textValue: string | null
}) {
  if (input.booleanValue !== null) return input.booleanValue
  if (input.numericValue !== null) return Number(input.numericValue)
  return input.textValue
}

export function qualityReadingValue(input: {
  booleanValue: boolean | null
  numericValue: string | null
  textValue: string | null
}) {
  if (input.booleanValue !== null) return input.booleanValue ? "OK" : "Not OK"
  const value = relationalValue(input)
  return value === null ? "" : String(value)
}

async function legacyRejectionTypeId(
  client: PoolClient,
  organizationId: string
) {
  const result = await client.query<{ id: string }>(
    `
      INSERT INTO quality.rejection_types (
        organization_id, code, name, source_system, source_table, source_id
      ) VALUES ($1, '__LEGACY_UNCATEGORIZED__', 'Legacy uncategorized rejection',
        'mrm-dashboard', 'generated_reference', $2)
      ON CONFLICT (organization_id, lower(code))
      DO UPDATE SET updated_at = now()
      RETURNING id
    `,
    [organizationId, `generated:rejection-type:${organizationId}`]
  )
  return result.rows[0]!.id
}

async function legacyRejectionReasonId(
  client: PoolClient,
  organizationId: string
) {
  const rejectionTypeId = await legacyRejectionTypeId(client, organizationId)
  const result = await client.query<{ id: string }>(
    `
      INSERT INTO quality.rejection_reasons (
        organization_id, rejection_type_id, code, name,
        source_system, source_table, source_id
      ) VALUES ($1, $2, '__LEGACY_UNCATEGORIZED__',
        'Legacy uncategorized reason', 'mrm-dashboard', 'generated_reference', $3)
      ON CONFLICT (rejection_type_id, code)
      DO UPDATE SET updated_at = now()
      RETURNING id
    `,
    [
      organizationId,
      rejectionTypeId,
      `generated:rejection-reason:${organizationId}`,
    ]
  )
  return result.rows[0]!.id
}

export function createQualityRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)

  async function writeParameterDefinition(
    client: PoolClient,
    input: ParameterDefinitionInput,
    skipDuplicateCheck = false
  ) {
    const context = await routeAndSetupFor(
      client,
      input.organizationId,
      input.itemUid,
      input.routeCode,
      input.operationSetupCode,
      normalizeProductionFloorCode(input.productionFloorCode)
    )
    if (input.reviseExisting) {
      const existing = await client.query(
        `SELECT id FROM quality.parameter_definitions
             WHERE organization_id = $1 AND operation_setup_id = $2
               AND lower(parameter_code) = lower($3) FOR UPDATE`,
        [input.organizationId, context.operation_setup_id, input.parameterCode]
      )
      if (!existing.rows.length)
        throw new ShopFloorConflictError(
          "The quality parameter to revise was not found. Reload the form."
        )
    }
    const reference = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM quality.parameter_names
           WHERE organization_id = $1 AND active AND lower(btrim(name)) = lower(btrim($2))`,
      [input.organizationId, input.name]
    )
    if (!reference.rows[0])
      throw new ShopFloorConflictError(
        `Parameter "${input.name}" is not an active Parameter in the Universal Parameter Master.`
      )
    const instrumentName = String(input.payload.instrumentUsed ?? "").trim()
    const instrument = instrumentName
      ? await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM quality.measuring_instruments
           WHERE organization_id = $1 AND active AND lower(btrim(name)) = lower(btrim($2))`,
          [input.organizationId, instrumentName]
        )
      : null
    if (instrumentName && !instrument?.rows[0]) {
      throw new ShopFloorConflictError(
        `Measuring Instrument "${instrumentName}" is not active in the Universal Measuring Instrument Master.`
      )
    }
    if (!skipDuplicateCheck && (input.active ?? true)) {
      const specification = String(
        input.payload.specification ?? input.nominalValue ?? ""
      ).trim()
      const duplicate = await client.query<{ parameter_code: string }>(
        `
              SELECT parameter_code
              FROM quality.parameter_definitions
              WHERE organization_id = $1 AND operation_setup_id = $2
                AND active
                AND lower(btrim(name)) = lower(btrim($3))
                AND lower(btrim(COALESCE(
                  source_payload->'payload'->>'specification',
                  source_payload->>'specification',
                  nominal_value::text,
                  ''
                ))) = lower(btrim($4))
                AND lower(parameter_code) <> lower($5)
              LIMIT 1
            `,
        [
          input.organizationId,
          context.operation_setup_id,
          input.name,
          specification,
          input.parameterCode,
        ]
      )
      if (duplicate.rows[0]) {
        throw new ShopFloorConflictError(
          "A quality parameter with the same name and specification already exists for this setup."
        )
      }
    }
    await assertMasterAvailable(
      client,
      {
        ...input,
        rejectDuplicates:
          !skipDuplicateCheck &&
          input.rejectDuplicates &&
          !input.reviseExisting,
      },
      "quality.parameter_definitions",
      "operation_setup_id = $2 AND (lower(parameter_code) = lower($3) OR (lower(btrim(name)) = lower(btrim($4)) AND lower(btrim(COALESCE(source_payload ->> 'specification', nominal_value::text, ''))) = lower(btrim($5))))",
      [
        context.operation_setup_id,
        input.parameterCode.trim(),
        input.name,
        String(input.payload.specification ?? input.nominalValue ?? ""),
      ]
    )
    const result = await client.query<{ id: string }>(
      `
            INSERT INTO quality.parameter_definitions (
              organization_id, item_id, route_option_id, operation_setup_id,
              parameter_code, name, data_type, unit, lower_limit,
              upper_limit, nominal_value, sequence, active,
              created_by_user_id, updated_by_user_id, source_system,
              source_table, source_id, source_payload, parameter_name_id, measuring_instrument_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
              $12, $13, $14, $14, 'mrm-dashboard',
              'quality_parameter_master', $15, $16, $17, $18)
            ON CONFLICT (item_id, route_option_id, operation_setup_id,
              lower(parameter_code))
            DO UPDATE SET name = EXCLUDED.name, data_type = EXCLUDED.data_type,
              parameter_name_id = EXCLUDED.parameter_name_id,
              measuring_instrument_id = EXCLUDED.measuring_instrument_id,
              unit = EXCLUDED.unit, lower_limit = EXCLUDED.lower_limit,
              upper_limit = EXCLUDED.upper_limit,
              nominal_value = EXCLUDED.nominal_value,
              sequence = EXCLUDED.sequence, active = EXCLUDED.active,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              source_payload = EXCLUDED.source_payload,
              updated_at = now(), row_version = quality.parameter_definitions.row_version + 1
            RETURNING id
          `,
      [
        input.organizationId,
        context.item_id,
        context.route_option_id,
        context.operation_setup_id,
        requiredText(input.parameterCode, "Quality parameter code"),
        reference.rows[0].name,
        input.dataType,
        input.unit ?? null,
        input.lowerLimit ?? null,
        input.upperLimit ?? null,
        input.nominalValue ?? null,
        input.sequence ?? 0,
        input.active ?? true,
        input.actorUserId ?? null,
        randomUUID(),
        {
          ...input.payload,
          inputType: input.inputType,
          parameterName: reference.rows[0].name,
          instrumentUsed: instrument?.rows[0]?.name ?? "",
        },
        reference.rows[0].id,
        instrument?.rows[0]?.id ?? null,
      ]
    )
    return result.rows[0]!
  }

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [requiredText(code, "Organization code")]
      )
      if (!result.rows[0]) throw new ShopFloorConflictError("Organization was not found.")
      return result.rows[0].id
    },

    async readHourlyQualityPage(input: {
      checkKey?: string | null
      organizationId: string
      productionFloorCode?: string
    }) {
      const productionFloorCode = normalizeProductionFloorCode(
        input.productionFloorCode
      )
      const runningRows = await pool.query<{
        jcNo: string
        jobCard: string
        machine: string
        machineType: string | null
        optionNumber: string
        partCode: string
        setupName: string
        setupNo: string
      }>(
        `
          SELECT machine.machine_number AS "machine",
            machine_type.name AS "machineType", item.uid AS "partCode",
            work_order.job_card_number AS "jobCard",
            work_order.job_card_number AS "jcNo",
            COALESCE(route.legacy_option_number, route.route_code)
              AS "optionNumber",
            COALESCE(setup.legacy_setup_code, setup.setup_number::text)
              AS "setupNo",
            COALESCE(setup.operation_name, setup.operation_code)
              AS "setupName"
          FROM manufacturing.shop_floor_setup_state state
          JOIN manufacturing.work_orders work_order
            ON work_order.id = state.work_order_id
          JOIN catalog.items item ON item.id = work_order.item_id
          JOIN manufacturing.route_options route
            ON route.id = state.route_option_id
          JOIN manufacturing.production_floors floor
            ON floor.id = route.production_floor_id
          JOIN manufacturing.operation_setups setup
            ON setup.id = state.operation_setup_id
          JOIN catalog.machines machine ON machine.id = state.machine_id
          LEFT JOIN catalog.machine_types machine_type
            ON machine_type.id = machine.machine_type_id
          WHERE state.organization_id = $1 AND floor.code = $2
            AND state.active
          ORDER BY machine.machine_number, work_order.job_card_number
          LIMIT 500
        `,
        [input.organizationId, productionFloorCode]
      )
      const parameterRows = await pool.query<{
        code: string
        createdAt: Date
        inputType: string
        instrumentUsed: string | null
        optionNumber: string
        parameterName: string
        partNo: string
        required: string
        sequence: number
        setupNo: string
        sourcePayload: unknown
        specification: string | null
        status: string
        toleranceMinus: string | null
        tolerancePlus: string | null
      }>(
        `
          SELECT parameter.parameter_code AS "code", parameter.name AS "parameterName",
            item.uid AS "partNo",
            COALESCE(route.legacy_option_number, route.route_code)
              AS "optionNumber",
            COALESCE(setup.legacy_setup_code, setup.setup_number::text)
              AS "setupNo",
            parameter.sequence, parameter.created_at AS "createdAt",
            CASE WHEN parameter.active THEN 'Active' ELSE 'Inactive' END AS "status",
            COALESCE(parameter.source_payload->'payload'->>'inputType',
              parameter.source_payload->>'inputType',
              CASE parameter.data_type WHEN 'boolean' THEN 'pass_fail'
                WHEN 'numeric' THEN 'number' ELSE 'text' END) AS "inputType",
            COALESCE(parameter.source_payload->'payload'->>'instrumentUsed',
              parameter.source_payload->>'instrumentUsed') AS "instrumentUsed",
            COALESCE(parameter.source_payload->'payload'->>'specification',
              parameter.source_payload->>'specification',
              parameter.nominal_value::text) AS "specification",
            COALESCE(parameter.source_payload->'payload'->>'toleranceMinus',
              parameter.source_payload->>'toleranceMinus') AS "toleranceMinus",
            COALESCE(parameter.source_payload->'payload'->>'tolerancePlus',
              parameter.source_payload->>'tolerancePlus') AS "tolerancePlus",
            COALESCE(parameter.source_payload->'payload'->>'required',
              parameter.source_payload->>'required', 'Yes') AS "required",
            parameter.source_payload AS "sourcePayload"
          FROM quality.parameter_definitions parameter
          JOIN catalog.items item ON item.id = parameter.item_id
          JOIN manufacturing.route_options route ON route.id = parameter.route_option_id
          JOIN manufacturing.production_floors floor
            ON floor.id = route.production_floor_id
          JOIN manufacturing.operation_setups setup
            ON setup.id = parameter.operation_setup_id
          WHERE parameter.organization_id = $1 AND floor.code = $2
          ORDER BY item.uid, route.route_code, setup.setup_number,
            parameter.sequence, parameter.parameter_code
        `,
        [input.organizationId, productionFloorCode]
      )
      const qualityParameterMasterRows = parameterRows.rows.map(
        ({ sourcePayload, ...row }) => ({
          ...payloadRecord(sourcePayload),
          ...row,
        })
      )

      const history = await pool.query<{
        checkId: string
        checkedAt: Date
        checkedBy: string | null
        id: string
        jcNo: string
        jobCard: string
        machine: string | null
        machineType: string | null
        ngCount: number
        okCount: number
        optionNumber: string
        partCode: string
        setupName: string
        setupNo: string
        sourcePayload: unknown
        status: string
      }>(
        `
          SELECT check_row.id::text AS "id", check_row.check_key AS "checkId",
            check_row.checked_at AS "checkedAt", check_row.status,
            CASE WHEN NULLIF(check_row.source_payload->>'checkedByEmployeeCode', '') IS NOT NULL
              THEN check_row.legacy_checker
              ELSE COALESCE(checker.email, check_row.legacy_checker)
            END AS "checkedBy",
            work_order.job_card_number AS "jobCard",
            work_order.job_card_number AS "jcNo", item.uid AS "partCode",
            machine.machine_number AS "machine", machine_type.name AS "machineType",
            COALESCE(route.legacy_option_number, route.route_code)
              AS "optionNumber",
            COALESCE(setup.legacy_setup_code, setup.setup_number::text)
              AS "setupNo",
            COALESCE(setup.operation_name, setup.operation_code) AS "setupName",
            check_row.source_payload AS "sourcePayload",
            (SELECT count(*)::integer
              FROM quality.hourly_check_readings reading
              WHERE reading.hourly_check_id = check_row.id
                AND lower(reading.result) = 'ok') AS "okCount",
            (SELECT count(*)::integer
              FROM quality.hourly_check_readings reading
              WHERE reading.hourly_check_id = check_row.id
                AND lower(reading.result) IN ('not ok', 'ng')) AS "ngCount"
          FROM quality.hourly_checks check_row
          JOIN manufacturing.work_orders work_order
            ON work_order.id = check_row.work_order_id
          JOIN catalog.items item ON item.id = work_order.item_id
          JOIN manufacturing.operation_setups setup
            ON setup.id = check_row.operation_setup_id
          JOIN manufacturing.route_options route ON route.id = setup.route_option_id
          JOIN manufacturing.production_floors floor
            ON floor.id = route.production_floor_id
          LEFT JOIN catalog.machines machine ON machine.id = check_row.machine_id
          LEFT JOIN catalog.machine_types machine_type
            ON machine_type.id = machine.machine_type_id
          LEFT JOIN identity.users checker ON checker.id = check_row.checker_user_id
          WHERE check_row.organization_id = $1 AND floor.code = $2
            AND check_row.reversed_at IS NULL
          ORDER BY check_row.checked_at DESC, check_row.id DESC
          LIMIT 1000
        `,
        [input.organizationId, productionFloorCode]
      )
      const historyRows = history.rows.map(({ sourcePayload, ...row }) => {
        const payload = payloadRecord(sourcePayload)
        return {
          ...payload,
          ...row,
          prodDate:
            payload.prodDate ?? row.checkedAt.toISOString().slice(0, 10),
        }
      })

      let existingCheck: Record<string, unknown> | null = null
      if (input.checkKey) {
        const checks = await pool.query<{
          checkId: string
          checkedAt: Date
          checkedBy: string | null
          id: string
          jcNo: string
          jobCard: string
          machine: string | null
          machineType: string | null
          optionNumber: string
          partCode: string
          setupName: string
          setupNo: string
          sourcePayload: unknown
          status: string
        }>(
          `
            SELECT check_row.id::text AS "id", check_row.check_key AS "checkId",
              check_row.checked_at AS "checkedAt", check_row.status,
              CASE WHEN NULLIF(check_row.source_payload->>'checkedByEmployeeCode', '') IS NOT NULL
                THEN check_row.legacy_checker
                ELSE COALESCE(checker.email, check_row.legacy_checker)
              END AS "checkedBy",
              work_order.job_card_number AS "jobCard",
              work_order.job_card_number AS "jcNo", item.uid AS "partCode",
              machine.machine_number AS "machine", machine_type.name AS "machineType",
              COALESCE(route.legacy_option_number, route.route_code)
                AS "optionNumber",
              COALESCE(setup.legacy_setup_code, setup.setup_number::text)
                AS "setupNo",
              COALESCE(setup.operation_name, setup.operation_code) AS "setupName",
              check_row.source_payload AS "sourcePayload"
            FROM quality.hourly_checks check_row
            JOIN manufacturing.work_orders work_order
              ON work_order.id = check_row.work_order_id
            JOIN catalog.items item ON item.id = work_order.item_id
            JOIN manufacturing.operation_setups setup
              ON setup.id = check_row.operation_setup_id
            JOIN manufacturing.route_options route ON route.id = setup.route_option_id
            JOIN manufacturing.production_floors floor
              ON floor.id = route.production_floor_id
            LEFT JOIN catalog.machines machine ON machine.id = check_row.machine_id
            LEFT JOIN catalog.machine_types machine_type
              ON machine_type.id = machine.machine_type_id
            LEFT JOIN identity.users checker ON checker.id = check_row.checker_user_id
            WHERE check_row.organization_id = $1
              AND lower(check_row.check_key) = lower($2)
              AND floor.code = $3
              AND check_row.reversed_at IS NULL
            LIMIT 1
          `,
          [input.organizationId, input.checkKey, productionFloorCode]
        )
        const check = checks.rows[0]
        if (check) {
          const sourcePayload = payloadRecord(check.sourcePayload)
          const sourceReadings = payloadRows(sourcePayload.readings)
          const readings = await pool.query<{
            booleanValue: boolean | null
            code: string
            numericValue: string | null
            parameterName: string
            parameterSnapshot: ParameterRow
            result: string
            sequence: number
            textValue: string | null
          }>(
            `
              SELECT COALESCE(reading.parameter_snapshot->>'parameter_code', parameter.parameter_code) AS "code",
                COALESCE(reading.parameter_snapshot->>'name', parameter.name) AS "parameterName", reading.result,
                COALESCE(reading.parameter_snapshot, to_jsonb(parameter)) AS "parameterSnapshot",
                reading.sequence, reading.numeric_value::text AS "numericValue",
                reading.text_value AS "textValue",
                reading.boolean_value AS "booleanValue"
              FROM quality.hourly_check_readings reading
              JOIN quality.parameter_definitions parameter
                ON parameter.id = reading.parameter_definition_id
              JOIN quality.hourly_checks check_row
                ON check_row.id = reading.hourly_check_id
              WHERE check_row.organization_id = $1 AND check_row.id = $2
              ORDER BY reading.sequence, parameter.parameter_code
              LIMIT 500
            `,
            [input.organizationId, check.id]
          )
          existingCheck = {
            ...sourcePayload,
            ...check,
            prodDate:
              sourcePayload.prodDate ??
              check.checkedAt.toISOString().slice(0, 10),
            readings: readings.rows.map((reading) => {
              const sourceReading = sourceReadings.find(
                (row) =>
                  String(row.code ?? row.parameterCode ?? "").toLowerCase() ===
                  reading.code.toLowerCase()
              )
              return {
                ...parameterDetails(reading.parameterSnapshot),
                ...(sourceReading ?? {}),
                actualReading: qualityReadingValue(reading),
                code: reading.code,
                parameterName: reading.parameterName,
                result: reading.result,
              }
            }),
          }
          delete existingCheck.id
          delete existingCheck.sourcePayload
        }
      }

      return {
        existingCheck,
        historyRows,
        qualityParameterMasterRows,
        runningRows: runningRows.rows,
      }
    },

    async readMachineSetupChecklistAssignments(input: {
      organizationId: string
      productionFloorCode?: string
    }) {
      const floor = normalizeProductionFloorCode(input.productionFloorCode)
      const [machines, checklists] = await Promise.all([
        pool.query<{
          machineNumber: string; machineType: string; location: string
          checklistCode: string | null; checklistTitle: string | null
        }>(
          `SELECT machine.machine_number AS "machineNumber",
             COALESCE(machine.source_payload->>'machineType', machine_type.name, '') AS "machineType",
             COALESCE(machine.source_payload->>'location', '') AS location,
             template.code AS "checklistCode", template.name AS "checklistTitle"
           FROM catalog.machines machine
           JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
           LEFT JOIN catalog.machine_types machine_type ON machine_type.id = machine.machine_type_id
           LEFT JOIN quality.machine_setup_checklist_assignments assignment
             ON assignment.machine_id = machine.id AND assignment.organization_id = $1
           LEFT JOIN quality.setup_checklist_templates template ON template.id = assignment.template_id
           WHERE machine.organization_id = $1 AND floor.code = $2 AND machine.active
           ORDER BY machine.machine_number`,
          [input.organizationId, floor]
        ),
        pool.query<{ code: string; title: string }>(
          `SELECT DISTINCT ON (lower(template.code)) template.code, template.name AS title
           FROM quality.setup_checklist_templates template
           JOIN manufacturing.production_floors floor ON floor.id = template.production_floor_id
           WHERE template.organization_id = $1 AND floor.code = $2 AND template.active
             AND EXISTS (SELECT 1 FROM quality.setup_checklist_template_items item
                         WHERE item.template_id = template.id AND item.active)
           ORDER BY lower(template.code), template.revision DESC`,
          [input.organizationId, floor]
        ),
      ])
      return { rows: machines.rows, checklists: checklists.rows }
    },

    async assignMachineSetupChecklist(input: {
      actorUserId?: string | null
      organizationId: string
      productionFloorCode?: string
      machineNumber: string
      templateCode: string
    }) {
      return transaction(pool, async (client) => {
        const floor = normalizeProductionFloorCode(input.productionFloorCode)
        const machineId = await machineIdFor(client, input.organizationId,
          requiredText(input.machineNumber, "Machine"), floor)
        if (!machineId) throw new ShopFloorConflictError("Machine was not found.")
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.machine-setup-checklist'), hashtext($1))",
          [machineId]
        )
        const code = input.templateCode.trim()
        const template = code ? await client.query<{ id: string }>(
          `SELECT template.id FROM quality.setup_checklist_templates template
           JOIN manufacturing.production_floors floor ON floor.id = template.production_floor_id
           WHERE template.organization_id = $1 AND floor.code = $2
             AND lower(template.code) = lower($3) AND template.active
             AND EXISTS (SELECT 1 FROM quality.setup_checklist_template_items item
                         WHERE item.template_id = template.id AND item.active)
           ORDER BY template.revision DESC LIMIT 1 FOR SHARE OF template`,
          [input.organizationId, floor, code]
        ) : { rows: [] }
        if (code && !template.rows[0]) {
          throw new ShopFloorConflictError("Choose an active setup checklist from this production unit.")
        }
        const templateId = template.rows[0]?.id ?? null
        const previous = await client.query<{ template_id: string | null }>(
          "SELECT template_id FROM quality.machine_setup_checklist_assignments WHERE machine_id = $1 FOR UPDATE",
          [machineId]
        )
        await client.query(
          `INSERT INTO quality.machine_setup_checklist_assignments
             (machine_id, organization_id, template_id, created_by_user_id, updated_by_user_id)
           VALUES ($1, $2, $3, $4, $4)
           ON CONFLICT (machine_id) DO UPDATE SET template_id = EXCLUDED.template_id,
             updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now(),
             row_version = quality.machine_setup_checklist_assignments.row_version + 1`,
          [machineId, input.organizationId, templateId, input.actorUserId ?? null]
        )
        // Repair an unassigned current task only before any checklist was saved.
        // A non-null choice belongs to that run and never follows later defaults.
        if (templateId) await client.query(
          `UPDATE manufacturing.shop_floor_setup_state state
           SET setup_checklist_template_id = $3,
             setup_checklist_pinned_at = COALESCE(state.setup_checklist_pinned_at, now())
           WHERE state.organization_id = $1 AND state.machine_id = $2 AND state.active
             AND state.setup_checklist_template_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM quality.setup_checklist_sessions session
               WHERE session.work_order_id = state.work_order_id
                 AND session.operation_setup_id = state.operation_setup_id
                 AND session.machine_id = state.machine_id AND session.reversed_at IS NULL
                 AND session.started_at >= COALESCE(state.setup_checklist_pinned_at, state.started_at, state.created_at))`,
          [input.organizationId, machineId, templateId]
        )
        await client.query(
          `INSERT INTO audit.events
             (organization_id, event_type, target_schema, target_table, target_id,
              actor_user_id, before_state, after_state, source_system, source_table, source_id)
           VALUES ($1, 'quality.machine_setup_checklist.assigned', 'quality',
             'machine_setup_checklist_assignments', $2, $3, $4, $5,
             'mrm-dashboard', 'machine_setup_checklist_assignment', $6)`,
          [input.organizationId, machineId, input.actorUserId ?? null,
            previous.rows[0] ?? null, { template_id: templateId }, randomUUID()]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { ok: true }
      })
    },

    async readSetupChecklistPage(input: {
      organizationId: string
      productionFloorCode?: string
      sessionKey?: string | null
      jobCardNumber?: string
      operationSetupCode?: string
      machineNumber?: string
    }) {
      return transaction(pool, async (client) => {
      const productionFloorCode = normalizeProductionFloorCode(
        input.productionFloorCode
      )
      const machineId = input.machineNumber
        ? await machineIdFor(client, input.organizationId, input.machineNumber, productionFloorCode)
        : null
      const context = input.jobCardNumber && input.operationSetupCode
        ? await qualityContextFor(client, input.organizationId, input.jobCardNumber,
            input.operationSetupCode, productionFloorCode)
        : null
      const resolved = machineId && context
        ? await resolveSetupChecklistTemplate(client, {
            organizationId: input.organizationId, productionFloorCode, machineId,
            workOrderId: context.work_order_id, operationSetupId: context.operation_setup_id,
          })
        : null
      const sessionKey = resolved?.sessionKey ?? input.sessionKey ?? ""
      const masters = await client.query<{
        checkPoint: string
        createdAt: Date
        inputType: string
        itemKey: string
        required: string
        section: string
        sequence: number
        sourcePayload: unknown
        status: string
        version: string
      }>(
        `
          SELECT item.item_key AS "itemKey", item.prompt AS "checkPoint",
            item.response_type AS "inputType", item.sequence,
            CASE WHEN item.required THEN 'Yes' ELSE 'No' END AS "required",
            CASE WHEN item.active
              THEN 'Active' ELSE 'Inactive' END AS "status",
            COALESCE(item.source_payload->'payload'->>'section',
              item.source_payload->>'section', 'Pre setting / setting') AS "section",
            COALESCE(item.source_payload->'payload'->>'version',
              item.source_payload->>'version',
              template.source_payload->'payload'->>'version',
              template.source_payload->>'version', template.code) AS "version",
            item.created_at AS "createdAt", item.source_payload AS "sourcePayload"
          FROM quality.setup_checklist_templates template
          JOIN quality.setup_checklist_template_items item
            ON item.template_id = template.id
          WHERE template.organization_id = $1
            AND item.active
            AND template.production_floor_id = (
              SELECT id FROM manufacturing.production_floors
              WHERE organization_id = $1 AND code = $2
            )
            AND template.id = COALESCE((
              SELECT session.template_id FROM quality.setup_checklist_sessions session
              JOIN quality.setup_checklist_templates saved_template
                ON saved_template.id = session.template_id
              WHERE session.organization_id = $1 AND lower(session.session_key) = lower($4)
                AND saved_template.production_floor_id = template.production_floor_id
                AND session.reversed_at IS NULL
              ORDER BY session.started_at DESC LIMIT 1
            ), $3::uuid)
          ORDER BY template.revision, template.code, item.sequence, item.item_key
          LIMIT 2000
        `,
        [input.organizationId, productionFloorCode, resolved?.templateId ?? null, sessionKey]
      )
      const setupChecklistMasterRows = masters.rows.map(
        ({ sourcePayload, ...row }) => ({
          ...payloadRecord(sourcePayload),
          ...row,
        })
      )

      let setupChecklistSession: Record<string, unknown> | undefined
      if (sessionKey) {
        const sessions = await client.query<{
          completedAt: Date | null
          endedBy: string | null
          id: string
          jcNo: string
          machine: string | null
          machineType: string | null
          masterVersion: string
          optionNumber: string
          partCode: string
          sessionId: string
          setupName: string
          setupNo: string
          sourcePayload: unknown
          startedAt: Date
          status: string
          templateId: string
        }>(
          `
            SELECT session.id::text AS "id", session.session_key AS "sessionId",
              session.status,
              session.started_at AS "startedAt",
              session.completed_at AS "completedAt",
              COALESCE(session.legacy_completer, completer.email) AS "endedBy",
              template.id::text AS "templateId",
              template.code AS "masterVersion",
              work_order.job_card_number AS "jcNo", item.uid AS "partCode",
              machine.machine_number AS "machine", machine_type.name AS "machineType",
              COALESCE(route.legacy_option_number, route.route_code)
                AS "optionNumber",
              COALESCE(setup.legacy_setup_code, setup.setup_number::text)
                AS "setupNo",
              COALESCE(setup.operation_name, setup.operation_code) AS "setupName",
              session.source_payload AS "sourcePayload"
            FROM quality.setup_checklist_sessions session
            JOIN quality.setup_checklist_templates template
              ON template.id = session.template_id
            JOIN manufacturing.work_orders work_order
              ON work_order.id = session.work_order_id
            JOIN catalog.items item ON item.id = work_order.item_id
            JOIN manufacturing.operation_setups setup
              ON setup.id = session.operation_setup_id
            JOIN manufacturing.route_options route ON route.id = setup.route_option_id
            JOIN manufacturing.production_floors floor
              ON floor.id = route.production_floor_id
            LEFT JOIN catalog.machines machine ON machine.id = session.machine_id
            LEFT JOIN catalog.machine_types machine_type
              ON machine_type.id = machine.machine_type_id
            LEFT JOIN identity.users completer
              ON completer.id = session.completed_by_user_id
            WHERE session.organization_id = $1
              AND lower(session.session_key) = lower($2)
              AND floor.code = $3
              AND session.reversed_at IS NULL
            LIMIT 1
          `,
          [input.organizationId, sessionKey, productionFloorCode]
        )
        const session = sessions.rows[0]
        if (session) {
          const itemRows = await client.query<{
            endBooleanValue: boolean | null
            endNumericValue: string | null
            endNotes: string | null
            endTextValue: string | null
            inputType: string
            itemKey: string
            prompt: string
            required: boolean
            section: string
            sequence: number
            sourcePayload: unknown
            startBooleanValue: boolean | null
            startNumericValue: string | null
            startNotes: string | null
            startTextValue: string | null
          }>(
            `
              SELECT item."itemKey", item."checkPoint" AS prompt,
                item."inputType", item.required, item.sequence, item.section,
                '{}'::jsonb AS "sourcePayload",
                start_result.response_text AS "startTextValue",
                start_result.response_numeric::text AS "startNumericValue",
                start_result.response_boolean AS "startBooleanValue",
                start_result.notes AS "startNotes",
                end_result.response_text AS "endTextValue",
                end_result.response_numeric::text AS "endNumericValue",
                end_result.response_boolean AS "endBooleanValue",
                end_result.notes AS "endNotes"
              FROM quality.setup_checklist_sessions saved_session
              CROSS JOIN LATERAL jsonb_to_recordset(saved_session.items_snapshot) AS item(
                "itemId" uuid, "itemKey" text, "checkPoint" text, "inputType" text,
                required boolean, sequence integer, section text)
              LEFT JOIN quality.setup_checklist_results start_result
                ON start_result.template_item_id = item."itemId"
                AND start_result.session_id = $2 AND start_result.phase = 'start'
              LEFT JOIN quality.setup_checklist_results end_result
                ON end_result.template_item_id = item."itemId"
                AND end_result.session_id = $2 AND end_result.phase = 'end'
              WHERE saved_session.organization_id = $1 AND saved_session.id = $2
                AND saved_session.template_id = $3
              ORDER BY item.sequence, item."itemKey"
              LIMIT 500
            `,
            [input.organizationId, session.id, session.templateId]
          )
          const sourcePayload = payloadRecord(session.sourcePayload)
          setupChecklistSession = {
            ...sourcePayload,
            ...session,
            endedAt: sourcePayload.endedAt ?? session.completedAt,
            endedBy: sourcePayload.endedBy ?? session.endedBy,
            items: itemRows.rows.map(
              ({ sourcePayload: itemPayload, ...item }) => ({
                ...payloadRecord(itemPayload),
                checklistCode: session.masterVersion,
                version: session.masterVersion,
                checkPoint: item.prompt,
                inputType: item.inputType,
                itemKey: item.itemKey,
                required: item.required ? "Yes" : "No",
                section: item.section,
                sequence: item.sequence,
                startValue: relationalValue({
                  booleanValue: item.startBooleanValue,
                  numericValue: item.startNumericValue,
                  textValue: item.startTextValue,
                }),
                startItemRemark: item.startNotes ?? "",
                endValue: relationalValue({
                  booleanValue: item.endBooleanValue,
                  numericValue: item.endNumericValue,
                  textValue: item.endTextValue,
                }),
                endItemRemark: item.endNotes ?? "",
              })
            ),
            startedAt: sourcePayload.startedAt ?? session.startedAt,
          }
          delete setupChecklistSession.id
          delete setupChecklistSession.sourcePayload
          delete setupChecklistSession.templateId
        }
      }

      const setupChecklistTemplateCode = setupChecklistSession
        ? String(setupChecklistSession.masterVersion ?? "")
        : resolved?.templateCode ?? ""
      return {
        setupChecklistMasterRows,
        setupChecklistSession,
        setupChecklistSessionKey: sessionKey,
        setupChecklistTemplateCode,
        setupChecklistBlocker: setupChecklistTemplateCode
          ? setupChecklistMasterRows.length || setupChecklistSession ? "" : "The assigned checklist has no active points."
          : "No setup checklist is assigned to this machine. Ask the master-data owner to assign one.",
      }
      })
    },

    async upsertRejectionType(input: {
      rejectDuplicates?: boolean
      active?: boolean
      actorUserId?: string | null
      code: string
      name: string
      organizationId: string
      payload: Record<string, unknown>
    }) {
      return transaction(pool, async (client) => {
        await assertMasterAvailable(
          client,
          input,
          "quality.rejection_types",
          "lower(btrim(name)) = lower(btrim($2)) OR ($3 <> '' AND lower(code) = lower($3))",
          [input.name, input.code.trim()]
        )
        const code = await generatedQualityMasterCode(
          client,
          input.organizationId,
          input.code,
          "rejection-type",
          input.name
        )
        const result = await client.query<{ code: string; id: string }>(
          `
            INSERT INTO quality.rejection_types (
              organization_id, code, name, active,
              created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id, source_payload
            ) VALUES ($1, $2, $3, $4, $5, $5,
              'mrm-dashboard', 'rejection_type_master', $6, $7)
            ON CONFLICT (organization_id, lower(code))
            DO UPDATE SET name = EXCLUDED.name, active = EXCLUDED.active,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              source_payload = EXCLUDED.source_payload, updated_at = now(),
              row_version = quality.rejection_types.row_version + 1
            RETURNING code, id
          `,
          [
            input.organizationId,
            code,
            requiredText(input.name, "Rejection type name"),
            input.active ?? true,
            input.actorUserId ?? null,
            `rejection_type_master:${input.organizationId}:${code.toLowerCase()}`,
            { ...input.payload, code },
          ]
        )
        return result.rows[0]!
      })
    },

    async upsertRejectionReason(input: {
      rejectDuplicates?: boolean
      active?: boolean
      actorUserId?: string | null
      code: string
      name: string
      organizationId: string
      payload: Record<string, unknown>
    }) {
      return transaction(pool, async (client) => {
        await assertMasterAvailable(
          client,
          input,
          "quality.rejection_reasons",
          "lower(btrim(name)) = lower(btrim($2)) OR ($3 <> '' AND lower(code) = lower($3))",
          [input.name, input.code.trim()]
        )
        const rejectionTypeId = await legacyRejectionTypeId(
          client,
          input.organizationId
        )
        const code = await generatedQualityMasterCode(
          client,
          input.organizationId,
          input.code,
          "rejection-reason",
          input.name
        )
        const result = await client.query<{ code: string; id: string }>(
          `
            INSERT INTO quality.rejection_reasons (
              organization_id, rejection_type_id, code, name, active,
              created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id, source_payload
            ) VALUES ($1, $2, $3, $4, $5, $6, $6,
              'mrm-dashboard', 'rejection_reason_master', $7, $8)
            ON CONFLICT (rejection_type_id, code)
            DO UPDATE SET name = EXCLUDED.name, active = EXCLUDED.active,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              source_payload = EXCLUDED.source_payload, updated_at = now(),
              row_version = quality.rejection_reasons.row_version + 1
            RETURNING code, id
          `,
          [
            input.organizationId,
            rejectionTypeId,
            code,
            requiredText(input.name, "Rejection reason name"),
            input.active ?? true,
            input.actorUserId ?? null,
            `rejection_reason_master:${input.organizationId}:${code.toLowerCase()}`,
            { ...input.payload, code },
          ]
        )
        return result.rows[0]!
      })
    },

    async upsertRejectionRemark(input: {
      rejectDuplicates?: boolean
      active?: boolean
      actorUserId?: string | null
      code: string
      organizationId: string
      payload: Record<string, unknown>
      remark: string
    }) {
      return transaction(pool, async (client) => {
        await assertMasterAvailable(
          client,
          input,
          "quality.rejection_remarks",
          "lower(btrim(remark)) = lower(btrim($2)) OR ($3 <> '' AND lower(code) = lower($3))",
          [input.remark, input.code.trim()]
        )
        const rejectionReasonId = await legacyRejectionReasonId(
          client,
          input.organizationId
        )
        const code = await generatedQualityMasterCode(
          client,
          input.organizationId,
          input.code,
          "rejection-remark",
          input.remark
        )
        const result = await client.query<{ code: string; id: string }>(
          `
            INSERT INTO quality.rejection_remarks (
              organization_id, rejection_reason_id, code, remark, active,
              created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id, source_payload
            ) VALUES ($1, $2, $3, $4, $5, $6, $6,
              'mrm-dashboard', 'rejection_remark_master', $7, $8)
            ON CONFLICT (rejection_reason_id, code)
            DO UPDATE SET remark = EXCLUDED.remark, active = EXCLUDED.active,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              source_payload = EXCLUDED.source_payload, updated_at = now(),
              row_version = quality.rejection_remarks.row_version + 1
            RETURNING code, id
          `,
          [
            input.organizationId,
            rejectionReasonId,
            code,
            requiredText(input.remark, "Rejection remark"),
            input.active ?? true,
            input.actorUserId ?? null,
            `rejection_remark_master:${input.organizationId}:${code.toLowerCase()}`,
            { ...input.payload, code },
          ]
        )
        return result.rows[0]!
      })
    },

    async upsertQualityReference(input: {
      recordId?: string
      kind: "parameter_master" | "measuring_instrument_master"
      name: string
      active: boolean
      organizationId: string
      actorUserId?: string | null
      rejectDuplicates?: boolean
      payload: Record<string, unknown>
    }) {
      return transaction(pool, async (client) => {
        const table = input.kind === "parameter_master" ? "parameter_names" : "measuring_instruments"
        const name = requiredText(input.name, "Name")
        if (input.recordId) {
          const existing = await client.query(
            `SELECT id FROM quality.${table} WHERE organization_id = $1 AND source_id = $2
             AND lower(btrim(name)) = lower(btrim($3)) FOR UPDATE`,
            [input.organizationId, input.recordId, name]
          )
          if (!existing.rows.length) throw new ShopFloorConflictError("Master record was not found or its name was changed.")
        }
        await assertMasterAvailable(client, { ...input, rejectDuplicates: input.rejectDuplicates && !input.recordId }, `quality.${table}`,
          "lower(btrim(name)) = lower(btrim($2))", [name])
        const result = await client.query<{ id: string }>(
          `INSERT INTO quality.${table} (
            organization_id, name, active, created_by_user_id, updated_by_user_id,
            source_system, source_table, source_id, source_payload
          ) VALUES ($1, $2, $3, $4, $4, 'mrm-dashboard', $5, $6, $7)
          ON CONFLICT (organization_id, lower(btrim(name))) DO UPDATE SET
            active = EXCLUDED.active, updated_by_user_id = EXCLUDED.updated_by_user_id,
            source_payload = EXCLUDED.source_payload, updated_at = now(),
            row_version = quality.${table}.row_version + 1
          RETURNING id`,
          [input.organizationId, name, input.active, input.actorUserId ?? null,
            input.kind, randomUUID(), { name, status: input.active ? "Active" : "Inactive" }]
        )
        return result.rows[0]!
      })
    },

    async upsertParameterDefinition(input: ParameterDefinitionInput) {
      return transaction(pool, (client) =>
        writeParameterDefinition(client, input)
      )
    },

    async saveMeasuringProgramAvailability(input: {
      organizationId: string
      productionFloorCode: string
      itemUid: string
      routeCode: string
      operationSetupCode: string
      available: boolean
      actorUserId?: string | null
    }) {
      return transaction(pool, async (client) => {
        const context = await routeAndSetupFor(
          client,
          input.organizationId,
          input.itemUid,
          input.routeCode,
          input.operationSetupCode,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const result = await client.query<{ id: string }>(
          `UPDATE manufacturing.operation_setups
           SET source_payload = CASE
             WHEN jsonb_typeof(source_payload->'payload') = 'object'
             THEN jsonb_set(source_payload, '{payload,measuringProgramAvailable}', to_jsonb($1::boolean))
             ELSE jsonb_set(COALESCE(source_payload, '{}'::jsonb), '{measuringProgramAvailable}', to_jsonb($1::boolean))
           END,
             updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
           WHERE id = $3 AND organization_id = $4 AND active
           RETURNING id`,
          [input.available, input.actorUserId ?? null, context.operation_setup_id, input.organizationId]
        )
        if (!result.rows[0]) throw new ShopFloorConflictError("The selected setup is no longer available.")
        return { ...result.rows[0], available: input.available }
      })
    },

    async saveParameterSet(definitions: ParameterDefinitionInput[]) {
      if (!definitions.length)
        throw new ShopFloorConflictError("No quality parameter changes were supplied.")
      const first = definitions[0]!
      return transaction(pool, async (client) => {
        const context = await routeAndSetupFor(
          client,
          first.organizationId,
          first.itemUid,
          first.routeCode,
          first.operationSetupCode,
          normalizeProductionFloorCode(first.productionFloorCode)
        )
        const scope = [
          first.organizationId,
          first.itemUid,
          first.routeCode,
          first.operationSetupCode,
          normalizeProductionFloorCode(first.productionFloorCode),
        ].map((value) => value.trim().toLowerCase())
        const current = await client.query<{
          active: boolean
          name: string
          parameter_code: string
          sequence: number
          specification: string
        }>(
          `SELECT parameter_code, name, sequence, active,
             COALESCE(source_payload->>'specification', nominal_value::text, '') AS specification
           FROM quality.parameter_definitions
           WHERE organization_id = $1 AND operation_setup_id = $2
           FOR UPDATE`,
          [first.organizationId, context.operation_setup_id]
        )
        const existing = new Map(
          current.rows.map((row) => [
            row.parameter_code.trim().toLowerCase(),
            row,
          ])
        )
        const proposed = new Map(
          current.rows
            .filter((row) => row.active)
            .map((row) => [
              row.parameter_code.trim().toLowerCase(),
              {
                name: row.name,
                sequence: row.sequence,
                specification: row.specification,
              },
            ])
        )
        const changedCodes = new Set<string>()
        for (const definition of definitions) {
          const definitionScope = [
            definition.organizationId,
            definition.itemUid,
            definition.routeCode,
            definition.operationSetupCode,
            normalizeProductionFloorCode(definition.productionFloorCode),
          ].map((value) => value.trim().toLowerCase())
          if (definitionScope.some((value, index) => value !== scope[index])) {
            throw new ShopFloorConflictError(
              "Every parameter must belong to the selected production unit, item, option, and setup."
            )
          }
          const code = requiredText(
            definition.parameterCode,
            "Quality parameter code"
          ).toLowerCase()
          if (changedCodes.has(code))
            throw new ShopFloorConflictError("A parameter code is repeated in this save.")
          changedCodes.add(code)
          if (definition.reviseExisting && !existing.has(code)) {
            throw new ShopFloorConflictError(
              "The quality parameter to revise was not found. Reload the form."
            )
          }
          if (!definition.reviseExisting && existing.get(code)?.active) {
            throw new ShopFloorConflictError(
              "A quality parameter with this code already exists. Reload the form."
            )
          }
          if (definition.active === false) {
            if (!existing.has(code))
              throw new ShopFloorConflictError(
                "The quality parameter to remove was not found. Reload the form."
              )
            proposed.delete(code)
          } else {
            proposed.set(code, {
              name: definition.name,
              sequence: definition.sequence ?? 0,
              specification: String(
                definition.payload.specification ??
                  definition.nominalValue ??
                  ""
              ),
            })
          }
        }
        if (!proposed.size) throw new ShopFloorConflictError("Add at least one parameter row.")
        const sequences = new Set<number>()
        const combinations = new Set<string>()
        for (const row of proposed.values()) {
          if (
            !Number.isInteger(row.sequence) ||
            row.sequence < 1 ||
            sequences.has(row.sequence)
          ) {
            throw new ShopFloorConflictError(
              "Step numbers must be unique for this item, option, and setup."
            )
          }
          sequences.add(row.sequence)
          const combination = `${row.name.trim().toLowerCase()}|${row.specification.trim().toLowerCase()}`
          if (combinations.has(combination)) {
            throw new ShopFloorConflictError(
              "The same parameter and specification cannot be repeated for one item, option, and setup."
            )
          }
          combinations.add(combination)
        }
        for (const definition of definitions) {
          await writeParameterDefinition(client, definition, true)
        }
        const refresh = await queueDashboardRefresh(
          client,
          first.organizationId
        )
        return { rowsUpdated: definitions.length, ...refresh }
      })
    },

    async recordFirstPieceInspection(input: {
      actorUserId?: string | null
      approvedBy?: string | null
      correctionReason?: string | null
      dimensions: Array<{
        parameterCode: string
        parameterName?: string | null
        readings: Array<boolean | number | string | null>
      }>
      inspectedAt: string
      inspectionKey: string
      jobCardNumber: string
      machineNumber?: string | null
      notes?: string | null
      operationSetupCode: string
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
      status: string
    }) {
      return transaction(pool, async (client) => {
        const inspectionKey = requiredText(
          input.inspectionKey,
          "First-piece inspection key"
        )
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.first-piece'), hashtext(lower($1)))",
          [inspectionKey]
        )
        const existing = await client.query<{
          id: string
          machine_id: string | null
          operation_setup_id: string
          snapshot: Record<string, unknown>
          source_payload: Record<string, unknown>
          notes: string | null
          work_order_id: string
        }>(
          `
            SELECT inspection.id, inspection.work_order_id,
              inspection.operation_setup_id, inspection.machine_id,
              inspection.source_payload, inspection.notes,
              to_jsonb(inspection) AS snapshot
            FROM quality.first_piece_inspections inspection
            JOIN manufacturing.operation_setups setup
              ON setup.id = inspection.operation_setup_id
            JOIN manufacturing.route_options route
              ON route.id = setup.route_option_id
            JOIN manufacturing.production_floors floor
              ON floor.id = route.production_floor_id
            WHERE inspection.organization_id = $1
              AND lower(inspection.check_key) = lower($2)
              AND floor.code = $3 AND inspection.reversed_at IS NULL
            FOR UPDATE OF inspection
          `,
          [input.organizationId, inspectionKey,
            normalizeProductionFloorCode(input.productionFloorCode)]
        )
        const previous = existing.rows[0]
        // Same readings and no correction: the report is already saved. The note may differ
        // when an approval refused as late is pressed again with the reason typed in Remark;
        // that reason goes on the approval, not into a correction of the report.
        if (previous && !input.correctionReason &&
          sameQualityReadings(payloadRows(previous.source_payload?.dimensions), input.dimensions)) {
          return { id: previous.id }
        }
        const context = previous ?? await qualityContextFor(
          client, input.organizationId, input.jobCardNumber,
          input.operationSetupCode,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const machineId = previous ? previous.machine_id : await machineIdFor(
          client, input.organizationId, input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const taskAssignedAt = String(input.payload.taskAssignedAt ?? "").trim()
        // A saved task can outlive its assignment. Historical reports still belong
        // before release/replacement; corrections retain the saved report's context.
        if (!previous && taskAssignedAt) {
          const request = await client.query<{ id: string }>(
            `SELECT request.id
             FROM manufacturing.shop_floor_stage_events request
             JOIN manufacturing.shop_floor_setup_state state ON state.id = request.setup_state_id
             WHERE request.organization_id = $1 AND state.work_order_id = $2
               AND state.operation_setup_id = $3 AND request.machine_id = $4
               AND request.to_stage = 'setting' AND request.reversed_at IS NULL
               AND request.occurred_at = migration.try_timestamptz($5)
             ORDER BY request.id DESC LIMIT 1 FOR UPDATE OF state`,
            [input.organizationId, context.work_order_id, context.operation_setup_id,
              machineId, taskAssignedAt]
          )
          const open = request.rows[0] && await client.query<{ task_open: boolean }>(
            `SELECT request.occurred_at <= COALESCE(migration.try_timestamptz($2), now())
               AND NOT EXISTS (
                 SELECT 1 FROM manufacturing.shop_floor_stage_events event
                 WHERE event.setup_state_id = request.setup_state_id
                   AND event.machine_id = request.machine_id AND event.reversed_at IS NULL
                   AND event.occurred_at >= request.occurred_at
                   AND event.occurred_at <= COALESCE(migration.try_timestamptz($2), now())
                   AND ((event.to_stage IN ('planned', 'item_complete')
                       AND event.occurred_at < COALESCE(migration.try_timestamptz($2), now()))
                     OR (event.to_stage = 'setting'
                       AND (event.occurred_at, event.id) > (request.occurred_at, request.id)))
               ) AND NOT EXISTS (
                 SELECT 1 FROM quality.first_piece_inspections inspection
                 WHERE inspection.work_order_id = $3 AND inspection.operation_setup_id = $4
                   AND inspection.machine_id = request.machine_id AND inspection.reversed_at IS NULL
                   AND lower(inspection.status) IN ('approved', 'ok')
                   AND (NULLIF(inspection.source_payload->>'taskAssignedAt', '') IS NULL
                     OR migration.try_timestamptz(inspection.source_payload->>'taskAssignedAt') = request.occurred_at)
                   AND inspection.inspected_at >= request.occurred_at
                   AND inspection.inspected_at <= COALESCE(migration.try_timestamptz($2), now())
               ) AS task_open
             FROM manufacturing.shop_floor_stage_events request WHERE request.id = $1`,
            [request.rows[0].id, input.inspectedAt, context.work_order_id, context.operation_setup_id]
          )
          if (!open?.rows[0]?.task_open) {
            throw new ShopFloorConflictError("This first-piece task is no longer pending. Refresh the Quality tasks before submitting.")
          }
        }
        const correctionReason = previous
          ? requiredText(input.correctionReason, "Correction reason")
          : null
        const sourcePayload = previous
          ? {
              ...payloadRecord(previous.source_payload),
              dimensions: input.payload.dimensions,
              notes: input.notes ?? "",
              remark: input.notes ?? "",
              correctionHistory: [
                ...correctionHistory(payloadRecord(previous.source_payload)),
                { at: new Date().toISOString(), reason: correctionReason,
                  actorUserId: input.actorUserId ?? null },
              ],
            }
          : input.payload
        const result = previous
          ? await client.query<{ id: string }>(
              `
                UPDATE quality.first_piece_inspections
                SET notes = $1, source_payload = $2
                WHERE id = $3 RETURNING id
              `,
              [
                input.notes ?? null,
                sourcePayload,
                previous.id,
              ]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO quality.first_piece_inspections (
                  organization_id, work_order_id, operation_setup_id,
                  machine_id, inspected_at, status, inspector_user_id,
                  legacy_inspector, notes, check_key, source_system,
                  source_table, source_id, source_payload
                )
                VALUES ($1, $2, $3, $4,
                  COALESCE(migration.try_timestamptz($5), now()), $6, $7, $8,
                  $9, $10, 'mrm-dashboard', 'first_piece_inspection_report',
                  $11, $12)
                RETURNING id
              `,
              [
                input.organizationId,
                context.work_order_id,
                context.operation_setup_id,
                machineId,
                input.inspectedAt,
                requiredText(input.status, "Inspection status"),
                input.actorUserId ?? null,
                input.approvedBy ?? null,
                input.notes ?? null,
                inspectionKey,
                randomUUID(),
                sourcePayload,
              ]
            )
        const dimensions = await replaceFirstPieceReadings(client, {
          correcting: Boolean(previous),
          dimensions: input.dimensions,
          inspectionId: result.rows[0]!.id,
          operationSetupId: context.operation_setup_id,
          organizationId: input.organizationId,
        })
        await client.query(
          `UPDATE quality.first_piece_inspections SET source_payload = $2 WHERE id = $1`,
          [result.rows[0]!.id, { ...sourcePayload, dimensions: dimensions.map((dimension, index) => ({
            ...payloadRows(sourcePayload.dimensions)[index], ...dimension,
          })) }]
        )
        if (previous && correctionReason) {
          const updated = await client.query<{ snapshot: Record<string, unknown> }>(
            `SELECT to_jsonb(first_piece_inspections) AS snapshot
             FROM quality.first_piece_inspections WHERE id = $1`,
            [previous.id]
          )
          await auditQualityCorrection(client, {
            actorUserId: input.actorUserId,
            after: updated.rows[0]!.snapshot,
            before: previous.snapshot,
            organizationId: input.organizationId,
            reason: correctionReason,
            targetId: previous.id,
            targetTable: "first_piece_inspections",
          })
          await queueDashboardRefresh(client, input.organizationId)
        }
        return result.rows[0]!
      })
    },

    async recordHourlyCheck(input: {
      actorUserId?: string | null
      checkKey: string
      checkedAt: string
      checkedBy?: string | null
      correctionReason?: string | null
      jobCardNumber: string
      machineNumber?: string | null
      operationSetupCode: string
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
      readings: Array<{
        actualReading: boolean | number | string | null
        parameterCode: string
        parameterName?: string | null
        result?: string | null
      }>
      status: string
    }) {
      return transaction(pool, async (client) => {
        const checkKey = requiredText(input.checkKey, "Hourly check key")
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.hourly'), hashtext(lower($1)))",
          [checkKey]
        )
        const existing = await client.query<{
          id: string
          machine_id: string | null
          operation_setup_id: string
          snapshot: Record<string, unknown>
          source_payload: Record<string, unknown>
          status: string
          work_order_id: string
        }>(
          `
            SELECT check_row.id, check_row.status, check_row.work_order_id,
              check_row.operation_setup_id, check_row.machine_id,
              check_row.source_payload, to_jsonb(check_row) AS snapshot
            FROM quality.hourly_checks check_row
            JOIN manufacturing.operation_setups setup
              ON setup.id = check_row.operation_setup_id
            JOIN manufacturing.route_options route
              ON route.id = setup.route_option_id
            JOIN manufacturing.production_floors floor
              ON floor.id = route.production_floor_id
            WHERE check_row.organization_id = $1
              AND lower(check_row.check_key) = lower($2)
              AND floor.code = $3 AND check_row.reversed_at IS NULL
            FOR UPDATE OF check_row
          `,
          [input.organizationId, checkKey,
            normalizeProductionFloorCode(input.productionFloorCode)]
        )
        const previous = existing.rows[0]
        if (previous && !input.correctionReason &&
          sameQualityReadings(payloadRows(previous.source_payload?.readings), input.readings) &&
          payloadRows(previous.source_payload?.readings).every((row, index) =>
            String(row.remark ?? "") === String(payloadRows(input.payload.readings)[index]?.remark ?? "")
          )) {
          return { id: previous.id }
        }
        const context = previous ?? await qualityContextFor(
          client, input.organizationId, input.jobCardNumber,
          input.operationSetupCode,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const machineId = previous ? previous.machine_id : await machineIdFor(
          client, input.organizationId, input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const completed = previous && !["draft", "in progress", "pending"].includes(
          previous.status.trim().toLowerCase()
        )
        const correctionReason = completed
          ? requiredText(input.correctionReason, "Correction reason")
          : null
        const sourcePayload = completed
          ? {
              ...payloadRecord(previous.source_payload),
              readings: input.payload.readings,
              correctionHistory: [
                ...correctionHistory(payloadRecord(previous.source_payload)),
                { at: new Date().toISOString(), reason: correctionReason,
                  actorUserId: input.actorUserId ?? null },
              ],
            }
          : input.payload
        const result = completed
          ? await client.query<{ id: string }>(
              `UPDATE quality.hourly_checks SET source_payload = $1
               WHERE id = $2 RETURNING id`,
              [sourcePayload, previous.id]
            )
          : previous
          ? await client.query<{ id: string }>(
              `
                UPDATE quality.hourly_checks
                SET machine_id = $1,
                  checked_at = COALESCE(migration.try_timestamptz($2), now()),
                  status = $3, checker_user_id = $4, legacy_checker = $5,
                  source_payload = $6
                WHERE id = $7 RETURNING id
              `,
              [
                machineId,
                input.checkedAt,
                requiredText(input.status, "Hourly check status"),
                input.actorUserId ?? null,
                input.checkedBy ?? null,
                sourcePayload,
                previous.id,
              ]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO quality.hourly_checks (
                  organization_id, work_order_id, operation_setup_id,
                  machine_id, checked_at, status, checker_user_id,
                  legacy_checker, check_key, source_system, source_table,
                  source_id, source_payload
                )
                VALUES ($1, $2, $3, $4,
                  COALESCE(migration.try_timestamptz($5), now()), $6, $7, $8,
                  $9, 'mrm-dashboard', 'hourly_quality_check', $10, $11)
                RETURNING id
              `,
              [
                input.organizationId,
                context.work_order_id,
                context.operation_setup_id,
                machineId,
                input.checkedAt,
                requiredText(input.status, "Hourly check status"),
                input.actorUserId ?? null,
                input.checkedBy ?? null,
                checkKey,
                randomUUID(),
                sourcePayload,
              ]
            )
        const readings = await replaceHourlyReadings(client, {
          correcting: Boolean(completed),
          hourlyCheckId: result.rows[0]!.id,
          operationSetupId: context.operation_setup_id,
          organizationId: input.organizationId,
          readings: input.readings,
        })
        await client.query(
          `UPDATE quality.hourly_checks SET source_payload = $2,
             status = $3 WHERE id = $1`,
          [result.rows[0]!.id, {
            ...sourcePayload,
            okCount: readings.filter((reading) => reading.result === "OK").length,
            ngCount: readings.filter((reading) => reading.result === "Not OK").length,
            readings: readings.map((reading, index) => ({
              ...payloadRows(sourcePayload.readings)[index], ...reading,
              remark: payloadRows(input.payload.readings)[index]?.remark ?? "",
            })),
          }, completed
            ? readings.some((reading) => reading.result === "Not OK") ? "Not OK" : "OK"
            : requiredText(input.status, "Hourly check status")]
        )
        if (completed && correctionReason) {
          const updated = await client.query<{ snapshot: Record<string, unknown> }>(
            `SELECT to_jsonb(hourly_checks) AS snapshot
             FROM quality.hourly_checks WHERE id = $1`,
            [previous.id]
          )
          await auditQualityCorrection(client, {
            actorUserId: input.actorUserId,
            after: updated.rows[0]!.snapshot,
            before: previous.snapshot,
            organizationId: input.organizationId,
            reason: correctionReason,
            targetId: previous.id,
            targetTable: "hourly_checks",
          })
        }
        return result.rows[0]!
      })
    },

    async upsertSetupChecklistTemplate(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      active?: boolean
      code: string
      items: ChecklistItemInput[]
      name: string
      organizationId: string
      payload: Record<string, unknown>
      productionFloorCode?: string
      revision: number
    }) {
      return transaction(pool, async (client) => {
        const productionFloorCode = normalizeProductionFloorCode(input.productionFloorCode)
        const floor = await client.query<{ id: string }>(
          "SELECT id FROM manufacturing.production_floors WHERE organization_id = $1 AND code = $2",
          [input.organizationId, productionFloorCode]
        )
        const productionFloorId = floor.rows[0]?.id
        if (!productionFloorId) throw new ShopFloorConflictError("Setup checklist production unit was not found.")
        const code = await generatedQualityMasterCode(
          client,
          input.organizationId,
          input.code,
          "setup-checklist",
          input.name,
          productionFloorId
        )
        const priorTemplate = await client.query<{ id: string }>(
          `SELECT template.id FROM quality.setup_checklist_templates template
           WHERE template.organization_id = $1 AND template.production_floor_id = $2
             AND template.code = $3 AND template.revision = $4
           FOR UPDATE OF template`,
          [input.organizationId, productionFloorId, code, input.revision]
        )
        const used = priorTemplate.rows[0] ? await client.query<{ used: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM quality.setup_checklist_sessions session
                          WHERE session.template_id = $1)
             OR EXISTS (SELECT 1 FROM manufacturing.shop_floor_setup_state state
                        WHERE state.setup_checklist_template_id = $1 AND state.active) AS used`,
          [priorTemplate.rows[0].id]
        ) : { rows: [] }
        if (used.rows[0]?.used) {
          throw new ShopFloorConflictError("This checklist is already used by setup work. Create a new checklist and assign it to the relevant machines.")
        }
        await assertMasterAvailable(
          client,
          input,
          "quality.setup_checklist_template_items",
          "template_id IN (SELECT id FROM quality.setup_checklist_templates WHERE organization_id = $1 AND code = $2 AND revision = $3 AND production_floor_id = $6) AND (sequence = ANY($4::integer[]) OR item_key = ANY($5::text[]))",
          [
            code,
            input.revision,
            input.items.map((item) => item.sequence),
            input.items.map((item) => item.itemKey),
            productionFloorId,
          ]
        )
        const payload = {
          ...input.payload,
          checklistCode: code,
          version: code,
          productionFloorCode,
          section: "Setting",
        }
        const result = await client.query<{ code: string; id: string }>(
          `
            INSERT INTO quality.setup_checklist_templates (
              organization_id, code, name, revision, active,
              created_by_user_id, updated_by_user_id, source_system,
              source_table, source_id, source_payload, production_floor_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $6, 'mrm-dashboard',
              'setup_checklist_master', $7, $8, $9)
            ON CONFLICT (organization_id, production_floor_id, code, revision)
            DO UPDATE SET name = EXCLUDED.name, active = EXCLUDED.active,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              source_payload = EXCLUDED.source_payload,
              updated_at = now(), row_version = quality.setup_checklist_templates.row_version + 1
            RETURNING code, id
          `,
          [
            input.organizationId,
            code,
            requiredText(input.name, "Setup checklist name"),
            input.revision,
            input.active ?? true,
            input.actorUserId ?? null,
            randomUUID(),
            payload,
            productionFloorId,
          ]
        )
        await upsertChecklistItems(client, {
          actorUserId: input.actorUserId,
          items: input.items,
          organizationId: input.organizationId,
          payload,
          templateId: result.rows[0]!.id,
        })
        return result.rows[0]!
      })
    },

    async saveSetupChecklistSession(input: {
      actorUserId?: string | null
      completedAt?: string | null
      completedBy?: string | null
      jobCardNumber: string
      machineNumber?: string | null
      operationSetupCode: string
      organizationId: string
      payload: Record<string, unknown>
      phase: "end" | "start"
      productionFloorCode?: string
      results: ResultInput[]
      sessionKey: string
      status: string
      templateCode: string
    }) {
      if (input.phase === "start") {
        throw new ShopFloorConflictError("Use a Setting checklist only. Refresh the checklist page.")
      }
      return transaction(pool, async (client) => {
        const sessionKey = requiredText(
          input.sessionKey,
          "Setup checklist session key"
        )
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.setup-checklist'), hashtext(lower($1)))",
          [sessionKey]
        )
        const context = await qualityContextFor(
          client,
          input.organizationId,
          input.jobCardNumber,
          input.operationSetupCode,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        const machineId = await machineIdFor(
          client,
          input.organizationId,
          input.machineNumber,
          normalizeProductionFloorCode(input.productionFloorCode)
        )
        if (!machineId) throw new ShopFloorConflictError("A machine is required for the setup checklist.")
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('quality.machine-setup-checklist'), hashtext($1))",
          [machineId]
        )
        const resolved = await resolveSetupChecklistTemplate(client, {
          organizationId: input.organizationId,
          productionFloorCode: normalizeProductionFloorCode(input.productionFloorCode),
          machineId, workOrderId: context.work_order_id,
          operationSetupId: context.operation_setup_id,
        })
        if (!resolved?.pinnedAt) {
          throw new ShopFloorConflictError("Record RM at Machine before completing the Setting checklist.")
        }
        if (resolved.sessionKey !== sessionKey) {
          throw new ShopFloorConflictError("This setup task has changed. Reopen its current checklist before saving.")
        }
        if (!resolved.templateId || !resolved.templateCode) {
          throw new ShopFloorConflictError("No setup checklist is assigned to this machine. Ask the master-data owner to assign one.")
        }
        if (requiredText(input.templateCode, "Setup checklist template").toLowerCase()
          !== resolved.templateCode.toLowerCase()) {
          throw new ShopFloorConflictError("This task uses a different checklist. Refresh it before saving.")
        }
        const template = await client.query<{ id: string }>(
          `
            SELECT id FROM quality.setup_checklist_templates
            WHERE organization_id = $1 AND id = $2
              AND production_floor_id = (
                SELECT id FROM manufacturing.production_floors
                WHERE organization_id = $1 AND code = $3
              )
            FOR SHARE
          `,
          [
            input.organizationId,
            resolved.templateId,
            normalizeProductionFloorCode(input.productionFloorCode),
          ]
        )
        if (!template.rows[0]) {
          throw new ShopFloorConflictError("Setup checklist template was not found.")
        }
        const existing = await client.query<{
          id: string; template_id: string; machine_id: string | null
          items_snapshot: SetupChecklistSnapshotItem[]
          source_payload: unknown
        }>(
          `
            SELECT id, template_id, machine_id, items_snapshot, source_payload FROM quality.setup_checklist_sessions
            WHERE organization_id = $1 AND lower(session_key) = lower($2)
              AND operation_setup_id = $3
              AND reversed_at IS NULL FOR UPDATE
          `,
          [input.organizationId, sessionKey, context.operation_setup_id]
        )
        if (existing.rows[0] && (existing.rows[0].template_id !== resolved.templateId
          || existing.rows[0].machine_id !== machineId)) {
          throw new ShopFloorConflictError("A saved checklist cannot be moved to a different template or machine.")
        }
        const itemsSnapshot = existing.rows[0]?.items_snapshot.length
          ? existing.rows[0].items_snapshot
          : await setupChecklistSnapshot(client, resolved.templateId)
        if (!itemsSnapshot.length) throw new ShopFloorConflictError("The assigned setup checklist has no active points.")
        const previousItems = payloadRows(payloadRecord(existing.rows[0]?.source_payload).items)
        const previousAnswers = existing.rows[0] ? await client.query<{
          template_item_id: string
          response_boolean: boolean | null
          response_numeric: string | null
          response_text: string | null
          notes: string | null
        }>(
          `SELECT template_item_id, response_boolean, response_numeric::text, response_text, notes
           FROM quality.setup_checklist_results WHERE session_id = $1 AND phase = 'end'`,
          [existing.rows[0].id]
        ) : { rows: [] }
        const answersByItem = new Map(previousAnswers.rows.map((answer) => [answer.template_item_id, answer]))
        const sourcePayload = {
          ...input.payload,
          masterVersion: resolved.templateCode,
          checklistCode: resolved.templateCode,
          sessionId: sessionKey,
          items: itemsSnapshot.map((point) => {
            const previousPoint = previousItems.find((item) => item.itemKey === point.itemKey
              || Number(item.sequence) === point.sequence)
            const previousAnswer = answersByItem.get(point.itemId)
            const submitted = input.results.find((answer) => answer.itemKey.toLowerCase() === point.itemKey.toLowerCase())
              ?? input.results.find((answer) => answer.sequence === point.sequence
                && (!answer.itemPrompt || answer.itemPrompt.toLowerCase() === point.checkPoint.toLowerCase()))
            return {
              ...previousPoint,
              ...point,
              required: point.required ? "Yes" : "No",
              ...(previousAnswer ? {
                endValue: relationalValue({ booleanValue: previousAnswer.response_boolean,
                  numericValue: previousAnswer.response_numeric, textValue: previousAnswer.response_text }),
                endItemRemark: previousAnswer.notes ?? "",
              } : {}),
              ...(submitted ? { endValue: submitted.value, endItemRemark: submitted.notes ?? "" } : {}),
            }
          }),
        }
        const completedAt =
          input.phase === "end" && input.status.trim().toLowerCase() === "completed"
            ? input.completedAt || new Date().toISOString()
            : null
        const result = existing.rows[0]
          ? await client.query<{ id: string }>(
              `
                UPDATE quality.setup_checklist_sessions
                SET status = $1,
                  completed_at = migration.try_timestamptz($2),
                  completed_by_user_id = $3, legacy_completer = $4,
                  source_payload = $5, items_snapshot = $7
                WHERE id = $6 RETURNING id
              `,
              [
                requiredText(input.status, "Setup checklist status"),
                completedAt,
                input.actorUserId ?? null,
                input.completedBy ?? null,
                sourcePayload,
                existing.rows[0].id,
                JSON.stringify(itemsSnapshot),
              ]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO quality.setup_checklist_sessions (
                  organization_id, template_id, work_order_id,
                  operation_setup_id, machine_id, status, completed_at,
                  completed_by_user_id, legacy_completer, session_key,
                  source_system, source_table, source_id, source_payload, items_snapshot
                )
                VALUES ($1, $2, $3, $4, $5, $6,
                  migration.try_timestamptz($7), $8, $9, $10,
                  'mrm-dashboard', 'setup_checklist_session', $11, $12, $13)
                RETURNING id
              `,
              [
                input.organizationId,
                template.rows[0].id,
                context.work_order_id,
                context.operation_setup_id,
                machineId,
                requiredText(input.status, "Setup checklist status"),
                completedAt,
                input.actorUserId ?? null,
                input.completedBy ?? null,
                sessionKey,
                randomUUID(),
                sourcePayload,
                JSON.stringify(itemsSnapshot),
              ]
            )
        for (const itemResult of input.results) {
          const key = requiredText(itemResult.itemKey, "Checklist item key").toLowerCase()
          const item = itemsSnapshot.find((point) => point.itemKey.toLowerCase() === key)
            ?? itemsSnapshot.find((point) => point.sequence === itemResult.sequence
              && (!itemResult.itemPrompt || point.checkPoint.toLowerCase() === itemResult.itemPrompt.toLowerCase()))
          if (!item) {
            throw new ShopFloorConflictError(
              `Setup checklist item ${itemResult.itemKey} was not found.`
            )
          }
          const columns = resultValueColumns(itemResult.value)
          await client.query(
            `
              INSERT INTO quality.setup_checklist_results (
                organization_id, session_id, template_item_id, response_text,
                response_numeric, response_boolean, passed, notes,
                recorded_by_user_id, phase
              )
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
              ON CONFLICT (session_id, template_item_id, phase)
              DO UPDATE SET response_text = EXCLUDED.response_text,
                response_numeric = EXCLUDED.response_numeric,
                response_boolean = EXCLUDED.response_boolean,
                passed = EXCLUDED.passed, notes = EXCLUDED.notes,
                recorded_at = now(),
                recorded_by_user_id = EXCLUDED.recorded_by_user_id
            `,
            [
              input.organizationId,
              result.rows[0]!.id,
              item.itemId,
              columns.textValue,
              columns.numericValue,
              columns.booleanValue,
              itemResult.passed ?? null,
              itemResult.notes ?? null,
              input.actorUserId ?? null,
              input.phase,
            ]
          )
        }
        if (input.phase === "end" && input.status.trim().toLowerCase() === "completed") {
          await assertSettingChecklistComplete(client, template.rows[0].id, result.rows[0]!.id)
        }
        return result.rows[0]!
      })
    },
  }
}
