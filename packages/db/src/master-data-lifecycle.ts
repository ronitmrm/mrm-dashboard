import { randomUUID } from "node:crypto"

import type { PoolClient } from "pg"

import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { retireMachine, type MachineRetirement } from "./machine-retirement"
import { applyMasterTextReferences, masterTextReferences } from "./master-text-references"
import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"

const masterTargets = {
  commercial_application: ["catalog", "website_applications", "id"],
  commercial_category: ["catalog", "item_categories", "id"],
  commercial_certification: ["catalog", "website_certifications", "id"],
  commercial_machine_type: ["catalog", "machine_types", "id"],
  commercial_material_grade: ["catalog", "material_grades", "id"],
  commercial_process: ["catalog", "design_processes", "id"],
  commercial_rod_type: ["catalog", "rod_types", "id"],
  commercial_rod_size: ["catalog", "rod_sizes", "id"],
  commercial_subcategory: ["catalog", "item_subcategories", "id"],
  commercial_website_field: ["catalog", "website_field_options", "id"],
  commercial_commercial_term: ["sales", "commercial_terms", "id"],
  commercial_material_rate: ["sales", "material_rates", "id"],
  commercial_packaging: ["sales", "packaging_options", "id"],
  commercial_quote_term: ["sales", "quote_term_templates", "id"],
  commercial_shipping: ["sales", "shipping_terms", "id"],
  cycle: ["manufacturing", "operation_cycle_standards", "source_id"],
  hr_department: ["recruitment", "departments", "id"],
  hr_designation: ["recruitment", "designations", "id"],
  hr_job_template: ["recruitment", "requirement_templates", "id"],
  machine_master: ["catalog", "machines", "source_id"],
  maintenance_checklist_master: ["maintenance", "checklist_items", "source_id"],
  maintenance_master: ["maintenance", "definitions", "source_id"],
  quality_parameter_master: ["quality", "parameter_definitions", "source_id"],
  parameter_master: ["quality", "parameter_names", "source_id"],
  measuring_instrument_master: ["quality", "measuring_instruments", "source_id"],
  rejection_reason_master: ["quality", "rejection_reasons", "source_id"],
  rejection_remark_master: ["quality", "rejection_remarks", "source_id"],
  rejection_type_master: ["quality", "rejection_types", "source_id"],
  route: ["manufacturing", "operation_setups", "source_id"],
  setup_name_master: ["manufacturing", "setup_names", "source_id"],
  setup_checklist_master: [
    "quality",
    "setup_checklist_template_items",
    "source_id",
  ],
  store_asset_name: ["store", "asset_names", "id"],
  store_category: ["store", "asset_categories", "id"],
  store_item_type: ["store", "item_types", "id"],
  store_location: ["store", "locations", "id"],
  store_make_model: ["store", "make_models", "id"],
  store_subcategory: ["store", "asset_subcategories", "id"],
  store_supplier: ["store", "suppliers", "id"],
  store_supplier_price: ["store", "supplier_prices", "id"],
  store_vendor: ["store", "vendors", "id"],
  tooling: ["manufacturing", "operation_tooling", "source_id"],
} as const satisfies Record<
  string,
  readonly [string, string, "id" | "source_id"]
>

const renamableMasterColumns: Partial<
  Record<keyof typeof masterTargets, string>
> = {
  commercial_application: "name",
  commercial_category: "name",
  commercial_certification: "name",
  commercial_commercial_term: "name",
  commercial_machine_type: "name",
  commercial_material_grade: "name",
  commercial_packaging: "name",
  commercial_process: "name",
  commercial_quote_term: "label",
  commercial_rod_type: "name",
  commercial_rod_size: "name",
  commercial_shipping: "name",
  commercial_subcategory: "name",
  commercial_website_field: "option_value",
  setup_name_master: "name",
}

export type MasterDataKind = keyof typeof masterTargets

export type MasterRecordAccess = {
  kind: MasterDataKind
  productionFloorCode: string | null
  termType: string | null
}

async function authorizeMasterRecord(
  client: PoolClient,
  kind: MasterDataKind,
  snapshot: unknown,
  authorize?: (record: MasterRecordAccess) => Promise<unknown>
) {
  if (!authorize) return
  const record = snapshot && typeof snapshot === "object" ? snapshot as Record<string, unknown> : {}
  let productionFloorCode: string | null = null
  if (kind === "setup_checklist_master") {
    const floor = await client.query<{ code: string }>(
      `SELECT floor.code FROM quality.setup_checklist_templates template
       JOIN manufacturing.production_floors floor ON floor.id = template.production_floor_id
       WHERE template.id = $1`,
      [record.template_id]
    )
    productionFloorCode = floor.rows[0]?.code ?? null
  } else {
    const floor = typeof record.production_floor_id === "string"
      ? await client.query<{ code: string }>(
          "SELECT code FROM manufacturing.production_floors WHERE id = $1",
          [record.production_floor_id]
        )
      : typeof record.route_option_id === "string"
        ? await client.query<{ code: string }>(
            `SELECT floor.code FROM manufacturing.route_options route
             JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
             WHERE route.id = $1`,
            [record.route_option_id]
          )
        : typeof record.operation_setup_id === "string"
          ? await client.query<{ code: string }>(
              `SELECT floor.code FROM manufacturing.operation_setups setup
               JOIN manufacturing.route_options route ON route.id = setup.route_option_id
               JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
               WHERE setup.id = $1`,
              [record.operation_setup_id]
            )
          : null
    productionFloorCode = floor?.rows[0]?.code ?? null
  }
  await authorize({ kind, productionFloorCode, termType: typeof record.term_type === "string" ? record.term_type : null })
}

export function isMasterDataKind(value: string): value is MasterDataKind {
  return value in masterTargets
}

type ReferenceColumn = {
  columnName: string
  schemaName: string
  tableName: string
}

function requiredText(value: string, label: string) {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}

function identifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`
}

function qualifiedTable(schemaName: string, tableName: string) {
  return `${identifier(schemaName)}.${identifier(tableName)}`
}

async function referenceColumns(
  client: PoolClient,
  schemaName: string,
  tableName: string
) {
  const result = await client.query<ReferenceColumn>(
    `
      SELECT referencing_namespace.nspname AS "schemaName",
        referencing_table.relname AS "tableName",
        referencing_column.attname AS "columnName"
      FROM pg_constraint foreign_key
      JOIN pg_class referenced_table
        ON referenced_table.oid = foreign_key.confrelid
      JOIN pg_namespace referenced_namespace
        ON referenced_namespace.oid = referenced_table.relnamespace
      JOIN pg_class referencing_table
        ON referencing_table.oid = foreign_key.conrelid
      JOIN pg_namespace referencing_namespace
        ON referencing_namespace.oid = referencing_table.relnamespace
      JOIN pg_attribute referencing_column
        ON referencing_column.attrelid = foreign_key.conrelid
       AND referencing_column.attnum = foreign_key.conkey[1]
      JOIN pg_attribute referenced_column
        ON referenced_column.attrelid = foreign_key.confrelid
       AND referenced_column.attnum = foreign_key.confkey[1]
      WHERE foreign_key.contype = 'f'
        AND array_length(foreign_key.conkey, 1) = 1
        AND array_length(foreign_key.confkey, 1) = 1
        AND referenced_namespace.nspname = $1
        AND referenced_table.relname = $2
        AND referenced_column.attname = 'id'
      ORDER BY referencing_namespace.nspname, referencing_table.relname,
        referencing_column.attname
    `,
    [schemaName, tableName]
  )
  return result.rows
}

async function masterRow(
  client: PoolClient,
  target: (typeof masterTargets)[MasterDataKind],
  organizationId: string,
  recordId: string
) {
  const [schemaName, tableName, lookupColumn] = target
  const result = await client.query<{ id: string; snapshot: Record<string, unknown> }>(
    `SELECT target.id, to_jsonb(target) AS snapshot
     FROM ${qualifiedTable(schemaName, tableName)} target
     WHERE target.organization_id = $1
       AND target.${identifier(lookupColumn)}::text = $2
     FOR UPDATE`,
    [organizationId, recordId]
  )
  const row = result.rows[0]
  const payload = row?.snapshot.source_payload as Record<string, unknown> | undefined
  if (payload?.reworkJobCardNumber) throw new Error("Job-specific rework routes are managed through their Job Card, not Master Data.")
  return row
}

function validateReplacement(kind: MasterDataKind, source: Record<string, unknown>, replacement: Record<string, unknown>) {
  if (replacement.active === false) throw new Error("Select an active replacement master.")
  const scopes: Partial<Record<MasterDataKind, readonly string[]>> = {
    commercial_commercial_term: ["term_type"],
    commercial_website_field: ["field_key"],
    commercial_subcategory: ["category_id"],
    setup_name_master: ["production_floor_id"],
    machine_master: ["production_floor_id"],
    quality_parameter_master: ["operation_setup_id", "data_type"],
    setup_checklist_master: ["template_id", "response_type"],
    maintenance_checklist_master: ["definition_id", "response_type"],
    hr_job_template: ["designation_id", "combined_role_id"],
  }
  if (scopes[kind]?.some((field) => source[field] !== replacement[field])) {
    throw new Error("The replacement must have the same Production Unit, parent and field type as this master.")
  }
}

async function syncReplacementDisplayValues(
  client: PoolClient,
  kind: MasterDataKind,
  organizationId: string,
  replacementId: string
) {
  if (kind === "store_category") {
    await client.query(
      `UPDATE store.item_types item
       SET asset_category = category.name, updated_at = now()
       FROM store.asset_categories category
       WHERE item.organization_id = $1 AND category.id = $2
         AND item.asset_category_id = category.id`,
      [organizationId, replacementId]
    )
    await client.query(
      `UPDATE store.code_requests request SET requested_category = category.name
       FROM store.asset_categories category
       WHERE request.organization_id = $1 AND category.id = $2 AND request.requested_category_id = category.id`,
      [organizationId, replacementId]
    )
  }
  if (kind === "store_subcategory") {
    await client.query(
      `UPDATE store.item_types item
       SET asset_subcategory = subcategory.name,
         asset_category_id = category.id, asset_category = category.name,
         updated_at = now()
       FROM store.asset_subcategories subcategory
       JOIN store.asset_categories category ON category.id = subcategory.category_id
       WHERE item.organization_id = $1 AND subcategory.id = $2
         AND item.asset_subcategory_id = subcategory.id`,
      [organizationId, replacementId]
    )
    await client.query(
      `UPDATE store.code_requests request
       SET requested_subcategory = subcategory.name, requested_category_id = category.id, requested_category = category.name
       FROM store.asset_subcategories subcategory JOIN store.asset_categories category ON category.id = subcategory.category_id
       WHERE request.organization_id = $1 AND subcategory.id = $2 AND request.requested_subcategory_id = subcategory.id`,
      [organizationId, replacementId]
    )
  }
  if (kind === "store_asset_name") {
    await client.query(
      `UPDATE store.item_types item
       SET asset_name = asset_name.name,
         asset_subcategory_id = subcategory.id,
         asset_subcategory = subcategory.name,
         asset_category_id = category.id, asset_category = category.name,
         updated_at = now()
       FROM store.asset_names asset_name
       JOIN store.asset_subcategories subcategory ON subcategory.id = asset_name.subcategory_id
       JOIN store.asset_categories category ON category.id = subcategory.category_id
       WHERE item.organization_id = $1 AND asset_name.id = $2
         AND item.asset_name_id = asset_name.id`,
      [organizationId, replacementId]
    )
    await client.query(
      `UPDATE store.code_requests request
       SET requested_asset_name = asset_name.name, requested_subcategory_id = subcategory.id,
         requested_subcategory = subcategory.name, requested_category_id = category.id, requested_category = category.name
       FROM store.asset_names asset_name
       JOIN store.asset_subcategories subcategory ON subcategory.id = asset_name.subcategory_id
       JOIN store.asset_categories category ON category.id = subcategory.category_id
       WHERE request.organization_id = $1 AND asset_name.id = $2 AND request.requested_asset_name_id = asset_name.id`,
      [organizationId, replacementId]
    )
  }
}

export function createMasterDataLifecycleRepository(
  options: RepositoryPoolOptions
) {
  const { close, pool } = repositoryPool(options)

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [requiredText(code, "Organization code")]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async renameMaster(input: {
      authorize?: (record: MasterRecordAccess) => Promise<unknown>
      actorUserId?: string | null
      kind: MasterDataKind
      name: string
      organizationId: string
      recordId: string
    }) {
      return withTransaction(pool, async (client) => {
        const target = masterTargets[input.kind]
        const nameColumn = renamableMasterColumns[input.kind]
        if (!nameColumn)
          throw new Error("This master name cannot be changed here.")
        const recordId = requiredText(input.recordId, "Master record")
        const name = requiredText(input.name, "Master name")
        const source = await masterRow(
          client,
          target,
          input.organizationId,
          recordId
        )
        if (!source) throw new Error("Master record was not found.")
        await authorizeMasterRecord(client, input.kind, source.snapshot, input.authorize)
        const [schemaName, tableName] = target
        await client.query(
          `UPDATE ${qualifiedTable(schemaName, tableName)}
           SET ${identifier(nameColumn)} = $1,
             ${input.kind === "commercial_website_field" ? "label = $1," : ""}
             updated_at = now()
           WHERE id = $2 AND organization_id = $3`,
          [name, source.id, input.organizationId]
        )
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, before_state, after_state,
             metadata, source_system, source_table, source_id
           ) VALUES ($1, 'master_data.renamed', $2, $3, $4, $5,
             'Master name corrected', $6, $7, $8, 'mrm-dashboard',
             'master_data_lifecycle', $9)`,
          [
            input.organizationId,
            schemaName,
            tableName,
            source.id,
            input.actorUserId ?? null,
            source.snapshot,
            {
              ...((source.snapshot as Record<string, unknown>) ?? {}),
              [nameColumn]: name,
            },
            { kind: input.kind, nameColumn },
            randomUUID(),
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: source.id, renamed: true }
      })
    },

    async retireMachine(input: MachineRetirement & {
      authorize?: (record: MasterRecordAccess) => Promise<unknown>
      actorUserId?: string | null
      organizationId: string
      reason: string
      recordId: string
    }) {
      return withTransaction(pool, async (client) => {
        const reason = requiredText(input.reason, "Reason")
        const source = await masterRow(
          client,
          masterTargets.machine_master,
          input.organizationId,
          requiredText(input.recordId, "Machine")
        )
        if (!source) throw new Error("Machine was not found.")
        await authorizeMasterRecord(client, "machine_master", source.snapshot, input.authorize)
        const result = await retireMachine(client, { ...input, machineId: source.id, reason })
        await queueDashboardRefresh(client, input.organizationId)
        return result
      })
    },

    async deleteMaster(input: {
      authorize?: (record: MasterRecordAccess) => Promise<unknown>
      actorUserId?: string | null
      kind: MasterDataKind
      organizationId: string
      reason: string
      recordId: string
      replacementRecordId?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        const target = masterTargets[input.kind]
        const recordId = requiredText(input.recordId, "Master record")
        const reason = requiredText(input.reason, "Deletion reason")
        const source = await masterRow(
          client,
          target,
          input.organizationId,
          recordId
        )
        if (!source) throw new Error("Master record was not found.")
        await authorizeMasterRecord(client, input.kind, source.snapshot, input.authorize)

        const replacementRecordId = input.replacementRecordId?.trim() || null
        if (input.kind === "route") {
          const routeUsage = await client.query<{ used: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM manufacturing.route_selections WHERE route_option_id = $1)
               OR EXISTS (SELECT 1 FROM manufacturing.shop_floor_setup_state WHERE route_option_id = $1)
               OR EXISTS (SELECT 1 FROM manufacturing.production_entries WHERE route_option_id = $1)
               OR EXISTS (SELECT 1 FROM manufacturing.production_sessions WHERE route_option_id = $1) AS used`,
            [(source.snapshot as Record<string, unknown>).route_option_id]
          )
          if (routeUsage.rows[0]?.used) throw new Error("Removing or replacing a setup from a used route requires a new route option. Historical references cannot be reassigned.")
        }
        if (replacementRecordId === recordId) {
          throw new Error("Select a different replacement master.")
        }
        const replacement = replacementRecordId
          ? await masterRow(
              client,
              target,
              input.organizationId,
              replacementRecordId
            )
          : null
        if (replacementRecordId && !replacement) {
          throw new Error("Replacement master was not found.")
        }
        if (replacement) {
          await authorizeMasterRecord(client, input.kind, replacement.snapshot, input.authorize)
          validateReplacement(input.kind, source.snapshot, replacement.snapshot)
          if (input.kind === "parameter_master") {
            const conflict = await client.query(
              `SELECT 1 FROM quality.parameter_definitions old
               JOIN quality.parameter_definitions kept ON kept.operation_setup_id = old.operation_setup_id
                 AND kept.active AND old.active
                 AND lower(btrim(COALESCE(kept.source_payload->'payload'->>'specification', kept.source_payload->>'specification', kept.nominal_value::text, '')))
                   = lower(btrim(COALESCE(old.source_payload->'payload'->>'specification', old.source_payload->>'specification', old.nominal_value::text, '')))
               WHERE old.parameter_name_id = $1 AND kept.parameter_name_id = $2 LIMIT 1`,
              [source.id, replacement.id]
            )
            if (conflict.rows.length) throw new Error("This replacement would duplicate an inspection parameter with the same specification. Resolve those definitions first.")
          }
        }

        const [schemaName, tableName] = target
        const references = await referenceColumns(client, schemaName, tableName)
        const usedReferences: Array<ReferenceColumn & { count: number }> = []
        for (const reference of references) {
          const count = await client.query<{ count: string }>(
            `SELECT count(*)::text AS count
             FROM ${qualifiedTable(reference.schemaName, reference.tableName)}
             WHERE ${identifier(reference.columnName)} = $1`,
            [source.id]
          )
          const referenceCount = Number(count.rows[0]?.count ?? 0)
          if (referenceCount) {
            usedReferences.push({ ...reference, count: referenceCount })
          }
        }

        const textReferences = await masterTextReferences(client, input.kind, source.snapshot)
        const textUsageCount = await applyMasterTextReferences(client, input.organizationId, textReferences)
        const usageCount = textUsageCount + usedReferences.reduce(
          (total, reference) => total + reference.count,
          0
        )
        if (usageCount && input.kind === "route") {
          throw new Error("This route setup has linked records. Create a new option instead of deleting or replacing it.")
        }
        if (usageCount && !replacement) {
          throw new Error(
            `This master is used by ${usageCount} record${usageCount === 1 ? "" : "s"}. Select a replacement before deleting it.`
          )
        }

        if (replacement) {
          await applyMasterTextReferences(client, input.organizationId, textReferences,
            String(replacement.snapshot.option_value ?? replacement.snapshot.name ?? ""))
          if (input.kind === "store_supplier") {
            await client.query(
              `UPDATE store.supplier_prices source_price
               SET active = false, superseded_at = now()
               WHERE source_price.supplier_id = $1 AND source_price.active
                 AND EXISTS (
                   SELECT 1 FROM store.supplier_prices replacement_price
                   WHERE replacement_price.organization_id = source_price.organization_id
                     AND replacement_price.item_type_id = source_price.item_type_id
                     AND replacement_price.supplier_id = $2
                     AND replacement_price.price_type = source_price.price_type
                     AND replacement_price.active
                 )`,
              [source.id, replacement.id]
            )
          }
          if (input.kind === "store_item_type") {
            await client.query(
              `UPDATE store.supplier_prices source_price
               SET active = false, superseded_at = now()
               WHERE source_price.item_type_id = $1 AND source_price.active
                 AND EXISTS (
                   SELECT 1 FROM store.supplier_prices replacement_price
                   WHERE replacement_price.organization_id = source_price.organization_id
                     AND replacement_price.item_type_id = $2
                     AND replacement_price.supplier_id = source_price.supplier_id
                     AND replacement_price.price_type = source_price.price_type
                     AND replacement_price.active
                 )`,
              [source.id, replacement.id]
            )
            await client.query(
              `UPDATE store.documents source_drawing
               SET document_type = 'OTHER'
               WHERE source_drawing.item_type_id = $1
                 AND source_drawing.document_type = 'ASSET_DRAWING'
                 AND EXISTS (
                   SELECT 1 FROM store.documents replacement_drawing
                   WHERE replacement_drawing.organization_id = source_drawing.organization_id
                     AND replacement_drawing.item_type_id = $2
                     AND replacement_drawing.document_type = 'ASSET_DRAWING'
                 )`,
              [source.id, replacement.id]
            )
          }
          for (const reference of usedReferences) {
            if ((input.kind === "measuring_instrument_master" || input.kind === "parameter_master") &&
                reference.schemaName === "quality" &&
                reference.tableName === "parameter_definitions") {
              const parameter = input.kind === "parameter_master"
              const column = parameter ? "parameter_name_id" : "measuring_instrument_id"
              const key = parameter ? "parameterName" : "instrumentUsed"
              await client.query(
                `UPDATE quality.parameter_definitions definition
                 SET ${column} = choice.id,
                   ${parameter ? "name = choice.name," : ""}
                   source_payload = CASE
                     WHEN jsonb_typeof(definition.source_payload->'payload') = 'object'
                     THEN jsonb_set(definition.source_payload, '{payload,${key}}', to_jsonb(choice.name))
                     ELSE jsonb_set(COALESCE(definition.source_payload, '{}'::jsonb), '{${key}}', to_jsonb(choice.name))
                   END,
                   updated_at = now(), row_version = definition.row_version + 1
                 FROM quality.${parameter ? "parameter_names" : "measuring_instruments"} choice
                 WHERE choice.id = $1 AND definition.${column} = $2
                   AND definition.organization_id = $3`,
                [replacement.id, source.id, input.organizationId]
              )
              continue
            }
            if (input.kind === "setup_name_master" && reference.tableName === "operation_setups") {
              await client.query(
                `UPDATE manufacturing.operation_setups setup
                 SET setup_name_id = choice.id, operation_name = choice.name,
                   source_payload = CASE WHEN jsonb_typeof(setup.source_payload->'payload') = 'object'
                     THEN jsonb_set(setup.source_payload, '{payload,setupName}', to_jsonb(choice.name))
                     ELSE jsonb_set(COALESCE(setup.source_payload, '{}'::jsonb), '{setupName}', to_jsonb(choice.name)) END,
                   updated_at = now(), row_version = setup.row_version + 1
                 FROM manufacturing.setup_names choice
                 WHERE choice.id = $1 AND setup.setup_name_id = $2`, [replacement.id, source.id]
              )
              continue
            }
            await client.query(
              `UPDATE ${qualifiedTable(reference.schemaName, reference.tableName)}
               SET ${identifier(reference.columnName)} = $1
               WHERE ${identifier(reference.columnName)} = $2`,
              [replacement.id, source.id]
            )
          }
          await syncReplacementDisplayValues(
            client,
            input.kind,
            input.organizationId,
            replacement.id
          )
        }

        const deleted = await client.query<{ deleted: boolean }>(
          `SELECT core.delete_master_record($1, $2, $3, $4) AS deleted`,
          [schemaName, tableName, input.organizationId, source.id]
        )
        if (!deleted.rows[0]?.deleted) {
          throw new Error("Master record could not be deleted.")
        }
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, metadata, source_system,
             source_table, source_id
           ) VALUES ($1, 'master_data.deleted', $2, $3, $4, $5, $6, $7,
             'mrm-dashboard', 'master_data_lifecycle', $8)`,
          [
            input.organizationId,
            schemaName,
            tableName,
            source.id,
            input.actorUserId ?? null,
            reason,
            {
              kind: input.kind,
              previous: source.snapshot,
              references: usedReferences,
              textUsageCount,
              replacementId: replacement?.id ?? null,
              usageCount,
            },
            randomUUID(),
          ]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return {
          deleted: true,
          replacementId: replacement?.id ?? null,
          usageCount,
        }
      }).catch((error: unknown) => {
        if (error && typeof error === "object" && "code" in error && error.code === "23505") {
          throw new Error("This replacement would create conflicting linked records. Resolve the duplicate child records or select another replacement.")
        }
        throw error
      })
    },
  }
}
