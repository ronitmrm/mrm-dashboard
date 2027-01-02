import type { PoolClient } from "pg"

import type { ArtifactStorageProviderIdentifier } from "./artifacts"
import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { createDepartmentStoreRepository, findStore, moveOwnedAsset } from "./department-stores"
import { qualityParameterValuePlan } from "./quality-parameter-input"
import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import { lockToolingAllocation } from "./tooling-availability"

export const renewalStatuses = [
  "REQUESTED",
  "REJECTED",
  "APPROVED",
  "AT_VENDOR",
  "RETURNED",
  "PASSED",
  "COMPLETED",
  "CANCELLED",
  // Only for new tooling: samples being made, and samples not OK.
  "SAMPLING",
  "SAMPLE_FAILED",
] as const
export type RenewalStatus = (typeof renewalStatuses)[number]

/** RENEWAL = worn unit sent for renewal; NEW = just received unit waiting for approval. */
export type RenewalKind = "RENEWAL" | "NEW"

/** A renewal is checked first and after each supplier trip; new tooling once its samples are made. */
export function renewalAwaitsCheck(request: { kind: RenewalKind; status: RenewalStatus }) {
  return request.kind === "NEW"
    ? request.status === "SAMPLING"
    : request.status === "REQUESTED" || request.status === "RETURNED"
}

export type RenewalInputType = "number" | "text" | "pass_fail"

/** Same fields as a Quality Parameter check row. */
export type RenewalPointInput = {
  name: string
  specification: string
  instrument: string
  tolerancePlus: string
  toleranceMinus: string
  inputType: string
  remark: string
}

/** Design & Engineering measures this many sample pieces in every check. */
export const renewalSamples = [1, 2] as const

export type RenewalReading = {
  pointId: string
  /** Sample piece number; absent on checks recorded before two samples (sample 1). */
  sample?: number
  name: string
  specification?: string
  tolerancePlus?: string
  toleranceMinus?: string
  inputType?: RenewalInputType
  /** Present on readings taken before points had a specification. */
  unit?: string
  lowerLimit: number | null
  upperLimit: number | null
  value: number | string
  withinLimits: boolean
}

const renewalPointColumns = `id, name, specification, instrument,
  tolerance_plus AS "tolerancePlus", tolerance_minus AS "toleranceMinus",
  input_type AS "inputType", remark,
  lower_limit::text AS "lowerLimit", upper_limit::text AS "upperLimit"`

type RenewalPointRow = {
  id: string
  name: string
  specification: string
  instrument: string
  tolerancePlus: string
  toleranceMinus: string
  inputType: RenewalInputType
  remark: string
  lowerLimit: string | null
  upperLimit: string | null
}

const purchaseOrderSql = `purchase_order.order_number AS "purchaseOrderNumber",
  purchase_order_item.service_price::text AS "purchaseOrderPrice"`
const purchaseOrderJoin = `LEFT JOIN store.purchase_orders purchase_order
    ON purchase_order.id = request.purchase_order_id AND purchase_order.issuance_state = 'issued'
  LEFT JOIN store.repair_purchase_order_items purchase_order_item
    ON purchase_order_item.purchase_order_id = purchase_order.id`

type Actor = { organizationId: string; actorUserId: string | null }

function text(value: string | null | undefined, label: string) {
  const trimmed = value?.trim()
  if (!trimmed) throw new Error(`${label} is required.`)
  return trimmed
}

/** Validates points and works out their limits, the same way Quality Parameter checks do. */
function planRenewalPoints(input: RenewalPointInput[]) {
  if (input.length > 50) throw new Error("Use at most 50 measurement points.")
  const points = input.map((point, index) => {
    const label = `Parameter ${index + 1}`
    const plan = (() => {
      try {
        return qualityParameterValuePlan(point)
      } catch (error) {
        throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()
    return {
      sequence: index + 1,
      name: requiredText(point.name, `${label}: choose a Parameter, or clear that row`),
      specification: point.specification.trim(),
      instrument: point.instrument.trim(),
      tolerance_plus: point.tolerancePlus.trim(),
      tolerance_minus: point.toleranceMinus.trim(),
      input_type: plan.inputType,
      remark: point.remark.trim(),
      lower_limit: plan.inputType === "number" ? plan.lowerLimit ?? null : null,
      upper_limit: plan.inputType === "number" ? plan.upperLimit ?? null : null,
    }
  })
  const keys = points.map((point) => `${point.name}|${point.specification}`.toLowerCase())
  if (new Set(keys).size !== keys.length)
    throw new Error("The same parameter and specification cannot be repeated.")
  return points
}

async function replaceRenewalPoints(
  client: PoolClient,
  actor: Actor,
  itemTypeId: string,
  points: ReturnType<typeof planRenewalPoints>
) {
  await client.query(
    `DELETE FROM store.item_type_renewal_points
     WHERE organization_id = $1 AND item_type_id = $2`,
    [actor.organizationId, itemTypeId]
  )
  await client.query(
    `INSERT INTO store.item_type_renewal_points (organization_id, item_type_id,
       sequence, name, specification, instrument, tolerance_plus, tolerance_minus,
       input_type, remark, lower_limit, upper_limit, created_by_user_id)
     SELECT $1, $2, point.sequence, point.name, point.specification,
       point.instrument, point.tolerance_plus, point.tolerance_minus,
       point.input_type, point.remark, point.lower_limit, point.upper_limit, $4
     FROM jsonb_to_recordset($3::jsonb) AS point(sequence integer, name text,
       specification text, instrument text, tolerance_plus text,
       tolerance_minus text, input_type text, remark text,
       lower_limit numeric, upper_limit numeric)`,
    [actor.organizationId, itemTypeId, JSON.stringify(points), actor.actorUserId]
  )
}

/**
 * A renewed die goes back to the machine, department or vendor that had it.
 * If that holder is no longer active, the die simply stays in its store.
 */
async function returnToOriginalHolder(
  client: PoolClient,
  input: Actor & { requestId: string; completedBy: string; request: Awaited<ReturnType<typeof lockRequest>> }
) {
  const holder = await client.query<{
    type: "DEPARTMENT" | "MACHINE" | "VENDOR"
    reference: string
    vendorId: string | null
  }>(
    `SELECT request.original_holder_type AS type, request.original_holder_reference AS reference,
       vendor.id AS "vendorId"
     FROM store.renewal_requests request
     LEFT JOIN store.vendors vendor ON request.original_holder_type = 'VENDOR'
       AND vendor.organization_id = request.organization_id
       AND lower(vendor.code) = lower(request.original_holder_reference)
     WHERE request.id = $1 AND request.original_holder_type IN ('DEPARTMENT', 'MACHINE', 'VENDOR')
       AND request.original_holder_reference IS NOT NULL`,
    [input.requestId]
  )
  if (!holder.rows[0]) return
  await client.query("SAVEPOINT return_to_holder")
  try {
    await moveOwnedAsset(client, {
      actorUserId: input.actorUserId,
      assetCode: input.request.assetCode,
      holderReference: holder.rows[0].reference,
      holderType: holder.rows[0].type,
      movedBy: input.completedBy,
      organizationId: input.organizationId,
      remark: "Back to user after renewal",
      renewalRequestId: input.requestId,
      store: await findStore(client, input.organizationId, input.request.storeCode),
      vendorId: holder.rows[0].vendorId,
    })
    await client.query("RELEASE SAVEPOINT return_to_holder")
  } catch {
    await client.query("ROLLBACK TO SAVEPOINT return_to_holder")
  }
}

function requiredText(value: string, message: string) {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`${message}.`)
  return trimmed
}

function decimal(value: string, label: string) {
  const parsed = Number(value.trim())
  if (!value.trim() || !Number.isFinite(parsed))
    throw new Error(`${label} must be a number.`)
  return parsed
}

/**
 * Renewed and checked OK: the die can be used again, the renewal goes to Service History
 * and the unit goes back to its holder. Cost and supplier bill are added later.
 * A correction completes the same renewal again: no new cost, and a saved bill stays.
 */
async function completeRenewalRequest(
  client: PoolClient,
  input: Actor & {
    requestId: string
    request: Awaited<ReturnType<typeof lockRequest>>
    completedBy: string
    completedOn: string | null
  }
) {
  // The die is approved, so its PO is accepted by itself at the PO price.
  const cost = await setRenewalPurchaseOrderStatus(client, input, "Completed")
  await client.query(
    `UPDATE store.assets SET
       status = CASE WHEN current_holder_type = 'STORE' THEN 'AVAILABLE' ELSE 'ASSIGNED' END,
       updated_at = now(), updated_by_user_id = $2
     WHERE id = $1 AND status = 'UNDER_MAINTENANCE'`,
    [input.request.assetId, input.actorUserId]
  )
  const record = await client.query<{ id: string; completedOn: string }>(
    `INSERT INTO store.asset_maintenance_records (organization_id, asset_id,
       maintenance_type, completed_on, completed_by, supplier_name, work_done, remark,
       created_by_user_id, cost)
     SELECT $1, $2, 'RENEWAL', COALESCE($3::date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
       $4, $5, CASE WHEN request.maintenance_record_id IS NULL THEN request.reason
         ELSE 'Fault corrected by supplier, no extra cost' END, format('Renewal request, %s supplier trip(s)', request.trips), $6,
       CASE WHEN request.maintenance_record_id IS NULL THEN $8::numeric END
     FROM store.renewal_requests request WHERE request.id = $7
     RETURNING id, completed_on::text AS "completedOn"`,
    [input.organizationId, input.request.assetId, input.completedOn,
      text(input.completedBy, "Completed by"), input.request.supplierName,
      input.actorUserId, input.requestId, cost]
  )
  await returnToOriginalHolder(client, input)
  // The tool can be used again, also when it stays in the store.
  await queueDashboardRefresh(client, input.organizationId)
  await client.query(
    `UPDATE store.renewal_requests
     SET status = 'COMPLETED', completed_on = $3::date,
       maintenance_record_id = COALESCE(maintenance_record_id, $4),
       cost = COALESCE(cost, $6::numeric), updated_at = now(), updated_by_user_id = $5
     WHERE organization_id = $1 AND id = $2`,
    [input.organizationId, input.requestId, record.rows[0]!.completedOn, record.rows[0]!.id,
      input.actorUserId, cost]
  )
}

/** Closes or reopens the renewal's PO, if it has one, and returns the PO price. */
async function setRenewalPurchaseOrderStatus(
  client: PoolClient,
  input: Actor & { requestId: string },
  status: "Cancelled" | "Completed" | "Open"
) {
  const closed = await client.query<{ price: string }>(
    `WITH item AS (
       UPDATE store.repair_purchase_order_items repair_item SET status = $2
       FROM store.renewal_requests request
       WHERE request.id = $1 AND repair_item.purchase_order_id = request.purchase_order_id
       RETURNING repair_item.purchase_order_id, repair_item.service_price
     )
     UPDATE store.purchase_orders purchase_order
     SET status = $2, updated_at = now(), updated_by_user_id = $3
     FROM item WHERE purchase_order.id = item.purchase_order_id
     RETURNING item.service_price::text AS price`,
    [input.requestId, status, input.actorUserId]
  )
  return closed.rows[0]?.price ?? null
}

async function lockRequest(
  client: PoolClient,
  organizationId: string,
  requestId: string,
  allowed: readonly RenewalStatus[]
) {
  const result = await client.query<{
    assetCode: string
    assetId: string
    assetStatus: string
    itemTypeId: string
    kind: RenewalKind
    /** Issued PO only, and its price. */
    purchaseOrderNumber: string | null
    purchaseOrderPrice: string | null
    status: RenewalStatus
    storeCode: string
    trips: number
    supplierId: string | null
    supplierName: string | null
    wasCompleted: boolean
  }>(
    `SELECT request.maintenance_record_id IS NOT NULL AS "wasCompleted", request.status, request.trips, request.kind, request.supplier_id AS "supplierId",
       asset.status AS "assetStatus", asset.id AS "assetId",
       asset.asset_code AS "assetCode", asset.item_type_id AS "itemTypeId",
       accountable.code AS "storeCode", COALESCE(supplier.name, vendor.name) AS "supplierName",
       ${purchaseOrderSql}
     FROM store.renewal_requests request
     JOIN store.assets asset ON asset.id = request.asset_id
     JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
     ${purchaseOrderJoin}
     LEFT JOIN store.suppliers supplier ON supplier.id = request.supplier_id
     LEFT JOIN store.vendors vendor ON vendor.id = request.vendor_id
     WHERE request.organization_id = $1 AND request.id = $2
     FOR UPDATE OF request`,
    [organizationId, requestId]
  )
  const request = result.rows[0]
  if (!request) throw new Error("Renewal request was not found.")
  if (!allowed.includes(request.status))
    throw new Error("This renewal request has moved on. Refresh the page.")
  return request
}

type ReadingInput = { pointId: string; sample: number; value: string }

/** Each sample's reading with a snapshot of its parameter and limits. `skipBlank` keeps only the filled ones. */
async function snapshotReadings(
  client: PoolClient,
  input: { organizationId: string; itemTypeId: string; readings: ReadingInput[]; skipBlank?: boolean }
) {
  const points = await client.query<RenewalPointRow>(
    `SELECT ${renewalPointColumns}
     FROM store.item_type_renewal_points
     WHERE organization_id = $1 AND item_type_id = $2 ORDER BY sequence`,
    [input.organizationId, input.itemTypeId]
  )
  const values = new Map(input.readings.map((reading) => [`${reading.sample}:${reading.pointId}`, reading.value]))
  return renewalSamples.flatMap((sample) => points.rows.flatMap((point): RenewalReading[] => {
    const raw = values.get(`${sample}:${point.id}`) ?? ""
    if (input.skipBlank && !raw.trim()) return []
    const label = `${point.name} (sample ${sample})`
    const lowerLimit = point.lowerLimit === null ? null : Number(point.lowerLimit)
    const upperLimit = point.upperLimit === null ? null : Number(point.upperLimit)
    const snapshot = {
      pointId: point.id,
      sample,
      name: point.name,
      specification: point.specification,
      tolerancePlus: point.tolerancePlus,
      toleranceMinus: point.toleranceMinus,
      inputType: point.inputType,
      lowerLimit,
      upperLimit,
    }
    if (point.inputType === "pass_fail") {
      if (raw !== "OK" && raw !== "NOT_OK")
        throw new Error(`Choose OK or Not OK for ${label}.`)
      return [{ ...snapshot, value: raw, withinLimits: raw === "OK" }]
    }
    if (point.inputType === "text")
      return [{ ...snapshot, value: text(raw, `${label} reading`), withinLimits: true }]
    const value = decimal(raw, `${label} reading`)
    return [{
      ...snapshot,
      value,
      withinLimits: (lowerLimit === null || value >= lowerLimit) &&
        (upperLimit === null || value <= upperLimit),
    }]
  }))
}

async function lockRequestForCheck(client: PoolClient, input: Actor & { requestId: string }) {
  const request = await lockRequest(client, input.organizationId, input.requestId, [
    "REQUESTED",
    "RETURNED",
    "SAMPLING",
  ])
  if (!renewalAwaitsCheck(request))
    throw new Error("Send this Unit ID for samples before checking it.")
  return request
}

/**
 * New tooling: OK approves the purchase and the unit is ready where it is now;
 * Not OK keeps it blocked until the supplier corrects it. Both go to Service History.
 */
async function finishSampleCheck(
  client: PoolClient,
  input: Actor & {
    requestId: string
    request: Awaited<ReturnType<typeof lockRequest>>
    approved: boolean
    deviation: boolean
    remark: string | null
    checkedBy: string
  }
) {
  const { approved, request } = input
  if (request.assetStatus !== "SAMPLE_CHECK")
    throw new Error("This Unit ID is no longer waiting for a sample check.")
  const outcome = !approved ? "Sample not OK" : input.deviation ? "New unit approved with deviation" : "New unit approved"
  const record = await client.query<{ id: string; completedOn: string }>(
    `INSERT INTO store.asset_maintenance_records (organization_id, asset_id, maintenance_type,
       completed_on, completed_by, supplier_name, work_done, result, created_by_user_id)
     VALUES ($1, $2, 'SAMPLE_CHECK', (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, $4, $5, $6, $7)
     RETURNING id, completed_on::text AS "completedOn"`,
    [input.organizationId, request.assetId, input.checkedBy.trim(), request.supplierName,
      [outcome, input.remark].filter(Boolean).join(": "), approved ? null : "REJECTED", input.actorUserId]
  )
  if (!approved) return setStatus(client, { ...input, status: "SAMPLE_FAILED" })
  await client.query(
    `UPDATE store.assets SET
       status = CASE WHEN current_holder_type = 'STORE' THEN 'AVAILABLE' ELSE 'ASSIGNED' END,
       updated_at = now(), updated_by_user_id = $2
     WHERE id = $1`,
    [request.assetId, input.actorUserId]
  )
  await client.query(
    `UPDATE store.renewal_requests
     SET status = 'COMPLETED', completed_on = $3::date, maintenance_record_id = $4,
       updated_at = now(), updated_by_user_id = $5
     WHERE organization_id = $1 AND id = $2`,
    [input.organizationId, input.requestId, record.rows[0]!.completedOn, record.rows[0]!.id,
      input.actorUserId]
  )
}

async function setStatus(
  client: PoolClient,
  input: Actor & { requestId: string; status: RenewalStatus }
) {
  await client.query(
    `UPDATE store.renewal_requests
     SET status = $3, updated_at = now(), updated_by_user_id = $4
     WHERE organization_id = $1 AND id = $2`,
    [input.organizationId, input.requestId, input.status, input.actorUserId]
  )
  // The plan shows where a renewed tool is.
  await queueDashboardRefresh(client, input.organizationId)
}

export function createStoreRenewalRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)

  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE code = $1",
        [code]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async listSuppliers(organizationId: string) {
      const result = await pool.query<{ code: string; id: string; name: string }>(
        `SELECT id, code, name FROM store.suppliers
         WHERE organization_id = $1 AND active ORDER BY name`,
        [organizationId]
      )
      return result.rows
    },

    /** Renewal prices of one Asset Code in the price master, by supplier. */
    async listRenewalPrices(organizationId: string, itemTypeId: string) {
      const result = await pool.query<{ supplierId: string; unitPrice: string }>(
        `SELECT supplier_id AS "supplierId", unit_price::text AS "unitPrice"
         FROM store.supplier_prices
         WHERE organization_id = $1 AND item_type_id = $2
           AND price_type = 'RENEWAL' AND active`,
        [organizationId, itemTypeId]
      )
      return result.rows
    },

    /** The Unit ID's store and its open renewal request, for the Request Renewal button. */
    async assetRenewalState(organizationId: string, assetCode: string) {
      const result = await pool.query<{ assetStatus: string; openRequestId: string | null; storeCode: string }>(
        `SELECT accountable.code AS "storeCode", asset.status AS "assetStatus",
           (SELECT request.id FROM store.renewal_requests request
            WHERE request.asset_id = asset.id
              AND request.status NOT IN ('REJECTED', 'COMPLETED', 'CANCELLED')
            LIMIT 1) AS "openRequestId"
         FROM store.assets asset
         JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
         WHERE asset.organization_id = $1 AND lower(asset.asset_code) = lower($2)`,
        [organizationId, assetCode]
      )
      return result.rows[0] ?? null
    },

    async listRenewalPoints(organizationId: string, itemTypeId: string) {
      const result = await pool.query<RenewalPointRow>(
        `SELECT ${renewalPointColumns}
         FROM store.item_type_renewal_points
         WHERE organization_id = $1 AND item_type_id = $2
         ORDER BY sequence`,
        [organizationId, itemTypeId]
      )
      return result.rows
    },

    /** Active Parameter and Measuring Instrument master names, as in Quality Parameter checks. */
    async listRenewalPointOptions(organizationId: string) {
      const result = await pool.query<{ kind: "parameter" | "instrument"; name: string }>(
        `SELECT 'parameter' AS kind, name FROM quality.parameter_names
         WHERE organization_id = $1 AND active
         UNION ALL
         SELECT 'instrument', name FROM quality.measuring_instruments
         WHERE organization_id = $1 AND active
         ORDER BY name`,
        [organizationId]
      )
      const names = (kind: "parameter" | "instrument") =>
        result.rows.filter((row) => row.kind === kind).map((row) => row.name)
      return { instruments: names("instrument"), parameters: names("parameter") }
    },

    /** Replaces the Asset Code's measurement points. Past checks keep their own copy. */
    async saveRenewalPoints(
      input: Actor & { itemTypeId: string; points: RenewalPointInput[] }
    ) {
      const points = planRenewalPoints(input.points)
      return withTransaction(pool, async (client) => {
        const item = await client.query(
          `SELECT 1 FROM store.item_types
           WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
          [input.organizationId, input.itemTypeId]
        )
        if (!item.rows[0]) throw new Error("Asset Code was not found.")
        await replaceRenewalPoints(client, input, input.itemTypeId, points)
        return { saved: points.length }
      })
    },

    /** Bulk version of saveRenewalPoints: replaces the points of every listed Asset Code, all or nothing. */
    async importRenewalPoints(
      input: Actor & { assets: Array<{ typeCode: string; points: RenewalPointInput[] }> }
    ) {
      if (!input.assets.length) throw new Error("The file has no parameter rows.")
      const options = await this.listRenewalPointOptions(input.organizationId)
      const masterName = (names: string[], value: string, label: string) => {
        if (!value.trim()) return ""
        const match = names.find((name) => name.toLowerCase() === value.trim().toLowerCase())
        if (!match) throw new Error(`${label} "${value.trim()}" is not in the master.`)
        return match
      }
      const planned = input.assets.map((asset) => {
        try {
          return {
            typeCode: asset.typeCode,
            points: planRenewalPoints(asset.points.map((point) => ({
              ...point,
              instrument: masterName(options.instruments, point.instrument, "Instrument"),
              name: masterName(options.parameters, point.name, "Parameter"),
            }))),
          }
        } catch (error) {
          throw new Error(`${asset.typeCode}: ${error instanceof Error ? error.message : String(error)}`)
        }
      })
      return withTransaction(pool, async (client) => {
        const items = await client.query<{ id: string; typeCode: string }>(
          `SELECT id, type_code AS "typeCode" FROM store.item_types
           WHERE organization_id = $1 AND lower(type_code) = ANY($2::text[])
           FOR UPDATE`,
          [input.organizationId, planned.map((asset) => asset.typeCode.toLowerCase())]
        )
        const idByCode = new Map(items.rows.map((row) => [row.typeCode.toLowerCase(), row.id]))
        const missing = planned.filter((asset) => !idByCode.has(asset.typeCode.toLowerCase()))
        if (missing.length)
          throw new Error(`Asset Code not found: ${missing.map((asset) => asset.typeCode).join(", ")}`)
        for (const asset of planned)
          await replaceRenewalPoints(client, input, idByCode.get(asset.typeCode.toLowerCase())!, asset.points)
        return {
          assetCodes: planned.length,
          parameters: planned.reduce((total, asset) => total + asset.points.length, 0),
        }
      })
    },

    async listRenewalRequests(organizationId: string) {
      const result = await pool.query<{
        assetCategory: string
        assetCode: string
        assetName: string
        assetSubcategory: string
        billNumber: string | null
        completedOn: string | null
        cost: string | null
        createdAt: Date
        id: string
        kind: RenewalKind
        makeModel: string
        purchaseOrderNumber: string | null
        reason: string
        requestedBy: string
        status: RenewalStatus
        storeCode: string
        storeName: string
        trips: number
        typeCode: string
        supplierName: string | null
      }>(
        `SELECT request.id, request.kind, request.status, request.reason,
           request.requested_by AS "requestedBy", request.created_at AS "createdAt",
           request.trips, request.cost::text, request.completed_on::text AS "completedOn",
           request.bill_number AS "billNumber", ${purchaseOrderSql},
           asset.asset_code AS "assetCode", item.type_code AS "typeCode",
           item.asset_name AS "assetName", accountable.code AS "storeCode",
           item.asset_category AS "assetCategory", item.asset_subcategory AS "assetSubcategory",
           make_model.name AS "makeModel",
           accountable.name AS "storeName", COALESCE(supplier.name, vendor.name) AS "supplierName"
         FROM store.renewal_requests request
         JOIN store.assets asset ON asset.id = request.asset_id
         JOIN store.item_types item ON item.id = asset.item_type_id
         JOIN store.make_models make_model ON make_model.id = item.make_model_id
         JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
         LEFT JOIN store.suppliers supplier ON supplier.id = request.supplier_id
         LEFT JOIN store.vendors vendor ON vendor.id = request.vendor_id
         ${purchaseOrderJoin}
         WHERE request.organization_id = $1
         ORDER BY request.created_at DESC
         LIMIT 1000`,
        [organizationId]
      )
      return result.rows
    },

    async getRenewalRequest(organizationId: string, requestId: string) {
      const request = await pool.query<{
        assetCategory: string
        assetCode: string
        assetName: string
        assetStatus: string
        assetSubcategory: string
        billDate: string | null
        billNumber: string | null
        billRemark: string | null
        completedOn: string | null
        cost: string | null
        createdAt: Date
        holderName: string | null
        id: string
        itemTypeId: string
        kind: RenewalKind
        makeModel: string
        originalHolderName: string | null
        purchaseOrderNumber: string | null
        purchaseOrderPrice: string | null
        reason: string
        requestedBy: string
        status: RenewalStatus
        storeCode: string
        storeName: string
        trips: number
        typeCode: string
        supplierId: string | null
        supplierName: string | null
        /** On an open renewal: it was completed once and is back for correction. */
        wasCompleted: boolean
      }>(
        `SELECT request.id, request.kind, request.status, request.reason,
           request.maintenance_record_id IS NOT NULL AS "wasCompleted",
           request.requested_by AS "requestedBy", request.created_at AS "createdAt",
           request.trips, request.cost::text, request.bill_number AS "billNumber",
           request.bill_date::text AS "billDate", request.completed_on::text AS "completedOn",
           request.bill_remark AS "billRemark", ${purchaseOrderSql},
           request.supplier_id AS "supplierId", COALESCE(supplier.name, vendor.name) AS "supplierName",
           asset.asset_code AS "assetCode", asset.status AS "assetStatus",
           COALESCE(asset.current_holder_name, asset.current_holder_reference) AS "holderName",
           item.id AS "itemTypeId", item.type_code AS "typeCode", item.asset_name AS "assetName",
           item.asset_category AS "assetCategory", item.asset_subcategory AS "assetSubcategory",
           make_model.name AS "makeModel",
           CASE WHEN request.original_holder_type IN ('DEPARTMENT', 'MACHINE', 'VENDOR')
             THEN COALESCE(request.original_holder_name, request.original_holder_reference) END
             AS "originalHolderName",
           accountable.code AS "storeCode", accountable.name AS "storeName"
         FROM store.renewal_requests request
         JOIN store.assets asset ON asset.id = request.asset_id
         JOIN store.item_types item ON item.id = asset.item_type_id
         JOIN store.make_models make_model ON make_model.id = item.make_model_id
         JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
         LEFT JOIN store.suppliers supplier ON supplier.id = request.supplier_id
         LEFT JOIN store.vendors vendor ON vendor.id = request.vendor_id
         ${purchaseOrderJoin}
         WHERE request.organization_id = $1 AND request.id = $2`,
        [organizationId, requestId]
      )
      if (!request.rows[0]) return null
      const [checks, files, draft] = await Promise.all([
        pool.query<{
          checkedAt: Date
          checkedBy: string
          id: string
          readings: RenewalReading[]
          remark: string | null
          result: "OK" | "NOT_OK"
          stage: "FIRST" | "FINAL" | "FAULT"
          trip: number
        }>(
          `SELECT id, stage, trip, result, readings, remark,
             checked_by AS "checkedBy", checked_at AS "checkedAt"
           FROM store.renewal_checks
           WHERE organization_id = $1 AND request_id = $2
           ORDER BY checked_at`,
          [organizationId, requestId]
        ),
        pool.query<{
          checkId: string
          fileId: string
          fileName: string
          purpose: string
        }>(
          `SELECT link.target_id AS "checkId", file.id AS "fileId",
             file.file_name AS "fileName", link.purpose
           FROM store.renewal_checks check_row
           JOIN core.file_links link ON link.target_schema = 'store'
             AND link.target_table = 'renewal_checks' AND link.target_id = check_row.id
             AND link.organization_id = check_row.organization_id AND link.is_current
           JOIN core.files file ON file.id = link.file_id AND file.lifecycle_state = 'current'
           WHERE check_row.organization_id = $1 AND check_row.request_id = $2
           ORDER BY link.purpose`,
          [organizationId, requestId]
        ),
        // Only the draft of the check now due: first check, or the final check of this trip.
        pool.query<{ readings: Record<string, string>; remark: string | null; savedAt: Date; savedBy: string }>(
          `SELECT draft.readings, draft.remark, draft.saved_by AS "savedBy", draft.saved_at AS "savedAt"
           FROM store.renewal_check_drafts draft
           JOIN store.renewal_requests request ON request.id = draft.request_id
           WHERE draft.organization_id = $1 AND draft.request_id = $2
             AND (draft.stage, draft.trip) = (
               CASE WHEN request.status = 'REQUESTED' THEN 'FIRST' ELSE 'FINAL' END,
               CASE WHEN request.status = 'REQUESTED' THEN 0 ELSE request.trips END)`,
          [organizationId, requestId]
        ),
      ])
      return {
        ...request.rows[0],
        draft: draft.rows[0] ?? null,
        checks: checks.rows.map((check) => ({
          ...check,
          files: files.rows.filter((file) => file.checkId === check.id),
        })),
      }
    },

    async getRenewalFile(input: {
      organizationId: string
      requestId: string
      fileId: string
    }) {
      const result = await pool.query<{
        byteSize: string
        fileName: string
        mediaType: string | null
        physicalObjectId: string
        provider: ArtifactStorageProviderIdentifier
        providerKey: string
        sha256: string
      }>(
        `SELECT file.file_name AS "fileName", file.media_type AS "mediaType",
           file.physical_object_id AS "physicalObjectId",
           object.provider, object.provider_key AS "providerKey",
           object.byte_size::text AS "byteSize", object.sha256
         FROM store.renewal_checks check_row
         JOIN core.file_links link ON link.target_schema = 'store'
           AND link.target_table = 'renewal_checks' AND link.target_id = check_row.id
           AND link.organization_id = check_row.organization_id AND link.is_current
         JOIN core.files file ON file.id = link.file_id
         JOIN core.file_objects object ON object.id = file.physical_object_id
         WHERE check_row.organization_id = $1 AND check_row.request_id = $2
           AND file.id = $3 AND file.lifecycle_state = 'current'
           AND object.lifecycle_state <> 'deleted'
         LIMIT 1`,
        [input.organizationId, input.requestId, input.fileId]
      )
      const file = result.rows[0]
      return file ? { ...file, byteSize: Number(file.byteSize), storageKey: null } : null
    },

    async createRenewalRequest(
      input: Actor & { assetCode: string; reason: string; requestedBy: string }
    ) {
      return withTransaction(pool, async (client) => {
        const asset = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM store.assets
           WHERE organization_id = $1 AND lower(asset_code) = lower($2)
           FOR UPDATE`,
          [input.organizationId, text(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Unit ID was not found.")
        if (["SCRAPPED", "LOST"].includes(asset.rows[0].status))
          throw new Error("A scrapped or lost Unit ID cannot be renewed.")
        const open = await client.query(
          `SELECT 1 FROM store.renewal_requests
           WHERE asset_id = $1
             AND status NOT IN ('REJECTED', 'COMPLETED', 'CANCELLED')`,
          [asset.rows[0].id]
        )
        if (open.rows[0])
          throw new Error("This Unit ID already has an open renewal request.")
        const created = await client.query<{ id: string }>(
          `INSERT INTO store.renewal_requests (organization_id, asset_id, reason,
             requested_by, created_by_user_id, updated_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
          [input.organizationId, asset.rows[0].id, text(input.reason, "Reason"),
            text(input.requestedBy, "Requested by"), input.actorUserId]
        )
        return { id: created.rows[0]!.id }
      })
    },

    /** Readings and remark kept while Design & Engineering has not decided yet. */
    async saveRenewalCheckDraft(
      input: Actor & {
        requestId: string
        readings: Array<{ pointId: string; sample: number; value: string }>
        remark: string | null
        savedBy: string
      }
    ) {
      return withTransaction(pool, async (client) => {
        const request = await lockRequestForCheck(client, input)
        const first = request.status === "REQUESTED"
        const readings = Object.fromEntries(
          input.readings
            .map((reading) => [`${reading.sample}:${reading.pointId}`, reading.value.trim()] as const)
            .filter(([, value]) => value)
        )
        await client.query(
          `INSERT INTO store.renewal_check_drafts (request_id, organization_id, stage, trip,
             readings, remark, saved_by, saved_by_user_id)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
           ON CONFLICT (request_id) DO UPDATE SET stage = EXCLUDED.stage, trip = EXCLUDED.trip,
             readings = EXCLUDED.readings, remark = EXCLUDED.remark, saved_by = EXCLUDED.saved_by,
             saved_by_user_id = EXCLUDED.saved_by_user_id, saved_at = now()`,
          [input.requestId, input.organizationId, first ? "FIRST" : "FINAL", first ? 0 : request.trips,
            JSON.stringify(readings), input.remark?.trim() || null, text(input.savedBy, "Saved by"),
            input.actorUserId]
        )
      })
    },

    /** Sample check by Design & Engineering, before approval or after a supplier trip. */
    async recordRenewalCheck(
      input: Actor & {
        requestId: string
        result: "OK" | "NOT_OK"
        readings: Array<{ pointId: string; sample: number; value: string }>
        remark: string | null
        checkedBy: string
      }
    ) {
      return withTransaction(pool, async (client) => {
        // A final check OK hands the unit back to its holder.
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequestForCheck(client, input)
        const readings = await snapshotReadings(client, { ...input, itemTypeId: request.itemTypeId })
        const first = request.status === "REQUESTED"
        const deviation = readings.some((reading) => !reading.withinLimits)
        if (request.kind === "NEW" && input.result === "OK" && deviation && !input.remark?.trim())
          throw new Error("A reading is outside its limits. Add a remark with the reason for approving it.")
        // First check is D&E's approve/reject call; a die needing renewal often fails readings.
        if (request.kind === "RENEWAL" && !first && input.result === "OK" && deviation)
          throw new Error("A reading is outside its limits, so the check cannot be OK.")
        if (input.result === "NOT_OK" && !input.remark?.trim())
          throw new Error(first
            ? "Add a remark explaining why the renewal is rejected."
            : "Add a remark explaining why the check is not OK.")
        const check = await client.query<{ id: string }>(
          `INSERT INTO store.renewal_checks (organization_id, request_id, stage, trip,
             result, readings, remark, checked_by, created_by_user_id)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9) RETURNING id`,
          [input.organizationId, input.requestId, first ? "FIRST" : "FINAL",
            first ? 0 : request.trips, input.result, JSON.stringify(readings),
            input.remark?.trim() || null, text(input.checkedBy, "Checked by"),
            input.actorUserId]
        )
        await client.query(`DELETE FROM store.renewal_check_drafts WHERE request_id = $1`, [input.requestId])
        if (request.kind === "NEW") {
          const approved = input.result === "OK"
          await finishSampleCheck(client, {
            ...input, approved, deviation, remark: input.remark?.trim() || null, request,
          })
          return { checkId: check.rows[0]!.id, status: approved ? "COMPLETED" as const : "SAMPLE_FAILED" as const }
        }
        const status: RenewalStatus = first
          ? input.result === "OK" ? "APPROVED" : "REJECTED"
          : input.result === "OK" ? "COMPLETED" : "APPROVED"
        if (status === "COMPLETED") {
          await completeRenewalRequest(client, { ...input, completedBy: input.checkedBy, completedOn: null, request })
        } else {
          await setStatus(client, { ...input, status })
        }
        if (status === "REJECTED") {
          // Rejections go to Service History too, so the unit's story is complete.
          await client.query(
            `WITH saved AS (
               INSERT INTO store.asset_maintenance_records (organization_id, asset_id,
                 maintenance_type, completed_on, completed_by, work_done, result, remark,
                 created_by_user_id)
               SELECT $1, $2, 'RENEWAL', (now() AT TIME ZONE 'Asia/Kolkata')::date, $3,
                 format('Renewal rejected: %s', $4::text), 'REJECTED',
                 format('Request reason: %s', request.reason), $5
               FROM store.renewal_requests request WHERE request.id = $6
               RETURNING id
             )
             UPDATE store.renewal_requests SET maintenance_record_id = saved.id
             FROM saved WHERE store.renewal_requests.id = $6`,
            [input.organizationId, request.assetId, input.checkedBy.trim(),
              input.remark?.trim() ?? "", input.actorUserId, input.requestId]
          )
        }
        return { checkId: check.rows[0]!.id, status }
      })
    },

    /** Unit stores a new unit can go to for its samples; only Main Store hands over to another store. */
    async listSampleStores(organizationId: string, currentStoreCode: string) {
      const stores = await pool.query<{ code: string; name: string }>(
        `SELECT code, name FROM store.accountable_stores
         WHERE organization_id = $1 AND active AND kind = 'PRODUCTION'
           AND ($2 = 'MAIN' OR code = $2)
         ORDER BY name`,
        [organizationId, currentStoreCode]
      )
      return stores.rows
    },

    /**
     * Main Store hands a new unit to a department or vendor, only to make samples,
     * or to a unit's store, which is then responsible for it.
     */
    async sendForSamples(
      input: Actor & {
        requestId: string
        holderType: "DEPARTMENT" | "STORE" | "VENDOR"
        /** Department code, vendor id or store code. */
        holderReference: string
        movedBy: string
      }
    ) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequest(client, input.organizationId, input.requestId, ["REQUESTED"])
        if (request.kind !== "NEW") throw new Error("Only a new Unit ID is sent for samples.")
        if (input.holderType === "STORE") {
          const store = await findStore(client, input.organizationId, input.holderReference)
          if (store.kind !== "PRODUCTION") throw new Error("Choose a unit's store.")
          // Back from the supplier's correction it is already in that store.
          if (store.code !== request.storeCode) {
            await createDepartmentStoreRepository({ pool }).transferAssetAccountability({
              actorUserId: input.actorUserId,
              assetCode: request.assetCode,
              destinationLocationId: store.defaultLocationId,
              destinationStoreCode: store.code,
              movedBy: input.movedBy,
              organizationId: input.organizationId,
              remark: "Sent to make samples for approval",
              renewalRequestId: input.requestId,
              sourceStoreCode: request.storeCode,
            }, client)
          }
          return setStatus(client, { ...input, status: "SAMPLING" })
        }
        await moveOwnedAsset(client, {
          actorUserId: input.actorUserId,
          assetCode: request.assetCode,
          holderReference: input.holderReference,
          holderType: input.holderType,
          movedBy: input.movedBy,
          organizationId: input.organizationId,
          remark: "Sent to make samples for approval",
          renewalRequestId: input.requestId,
          store: await findStore(client, input.organizationId, request.storeCode),
          vendorId: input.holderType === "VENDOR" ? input.holderReference : null,
        })
        await setStatus(client, { ...input, status: "SAMPLING" })
      })
    },

    /** For a renewal, or a new unit whose sample was not OK (always its own supplier). */
    async sendRenewalToSupplier(
      input: Actor & { requestId: string; supplierId: string | null; movedBy: string }
    ) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequest(client, input.organizationId, input.requestId, ["APPROVED", "SAMPLE_FAILED"])
        const isNew = request.kind === "NEW"
        // Renewals sent before POs existed finish their trips without one.
        if (!isNew && !request.trips && !request.purchaseOrderNumber)
          throw new Error("Design & Engineering must make the renewal PO before the die is sent.")
        const supplierId = text(isNew || request.purchaseOrderNumber ? request.supplierId : input.supplierId, "Supplier")
        const store = await findStore(client, input.organizationId, request.storeCode)
        // Remember who was using it on the first trip, so completion can hand it back.
        if (!isNew) await client.query(
          `UPDATE store.renewal_requests request SET
             original_holder_type = asset.current_holder_type,
             original_holder_reference = asset.current_holder_reference,
             original_holder_name = asset.current_holder_name
           FROM store.assets asset
           WHERE request.id = $1 AND asset.id = request.asset_id
             AND request.original_holder_type IS NULL`,
          [input.requestId]
        )
        // Blocked while away and until the final check passes; new units already are.
        await client.query(
          `UPDATE store.assets SET status = 'UNDER_MAINTENANCE', updated_at = now(),
             updated_by_user_id = $2
           WHERE id = $1 AND status IN ('AVAILABLE', 'ASSIGNED')`,
          [request.assetId, input.actorUserId]
        )
        await moveOwnedAsset(client, {
          actorUserId: input.actorUserId,
          assetCode: request.assetCode,
          holderReference: supplierId,
          holderType: "SUPPLIER",
          movedBy: input.movedBy,
          organizationId: input.organizationId,
          remark: isNew ? "Sample not OK, sent to supplier for correction"
            : [request.wasCompleted ? "Sent back for correction, no charge" : "Sent for renewal", request.purchaseOrderNumber].filter(Boolean).join(" · "),
          renewalRequestId: input.requestId,
          store,
          supplierId,
        })
        await client.query(
          `UPDATE store.renewal_requests
           SET status = 'AT_VENDOR', supplier_id = $3, trips = trips + 1,
             updated_at = now(), updated_by_user_id = $4
           WHERE organization_id = $1 AND id = $2`,
          [input.organizationId, input.requestId, supplierId, input.actorUserId]
        )
      })
    },

    async receiveRenewalFromSupplier(input: Actor & { requestId: string; movedBy: string }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequest(client, input.organizationId, input.requestId, ["AT_VENDOR"])
        const store = await findStore(client, input.organizationId, request.storeCode)
        await moveOwnedAsset(client, {
          actorUserId: input.actorUserId,
          assetCode: request.assetCode,
          holderReference: store.defaultLocationId,
          holderType: "STORE",
          movedBy: input.movedBy,
          organizationId: input.organizationId,
          remark: request.kind === "NEW"
            ? "Corrected by supplier, waiting to go for samples"
            : "Back from renewal, waiting for final check",
          renewalRequestId: input.requestId,
          store,
        })
        await setStatus(client, { ...input, status: request.kind === "NEW" ? "REQUESTED" : "RETURNED" })
      })
    },

    /** Requests whose final check passed before checks completed renewals by themselves. */
    async completeRenewal(
      input: Actor & { requestId: string; completedOn: string; completedBy: string }
    ) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequest(client, input.organizationId, input.requestId, ["PASSED"])
        await completeRenewalRequest(client, {
          ...input,
          completedOn: text(input.completedOn, "Completed on"),
          request,
        })
      })
    },

    /** Cost and supplier bill, entered any time after the renewal is completed. */
    async saveRenewalBill(
      input: Actor & { requestId: string; cost: string; billNumber: string; billDate: string | null; remark: string | null }
    ) {
      const cost = decimal(input.cost, "Cost")
      if (cost < 0) throw new Error("Cost cannot be negative.")
      const billNumber = text(input.billNumber, "Bill number")
      return withTransaction(pool, async (client) => {
        const request = await lockRequest(client, input.organizationId, input.requestId, ["COMPLETED"])
        if (request.kind === "NEW") throw new Error("A new unit's bill is entered with its Purchase Order receipt.")
        const remark = input.remark?.trim() || null
        if (request.purchaseOrderPrice !== null && cost > Number(request.purchaseOrderPrice) && !remark)
          throw new Error(`The bill is more than the PO price of ₹ ${request.purchaseOrderPrice}. Add the reason.`)
        const updated = await client.query<{ recordId: string }>(
          `UPDATE store.renewal_requests
           SET cost = $3, bill_number = $4, bill_date = $5::date, bill_remark = $7,
             updated_at = now(), updated_by_user_id = $6
           WHERE organization_id = $1 AND id = $2
           RETURNING maintenance_record_id AS "recordId"`,
          [input.organizationId, input.requestId, cost, billNumber, input.billDate || null,
            input.actorUserId, remark]
        )
        await client.query(
          `UPDATE store.asset_maintenance_records SET cost = $2, bill_number = $3 WHERE id = $1`,
          [updated.rows[0]!.recordId, cost, billNumber]
        )
      })
    },

    /** Fault found after a completed renewal: the unit is blocked and the same request and PO open again. */
    async sendBackForCorrection(
      input: Actor & { requestId: string; fault: string; foundBy: string; readings: ReadingInput[] }
    ) {
      const fault = text(input.fault, "What is wrong")
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const request = await lockRequest(client, input.organizationId, input.requestId, ["COMPLETED"])
        if (request.kind === "NEW") throw new Error("Only a renewal can be sent back for correction.")
        if (["SCRAPPED", "LOST"].includes(request.assetStatus))
          throw new Error("A scrapped or lost Unit ID cannot be sent back for correction.")
        const newer = await client.query(
          `SELECT 1 FROM store.renewal_requests request
           JOIN store.renewal_requests other ON other.asset_id = request.asset_id
             AND other.created_at > request.created_at AND other.status NOT IN ('REJECTED', 'CANCELLED')
           WHERE request.id = $1`,
          [input.requestId]
        )
        if (newer.rows[0]) throw new Error("This Unit ID has a newer renewal request. Use that one.")
        const repair = await client.query(
          `SELECT 1 FROM store.repair_purchase_order_items WHERE asset_id = $1 AND status = 'Open'`,
          [request.assetId]
        )
        if (repair.rows[0]) throw new Error("Complete the open repair of this Unit ID first.")
        await client.query(
          `UPDATE store.assets SET status = 'UNDER_MAINTENANCE', updated_at = now(), updated_by_user_id = $2
           WHERE id = $1 AND status IN ('AVAILABLE', 'ASSIGNED')`,
          [request.assetId, input.actorUserId]
        )
        // A crack or burr needs no measurements, so only the readings taken are kept.
        const readings = await snapshotReadings(client, { ...input, itemTypeId: request.itemTypeId, skipBlank: true })
        const check = await client.query<{ id: string }>(
          `INSERT INTO store.renewal_checks (organization_id, request_id, stage, trip,
             result, remark, checked_by, created_by_user_id, readings)
           VALUES ($1, $2, 'FAULT', $3, 'NOT_OK', $4, $5, $6, $7::jsonb) RETURNING id`,
          [input.organizationId, input.requestId, request.trips, fault, text(input.foundBy, "Found by"),
            input.actorUserId, JSON.stringify(readings)]
        )
        await client.query(
          `INSERT INTO store.asset_maintenance_records (organization_id, asset_id, maintenance_type,
             completed_on, completed_by, supplier_name, work_done, result, created_by_user_id)
           VALUES ($1, $2, 'RENEWAL', (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, $4, $5, 'REJECTED', $6)`,
          [input.organizationId, request.assetId, input.foundBy.trim(), request.supplierName,
            `Fault found after renewal, sent back for correction: ${fault}`, input.actorUserId]
        )
        await setRenewalPurchaseOrderStatus(client, input, "Open")
        await setStatus(client, { ...input, status: "APPROVED" })
        // Whoever has it now gets it back after the correction.
        await client.query(
          `UPDATE store.renewal_requests SET completed_on = NULL, original_holder_type = NULL,
             original_holder_reference = NULL, original_holder_name = NULL
           WHERE id = $1`,
          [input.requestId]
        )
        return { checkId: check.rows[0]!.id }
      })
    },

    async cancelRenewal(input: Actor & { requestId: string }) {
      return withTransaction(pool, async (client) => {
        const request = await lockRequest(client, input.organizationId, input.requestId, [
          "REQUESTED", "APPROVED", "SAMPLING", "SAMPLE_FAILED", "AT_VENDOR",
        ])
        // Cancelling must not skip the check of new tooling, nor drop a die that is away for renewal.
        if (request.kind === "NEW" && !["SCRAPPED", "LOST"].includes(request.assetStatus))
          throw new Error("A new Unit ID must be checked. Only a scrapped or lost one can be closed.")
        if (request.wasCompleted && !["SCRAPPED", "LOST"].includes(request.assetStatus))
          throw new Error("A faulty Unit ID must be corrected and checked. Only a scrapped or lost one can be closed.")
        if (request.kind === "RENEWAL" && request.status === "AT_VENDOR")
          throw new Error("This renewal request has moved on. Refresh the page.")
        await setRenewalPurchaseOrderStatus(client, input, "Cancelled")
        await setStatus(client, { ...input, status: "CANCELLED" })
      })
    },

    /** Upload policy: a check's files may be attached only while the request awaits a check, or to an existing check. */
    async renewalAcceptsCheckFiles(organizationId: string, requestId: string) {
      const result = await pool.query(
        `SELECT 1 FROM store.renewal_requests
         WHERE organization_id = $1 AND id = $2 AND (status IN ('RETURNED', 'SAMPLING')
           OR (status = 'REQUESTED' AND kind = 'RENEWAL'))`,
        [organizationId, requestId]
      )
      return Boolean(result.rows[0])
    },
  }
}
