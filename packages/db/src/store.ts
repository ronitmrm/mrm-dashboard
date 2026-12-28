import {
  lockToolingAllocation,
  assertToolingTransferAvailable,
} from "./tooling-availability"
import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import {
  rejectDuplicateMaster,
  assertMasterAvailable,
} from "./master-duplicate"
import { createHash } from "node:crypto"
import { recordExistingStock, listExistingStockEntries, type ExistingStockInput } from "./store-existing-stock"
import { recordExistingStockBatch } from "./store-existing-stock-batch"
import {
  recordAssetHistoryBatch,
  type AssetHistoryBatchInput,
} from "./store-asset-history-batch"

import type { PoolClient } from "pg"

import type { ArtifactStorageProviderIdentifier } from "./artifacts"
import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import { storeItemCodeSeries, storeUnitId } from "./store-item-codes"
import { listStoreStorageLocations, resolveStoreStorageLocation } from "./store-storage-locations"
import { createStoreCalibrationRepository } from "./store-calibration"
import { recordChallanItem } from "./store-challans"
import { openSampleChecksForReceipt, sampleCheckPendingMessage } from "./store-sample-checks"
import { assertStoreQuantityForUnit } from "./store-quantity"
import { isWarrantyDayCount, warrantyEndDate, warrantyPeriodDays } from "./store-warranty"

export type StoreTrackingMode = "CONSUMABLE" | "SERIALIZED"
export type StoreAssetType = "CONSUMABLE" | "NON_CONSUMABLE"
export type StoreHolderType =
  | "DEPARTMENT"
  | "MACHINE"
  | "PERSON"
  | "STORE"
  | "SUPPLIER"
  | "UNIT"
  | "VENDOR"

export const storePurchaseOrderPdfArtifactPurpose =
  "issued_store_purchase_order_pdf"

export type StorePurchaseOrderDocument = {
  lines: Array<{
    assetCategory: string
    assetName: string
    assetSubcategory: string
    itemName: string
    makeModel: string | null
    orderedQuantity: string
    receivedQuantity: string
    typeCode: string
    unit: string
    unitPrice: string | null
  }>
  order: {
    /** Null on POs made before Bill To could be chosen: print the company default. */
    billToAddress: string | null
    billToGstNumber: string | null
    billToName: string | null
    id: string
    orderDate: string
    orderNumber: string
    remark: string | null
    status: string
    supplierCode: string
    supplierAddress: string | null
    supplierEmail: string | null
    supplierGstNumber: string | null
    supplierName: string
    orderType: "GOODS" | "REPAIR"
  }
}

export type StoreIssuedPdfWriter = (input: {
  document: StorePurchaseOrderDocument
  organizationId: string
  purchaseOrderId: string
}) => Promise<unknown>

type StoreRequisitionBatchInput = {
  actorUserId?: string | null
  department: string
  fulfillmentKind?: "DEPARTMENT_USE" | "PERSON_USE" | "STORE_TRANSFER"
  items: Array<{
    itemTypeId: string
    quantity: number
    requestedUnitId?: string | null
  }>
  locationId: string
  organizationId: string
  purpose?: string | null
  receivingStoreCode?: string | null
  recipientName?: string | null
  recipientReference?: string | null
  requestedBy: string
  requiredOn?: string | null
}

function requiredText(value: unknown, label: string) {
  const text = String(value ?? "").trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function normalizedBusinessName(value: unknown, label: string) {
  return requiredText(value, label).replace(/\s+/g, " ")
}

function normalizedGstNumber(value: string | null | undefined) {
  return value?.replace(/\s+/g, "").toUpperCase() || null
}

function constraintName(error: unknown) {
  if (!error || typeof error !== "object" || !("constraint" in error)) {
    return null
  }
  return typeof error.constraint === "string" ? error.constraint : null
}

/** A Purchase Order is closed once every line is received or cancelled. */
async function refreshPurchaseOrderStatus(
  client: PoolClient,
  purchaseOrderId: string,
  actorUserId?: string | null
) {
  await client.query(
    `
      UPDATE store.purchase_orders purchase_order
      SET status = CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM store.purchase_order_lines line
            WHERE line.purchase_order_id = purchase_order.id
              AND line.received_quantity + line.cancelled_quantity < line.ordered_quantity
          ) THEN CASE WHEN EXISTS (
              SELECT 1 FROM store.purchase_order_lines line
              WHERE line.purchase_order_id = purchase_order.id
                AND line.received_quantity > 0
            ) THEN 'Received' ELSE 'Cancelled' END
          WHEN EXISTS (
            SELECT 1 FROM store.purchase_order_lines line
            WHERE line.purchase_order_id = purchase_order.id
              AND line.received_quantity > 0
          ) THEN 'Partially Received'
          ELSE 'Open'
        END,
        updated_at = now(), updated_by_user_id = $1
      WHERE purchase_order.id = $2
    `,
    [actorUserId ?? null, purchaseOrderId]
  )
}

function positiveQuantity(value: number, label = "Quantity") {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be greater than zero.`)
  }
  return value
}

function issuanceFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

function storeAssetType(value: unknown): StoreAssetType {
  if (value === "CONSUMABLE" || value === "NON_CONSUMABLE") return value
  throw new Error("Asset type must be Consumable or Non Consumable.")
}

function trackingModeForAssetType(
  assetType: StoreAssetType
): StoreTrackingMode {
  return assetType === "NON_CONSUMABLE" ? "SERIALIZED" : "CONSUMABLE"
}

function movementHolderSql(side: "from" | "to") {
  const holder = `movement.${side}_holder`
  return `concat_ws(' / ', ${holder}_type, nullif(${holder}_name, ''),
    CASE WHEN ${holder}_type IS DISTINCT FROM 'STORE'
      AND nullif(${holder}_reference, '') IS DISTINCT FROM nullif(${holder}_name, '')
      THEN nullif(${holder}_reference, '') END)`
}

export async function nextDocumentNumber(
  client: PoolClient,
  input: {
    counterKey: string
    organizationId: string
    prefix: string
  }
) {
  const yearResult = await client.query<{ year: number }>(
    "SELECT extract(year FROM current_date)::integer AS year"
  )
  const year = yearResult.rows[0]!.year
  const counter = await client.query<{ current_value: number }>(
    `
      INSERT INTO store.number_counters (
        organization_id, counter_key, counter_year, current_value
      ) VALUES ($1, $2, $3, 1)
      ON CONFLICT (organization_id, counter_key, counter_year)
      DO UPDATE SET current_value = store.number_counters.current_value + 1
      RETURNING current_value
    `,
    [input.organizationId, input.counterKey, year]
  )
  return `${input.prefix}-${year}-${String(counter.rows[0]!.current_value).padStart(6, "0")}`
}

async function nextStoreTypeCode(
  client: PoolClient,
  organizationId: string,
  assetType: StoreAssetType
) {
  const series = storeItemCodeSeries(assetType)
  const counter = await client.query<{ current_value: number }>(
    `
      INSERT INTO store.number_counters (
        organization_id, counter_key, counter_year, current_value
      ) VALUES ($1, $2, 0, 1)
      ON CONFLICT (organization_id, counter_key, counter_year)
      DO UPDATE SET current_value = store.number_counters.current_value + 1
      RETURNING current_value
    `,
    [organizationId, series.counterKey]
  )
  return `${series.prefix}${String(counter.rows[0]!.current_value).padStart(3, "0")}`
}

async function nextSupplierCode(client: PoolClient, organizationId: string) {
  const counter = await client.query<{ current_value: number }>(
    `
      INSERT INTO store.number_counters (
        organization_id, counter_key, counter_year, current_value
      ) VALUES ($1, 'SUPPLIER', 0, 1)
      ON CONFLICT (organization_id, counter_key, counter_year)
      DO UPDATE SET current_value = store.number_counters.current_value + 1
      RETURNING current_value
    `,
    [organizationId]
  )
  return `SUP-${String(counter.rows[0]!.current_value).padStart(3, "0")}`
}

async function assetClassificationPath(
  client: PoolClient,
  input: {
    assetCategoryId: string
    assetNameId: string
    assetSubcategoryId: string
    organizationId: string
  }
) {
  const result = await client.query<{
    asset_category: string
    asset_name: string
    asset_subcategory: string
  }>(
    `
      SELECT category.name AS asset_category,
        subcategory.name AS asset_subcategory,
        asset_name.name AS asset_name
      FROM store.asset_categories category
      JOIN store.asset_subcategories subcategory
        ON subcategory.category_id = category.id
      JOIN store.asset_names asset_name
        ON asset_name.subcategory_id = subcategory.id
      WHERE category.organization_id = $1
        AND subcategory.organization_id = $1
        AND asset_name.organization_id = $1
        AND category.id = $2
        AND subcategory.id = $3
        AND asset_name.id = $4
        AND category.active AND subcategory.active AND asset_name.active
    `,
    [
      input.organizationId,
      input.assetCategoryId,
      input.assetSubcategoryId,
      input.assetNameId,
    ]
  )
  if (!result.rows[0]) {
    throw new Error(
      "Select a valid Store Category, Subcategory, and Asset Name combination."
    )
  }
  return result.rows[0]
}

async function selectedMakeModelId(
  client: PoolClient,
  organizationId: string,
  makeModelId?: string
) {
  if (!makeModelId) {
    const fallback = await client.query<{ id: string }>(
      `INSERT INTO store.make_models (organization_id, name)
       VALUES ($1, 'Unspecified')
       ON CONFLICT (organization_id, lower(name))
       DO UPDATE SET active = true
       RETURNING id`,
      [organizationId]
    )
    return fallback.rows[0]!.id
  }
  const selected = await client.query<{ id: string }>(
    `SELECT id FROM store.make_models
     WHERE id = $1 AND organization_id = $2 AND active`,
    [makeModelId, organizationId]
  )
  if (!selected.rows[0]) throw new Error("Select a valid Make/Model.")
  return selected.rows[0].id
}

async function requestedAssetClassificationPath(
  client: PoolClient,
  input: {
    assetCategory?: string | null
    assetCategoryId?: string | null
    assetName?: string | null
    assetNameId?: string | null
    assetSubcategory?: string | null
    assetSubcategoryId?: string | null
    organizationId: string
  }
) {
  const assetCategoryId = input.assetCategoryId?.trim() || null
  const assetSubcategoryId = input.assetSubcategoryId?.trim() || null
  const assetNameId = input.assetNameId?.trim() || null
  const suppliedIds = [assetCategoryId, assetSubcategoryId, assetNameId].filter(
    Boolean
  ).length

  if (suppliedIds) {
    if (!assetCategoryId || !assetSubcategoryId || !assetNameId) {
      throw new Error(
        "Select a complete Store Category, Subcategory, and Asset Name combination."
      )
    }
    const classification = await assetClassificationPath(client, {
      assetCategoryId,
      assetNameId,
      assetSubcategoryId,
      organizationId: input.organizationId,
    })
    return {
      ...classification,
      asset_category_id: assetCategoryId,
      asset_name_id: assetNameId,
      asset_subcategory_id: assetSubcategoryId,
    }
  }

  const assetCategory = requiredText(input.assetCategory, "Category")
  const assetSubcategory = requiredText(input.assetSubcategory, "Subcategory")
  const assetName = requiredText(input.assetName, "Asset name")
  const existing = await client.query<{
    asset_category: string
    asset_category_id: string
    asset_name: string
    asset_name_id: string
    asset_subcategory: string
    asset_subcategory_id: string
  }>(
    `
      SELECT category.id AS asset_category_id,
        category.name AS asset_category,
        subcategory.id AS asset_subcategory_id,
        subcategory.name AS asset_subcategory,
        asset_name.id AS asset_name_id,
        asset_name.name AS asset_name
      FROM store.asset_categories category
      JOIN store.asset_subcategories subcategory
        ON subcategory.category_id = category.id
      JOIN store.asset_names asset_name
        ON asset_name.subcategory_id = subcategory.id
      WHERE category.organization_id = $1
        AND subcategory.organization_id = $1
        AND asset_name.organization_id = $1
        AND lower(category.name) = lower($2)
        AND lower(subcategory.name) = lower($3)
        AND lower(asset_name.name) = lower($4)
        AND category.active AND subcategory.active AND asset_name.active
      LIMIT 1
    `,
    [input.organizationId, assetCategory, assetSubcategory, assetName]
  )
  return (
    existing.rows[0] ?? {
      asset_category: assetCategory,
      asset_category_id: null,
      asset_name: assetName,
      asset_name_id: null,
      asset_subcategory: assetSubcategory,
      asset_subcategory_id: null,
    }
  )
}

async function machineIdForReference(
  client: PoolClient,
  organizationId: string,
  machineNumber: string | null | undefined
) {
  if (!machineNumber?.trim()) return null
  const result = await client.query<{ id: string }>(
    `
      SELECT id FROM catalog.machines
      WHERE organization_id = $1 AND lower(machine_number) = lower($2)
      ORDER BY active DESC, updated_at DESC
      LIMIT 1
    `,
    [organizationId, machineNumber.trim()]
  )
  if (!result.rows[0])
    throw new Error("Machine was not found in Machine Master.")
  return result.rows[0].id
}

export async function getStorePurchaseOrderWithClient(
  client: PoolClient,
  input: { organizationId: string; purchaseOrderId: string },
  options: { includePending?: boolean } = {}
): Promise<StorePurchaseOrderDocument | null> {
  const order = await client.query<StorePurchaseOrderDocument["order"]>(
    `
      SELECT purchase_order.id,
        purchase_order.order_number AS "orderNumber",
        purchase_order.order_date::text AS "orderDate",
        purchase_order.status, purchase_order.remark,
        purchase_order.order_type AS "orderType",
        supplier.code AS "supplierCode",
        supplier.name AS "supplierName", supplier.email AS "supplierEmail",
        supplier.gst_number AS "supplierGstNumber",
        supplier.address AS "supplierAddress",
        bill_to.name AS "billToName", bill_to.address AS "billToAddress",
        bill_to.gst_number AS "billToGstNumber"
      FROM store.purchase_orders purchase_order
      JOIN store.suppliers supplier ON supplier.id = purchase_order.supplier_id
      LEFT JOIN store.bill_to_companies bill_to
        ON bill_to.id = purchase_order.bill_to_company_id
      WHERE purchase_order.id = $1 AND purchase_order.organization_id = $2
        AND ($3::boolean OR purchase_order.issuance_state = 'issued')
    `,
    [
      input.purchaseOrderId,
      input.organizationId,
      options.includePending ?? false,
    ]
  )
  if (!order.rows[0]) return null
  const lines = await client.query<StorePurchaseOrderDocument["lines"][number]>(
    `
      SELECT item.type_code AS "typeCode", item.identification_name AS "itemName",
        item.asset_name AS "assetName", item.asset_category AS "assetCategory",
        item.asset_subcategory AS "assetSubcategory", item.unit,
        make_model.name AS "makeModel",
        trim_scale(line.ordered_quantity)::text AS "orderedQuantity",
        trim_scale(line.received_quantity)::text AS "receivedQuantity",
        line.unit_price::text AS "unitPrice"
      FROM store.purchase_order_lines line
      JOIN store.item_types item ON item.id = line.item_type_id
      LEFT JOIN store.make_models make_model ON make_model.id = item.make_model_id
      WHERE line.purchase_order_id = $1 AND line.organization_id = $2
      UNION ALL
      SELECT asset.asset_code AS "typeCode",
        repair_item.service_description AS "itemName",
        item.asset_name AS "assetName", item.asset_category AS "assetCategory",
        item.asset_subcategory AS "assetSubcategory", 'Job' AS unit,
        make_model.name AS "makeModel",
        '1' AS "orderedQuantity",
        CASE WHEN repair_item.status = 'Completed' THEN '1' ELSE '0' END
          AS "receivedQuantity",
        repair_item.service_price::text AS "unitPrice"
      FROM store.purchase_orders purchase_order
      JOIN store.repair_purchase_order_items repair_item
        ON repair_item.purchase_order_id = purchase_order.id
      JOIN store.assets asset ON asset.id = repair_item.asset_id
      JOIN store.item_types item ON item.id = asset.item_type_id
      LEFT JOIN store.make_models make_model ON make_model.id = item.make_model_id
      WHERE purchase_order.id = $1
        AND purchase_order.organization_id = $2
        AND purchase_order.order_type = 'REPAIR'
    `,
    [input.purchaseOrderId, input.organizationId]
  )
  return { lines: lines.rows, order: order.rows[0] }
}

/** Blank means "print Mayank Raw Mint"; anything else must be an active Bill To company. */
export async function validBillToCompanyId(
  client: PoolClient,
  organizationId: string,
  billToCompanyId?: string | null
) {
  const id = billToCompanyId?.trim() || null
  if (!id) return null
  const result = await client.query(
    `SELECT 1 FROM store.bill_to_companies
     WHERE id = $1 AND organization_id = $2 AND active`,
    [id, organizationId]
  )
  if (!result.rowCount) throw new Error("Choose a valid Bill To company.")
  return id
}

export async function hasIssuedStorePurchaseOrderPdf(
  client: PoolClient,
  input: { organizationId: string; purchaseOrderId: string }
) {
  const result = await client.query<{ id: string }>(
    `
      SELECT file.id
      FROM core.file_links link
      JOIN core.files file ON file.id = link.file_id
      JOIN core.file_objects object ON object.id = file.physical_object_id
      WHERE link.organization_id = $1
        AND link.target_schema = 'store'
        AND link.target_table = 'purchase_orders'
        AND link.target_id = $2
        AND link.purpose = $3
        AND link.is_current
        AND file.lifecycle_state <> 'deleted'
        AND object.lifecycle_state <> 'deleted'
      LIMIT 1
    `,
    [
      input.organizationId,
      input.purchaseOrderId,
      storePurchaseOrderPdfArtifactPurpose,
    ]
  )
  return Boolean(result.rows[0])
}

export async function authorizeStorePurchaseOrderArtifactTarget(
  client: PoolClient,
  input: { organizationId: string; purchaseOrderId: string },
  options: { requirePendingState?: boolean } = {}
) {
  const target = await client.query<{ issuance_state: string }>(
    `
      SELECT issuance_state
      FROM store.purchase_orders
      WHERE id = $1 AND organization_id = $2
      FOR KEY SHARE
    `,
    [
      requiredText(input.purchaseOrderId, "Store Purchase Order"),
      input.organizationId,
    ]
  )
  if (!target.rows[0]) throw new Error("Store Purchase Order was not found.")
  if (
    options.requirePendingState &&
    target.rows[0].issuance_state !== "pending"
  ) {
    throw new Error("Issued Store Purchase Order PDFs cannot be replaced.")
  }
}

export async function authorizeStoreItemTypeArtifactTarget(
  client: PoolClient,
  input: { itemTypeId: string; organizationId: string }
) {
  const target = await client.query<{ id: string }>(
    `
      SELECT id FROM store.item_types
      WHERE id = $1 AND organization_id = $2 AND active
      FOR KEY SHARE
    `,
    [requiredText(input.itemTypeId, "Store Item Type"), input.organizationId]
  )
  if (!target.rows[0]) throw new Error("Store Item Type was not found.")
}

export async function authorizeStoreCodeRequestArtifactTarget(
  client: PoolClient,
  input: { codeRequestId: string; organizationId: string }
) {
  const target = await client.query<{ id: string }>(
    `
      SELECT id FROM store.code_requests
      WHERE id = $1 AND organization_id = $2
      FOR KEY SHARE
    `,
    [requiredText(input.codeRequestId, "New Item Request"), input.organizationId]
  )
  if (!target.rows[0]) throw new Error("New Item Request was not found.")
}

export async function authorizeStoreSupplierPriceArtifactTarget(
  client: PoolClient,
  input: { organizationId: string; supplierPriceId: string }
) {
  const target = await client.query<{ id: string }>(
    `
      SELECT id FROM store.supplier_prices
      WHERE id = $1 AND organization_id = $2
      FOR KEY SHARE
    `,
    [
      requiredText(input.supplierPriceId, "Store Supplier Price"),
      input.organizationId,
    ]
  )
  if (!target.rows[0]) throw new Error("Store Supplier Price was not found.")
}

export async function authorizeStoreReceiptArtifactTarget(
  client: PoolClient,
  input: { organizationId: string; receiptId: string }
) {
  const target = await client.query<{ id: string }>(
    `
      SELECT id FROM store.receipts
      WHERE id = $1 AND organization_id = $2
      FOR KEY SHARE
    `,
    [requiredText(input.receiptId, "Store receipt"), input.organizationId]
  )
  if (!target.rows[0]) throw new Error("Store receipt was not found.")
}

type StoreReceiptLineInput = {
  locationId?: string | null
  manufacturerSerialNumbers?: string[]
  purchaseOrderLineId: string
  quantity: number | "remaining"
  /** Price actually paid per unit; defaults to the PO price. */
  unitPrice?: string | null
  unitDetails?: {
    installedOn?: string | null
    manufacturerMake?: string | null
    manufacturerSerialNumber?: string | null
    mcbNumber?: string | null
    stabilizerUnitId?: string | null
  }
}

type StoreReceiptInput = {
  actorUserId?: string | null
  billDate?: string | null
  billNumber?: string | null
  expectedPurchaseOrderId?: string
  lines: StoreReceiptLineInput[]
  locationId?: string | null
  organizationId: string
  receivedBy?: string | null
  warrantyPeriod?: string | null
  warrantyUntil?: string | null
}

async function stabilizerAssetId(
  client: PoolClient,
  organizationId: string,
  unitId?: string | null
) {
  const code = unitId?.trim()
  if (!code) return null
  const result = await client.query<{ id: string }>(
    `SELECT id FROM store.assets
     WHERE organization_id = $1 AND lower(asset_code) = lower($2)`,
    [organizationId, code]
  )
  if (!result.rows[0]) throw new Error(`Stabiliser Unit ID ${code} was not found.`)
  return result.rows[0].id
}

async function mcbUnitCode(
  client: PoolClient,
  organizationId: string,
  unitId?: string | null
) {
  const code = unitId?.trim()
  if (!code) return null
  const result = await client.query<{ assetCode: string }>(
    `SELECT asset_code AS "assetCode" FROM store.assets
     WHERE organization_id = $1 AND lower(asset_code) = lower($2)`,
    [organizationId, code]
  )
  if (!result.rows[0]) throw new Error(`MCB Unit ID ${code} was not found.`)
  return result.rows[0].assetCode
}

async function receiveStockWithClient(
  client: PoolClient,
  input: StoreReceiptInput
) {
  const warrantyDays = warrantyPeriodDays(input.warrantyPeriod)
  const warrantyPeriod = warrantyDays?.toString() ?? null
  const destination = await client.query<{ accountableStoreId: string }>(
    `SELECT location.accountable_store_id AS "accountableStoreId"
     FROM store.locations location
     JOIN store.accountable_stores accountable
       ON accountable.id = location.accountable_store_id
     WHERE location.organization_id = $1
       AND location.location_type = 'STORE' AND location.active
       AND accountable.organization_id = $1 AND accountable.kind = 'MAIN'
       AND accountable.active
     LIMIT 1`,
    [input.organizationId]
  )
  if (!destination.rows[0]) {
    throw new Error("Goods must be received into an active Main Store location.")
  }
  const linesById = new Map(
    input.lines.map((line) => [line.purchaseOrderLineId, line] as const)
  )
  if (!linesById.size) {
    throw new Error("Select at least one Purchase Order line to receive.")
  }
  if (linesById.size !== input.lines.length) {
    throw new Error(
      "A Purchase Order line can be selected only once per receipt."
    )
  }
  const order = await client.query<{
    id: string
    identification_name: string
    issuance_state: string
    item_type_id: string
    next_asset_number: number
    order_type: "GOODS" | "REPAIR"
    order_number: string
    cancelled_quantity: string
    ordered_quantity: string
    purchase_order_id: string
    received_quantity: string
    status: string
    supplier_id: string
    tracking_mode: StoreTrackingMode
    type_code: string
    unit: string
    unit_price: string | null
  }>(
    `
      SELECT line.id, line.purchase_order_id, line.item_type_id,
        purchase_order.supplier_id,
        purchase_order.order_number, line.ordered_quantity::text,
        line.received_quantity::text, line.cancelled_quantity::text,
        line.unit_price::text,
        purchase_order.status, purchase_order.order_type,
        purchase_order.issuance_state, item.type_code,
        item.identification_name, item.tracking_mode, item.next_asset_number, item.unit
      FROM store.purchase_order_lines line
      JOIN store.purchase_orders purchase_order
        ON purchase_order.id = line.purchase_order_id
      JOIN store.item_types item ON item.id = line.item_type_id
      WHERE line.id = ANY($1::uuid[]) AND line.organization_id = $2
      ORDER BY line.id
      FOR UPDATE OF line, purchase_order, item
    `,
    [[...linesById.keys()].sort(), input.organizationId]
  )
  if (order.rows.length !== linesById.size) {
    throw new Error("Purchase Order was not found.")
  }
  const purchaseOrderIds = new Set(
    order.rows.map((row) => row.purchase_order_id)
  )
  if (purchaseOrderIds.size !== 1) {
    throw new Error(
      "A bulk receipt can include lines from only one Purchase Order."
    )
  }
  const purchaseOrderId = order.rows[0]!.purchase_order_id
  if (
    input.expectedPurchaseOrderId &&
    input.expectedPurchaseOrderId !== purchaseOrderId
  ) {
    throw new Error(
      "Selected lines do not belong to the chosen Purchase Order."
    )
  }
  if (order.rows[0]!.issuance_state !== "issued") {
    throw new Error("Purchase Order has not been issued.")
  }
  if (order.rows[0]!.order_type !== "GOODS") {
    throw new Error("Repair Purchase Orders do not create stock receipts.")
  }
  if (order.rows[0]!.status === "Cancelled") {
    throw new Error("A cancelled Purchase Order cannot be received.")
  }
  const preparedLines = order.rows.map((row) => {
    const lineInput = linesById.get(row.id)!
    const remainingQuantity =
      Number(row.ordered_quantity) - Number(row.received_quantity) -
      Number(row.cancelled_quantity)
    if (remainingQuantity <= 0) {
      throw new Error(
        `Purchase Order ${row.order_number} has no remaining quantity for this line.`
      )
    }
    const quantity = positiveQuantity(
      lineInput.quantity === "remaining"
        ? remainingQuantity
        : lineInput.quantity
    )
    if (quantity > remainingQuantity) {
      throw new Error(
        `Receipt quantity exceeds the remaining Purchase Order quantity of ${remainingQuantity}.`
      )
    }
    if (row.tracking_mode === "SERIALIZED" && !Number.isInteger(quantity)) {
      throw new Error("Non Consumable quantity must be a whole number.")
    }
    assertStoreQuantityForUnit(quantity, row.unit, `Receipt quantity for ${row.type_code}`)
    if (lineInput.unitDetails && (row.tracking_mode !== "SERIALIZED" || quantity !== 1)) {
      throw new Error("Individual Unit ID details require a single Non Consumable unit.")
    }
    const unitPrice = lineInput.unitPrice?.trim() || row.unit_price
    if (unitPrice === null) {
      throw new Error(`Enter the received price for ${row.type_code}; its Purchase Order has no price.`)
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(unitPrice)) {
      throw new Error(`Received price for ${row.type_code} must be a number with up to 2 decimals.`)
    }
    return { ...row, lineInput, quantity, unit_price: unitPrice }
  })
  const lineLocations = new Map<string, Awaited<ReturnType<typeof resolveStoreStorageLocation>>>()
  for (const line of preparedLines) {
    lineLocations.set(line.id, await resolveStoreStorageLocation(client, {
      itemTypeId: line.item_type_id,
      locationId: line.lineInput.locationId ?? input.locationId,
      organizationId: input.organizationId,
      storeId: destination.rows[0].accountableStoreId,
    }))
  }
  const receiptNumber = await nextDocumentNumber(client, {
    counterKey: "RECEIPT",
    organizationId: input.organizationId,
    prefix: "STR-GRN",
  })
  const receipt = await client.query<{ id: string }>(
    `
      INSERT INTO store.receipts (
        organization_id, receipt_number, purchase_order_line_id,
        purchase_order_id, location_id, supplier_id, bill_number, bill_date,
        received_by, created_by_user_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7,
        NULLIF($8, '')::date, $9, $10)
      RETURNING id
    `,
    [
      input.organizationId,
      receiptNumber,
      preparedLines[0]!.id,
      purchaseOrderId,
      lineLocations.get(preparedLines[0]!.id)!.id,
      preparedLines[0]!.supplier_id,
      input.billNumber?.trim() || null,
      input.billDate ?? null,
      input.receivedBy?.trim() || null,
      input.actorUserId ?? null,
    ]
  )
  if (input.billNumber?.trim()) {
    await client.query(
      `
        INSERT INTO store.documents (
          organization_id, receipt_id, document_type, bill_number,
          created_by_user_id
        ) VALUES ($1, $2, 'BILL', $3, $4)
      `,
      [
        input.organizationId,
        receipt.rows[0]!.id,
        input.billNumber.trim(),
        input.actorUserId ?? null,
      ]
    )
  }
  const assetCodes: string[] = []
  const receivedLines = []
  const nextAssetNumberByItem = new Map<string, number>()
  for (const orderLine of preparedLines) {
    const location = lineLocations.get(orderLine.id)!
    const unitDetails = orderLine.lineInput.unitDetails
    const connectedStabilizerId = await stabilizerAssetId(
      client,
      input.organizationId,
      unitDetails?.stabilizerUnitId
    )
    const connectedMcbUnitId = await mcbUnitCode(
      client,
      input.organizationId,
      unitDetails?.mcbNumber
    )
    const receiptLine = await client.query<{ id: string }>(
      `
        INSERT INTO store.receipt_lines (
          organization_id, receipt_id, purchase_order_line_id, item_type_id,
          quantity, unit_price, warranty_until, warranty_period
        ) VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, '')::date, $8)
        RETURNING id
      `,
      [
        input.organizationId,
        receipt.rows[0]!.id,
        orderLine.id,
        orderLine.item_type_id,
        orderLine.quantity,
        orderLine.unit_price,
        input.warrantyUntil ?? null,
        warrantyPeriod,
      ]
    )
    const lineAssetCodes: string[] = []
    if (orderLine.tracking_mode === "SERIALIZED") {
      const firstAssetNumber =
        nextAssetNumberByItem.get(orderLine.item_type_id) ??
        orderLine.next_asset_number
      for (let index = 0; index < orderLine.quantity; index += 1) {
        const assetCode = storeUnitId(
          orderLine.type_code,
          firstAssetNumber + index
        )
        const asset = await client.query<{ id: string }>(
          `
          INSERT INTO store.assets (
            organization_id, item_type_id, receipt_line_id, asset_code,
            identification_name, manufacturer_serial_number,
            current_location_id, accountable_store_id,
            warranty_until, warranty_period, acquired_on,
            installed_on, stabilizer_asset_id, mcb_number, manufacturer_make,
            created_by_user_id, updated_by_user_id
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
            NULLIF($9, '')::date, $10,
            COALESCE(NULLIF($11, '')::date, current_date),
            NULLIF($12, '')::date, $13, $14, $15, $16, $16)
          RETURNING id
        `,
          [
            input.organizationId,
            orderLine.item_type_id,
            receiptLine.rows[0]!.id,
            assetCode,
            orderLine.identification_name,
            unitDetails?.manufacturerSerialNumber?.trim() ||
              orderLine.lineInput.manufacturerSerialNumbers?.[index]?.trim() ||
              null,
            location.id,
            destination.rows[0].accountableStoreId,
            warrantyEndDate(unitDetails?.installedOn, warrantyDays),
            warrantyPeriod,
            input.billDate ?? null,
            unitDetails?.installedOn ?? null,
            connectedStabilizerId,
            connectedMcbUnitId,
            unitDetails?.manufacturerMake?.trim() || null,
            input.actorUserId ?? null,
          ]
        )
        assetCodes.push(assetCode)
        lineAssetCodes.push(assetCode)
        await client.query(
          `
          INSERT INTO store.stock_movements (
            organization_id, item_type_id, asset_id, location_id,
            receipt_line_id, movement_type, quantity,
            to_holder_type, to_holder_reference, to_holder_name, moved_by,
            created_by_user_id
          ) SELECT $1, $2, $3, $4, $5, 'RECEIPT', 1,
            'STORE', location.code, location.name, $6, $7
          FROM store.locations location
          WHERE location.id = $4 AND location.organization_id = $1
        `,
          [
            input.organizationId,
            orderLine.item_type_id,
            asset.rows[0]!.id,
            location.id,
            receiptLine.rows[0]!.id,
            input.receivedBy?.trim() || null,
            input.actorUserId ?? null,
          ]
        )
      }
      nextAssetNumberByItem.set(
        orderLine.item_type_id,
        firstAssetNumber + orderLine.quantity
      )
      await client.query(
        `UPDATE store.item_types
         SET next_asset_number = next_asset_number + $1, updated_at = now()
         WHERE id = $2`,
        [orderLine.quantity, orderLine.item_type_id]
      )
    } else {
      await client.query(
        `
        INSERT INTO store.stock_movements (
          organization_id, item_type_id, location_id, receipt_line_id,
          movement_type, quantity, to_holder_type,
          to_holder_reference, to_holder_name, moved_by, created_by_user_id
        ) SELECT $1, $2, $3, $4, 'RECEIPT', $5,
          'STORE', location.code, location.name, $6, $7
        FROM store.locations location
        WHERE location.id = $3 AND location.organization_id = $1
      `,
        [
          input.organizationId,
          orderLine.item_type_id,
          location.id,
          receiptLine.rows[0]!.id,
          orderLine.quantity,
          input.receivedBy?.trim() || null,
          input.actorUserId ?? null,
        ]
      )
    }
    await client.query(
      `
      UPDATE store.purchase_order_lines
      SET received_quantity = received_quantity + $1,
        updated_at = now(), updated_by_user_id = $2
      WHERE id = $3
    `,
      [orderLine.quantity, input.actorUserId ?? null, orderLine.id]
    )
    receivedLines.push({
      assetCodes: lineAssetCodes,
      purchaseOrderLineId: orderLine.id,
    })
  }
  await openSampleChecksForReceipt(client, {
    actorUserId: input.actorUserId,
    organizationId: input.organizationId,
    receiptId: receipt.rows[0]!.id,
  })
  await refreshPurchaseOrderStatus(client, purchaseOrderId, input.actorUserId)
  return {
    assetCodes,
    lines: receivedLines,
    purchaseOrderId,
    receiptId: receipt.rows[0]!.id,
    receiptNumber,
  }
}

type StoreRequisitionIssueInput = {
  actorUserId?: string | null
  assetCode?: string | null
  assetCodes?: string[]
  holderName?: string | null
  holderReference?: string | null
  holderType?: StoreHolderType
  issuedBy?: string | null
  organizationId: string
  quantity: number | "remaining"
  remark?: string | null
  requisitionId: string
}

async function issueRequisitionWithClient(
  client: PoolClient,
  input: StoreRequisitionIssueInput
) {
  const request = await client.query<{
    accountable_store_id: string
    department: string
    fulfillment_kind: "DEPARTMENT_USE" | "PERSON_USE" | "STORE_TRANSFER"
    issued_quantity: string
    item_type_id: string
    location_id: string
    reassignment_department_active: boolean | null
    reassignment_department_code: string | null
    reassignment_department_id: string | null
    reassignment_department_name: string | null
    requested_quantity: string
    recipient_name: string | null
    recipient_reference: string | null
    requested_asset_id: string | null
    status: string
    tracking_mode: StoreTrackingMode
    unit: string
  }>(
    `
      SELECT request.item_type_id, request.location_id,
        source_location.accountable_store_id,
        request.requested_asset_id,
        request.requested_quantity::text, request.issued_quantity::text,
        request.status, header.department, header.fulfillment_kind,
        header.recipient_reference, header.recipient_name, item.tracking_mode, item.unit,
        repair_item.reassignment_department_id,
        destination.active AS reassignment_department_active,
        destination.code AS reassignment_department_code,
        destination.name AS reassignment_department_name
      FROM store.requisitions request
      JOIN store.requisition_headers header
        ON header.id = request.request_header_id
      JOIN store.locations source_location
        ON source_location.id = request.location_id
      JOIN store.accountable_stores accountable
        ON accountable.id = source_location.accountable_store_id
        AND accountable.organization_id = request.organization_id
        AND accountable.kind = 'MAIN'
      JOIN store.item_types item ON item.id = request.item_type_id
      LEFT JOIN store.repair_purchase_order_items repair_item
        ON repair_item.reassignment_requisition_id = request.id
      LEFT JOIN recruitment.departments destination
        ON destination.id = repair_item.reassignment_department_id
          AND destination.organization_id = request.organization_id
      WHERE request.id = $1 AND request.organization_id = $2
        AND source_location.organization_id = $2
        AND source_location.active
      FOR UPDATE OF request, item
    `,
    [input.requisitionId, input.organizationId]
  )
  const row = request.rows[0]
  if (!row) throw new Error("Store request was not found.")
  if (row.fulfillment_kind === "STORE_TRANSFER") {
    throw new Error("Fulfill this request with a Store responsibility transfer.")
  }
  if (row.status === "Cancelled" || row.status === "Fulfilled") {
    throw new Error("This Store request is already closed.")
  }
  const remaining = Number(row.requested_quantity) - Number(row.issued_quantity)
  const quantity = positiveQuantity(
    input.quantity === "remaining" ? remaining : input.quantity
  )
  if (quantity > remaining) {
    throw new Error(`Only ${remaining} remains to be issued.`)
  }
  assertStoreQuantityForUnit(quantity, row.unit)
  const holderType = row.fulfillment_kind === "PERSON_USE"
    ? "PERSON" : input.holderType ?? "DEPARTMENT"
  if (row.reassignment_department_id &&
    (holderType !== "DEPARTMENT" || !row.reassignment_department_active)) {
    throw new Error("Select an active reassignment Department.")
  }
  const holderReference = row.reassignment_department_id
    ? row.reassignment_department_code!
    : row.fulfillment_kind === "PERSON_USE"
      ? requiredText(row.recipient_reference, "Employee ID")
      : input.holderReference?.trim() || row.department
  const holderName = row.reassignment_department_id
    ? row.reassignment_department_name!
    : row.fulfillment_kind === "PERSON_USE"
      ? requiredText(row.recipient_name, "Employee name")
      : input.holderName?.trim() || row.department
  if (row.tracking_mode === "SERIALIZED") {
    if (!Number.isInteger(quantity)) {
      throw new Error("Non Consumable quantity must be a whole number.")
    }
    const requestedAssetCodes = (
      input.assetCodes ?? (input.assetCode ? [input.assetCode] : [])
    )
      .map((assetCode) => assetCode.trim())
      .filter(Boolean)
    const distinctAssetCodes = new Set(
      requestedAssetCodes.map((assetCode) => assetCode.toLowerCase())
    )
    if (
      requestedAssetCodes.length !== quantity ||
      distinctAssetCodes.size !== requestedAssetCodes.length
    ) {
      throw new Error(
        `Select exactly ${quantity} distinct Unit ID${quantity === 1 ? "" : "s"}.`
      )
    }
    if (row.requested_asset_id) {
      if (quantity !== 1) {
        throw new Error("An exact Unit ID request must be issued as one unit.")
      }
      const requestedUnit = await client.query<{ asset_code: string }>(
        `SELECT asset_code FROM store.assets
          WHERE id = $1 AND organization_id = $2`,
        [row.requested_asset_id, input.organizationId]
      )
      if (
        !requestedUnit.rows[0] ||
        requestedAssetCodes[0]?.toLowerCase() !==
          requestedUnit.rows[0].asset_code.toLowerCase()
      ) {
        throw new Error("Issue the exact Unit ID named in this request.")
      }
    }
    const machineId =
      holderType === "MACHINE"
        ? await machineIdForReference(
            client,
            input.organizationId,
            holderReference
          )
        : null
    const selectedAssets = await client.query<{ id: string }>(
      `
        SELECT asset.id
        FROM store.assets asset
        WHERE asset.organization_id = $1
          AND lower(asset.asset_code) = ANY($2::text[])
          AND asset.item_type_id = $3
          AND asset.current_location_id = $4
          AND asset.accountable_store_id = $5
          AND asset.current_holder_type = 'STORE'
          AND asset.status = 'AVAILABLE'
           AND NOT EXISTS (
             SELECT 1 FROM store.requisitions reserved
             WHERE reserved.requested_asset_id = asset.id
               AND reserved.status IN ('Pending', 'Partially Issued')
               AND reserved.id <> $6
           )
          AND NOT EXISTS (
            SELECT 1 FROM store.repair_purchase_order_items repair_item
            JOIN store.purchase_orders purchase_order
              ON purchase_order.id = repair_item.purchase_order_id
            WHERE repair_item.asset_id = asset.id
              AND repair_item.organization_id = $1
              AND repair_item.status = 'Open'
              AND purchase_order.issuance_state IN ('pending', 'issued')
              AND purchase_order.status = 'Open'
          )
        ORDER BY asset.asset_code
        FOR UPDATE OF asset
      `,
      [
        input.organizationId,
        [...distinctAssetCodes],
        row.item_type_id,
        row.location_id,
        row.accountable_store_id,
        input.requisitionId,
      ]
    )
    if (selectedAssets.rows.length !== quantity) {
      throw new Error(
        "A selected Unit ID is not available in the selected Store."
      )
    }
    const assetIds = selectedAssets.rows.map((asset) => asset.id)
    await client.query(
      `
        UPDATE store.assets
        SET status = 'ASSIGNED', current_holder_type = $1,
          current_holder_reference = $2, current_holder_name = $3,
          current_machine_id = $4, current_vendor_id = NULL,
          current_supplier_id = NULL, current_location_id = NULL,
          updated_at = now(), updated_by_user_id = $5
        WHERE id = ANY($6::uuid[])
      `,
      [
        holderType,
        holderReference,
        holderName,
        machineId,
        input.actorUserId ?? null,
        assetIds,
      ]
    )
    await client.query(
      `
        INSERT INTO store.stock_movements (
          organization_id, item_type_id, asset_id, location_id,
          requisition_id, movement_type, quantity,
          from_holder_type, from_holder_reference, from_holder_name,
          to_holder_type, to_holder_reference, to_holder_name,
          moved_by, remark, created_by_user_id
        )
        SELECT $1, $2, asset_id, $3, $4, 'ISSUE', -1,
          'STORE', location.code, location.name, $5, $6, $7, $8, $9, $10
        FROM unnest($11::uuid[]) AS selected_asset(asset_id)
        JOIN store.locations location
          ON location.id = $3 AND location.organization_id = $1
      `,
      [
        input.organizationId,
        row.item_type_id,
        row.location_id,
        input.requisitionId,
        holderType,
        holderReference,
        holderName,
        input.issuedBy?.trim() || null,
        input.remark?.trim() || null,
        input.actorUserId ?? null,
        assetIds,
      ]
    )
  } else {
    if (
      input.assetCode?.trim() ||
      input.assetCodes?.some((code) => code.trim())
    ) {
      throw new Error("Unit IDs can be selected only for Non Consumables.")
    }
    const balances = await client.query<{ available: string; locationId: string }>(
      `
        SELECT location.id AS "locationId", sum(movement.quantity)::text AS available
        FROM store.stock_movements movement
        JOIN store.locations location ON location.id = movement.location_id
        WHERE movement.organization_id = $1 AND movement.item_type_id = $2
          AND movement.asset_id IS NULL AND location.accountable_store_id = $3
          AND location.organization_id = $1 AND location.location_type = 'STORE'
          AND location.active
        GROUP BY location.id
        HAVING sum(movement.quantity) <> 0
        ORDER BY sum(movement.quantity) DESC, location.id
      `,
      [input.organizationId, row.item_type_id, row.accountable_store_id]
    )
    let remainingUnits = Math.round(quantity * 1000)
    const availableUnits = balances.rows.reduce((total, balance) =>
      total + Math.round(Number(balance.available) * 1000), 0)
    if (availableUnits < remainingUnits) {
      throw new Error("Insufficient current stock for this issue.")
    }
    const deductions = balances.rows.flatMap((balance) => {
      const units = Math.min(remainingUnits, Math.max(0, Math.round(Number(balance.available) * 1000)))
      remainingUnits -= units
      return units > 0 ? [{ locationId: balance.locationId, quantity: units / 1000 }] : []
    })
    await client.query(
      `
        INSERT INTO store.stock_movements (
          organization_id, item_type_id, location_id, requisition_id,
          movement_type, quantity, from_holder_type,
          from_holder_reference, from_holder_name,
          to_holder_type, to_holder_reference,
          to_holder_name, moved_by, remark, created_by_user_id
        ) SELECT $1, $2, deduction.location_id, $4, 'ISSUE', deduction.quantity * -1,
          'STORE', location.code, location.name, $6, $7, $8, $9, $10, $11
        FROM unnest($3::uuid[], $5::numeric[]) AS deduction(location_id, quantity)
        JOIN store.locations location ON location.id = deduction.location_id
          AND location.organization_id = $1
      `,
      [
        input.organizationId,
        row.item_type_id,
        deductions.map((deduction) => deduction.locationId),
        input.requisitionId,
        deductions.map((deduction) => deduction.quantity),
        holderType,
        holderReference,
        holderName,
        input.issuedBy?.trim() || null,
        input.remark?.trim() || null,
        input.actorUserId ?? null,
      ]
    )
  }
  const issuedQuantity = Number(row.issued_quantity) + quantity
  const status =
    issuedQuantity === Number(row.requested_quantity)
      ? "Fulfilled"
      : "Partially Issued"
  await client.query(
    `
      UPDATE store.requisitions
      SET issued_quantity = $1, status = $2, updated_at = now(),
        updated_by_user_id = $3
      WHERE id = $4
    `,
    [issuedQuantity, status, input.actorUserId ?? null, input.requisitionId]
  )

  return { issuedQuantity: String(issuedQuantity), status }
}

/** PURCHASE = buying the item; RENEWAL = the supplier's charge for renewing one. */
export type StorePriceType = "PURCHASE" | "RENEWAL"

/** A renewal price typed because the price master has none for this supplier yet. */
export function renewalFirstPrice(value: string | null | undefined) {
  const price = value?.trim() ?? ""
  if (!/^\d+(?:\.\d{1,2})?$/.test(price))
    throw new Error("Enter the renewal price (up to two decimals). It is saved in the price master for next time.")
  return price
}

export function createStoreRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)
  const calibration = createStoreCalibrationRepository(pool)

  const issuePurchaseOrder = async (input: {
    organizationId: string
    purchaseOrderId: string
    storeIssuedPdf: StoreIssuedPdfWriter
  }) => {
    const prepared = await withTransaction(pool, (client) =>
      getStorePurchaseOrderWithClient(
        client,
        {
          organizationId: input.organizationId,
          purchaseOrderId: input.purchaseOrderId,
        },
        { includePending: true }
      )
    )
    if (!prepared) throw new Error("Store Purchase Order was not found.")
    const alreadyStored = await withTransaction(pool, (client) =>
      hasIssuedStorePurchaseOrderPdf(client, input)
    )
    if (!alreadyStored) {
      await input.storeIssuedPdf({
        document: prepared,
        organizationId: input.organizationId,
        purchaseOrderId: input.purchaseOrderId,
      })
    }
    return withTransaction(pool, async (client) => {
      await lockToolingAllocation(client, input.organizationId)
      const order = await client.query<{
        created_by_user_id: string | null
        issuance_state: string
        order_number: string
        order_type: "GOODS" | "REPAIR"
        origin_store_id: string | null
        remark: string | null
        renewal: boolean
        supplier_code: string
        supplier_id: string
        supplier_name: string
      }>(
        `
          SELECT purchase_order.issuance_state, purchase_order.order_number,
            purchase_order.order_type, purchase_order.origin_store_id,
            purchase_order.remark,
            purchase_order.created_by_user_id,
            EXISTS (SELECT 1 FROM store.renewal_requests renewal
              WHERE renewal.purchase_order_id = purchase_order.id) AS renewal,
            supplier.id AS supplier_id, supplier.code AS supplier_code,
            supplier.name AS supplier_name
          FROM store.purchase_orders purchase_order
          JOIN store.suppliers supplier ON supplier.id = purchase_order.supplier_id
          WHERE purchase_order.id = $1 AND purchase_order.organization_id = $2
          FOR UPDATE OF purchase_order
        `,
        [input.purchaseOrderId, input.organizationId]
      )
      if (!order.rows[0]) throw new Error("Store Purchase Order was not found.")
      if (!(await hasIssuedStorePurchaseOrderPdf(client, input))) {
        throw new Error(
          "The Store Purchase Order PDF was not stored. Retry this issuance."
        )
      }
      if (order.rows[0].issuance_state === "pending") {
        // A renewal PO leaves the unit where it is; its renewal request sends it.
        if (order.rows[0].order_type === "REPAIR" && !order.rows[0].renewal) {
          const assets = await client.query<{
            asset_code: string
            accountable_store_id: string
            current_holder_name: string | null
            current_holder_reference: string | null
            current_holder_type: StoreHolderType
            current_location_id: string | null
            id: string
            item_type_id: string
            reassignment_department_id: string | null
            reassignment_requisition_id: string | null
            repair_item_id: string
            status: string
            type_code: string
          }>(
            `
              SELECT asset.id, asset.asset_code, asset.item_type_id,
                asset.accountable_store_id,
                asset.current_location_id, asset.current_holder_type,
                asset.current_holder_reference, asset.current_holder_name,
                asset.status, item.type_code,
                repair_item.id AS repair_item_id,
                repair_item.reassignment_department_id,
                repair_item.reassignment_requisition_id
              FROM store.repair_purchase_order_items repair_item
              JOIN store.assets asset ON asset.id = repair_item.asset_id
              JOIN store.item_types item ON item.id = asset.item_type_id
              WHERE repair_item.purchase_order_id = $1
                AND repair_item.organization_id = $2
              ORDER BY asset.id
              FOR UPDATE OF asset
            `,
            [input.purchaseOrderId, input.organizationId]
          )
          if (!assets.rows.length)
            throw new Error("Repair asset was not found.")
          for (const asset of assets.rows) {
            if (asset.status === "SCRAPPED" || asset.status === "LOST" ||
              asset.current_holder_type === "SUPPLIER") {
              throw new Error("Unit ID is no longer available for this Repair PO.")
            }
            if (!order.rows[0].origin_store_id ||
              asset.accountable_store_id !== order.rows[0].origin_store_id) {
              throw new Error("Repair PO origin no longer matches Unit ID accountability.")
            }
            const storeLocation = await client.query<{
              code: string
              id: string
              name: string
            }>(
              `SELECT location.id, location.code, location.name
               FROM store.locations location
               WHERE location.organization_id = $1
                 AND location.location_type = 'STORE' AND location.active
                 AND location.accountable_store_id = $5
               ORDER BY CASE
                 WHEN $2::text = 'STORE' AND location.id = $3::uuid THEN 0
                 WHEN location.id = (
                   SELECT movement.location_id
                   FROM store.stock_movements movement
                   JOIN store.locations prior
                     ON prior.id = movement.location_id
                   WHERE movement.organization_id = $1
                     AND movement.asset_id = $4
                     AND prior.location_type = 'STORE' AND prior.active
                   ORDER BY movement.moved_at DESC, movement.id DESC
                   LIMIT 1
                 ) THEN 1
                 WHEN upper(btrim(location.code)) = 'MAIN' THEN 2
                 ELSE 3 END, location.created_at, location.id
               LIMIT 1`,
              [input.organizationId, asset.current_holder_type,
                asset.current_location_id, asset.id,
                order.rows[0].origin_store_id]
            )
            const location = storeLocation.rows[0]
            if (!location) throw new Error("An active Store location is required.")
            if (asset.current_holder_type === "STORE" &&
              asset.current_location_id !== location.id) {
              throw new Error("Unit ID's current Store location must be active.")
            }
            if (asset.current_holder_type !== "STORE") {
              await client.query(
                `INSERT INTO store.stock_movements (
                   organization_id, item_type_id, asset_id, location_id,
                   movement_type, quantity, from_holder_type,
                   from_holder_reference, from_holder_name,
                   to_holder_type, to_holder_reference, to_holder_name,
                   remark, created_by_user_id
                 ) VALUES ($1, $2, $3, $4, 'RETURN', 1,
                   $5, $6, $7, 'STORE', $8, $9, $10, $11)`,
                [input.organizationId, asset.item_type_id, asset.id,
                  location.id, asset.current_holder_type,
                  asset.current_holder_reference, asset.current_holder_name,
                  location.code, location.name,
                  `Returned to Store for repair under ${order.rows[0].order_number}.`,
                  order.rows[0].created_by_user_id]
              )
            }
            await client.query(
              `
              UPDATE store.assets
              SET status = 'UNDER_MAINTENANCE',
                current_holder_type = 'SUPPLIER',
                current_holder_reference = $1,
                current_holder_name = $2,
                current_supplier_id = $3,
                current_vendor_id = NULL,
                current_machine_id = NULL,
                current_location_id = NULL,
                updated_at = now(), updated_by_user_id = $4
              WHERE id = $5
            `,
              [
                order.rows[0].supplier_code,
                order.rows[0].supplier_name,
                order.rows[0].supplier_id,
                order.rows[0].created_by_user_id,
                asset.id,
              ]
            )
            const movement = await client.query<{ id: string }>(
              `
              INSERT INTO store.stock_movements (
                organization_id, item_type_id, asset_id, location_id,
                movement_type, quantity, from_holder_type,
                from_holder_reference, from_holder_name, to_holder_type,
                to_holder_reference, to_holder_name, remark,
                created_by_user_id
              ) VALUES ($1, $2, $3, $4, 'TRANSFER_OUT', -1,
                $5, $6, $7, 'SUPPLIER', $8, $9, $10, $11)
              RETURNING id
            `,
              [
                input.organizationId,
                asset.item_type_id,
                asset.id,
                location.id,
                "STORE",
                location.code,
                location.name,
                order.rows[0].supplier_code,
                order.rows[0].supplier_name,
                order.rows[0].remark ??
                  `Sent for repair under ${order.rows[0].order_number}.`,
                order.rows[0].created_by_user_id,
              ]
            )
            await recordChallanItem(client, {
              actorUserId: order.rows[0].created_by_user_id,
              movementId: movement.rows[0]!.id,
              organizationId: input.organizationId,
            })
            if (asset.reassignment_department_id &&
              !asset.reassignment_requisition_id) {
              const department = await client.query<{ name: string }>(
                `SELECT name FROM recruitment.departments
                 WHERE id = $1 AND organization_id = $2 AND active`,
                [asset.reassignment_department_id, input.organizationId]
              )
              if (!department.rows[0]) {
                throw new Error("Reassignment Department is no longer active.")
              }
              const requestNumber = await nextDocumentNumber(client, {
                counterKey: "REQUISITION",
                organizationId: input.organizationId,
                prefix: "STR-REQ",
              })
              const availableStore = await client.query<{ id: string }>(
                `SELECT location.id FROM store.locations location
                 JOIN store.assets candidate
                   ON candidate.current_location_id = location.id
                 WHERE location.organization_id = $1
                   AND location.location_type = 'STORE' AND location.active
                   AND candidate.organization_id = $1
                   AND candidate.item_type_id = $2
                   AND candidate.status = 'AVAILABLE'
                   AND candidate.current_holder_type = 'STORE'
                   AND NOT EXISTS (
                     SELECT 1 FROM store.repair_purchase_order_items repair_item
                     JOIN store.purchase_orders repair_order
                       ON repair_order.id = repair_item.purchase_order_id
                     WHERE repair_item.asset_id = candidate.id
                       AND repair_item.organization_id = $1
                       AND repair_item.status = 'Open'
                       AND repair_order.issuance_state IN ('pending', 'issued')
                       AND repair_order.status = 'Open'
                   )
                 ORDER BY location.code, location.id
                 LIMIT 1`,
                [input.organizationId, asset.item_type_id]
              )
              const requestLocationId = availableStore.rows[0]?.id ?? location.id
              const purpose =
                `Automatically requested after repair PO ${order.rows[0].order_number} for Asset Code ${asset.type_code} (repairing Unit ID ${asset.asset_code}).`
              const header = await client.query<{ id: string }>(
                `INSERT INTO store.requisition_headers (
                   organization_id, request_number, location_id, department,
                   requested_by, purpose, created_by_user_id, updated_by_user_id
                 ) VALUES ($1, $2, $3, $4, $4, $5, $6, $6)
                 RETURNING id`,
                [input.organizationId, requestNumber, requestLocationId,
                  department.rows[0].name, purpose,
                  order.rows[0].created_by_user_id]
              )
              const request = await client.query<{ id: string }>(
                `INSERT INTO store.requisitions (
                   organization_id, request_header_id, request_number,
                   item_type_id, requested_asset_id, location_id,
                   department, requested_by, requested_quantity, purpose,
                   created_by_user_id, updated_by_user_id
                 ) VALUES ($1, $2, $3, $4, NULL, $5, $6, $6, 1, $7, $8, $8)
                 RETURNING id`,
                [input.organizationId, header.rows[0]!.id,
                  `${requestNumber}-01`, asset.item_type_id,
                  requestLocationId, department.rows[0].name, purpose,
                  order.rows[0].created_by_user_id]
              )
              await client.query(
                `UPDATE store.repair_purchase_order_items
                 SET reassignment_requisition_id = $1 WHERE id = $2`,
                [request.rows[0]!.id, asset.repair_item_id]
              )
            }
          }
        }
        await client.query(
          `
            UPDATE store.purchase_orders
            SET issuance_state = 'issued', issued_at = now(), updated_at = now()
            WHERE id = $1
          `,
          [input.purchaseOrderId]
        )
      }
      if (order.rows[0].order_type === "REPAIR") {
        const units = await client.query<{ asset_code: string }>(
          `SELECT asset.asset_code
           FROM store.repair_purchase_order_items repair_item
           JOIN store.assets asset ON asset.id = repair_item.asset_id
           WHERE repair_item.purchase_order_id = $1`,
          [input.purchaseOrderId]
        )
        for (const unit of units.rows) {
          await assertToolingTransferAvailable(
            client,
            input.organizationId,
            unit.asset_code
          )
        }
      }
      await queueDashboardRefresh(client, input.organizationId)
      return prepared
    })
  }

  const createRequisitionBatch = async (input: StoreRequisitionBatchInput) =>
    withTransaction(pool, async (client) => {
      if (!input.items.length) {
        throw new Error("Select at least one coded Store item.")
      }
      const itemTypeIds = input.items.map(({ itemTypeId }) => itemTypeId)
      const uniqueItemTypeIds = [...new Set(itemTypeIds)]
      const department = requiredText(input.department, "Department")
      const requestedBy = requiredText(input.requestedBy, "Requested by")
      const fulfillmentKind = input.fulfillmentKind ?? "DEPARTMENT_USE"
      if (!["DEPARTMENT_USE", "PERSON_USE", "STORE_TRANSFER"].includes(fulfillmentKind)) {
        throw new Error("Choose a valid request purpose.")
      }
      const receivingStore = fulfillmentKind === "STORE_TRANSFER"
        ? await client.query<{ id: string }>(
            `SELECT id FROM store.accountable_stores
             WHERE organization_id = $1 AND lower(code) = lower($2)
               AND active AND kind <> 'MAIN'`,
            [input.organizationId, requiredText(input.receivingStoreCode, "Receiving Store")]
          )
        : null
      if (receivingStore && !receivingStore.rows[0]) {
        throw new Error("Receiving Store was not found.")
      }
      const recipientReference = fulfillmentKind === "PERSON_USE"
        ? requiredText(input.recipientReference, "Employee ID") : null
      const recipientName = fulfillmentKind === "PERSON_USE"
        ? requiredText(input.recipientName, "Employee name") : null
      const location = await client.query<{ id: string }>(
        `
          SELECT location.id FROM store.locations location
          JOIN store.accountable_stores accountable
            ON accountable.id = location.accountable_store_id
          WHERE location.id = $1 AND location.organization_id = $2
            AND location.location_type = 'STORE' AND location.active
            AND accountable.organization_id = $2 AND accountable.kind = 'MAIN'
        `,
        [input.locationId, input.organizationId]
      )
      if (!location.rows[0]) {
        throw new Error("Select an active Store location.")
      }
      const itemTypes = await client.query<{ id: string; tracking_mode: StoreTrackingMode; unit: string }>(
        `
          SELECT id, tracking_mode, unit FROM store.item_types
          WHERE organization_id = $1 AND active AND id = ANY($2::uuid[])
        `,
        [input.organizationId, uniqueItemTypeIds]
      )
      if (itemTypes.rowCount !== uniqueItemTypeIds.length) {
        throw new Error("One or more selected Store items are unavailable.")
      }
      const trackingModeById = new Map(itemTypes.rows.map((item) => [item.id, item.tracking_mode]))
      const unitById = new Map(itemTypes.rows.map((item) => [item.id, item.unit]))
      for (const item of input.items) {
        assertStoreQuantityForUnit(item.quantity, unitById.get(item.itemTypeId)!)
      }
      const seenItemTypeIds = new Set<string>()
      const duplicateItemTypeIds = itemTypeIds.filter((id) => {
        if (seenItemTypeIds.has(id)) return true
        seenItemTypeIds.add(id)
        return false
      })
      if (duplicateItemTypeIds.length &&
        (fulfillmentKind !== "STORE_TRANSFER" || duplicateItemTypeIds.some((id) =>
          trackingModeById.get(id) !== "SERIALIZED"))) {
        throw new Error("Only distinct Unit IDs may share an Asset Code in one Store request.")
      }
      if (fulfillmentKind === "STORE_TRANSFER" && input.items.some((item) =>
        trackingModeById.get(item.itemTypeId) === "SERIALIZED" &&
        (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 500 ||
          (item.requestedUnitId && item.quantity !== 1)))) {
        throw new Error("Request 1 to 500 whole physical units per Asset Code.")
      }
      const requestedUnitIds = input.items.flatMap((item) =>
        item.requestedUnitId?.trim() ? [item.requestedUnitId.trim()] : [])
      if (new Set(requestedUnitIds).size !== requestedUnitIds.length) {
        throw new Error("Select each physical Unit ID only once per request.")
      }
      // Serialize reservations with Store transfers, and use the unique open-unit
      // index as a second guard against competing request submissions.
      await lockToolingAllocation(client, input.organizationId)
      const reservedItems: StoreRequisitionBatchInput["items"] = []
      for (const item of input.items) {
        if (fulfillmentKind !== "STORE_TRANSFER" ||
          trackingModeById.get(item.itemTypeId) !== "SERIALIZED" ||
          item.requestedUnitId?.trim()) {
          reservedItems.push(item)
          continue
        }
        const units = await client.query<{ id: string }>(
          `SELECT asset.id
           FROM store.assets asset
           JOIN store.accountable_stores accountable
             ON accountable.id = asset.accountable_store_id
             AND accountable.organization_id = asset.organization_id
             AND accountable.kind = 'MAIN'
           JOIN store.locations location
             ON location.id = asset.current_location_id
             AND location.accountable_store_id = accountable.id
             AND location.location_type = 'STORE'
             AND location.active
           WHERE asset.organization_id = $1 AND asset.item_type_id = $2
             AND asset.status = 'AVAILABLE' AND asset.current_holder_type = 'STORE'
             AND asset.id <> ALL($4::uuid[])
             AND NOT EXISTS (
               SELECT 1 FROM store.requisitions reserved
               WHERE reserved.requested_asset_id = asset.id
                 AND reserved.status IN ('Pending', 'Partially Issued')
             )
             AND NOT EXISTS (
               SELECT 1 FROM store.repair_purchase_order_items repair
               JOIN store.purchase_orders purchase_order
                 ON purchase_order.id = repair.purchase_order_id
               WHERE repair.asset_id = asset.id AND repair.status = 'Open'
                 AND purchase_order.status = 'Open'
             )
             AND NOT EXISTS (
               SELECT 1 FROM store.calibration_visits visit
               WHERE visit.asset_id = asset.id
                 AND visit.status IN ('OPEN', 'DISPATCHED', 'RETURNED')
             )
             AND NOT EXISTS (
               SELECT 1 FROM store.gauge_set_memberships membership
               JOIN store.gauge_sets gauge_set
                 ON gauge_set.id = membership.gauge_set_id AND gauge_set.active
               WHERE membership.asset_id = asset.id AND membership.removed_at IS NULL
             )
           ORDER BY asset.acquired_on NULLS FIRST, asset.created_at, asset.asset_code
           LIMIT $3 FOR UPDATE OF asset`,
          [input.organizationId, item.itemTypeId, item.quantity,
            [...requestedUnitIds, ...reservedItems.flatMap((reserved) =>
              reserved.requestedUnitId ? [reserved.requestedUnitId] : [])]]
        )
        // Units Main Store lacks stay as unassigned lines; Main Store picks them
        // when the stock arrives.
        reservedItems.push(...Array.from({ length: item.quantity }, (_, index) => ({
          itemTypeId: item.itemTypeId, quantity: 1,
          requestedUnitId: units.rows[index]?.id ?? null,
        })))
      }
      const requestNumber = await nextDocumentNumber(client, {
        counterKey: "REQUISITION",
        organizationId: input.organizationId,
        prefix: "STR-REQ",
      })
      const header = await client.query<{ id: string }>(
        `
          INSERT INTO store.requisition_headers (
            organization_id, request_number, location_id, department,
            requested_by, required_on, purpose, fulfillment_kind,
            receiving_store_id, recipient_reference, recipient_name,
            created_by_user_id, updated_by_user_id
          ) VALUES ($1, $2, $3, $4, $5, NULLIF($6, '')::date, $7,
            $8, $9, $10, $11, $12, $12)
          RETURNING id
        `,
        [
          input.organizationId,
          requestNumber,
          input.locationId,
          department,
          requestedBy,
          input.requiredOn ?? null,
          input.purpose?.trim() || null,
          fulfillmentKind,
          receivingStore?.rows[0]?.id ?? null,
          recipientReference,
          recipientName,
          input.actorUserId ?? null,
        ]
      )
      const lineIds: string[] = []
      for (const [index, item] of reservedItems.entries()) {
        const requestedUnitId = item.requestedUnitId?.trim() || null
        if (requestedUnitId) {
          if (item.quantity !== 1) {
            throw new Error("An exact Unit ID request must have quantity 1.")
          }
          const requestedUnit = await client.query<{ id: string }>(
            `SELECT id FROM store.assets
              WHERE id = $1 AND item_type_id = $2 AND organization_id = $3
                AND status NOT IN ('SCRAPPED', 'LOST')
                AND ($4::boolean = false OR EXISTS (
                  SELECT 1 FROM store.accountable_stores accountable
                  WHERE accountable.id = store.assets.accountable_store_id
                    AND accountable.kind = 'MAIN'
                ))`,
            [requestedUnitId, item.itemTypeId, input.organizationId,
              fulfillmentKind === "STORE_TRANSFER"]
          )
          if (!requestedUnit.rows[0]) {
            throw new Error("Selected physical Unit ID was not found.")
          }
        }
        const lineNumber = `${requestNumber}-${String(index + 1).padStart(2, "0")}`
        const line = await client.query<{ id: string }>(
          `
            INSERT INTO store.requisitions (
              organization_id, request_header_id, request_number,
              item_type_id, requested_asset_id, location_id, department, requested_by,
              requested_quantity, required_on, purpose,
              created_by_user_id, updated_by_user_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
              NULLIF($10, '')::date, $11, $12, $12)
            RETURNING id
          `,
          [
            input.organizationId,
            header.rows[0]!.id,
            lineNumber,
            item.itemTypeId,
            requestedUnitId,
            input.locationId,
            department,
            requestedBy,
            positiveQuantity(item.quantity),
            input.requiredOn ?? null,
            input.purpose?.trim() || null,
            input.actorUserId ?? null,
          ]
        )
        lineIds.push(line.rows[0]!.id)
      }
      return { id: header.rows[0]!.id, lineIds, requestNumber }
    })

  return {
    close,
    ...calibration,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [requiredText(code, "Organization code")]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async listRequestableStores(organizationId: string) {
      const result = await pool.query<{
        code: string
        id: string
        name: string
      }>(
        `SELECT code, id, name FROM store.accountable_stores
         WHERE organization_id = $1 AND active AND kind <> 'MAIN'
         ORDER BY name`,
        [organizationId]
      )
      return result.rows
    },

    async overviewMetrics(input: { istToday: string; organizationId: string }) {
      const result = await pool.query<{
        item_types: string
        locations: string
        low_stock: string
        maintenance_due: string
        open_requests: string
        physical_assets: string
      }>(
        `
          SELECT
            (SELECT count(*)
              FROM store.requisitions request
              JOIN store.requisition_headers header
                ON header.id = request.request_header_id
              JOIN store.item_types item ON item.id = request.item_type_id
              JOIN store.locations location ON location.id = request.location_id
              WHERE request.organization_id = $1
                AND request.status IN ('Pending', 'Partially Issued'))
              AS open_requests,
            (SELECT count(*)
              FROM store.item_types item
              WHERE item.organization_id = $1 AND item.active
                AND (CASE WHEN item.tracking_mode = 'SERIALIZED'
                  THEN (SELECT count(*)::numeric FROM store.assets asset
                    JOIN store.accountable_stores accountable
                      ON accountable.id = asset.accountable_store_id
                    JOIN store.locations location
                      ON location.id = asset.current_location_id
                      AND location.accountable_store_id = accountable.id
                      AND location.location_type = 'STORE' AND location.active
                    WHERE asset.item_type_id = item.id
                      AND accountable.kind = 'MAIN'
                      AND asset.current_holder_type = 'STORE'
                      AND asset.status = 'AVAILABLE')
                  ELSE (SELECT COALESCE(sum(movement.quantity), 0)
                    FROM store.stock_movements movement
                    JOIN store.locations location
                      ON location.id = movement.location_id
                    JOIN store.accountable_stores accountable
                      ON accountable.id = location.accountable_store_id
                    WHERE movement.organization_id = item.organization_id
                      AND movement.item_type_id = item.id
                      AND movement.asset_id IS NULL
                      AND accountable.kind = 'MAIN')
                END)::double precision <= item.minimum_stock::double precision)
              AS low_stock,
            (SELECT count(*)
              FROM store.assets asset
              JOIN store.item_types item ON item.id = asset.item_type_id
              WHERE asset.organization_id = $1
                AND (SELECT min(schedule.next_due_on)::text
                  FROM store.asset_maintenance_schedules schedule
                  WHERE schedule.asset_id = asset.id AND schedule.active)
                    <= $2::text)
              AS maintenance_due,
            (SELECT count(*) FROM store.locations
              WHERE organization_id = $1 AND active) AS locations,
            (SELECT count(*) FROM store.item_types
              WHERE organization_id = $1 AND active) AS item_types,
            (SELECT count(*)
              FROM store.assets asset
              JOIN store.item_types item ON item.id = asset.item_type_id
              WHERE asset.organization_id = $1) AS physical_assets
        `,
        [input.organizationId, input.istToday]
      )
      const metrics = result.rows[0]!
      return {
        itemTypes: Number(metrics.item_types),
        locations: Number(metrics.locations),
        lowStock: Number(metrics.low_stock),
        maintenanceDue: Number(metrics.maintenance_due),
        openRequests: Number(metrics.open_requests),
        physicalAssets: Number(metrics.physical_assets),
      }
    },

    async requisitionRequestContext(input: {
      organizationId: string
      userId: string
    }) {
      const [
        account,
        employeeDepartments,
        organizationDepartments,
        location,
        linkedEmployee,
      ] = await Promise.all([
          pool.query<{ email: string; is_administrator: boolean; name: string }>(
            `SELECT email, name, COALESCE(role = 'admin', false) AS is_administrator
             FROM identity.users
             WHERE id = $1`,
            [input.userId]
          ),
          pool.query<{ department: string }>(
            `WITH linked_employee_codes AS (
               SELECT employee_code
               FROM identity.employee_links
               WHERE user_id = $1 AND organization_id = $2
               UNION
               SELECT employee_code
               FROM workforce.employees
               WHERE user_id = $1 AND organization_id = $2 AND active
             ), assigned_departments AS (
               SELECT department.name AS department
               FROM linked_employee_codes employee
               JOIN recruitment.posts post
                 ON post.organization_id = $2
                AND lower(btrim(post.employee_code)) =
                    lower(btrim(employee.employee_code))
               JOIN recruitment.departments department
                 ON department.id = post.department_id AND department.active
               WHERE post.status = 'Occupied'
                  OR (
                    post.status = 'Appointed'
                    AND post.joining_date <= current_date
                  )
                  OR (
                    post.status = 'Resigned'
                    AND post.last_working_date >= current_date
                  )
               UNION
               SELECT employee.department
               FROM workforce.employees employee
               WHERE employee.user_id = $1
                 AND employee.organization_id = $2
                 AND employee.active
                 AND nullif(btrim(employee.department), '') IS NOT NULL
             )
             SELECT DISTINCT department
             FROM assigned_departments
             WHERE nullif(btrim(department), '') IS NOT NULL
             ORDER BY department`,
            [input.userId, input.organizationId]
          ),
          pool.query<{ department: string }>(
            `SELECT DISTINCT name AS department
             FROM recruitment.departments
             WHERE organization_id = $1 AND active
               AND nullif(btrim(name), '') IS NOT NULL
             ORDER BY department`,
            [input.organizationId]
          ),
          pool.query<{ code: string; id: string; name: string }>(
            `SELECT location.id, location.code, location.name
             FROM store.locations location
             JOIN store.accountable_stores accountable
               ON accountable.id = location.accountable_store_id
             WHERE location.organization_id = $1
               AND accountable.organization_id = $1
               AND accountable.kind = 'MAIN'
               AND location.location_type = 'STORE' AND location.active
             ORDER BY CASE WHEN upper(btrim(location.code)) = 'MAIN' THEN 0 ELSE 1 END,
               location.created_at, location.id
             LIMIT 1`,
            [input.organizationId]
          ),
          pool.query<{ code: string; name: string }>(
            `SELECT post.employee_code AS code, post.employee_name AS name
             FROM identity.employee_links employee
             JOIN recruitment.posts post
               ON post.organization_id = employee.organization_id
              AND lower(btrim(post.employee_code)) =
                  lower(btrim(employee.employee_code))
             WHERE employee.user_id = $1
               AND employee.organization_id = $2
               AND nullif(btrim(post.employee_name), '') IS NOT NULL
               AND (
                 post.status = 'Occupied'
                 OR (post.status = 'Appointed'
                   AND post.joining_date <= current_date)
                 OR (post.status = 'Resigned'
                   AND post.last_working_date >= current_date)
               )
             ORDER BY post.post_code
             LIMIT 1`,
            [input.userId, input.organizationId]
          ),
        ])
      const user = account.rows[0]
      if (!user) throw new Error("The signed-in user account was not found.")

      return {
        employeeDepartments: employeeDepartments.rows.map(
          ({ department }) => department
        ),
        isAdministrator: user.is_administrator,
        organizationDepartments: organizationDepartments.rows.map(
          ({ department }) => department
        ),
        requesterEmail: user.email,
        requesterIdentity: {
          code: linkedEmployee.rows[0]?.code?.trim() ?? "",
          name:
            linkedEmployee.rows[0]?.name?.trim() ||
            user.name.trim() ||
            user.email,
        },
        storeLocation: location.rows[0] ?? null,
      }
    },

    async ensurePrimaryStoreLocation(input: {
      actorUserId?: string | null
      organizationId: string
    }) {
      const existing = await pool.query<{
        code: string
        id: string
        name: string
      }>(
        `SELECT location.id, location.code, location.name
         FROM store.locations location
         JOIN store.accountable_stores accountable
           ON accountable.id = location.accountable_store_id
         WHERE location.organization_id = $1
           AND accountable.organization_id = $1
           AND accountable.kind = 'MAIN'
           AND location.location_type = 'STORE' AND location.active
         ORDER BY CASE WHEN upper(btrim(location.code)) = 'MAIN' THEN 0 ELSE 1 END,
           location.created_at, location.id
         LIMIT 1`,
        [input.organizationId]
      )
      if (existing.rows[0]) return existing.rows[0]

      const created = await pool.query<{
        code: string
        id: string
        name: string
      }>(
        `INSERT INTO store.locations (
           organization_id, code, name, location_type, accountable_store_id,
           created_by_user_id, updated_by_user_id
         ) SELECT $1, 'MAIN', 'Main Store', 'STORE', accountable.id, $2, $2
           FROM store.accountable_stores accountable
           WHERE accountable.organization_id = $1 AND accountable.kind = 'MAIN'
         ON CONFLICT (organization_id, lower(code))
         DO UPDATE SET name = EXCLUDED.name,
           location_type = 'STORE', active = true, updated_at = now(),
           updated_by_user_id = EXCLUDED.updated_by_user_id
           WHERE store.locations.accountable_store_id = EXCLUDED.accountable_store_id
         RETURNING id, code, name`,
        [input.organizationId, input.actorUserId ?? null]
      )
      return created.rows[0]!
    },

    async createLocation(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      code: string
      locationType?: "DEPARTMENT" | "STORE" | "UNIT"
      name?: string
      organizationId: string
      storeCode?: string
    }) {
      const code = requiredText(input.code, "Location code")
      const locationType = input.locationType ?? "STORE"
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `
            INSERT INTO store.locations (
              organization_id, code, name, location_type,
              accountable_store_id,
              created_by_user_id, updated_by_user_id
            ) SELECT $1, $2, $3, $4, accountable.id, $5, $5
              FROM store.accountable_stores accountable
              WHERE accountable.organization_id = $1
                AND lower(accountable.code) = lower($6) AND accountable.active
            ON CONFLICT (organization_id, lower(code))
            DO UPDATE SET name = EXCLUDED.name,
              location_type = EXCLUDED.location_type,
              active = true, updated_at = now(),
              updated_by_user_id = EXCLUDED.updated_by_user_id
              WHERE store.locations.accountable_store_id =
                EXCLUDED.accountable_store_id
            RETURNING id, (xmax = 0) AS inserted
          `,
          [
            input.organizationId,
            code,
            locationType === "STORE" ? code : requiredText(input.name, "Location name"),
            locationType,
            input.actorUserId ?? null,
            input.storeCode ?? "MAIN",
          ]
        )
        rejectDuplicateMaster(
          input.rejectDuplicates,
          result.rows[0]?.inserted === false
        )
        if (!result.rows[0]) {
          throw new Error("Store was not found or Location code belongs to another Store.")
        }
        return result.rows[0]!
      })
    },

    async updateLocation(input: {
      actorUserId?: string | null
      id: string
      locationType?: "DEPARTMENT" | "STORE" | "UNIT"
      name?: string
      organizationId: string
    }) {
      const locationType = input.locationType ?? "STORE"
      const result = await pool.query<{ id: string }>(
        `UPDATE store.locations
         SET name = CASE WHEN $2 = 'STORE' THEN code ELSE $1 END,
           location_type = $2, updated_by_user_id = $3,
           updated_at = now()
         WHERE id = $4 AND organization_id = $5
           AND ($2 = 'STORE' OR NOT EXISTS (
             SELECT 1 FROM store.accountable_stores accountable
             WHERE accountable.default_location_id = store.locations.id
           ))
         RETURNING id`,
        [
          locationType === "STORE" ? null : requiredText(input.name, "Location name"),
          locationType,
          input.actorUserId ?? null,
          input.id,
          input.organizationId,
        ]
      )
      if (!result.rows[0]) throw new Error("Store Location was not found.")
      return result.rows[0]
    },

    async listLocations(organizationId: string, options?: { allStores?: boolean }) {
      const result = await pool.query<{
        code: string
        id: string
        locationType: string
        name: string
        storeCode: string
        storeName: string
      }>(
        `
          SELECT location.id, location.code, location.name,
            location.location_type AS "locationType",
            accountable.code AS "storeCode", accountable.name AS "storeName"
          FROM store.locations location
          JOIN store.accountable_stores accountable
            ON accountable.id = location.accountable_store_id
          WHERE location.organization_id = $1 AND location.active
            AND accountable.organization_id = $1 AND accountable.active
            AND ($2 OR accountable.kind = 'MAIN')
          ORDER BY location.name
        `,
        [organizationId, options?.allStores ?? false]
      )
      return result.rows
    },

    listStorageLocations(organizationId: string) {
      return listStoreStorageLocations(pool, organizationId)
    },

    async listMovementDepartments(organizationId: string) {
      const result = await pool.query<{ code: string; id: string; name: string }>(
        `SELECT id, code, name FROM recruitment.departments
         WHERE organization_id = $1 AND active
         ORDER BY name, code`,
        [organizationId]
      )
      return result.rows
    },

    async listMovementMachines(organizationId: string) {
      const result = await pool.query<{
        id: string
        machineNumber: string
        name: string | null
      }>(
        `SELECT id, machine_number AS "machineNumber", name
         FROM catalog.machines
         WHERE organization_id = $1 AND active
         ORDER BY machine_number`,
        [organizationId]
      )
      return result.rows
    },

    async createAssetCategory(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `
            INSERT INTO store.asset_categories (
              organization_id, name, created_by_user_id, updated_by_user_id
            ) VALUES ($1, $2, $3, $3)
            ON CONFLICT (organization_id, lower(name))
            DO UPDATE SET active = true, updated_at = now(),
              updated_by_user_id = EXCLUDED.updated_by_user_id
            RETURNING id, (xmax = 0) AS inserted
          `,
          [
            input.organizationId,
            requiredText(input.name, "Asset category"),
            input.actorUserId ?? null,
          ]
        )
        rejectDuplicateMaster(
          input.rejectDuplicates,
          result.rows[0]?.inserted === false
        )
        return result.rows[0]!
      })
    },

    async updateAssetCategory(input: {
      actorUserId?: string | null
      id: string
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const name = requiredText(input.name, "Asset category")
        const result = await client.query<{ id: string }>(
          `UPDATE store.asset_categories
           SET name = $1, updated_by_user_id = $2, updated_at = now()
           WHERE id = $3 AND organization_id = $4
           RETURNING id`,
          [name, input.actorUserId ?? null, input.id, input.organizationId]
        )
        if (!result.rows[0]) throw new Error("Store Category was not found.")
        await client.query(
          `UPDATE store.item_types SET asset_category = $1, updated_at = now()
           WHERE organization_id = $2 AND asset_category_id = $3`,
          [name, input.organizationId, input.id]
        )
        return result.rows[0]
      })
    },

    async createAssetSubcategory(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      categoryId: string
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `
            INSERT INTO store.asset_subcategories (
              organization_id, category_id, name,
              created_by_user_id, updated_by_user_id
            )
            SELECT $1, category.id, $2, $3, $3
            FROM store.asset_categories category
            WHERE category.id = $4 AND category.organization_id = $1
              AND category.active
            ON CONFLICT (organization_id, category_id, lower(name))
            DO UPDATE SET active = true, updated_at = now(),
              updated_by_user_id = EXCLUDED.updated_by_user_id
            RETURNING id, (xmax = 0) AS inserted
          `,
          [
            input.organizationId,
            requiredText(input.name, "Asset subcategory"),
            input.actorUserId ?? null,
            input.categoryId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Category was not found.")
        rejectDuplicateMaster(
          input.rejectDuplicates,
          result.rows[0]?.inserted === false
        )
        return result.rows[0]
      })
    },

    async updateAssetSubcategory(input: {
      actorUserId?: string | null
      categoryId: string
      id: string
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string }>(
          `UPDATE store.asset_subcategories subcategory
         SET category_id = category.id, name = $1, updated_by_user_id = $2,
           updated_at = now()
         FROM store.asset_categories category
         WHERE subcategory.id = $3
           AND subcategory.organization_id = $4
           AND category.id = $5 AND category.organization_id = $4
           AND category.active
         RETURNING subcategory.id`,
          [
            requiredText(input.name, "Asset subcategory"),
            input.actorUserId ?? null,
            input.id,
            input.organizationId,
            input.categoryId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Subcategory was not found.")
        await client.query(
          `UPDATE store.item_types SET asset_subcategory = $1,
           asset_category_id = $2,
           asset_category = (SELECT name FROM store.asset_categories WHERE id = $2),
           updated_at = now()
         WHERE organization_id = $3 AND asset_subcategory_id = $4`,
          [
            requiredText(input.name, "Asset subcategory"),
            input.categoryId,
            input.organizationId,
            input.id,
          ]
        )
        return result.rows[0]
      })
    },

    async createAssetName(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      name: string
      organizationId: string
      subcategoryId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `
            INSERT INTO store.asset_names (
              organization_id, subcategory_id, name,
              created_by_user_id, updated_by_user_id
            )
            SELECT $1, subcategory.id, $2, $3, $3
            FROM store.asset_subcategories subcategory
            WHERE subcategory.id = $4 AND subcategory.organization_id = $1
              AND subcategory.active
            ON CONFLICT (organization_id, subcategory_id, lower(name))
            DO UPDATE SET active = true, updated_at = now(),
              updated_by_user_id = EXCLUDED.updated_by_user_id
            RETURNING id, (xmax = 0) AS inserted
          `,
          [
            input.organizationId,
            requiredText(input.name, "Asset name"),
            input.actorUserId ?? null,
            input.subcategoryId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Subcategory was not found.")
        rejectDuplicateMaster(
          input.rejectDuplicates,
          result.rows[0]?.inserted === false
        )
        return result.rows[0]
      })
    },

    async createMakeModel(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `INSERT INTO store.make_models (
             organization_id, name, created_by_user_id, updated_by_user_id
           ) VALUES ($1, $2, $3, $3)
           ON CONFLICT (organization_id, lower(name))
           DO UPDATE SET active = true, updated_at = now(),
             updated_by_user_id = EXCLUDED.updated_by_user_id
           RETURNING id, (xmax = 0) AS inserted`,
          [input.organizationId, requiredText(input.name, "Make/Model"), input.actorUserId ?? null]
        )
        rejectDuplicateMaster(input.rejectDuplicates, result.rows[0]?.inserted === false)
        return result.rows[0]!
      })
    },

    async updateMakeModel(input: {
      actorUserId?: string | null
      id: string
      name: string
      organizationId: string
    }) {
      const result = await pool.query<{ id: string }>(
        `UPDATE store.make_models SET name = $1, updated_by_user_id = $2,
           updated_at = now()
         WHERE id = $3 AND organization_id = $4 RETURNING id`,
        [requiredText(input.name, "Make/Model"), input.actorUserId ?? null,
          input.id, input.organizationId]
      )
      if (!result.rows[0]) throw new Error("Store Make/Model was not found.")
      return result.rows[0]
    },

    async updateAssetName(input: {
      actorUserId?: string | null
      id: string
      name: string
      organizationId: string
      subcategoryId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string }>(
          `UPDATE store.asset_names asset_name
         SET subcategory_id = subcategory.id, name = $1,
           updated_by_user_id = $2, updated_at = now()
         FROM store.asset_subcategories subcategory
         WHERE asset_name.id = $3
           AND asset_name.organization_id = $4
           AND subcategory.id = $5 AND subcategory.organization_id = $4
           AND subcategory.active
         RETURNING asset_name.id`,
          [
            requiredText(input.name, "Asset name"),
            input.actorUserId ?? null,
            input.id,
            input.organizationId,
            input.subcategoryId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Asset Name was not found.")
        await client.query(
          `UPDATE store.item_types item
         SET asset_name = $1, asset_subcategory_id = subcategory.id,
           asset_subcategory = subcategory.name,
           asset_category_id = category.id, asset_category = category.name,
           updated_at = now()
         FROM store.asset_subcategories subcategory
         JOIN store.asset_categories category ON category.id = subcategory.category_id
         WHERE item.organization_id = $2 AND item.asset_name_id = $3
           AND subcategory.id = $4`,
          [
            requiredText(input.name, "Asset name"),
            input.organizationId,
            input.id,
            input.subcategoryId,
          ]
        )
        return result.rows[0]
      })
    },

    async listAssetClassificationMasters(organizationId: string) {
      const [categories, subcategories, assetNames, makeModels] = await Promise.all([
        pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM store.asset_categories
           WHERE organization_id = $1 AND active ORDER BY name`,
          [organizationId]
        ),
        pool.query<{
          categoryId: string
          categoryName: string
          id: string
          name: string
        }>(
          `SELECT subcategory.id, subcategory.category_id AS "categoryId",
             category.name AS "categoryName", subcategory.name
           FROM store.asset_subcategories subcategory
           JOIN store.asset_categories category ON category.id = subcategory.category_id
           WHERE subcategory.organization_id = $1 AND subcategory.active
             AND category.active
           ORDER BY category.name, subcategory.name`,
          [organizationId]
        ),
        pool.query<{
          categoryId: string
          categoryName: string
          id: string
          name: string
          subcategoryId: string
          subcategoryName: string
        }>(
          `SELECT asset_name.id, asset_name.subcategory_id AS "subcategoryId",
             subcategory.category_id AS "categoryId",
             category.name AS "categoryName",
             subcategory.name AS "subcategoryName", asset_name.name
           FROM store.asset_names asset_name
           JOIN store.asset_subcategories subcategory
             ON subcategory.id = asset_name.subcategory_id
           JOIN store.asset_categories category ON category.id = subcategory.category_id
           WHERE asset_name.organization_id = $1 AND asset_name.active
             AND subcategory.active AND category.active
           ORDER BY category.name, subcategory.name, asset_name.name`,
          [organizationId]
        ),
        pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM store.make_models
           WHERE organization_id = $1 AND active ORDER BY name`,
          [organizationId]
        ),
      ])
      return {
        assetNames: assetNames.rows,
        categories: categories.rows,
        makeModels: makeModels.rows,
        subcategories: subcategories.rows,
      }
    },

    async createSupplier(input: {
      actorUserId?: string | null
      address?: string | null
      contactDetails?: string | null
      email?: string | null
      gstNumber?: string | null
      name: string
      organizationId: string
    }) {
      try {
        return await withTransaction(pool, async (client) => {
          const code = await nextSupplierCode(client, input.organizationId)
          const result = await client.query<{ code: string; id: string }>(
            `
              INSERT INTO store.suppliers (
                organization_id, code, name, gst_number, address,
                contact_details, email, created_by_user_id, updated_by_user_id
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
              RETURNING id, code
            `,
            [
              input.organizationId,
              code,
              normalizedBusinessName(input.name, "Supplier name"),
              normalizedGstNumber(input.gstNumber),
              input.address?.trim() || null,
              input.contactDetails?.trim() || null,
              input.email?.trim().toLocaleLowerCase() || null,
              input.actorUserId ?? null,
            ]
          )
          return result.rows[0]!
        })
      } catch (error) {
        if (constraintName(error) === "store_suppliers_name_unique") {
          throw new Error("Supplier name already exists.")
        }
        if (constraintName(error) === "store_suppliers_gst_unique") {
          throw new Error("GST number already belongs to another Supplier.")
        }
        throw error
      }
    },

    async updateSupplier(input: {
      actorUserId?: string | null
      address?: string | null
      contactDetails?: string | null
      email?: string | null
      gstNumber?: string | null
      id: string
      name: string
      organizationId: string
    }) {
      try {
        const result = await pool.query<{ id: string }>(
          `UPDATE store.suppliers
           SET name = $1, gst_number = $2, address = $3,
             contact_details = $4, email = $5,
             updated_by_user_id = $6, updated_at = now()
           WHERE id = $7 AND organization_id = $8
           RETURNING id`,
          [
            normalizedBusinessName(input.name, "Supplier name"),
            normalizedGstNumber(input.gstNumber),
            input.address?.trim() || null,
            input.contactDetails?.trim() || null,
            input.email?.trim().toLocaleLowerCase() || null,
            input.actorUserId ?? null,
            input.id,
            input.organizationId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Supplier was not found.")
        return result.rows[0]
      } catch (error) {
        if (constraintName(error) === "store_suppliers_name_unique") {
          throw new Error("Supplier name already exists.")
        }
        if (constraintName(error) === "store_suppliers_gst_unique") {
          throw new Error("GST number already belongs to another Supplier.")
        }
        throw error
      }
    },

    async listSuppliers(organizationId: string) {
      const result = await pool.query<{
        address: string | null
        code: string
        contactDetails: string | null
        email: string | null
        gstNumber: string | null
        id: string
        name: string
      }>(
        `
          SELECT id, code, name, gst_number AS "gstNumber", address,
            contact_details AS "contactDetails", email
          FROM store.suppliers
          WHERE organization_id = $1 AND active
          ORDER BY name
        `,
        [organizationId]
      )
      return result.rows
    },

    async createSupplierPrice(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      itemTypeId: string
      organizationId: string
      priceType?: StorePriceType
      quoteReference?: string | null
      supplierId: string
      unitPrice: string
      validFrom?: string | null
    }) {
      const unitPrice = Number(input.unitPrice)
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error("Unit price must be zero or greater.")
      }
      const priceType = input.priceType ?? "PURCHASE"
      return withTransaction(pool, async (client) => {
        await assertMasterAvailable(
          client,
          input,
          "store.supplier_prices",
          "supplier_id = $2 AND item_type_id = $3 AND valid_from = COALESCE(NULLIF($4, '')::date, CURRENT_DATE) AND unit_price = $5::numeric AND price_type = $6",
          [
            input.supplierId,
            input.itemTypeId,
            input.validFrom ?? null,
            unitPrice,
            priceType,
          ]
        )
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [
            [
              "store-supplier-price",
              input.organizationId,
              input.itemTypeId,
              input.supplierId,
            ].join(":"),
          ]
        )
        await client.query(
          `UPDATE store.supplier_prices
           SET active = false, superseded_at = now()
           WHERE organization_id = $1 AND item_type_id = $2
             AND supplier_id = $3 AND price_type = $4 AND active`,
          [input.organizationId, input.itemTypeId, input.supplierId, priceType]
        )
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO store.supplier_prices (
              organization_id, item_type_id, supplier_id, unit_price,
              valid_from, quote_reference, created_by_user_id, price_type
            )
            SELECT $1, item.id, supplier.id, $4,
              COALESCE(NULLIF($5, '')::date, current_date), $6, $7, $8
            FROM store.item_types item
            JOIN store.suppliers supplier
              ON supplier.organization_id = item.organization_id
            WHERE item.organization_id = $1 AND item.id = $2
              AND supplier.id = $3 AND item.active AND supplier.active
            RETURNING id
          `,
          [
            input.organizationId,
            input.itemTypeId,
            input.supplierId,
            input.unitPrice,
            input.validFrom ?? null,
            input.quoteReference?.trim() || null,
            input.actorUserId ?? null,
            priceType,
          ]
        )
        if (!result.rows[0]) {
          throw new Error("Select a valid Store Item and Supplier.")
        }
        return result.rows[0]
      })
    },

    async createVendor(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      address?: string | null
      code: string
      contactDetails?: string | null
      gstNumber?: string | null
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ id: string; inserted: boolean }>(
          `
            INSERT INTO store.vendors (
              organization_id, code, name, contact_details,
              created_by_user_id, updated_by_user_id, address, gst_number
            ) VALUES ($1, $2, $3, $4, $5, $5, $6, $7)
            ON CONFLICT (organization_id, lower(code))
            DO UPDATE SET name = EXCLUDED.name,
              contact_details = EXCLUDED.contact_details,
              address = EXCLUDED.address, gst_number = EXCLUDED.gst_number,
              active = true, updated_at = now(),
              updated_by_user_id = EXCLUDED.updated_by_user_id
            RETURNING id, (xmax = 0) AS inserted
          `,
          [
            input.organizationId,
            requiredText(input.code, "Vendor code"),
            requiredText(input.name, "Vendor name"),
            input.contactDetails?.trim() || null,
            input.actorUserId ?? null,
            input.address?.trim() || null,
            normalizedGstNumber(input.gstNumber),
          ]
        )
        rejectDuplicateMaster(
          input.rejectDuplicates,
          result.rows[0]?.inserted === false
        )
        return result.rows[0]!
      })
    },

    async updateVendor(input: {
      actorUserId?: string | null
      address?: string | null
      contactDetails?: string | null
      gstNumber?: string | null
      id: string
      name: string
      organizationId: string
    }) {
      const result = await pool.query<{ id: string }>(
        `UPDATE store.vendors
         SET name = $1, contact_details = $2, updated_by_user_id = $3,
           address = $6, gst_number = $7, updated_at = now()
         WHERE id = $4 AND organization_id = $5
         RETURNING id`,
        [
          requiredText(input.name, "Vendor name"),
          input.contactDetails?.trim() || null,
          input.actorUserId ?? null,
          input.id,
          input.organizationId,
          input.address?.trim() || null,
          normalizedGstNumber(input.gstNumber),
        ]
      )
      if (!result.rows[0]) throw new Error("Store Vendor was not found.")
      return result.rows[0]
    },

    async listVendors(organizationId: string) {
      const result = await pool.query<{
        address: string | null
        code: string
        contactDetails: string | null
        gstNumber: string | null
        id: string
        name: string
      }>(
        `
          SELECT id, code, name, address, gst_number AS "gstNumber",
            contact_details AS "contactDetails"
          FROM store.vendors
          WHERE organization_id = $1 AND active
          ORDER BY name
        `,
        [organizationId]
      )
      return result.rows
    },

    async listBillToCompanies(organizationId: string) {
      const result = await pool.query<{
        address: string | null
        gstNumber: string | null
        id: string
        isDefault: boolean
        name: string
      }>(
        `SELECT id, name, address, gst_number AS "gstNumber",
           is_default AS "isDefault"
         FROM store.bill_to_companies
         WHERE organization_id = $1 AND active
         ORDER BY is_default DESC, name`,
        [organizationId]
      )
      return result.rows
    },

    async saveBillToCompany(input: {
      actorUserId?: string | null
      address?: string | null
      gstNumber?: string | null
      id?: string | null
      isDefault: boolean
      name: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const duplicate = await client.query(
          `SELECT 1 FROM store.bill_to_companies
           WHERE organization_id = $1 AND lower(name) = lower(btrim($2))
             AND id IS DISTINCT FROM $3::uuid`,
          [input.organizationId, input.name, input.id ?? null]
        )
        if (duplicate.rowCount) {
          throw new Error("A Bill To company with this name already exists.")
        }
        if (input.isDefault) {
          await client.query(
            `UPDATE store.bill_to_companies SET is_default = false, updated_at = now()
             WHERE organization_id = $1 AND is_default AND id IS DISTINCT FROM $2::uuid`,
            [input.organizationId, input.id ?? null]
          )
        }
        const values = [
          input.organizationId,
          requiredText(input.name, "Company name"),
          input.address?.trim() || null,
          input.gstNumber?.trim() || null,
          input.isDefault,
          input.actorUserId ?? null,
        ]
        const result = input.id
          ? await client.query<{ id: string }>(
              `UPDATE store.bill_to_companies
               SET name = $2, address = $3, gst_number = $4, is_default = $5,
                 updated_by_user_id = $6, updated_at = now()
               WHERE organization_id = $1 AND id = $7
               RETURNING id`,
              [...values, input.id]
            )
          : await client.query<{ id: string }>(
              `INSERT INTO store.bill_to_companies (
                 organization_id, name, address, gst_number, is_default,
                 created_by_user_id, updated_by_user_id
               ) VALUES ($1, $2, $3, $4, $5, $6, $6)
               RETURNING id`,
              values
            )
        if (!result.rows[0]) throw new Error("Bill To company was not found.")
        return result.rows[0]
      })
    },

    async createRepairPurchaseOrder(input: {
      accountableStoreId: string
      actorUserId?: string | null
      assetCode: string
      issuanceId: string
      orderDate?: string | null
      organizationId: string
      remark?: string | null
      serviceDescription: string
      servicePrice: string
      storeIssuedPdf: StoreIssuedPdfWriter
      supplierId: string
    }) {
      const servicePrice = Number(input.servicePrice)
      if (!Number.isFinite(servicePrice) || servicePrice < 0) {
        throw new Error("Repair price must be zero or greater.")
      }
      const issuanceId = requiredText(input.issuanceId, "Issuance ID")
      const fingerprint = issuanceFingerprint({
        accountableStoreId: input.accountableStoreId,
        assetCode: requiredText(input.assetCode, "Unit ID").toLowerCase(),
        orderDate: input.orderDate?.trim() || null,
        orderType: "REPAIR",
        remark: input.remark?.trim() || null,
        serviceDescription: requiredText(
          input.serviceDescription,
          "Repair description"
        ),
        servicePrice: Number(input.servicePrice).toFixed(2),
        supplierId: input.supplierId,
      })
      try {
        const prepared = await withTransaction(pool, async (client) => {
          await lockToolingAllocation(client, input.organizationId)
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            `${input.organizationId}:store-po:${issuanceId}`,
          ])
          const existing = await client.query<{
            id: string
            issuance_fingerprint: string
            order_number: string
          }>(
            `
              SELECT id, issuance_fingerprint, order_number
              FROM store.purchase_orders
              WHERE organization_id = $1 AND issuance_id = $2::uuid
              LIMIT 1
            `,
            [input.organizationId, issuanceId]
          )
          if (existing.rows[0]) {
            if (existing.rows[0].issuance_fingerprint !== fingerprint) {
              throw new Error(
                "Issuance ID was already used for another Store PO."
              )
            }
            return {
              id: existing.rows[0].id,
              orderNumber: existing.rows[0].order_number,
            }
          }
          const asset = await client.query<{
            accountable_store_id: string
            current_holder_name: string | null
            current_holder_reference: string | null
            current_holder_type: StoreHolderType
            current_location_id: string | null
            id: string
            item_type_id: string
          }>(
            `
              SELECT asset.id, asset.item_type_id, asset.current_location_id,
                asset.accountable_store_id,
                asset.current_holder_type, asset.current_holder_reference,
                asset.current_holder_name
              FROM store.assets asset
              JOIN store.item_types item ON item.id = asset.item_type_id
              WHERE asset.organization_id = $1
                AND lower(asset.asset_code) = lower($2)
                AND item.tracking_mode = 'SERIALIZED'
                AND asset.status NOT IN ('SCRAPPED', 'LOST')
              FOR UPDATE OF asset
            `,
            [input.organizationId, requiredText(input.assetCode, "Unit ID")]
          )
          if (!asset.rows[0]) {
            throw new Error("Select a valid Non Consumable Unit ID.")
          }
          if (asset.rows[0].accountable_store_id !== input.accountableStoreId) {
            throw new Error("This Unit ID belongs to another accountable store.")
          }
          const supplier = await client.query<{
            code: string
            id: string
            name: string
          }>(
            `SELECT id, code, name FROM store.suppliers
             WHERE organization_id = $1 AND id = $2 AND active`,
            [input.organizationId, input.supplierId]
          )
          if (!supplier.rows[0]) {
            throw new Error("Select an active repair Supplier.")
          }
          const fallbackLocation = await client.query<{ id: string }>(
            `SELECT location.id FROM store.accountable_stores accountable
             JOIN store.locations location
               ON location.id = accountable.default_location_id
             WHERE accountable.id = $1 AND accountable.organization_id = $2
               AND location.active AND location.location_type = 'STORE'`,
            [input.accountableStoreId, input.organizationId]
          )
          const locationId =
            asset.rows[0].current_location_id ?? fallbackLocation.rows[0]?.id
          if (!locationId) throw new Error("A Store location is required.")
          const orderNumber = await nextDocumentNumber(client, {
            counterKey: "PURCHASE_ORDER",
            organizationId: input.organizationId,
            prefix: "STR-PO",
          })
          const order = await client.query<{ id: string }>(
            `
              INSERT INTO store.purchase_orders (
                organization_id, order_number, supplier_id, order_date,
                order_type, origin_store_id, repair_asset_id, service_description,
                service_price, remark, issuance_id, issuance_fingerprint,
                issuance_state, created_by_user_id, updated_by_user_id
              ) VALUES ($1, $2, $3,
                COALESCE(NULLIF($4, '')::date, current_date),
                'REPAIR', $5, $6, $7, $8, $9, $10::uuid, $11, 'pending', $12, $12)
              RETURNING id
            `,
            [
              input.organizationId,
              orderNumber,
              supplier.rows[0].id,
              input.orderDate ?? null,
              input.accountableStoreId,
              asset.rows[0].id,
              requiredText(input.serviceDescription, "Repair description"),
              input.servicePrice,
              input.remark?.trim() || null,
              issuanceId,
              fingerprint,
              input.actorUserId ?? null,
            ]
          )
          return { id: order.rows[0]!.id, orderNumber }
        })
        await issuePurchaseOrder({
          organizationId: input.organizationId,
          purchaseOrderId: prepared.id,
          storeIssuedPdf: input.storeIssuedPdf,
        })
        return prepared
      } catch (error) {
        if (
          [
            "store_purchase_orders_one_open_repair_unique",
            "store_repair_purchase_order_items_one_open_asset_unique",
          ].includes(constraintName(error) ?? "")
        ) {
          throw new Error("This Unit ID already has an open Repair PO.")
        }
        throw error
      }
    },

    async createRepairPurchaseOrderFromSelection(input: {
      accountableStoreId: string
      actorUserId?: string | null
      billToCompanyId?: string | null
      issuanceId: string
      items: Array<{
        assetCode: string
        reassignmentDepartmentId?: string | null
        serviceDescription: string
        servicePrice: string
      }>
      orderDate?: string | null
      organizationId: string
      remark?: string | null
      storeIssuedPdf: StoreIssuedPdfWriter
      supplierId: string
    }) {
      const result = await this.createRepairPurchaseOrdersFromSelection({
        ...input,
        items: input.items.map((item) => ({
          ...item,
          supplierId: input.supplierId,
        })),
      })
      return result.orders[0]!
    },

    async createRepairPurchaseOrdersFromSelection(input: {
      accountableStoreId: string
      actorUserId?: string | null
      billToCompanyId?: string | null
      issuanceId: string
      items: Array<{
        assetCode: string
        reassignmentDepartmentId?: string | null
        serviceDescription: string
        servicePrice: string
        supplierId: string
      }>
      orderDate?: string | null
      organizationId: string
      remark?: string | null
      storeIssuedPdf: StoreIssuedPdfWriter
    }) {
      if (!input.items.length) {
        throw new Error("Select at least one Unit ID for repair.")
      }
      const items = input.items
        .map((item) => ({
          assetCode: requiredText(item.assetCode, "Unit ID").toLowerCase(),
          ...(item.reassignmentDepartmentId?.trim()
            ? { reassignmentDepartmentId: item.reassignmentDepartmentId.trim() }
            : {}),
          serviceDescription: requiredText(
            item.serviceDescription,
            "Repair scope"
          ),
          servicePrice: requiredText(item.servicePrice, "Repair price"),
          supplierId: requiredText(item.supplierId, "Repair Supplier"),
        }))
        .sort((left, right) => left.assetCode.localeCompare(right.assetCode))
      if (new Set(items.map((item) => item.assetCode)).size !== items.length) {
        throw new Error("Each Unit ID can appear only once per Repair PO.")
      }
      if (
        items.some((item) => !/^\d+(?:\.\d{1,2})?$/.test(item.servicePrice))
      ) {
        throw new Error(
          "Repair price must be zero or greater, with up to two decimals."
        )
      }
      const supplierIds = [...new Set(items.map((item) => item.supplierId))]
        .sort()
      const issuanceId = requiredText(input.issuanceId, "Issuance ID")
      const billToCompanyId = input.billToCompanyId?.trim() || null
      const fingerprint = issuanceFingerprint(
        supplierIds.length === 1
          ? {
              accountableStoreId: input.accountableStoreId,
              ...(billToCompanyId ? { billToCompanyId } : {}),
              items: items.map((item) => ({
                assetCode: item.assetCode,
                ...(item.reassignmentDepartmentId
                  ? { reassignmentDepartmentId: item.reassignmentDepartmentId }
                  : {}),
                serviceDescription: item.serviceDescription,
                servicePrice: item.servicePrice,
              })),
              orderDate: input.orderDate?.trim() || null,
              orderType: "REPAIR",
              remark: input.remark?.trim() || null,
              supplierId: supplierIds[0],
            }
          : {
              accountableStoreId: input.accountableStoreId,
              ...(billToCompanyId ? { billToCompanyId } : {}),
              items,
              orderDate: input.orderDate?.trim() || null,
              orderType: "REPAIR",
              remark: input.remark?.trim() || null,
            }
      )
      try {
        const prepared = await withTransaction(pool, async (client) => {
          await lockToolingAllocation(client, input.organizationId)
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            `${input.organizationId}:store-po:${issuanceId}`,
          ])
          const existing = await client.query<{
            id: string
            issuance_fingerprint: string
            order_number: string
          }>(
            `SELECT id, issuance_fingerprint, order_number
             FROM store.purchase_orders
             WHERE organization_id = $1 AND issuance_id = $2::uuid
             ORDER BY order_number`,
            [input.organizationId, issuanceId]
          )
          if (existing.rows.length) {
            if (
              existing.rows.some(
                (order) => order.issuance_fingerprint !== fingerprint
              )
            ) {
              throw new Error(
                "Issuance ID was already used for another Store PO."
              )
            }
            return {
              orders: existing.rows.map((order) => ({
                id: order.id,
                orderNumber: order.order_number,
              })),
            }
          }
          const suppliers = await client.query<{ id: string }>(
            `SELECT id FROM store.suppliers
             WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND active`,
            [input.organizationId, supplierIds]
          )
          if (suppliers.rows.length !== supplierIds.length)
            throw new Error("Select an active repair Supplier.")
          await validBillToCompanyId(client, input.organizationId, billToCompanyId)
          const departmentIds = [...new Set(items
            .map((item) => item.reassignmentDepartmentId)
            .filter((id): id is string => Boolean(id)))]
          if (departmentIds.length) {
            const departments = await client.query<{ id: string }>(
              `SELECT id FROM recruitment.departments
               WHERE organization_id = $1 AND id::text = ANY($2::text[])
                 AND active`,
              [input.organizationId, departmentIds]
            )
            if (departments.rows.length !== departmentIds.length) {
              throw new Error("Select an active reassignment Department.")
            }
          }
          const assets = await client.query<{
            accountable_store_id: string
            asset_code: string
            current_holder_type: StoreHolderType
            id: string
            status: string
          }>(
            `SELECT asset.id, asset.asset_code, asset.status,
               asset.accountable_store_id,
               asset.current_holder_type
             FROM store.assets asset
             JOIN store.item_types item ON item.id = asset.item_type_id
             WHERE asset.organization_id = $1
               AND lower(asset.asset_code) = ANY($2::text[])
               AND item.tracking_mode = 'SERIALIZED'
             ORDER BY asset.id FOR UPDATE OF asset`,
            [input.organizationId, items.map((item) => item.assetCode)]
          )
          if (
            assets.rows.length !== items.length ||
            assets.rows.some(
              (asset) =>
                asset.status === "SCRAPPED" || asset.status === "LOST" ||
                asset.current_holder_type === "SUPPLIER" ||
                asset.accountable_store_id !== input.accountableStoreId
            )
          ) {
            throw new Error(
              "Select Unit IDs belonging to this accountable store that are not scrapped or with a Supplier."
            )
          }
          if (assets.rows.some((asset) => asset.status === "SAMPLE_CHECK")) {
            throw new Error(sampleCheckPendingMessage)
          }
          const assetsByCode = new Map(
            assets.rows.map(
              (asset) => [asset.asset_code.toLowerCase(), asset] as const
            )
          )
          const orders: Array<{ id: string; orderNumber: string }> = []
          for (const supplierId of supplierIds) {
            const orderNumber = await nextDocumentNumber(client, {
              counterKey: "PURCHASE_ORDER",
              organizationId: input.organizationId,
              prefix: "STR-PO",
            })
            const order = await client.query<{ id: string }>(
              `INSERT INTO store.purchase_orders (
                 organization_id, order_number, supplier_id, order_date,
                 order_type, origin_store_id, remark, issuance_id, issuance_fingerprint,
                 issuance_state, created_by_user_id, updated_by_user_id,
                 bill_to_company_id
               ) VALUES ($1, $2, $3,
                 COALESCE(NULLIF($4, '')::date, current_date),
                 'REPAIR', $5, $6, $7::uuid, $8, 'pending', $9, $9, $10::uuid)
               RETURNING id`,
              [
                input.organizationId,
                orderNumber,
                supplierId,
                input.orderDate ?? null,
                input.accountableStoreId,
                input.remark?.trim() || null,
                issuanceId,
                fingerprint,
                input.actorUserId ?? null,
                billToCompanyId,
              ]
            )
            for (const item of items.filter(
              (item) => item.supplierId === supplierId
            )) {
              await client.query(
                `INSERT INTO store.repair_purchase_order_items (
                   organization_id, purchase_order_id, asset_id,
                   service_description, service_price,
                   reassignment_department_id
                 ) VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                  input.organizationId,
                  order.rows[0]!.id,
                  assetsByCode.get(item.assetCode)!.id,
                  item.serviceDescription,
                  item.servicePrice,
                  item.reassignmentDepartmentId ?? null,
                ]
              )
            }
            orders.push({ id: order.rows[0]!.id, orderNumber })
          }
          return { orders }
        })
        for (const order of prepared.orders) {
          await issuePurchaseOrder({
            organizationId: input.organizationId,
            purchaseOrderId: order.id,
            storeIssuedPdf: input.storeIssuedPdf,
          })
        }
        return prepared
      } catch (error) {
        if (
          constraintName(error) ===
          "store_repair_purchase_order_items_one_open_asset_unique"
        ) {
          throw new Error("A selected Unit ID already has an open Repair PO.")
        }
        throw error
      }
    },

    /**
     * Issues the PO of an approved renewal at the price master's renewal price.
     * The first price entered for an Asset Code and supplier is saved in the master.
     * Calling it again finishes a PO whose PDF was not stored.
     */
    async createRenewalPurchaseOrder(input: {
      actorUserId: string
      billToCompanyId?: string | null
      firstPrice?: string | null
      organizationId: string
      requestId: string
      storeIssuedPdf: StoreIssuedPdfWriter
      supplierId: string
    }) {
      const purchaseOrderId = await withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const found = await client.query<{
          assetId: string
          assetStatus: string
          itemTypeId: string
          purchaseOrderId: string | null
          reason: string
          storeId: string
        }>(
          `SELECT request.purchase_order_id AS "purchaseOrderId", request.reason,
             asset.id AS "assetId", asset.status AS "assetStatus",
             asset.item_type_id AS "itemTypeId", asset.accountable_store_id AS "storeId"
           FROM store.renewal_requests request
           JOIN store.assets asset ON asset.id = request.asset_id
           WHERE request.organization_id = $1 AND request.id = $2
             AND request.kind = 'RENEWAL' AND request.status = 'APPROVED' AND request.trips = 0
           FOR UPDATE OF request, asset`,
          [input.organizationId, input.requestId]
        )
        const request = found.rows[0]
        if (!request) throw new Error("Only an approved renewal that is not sent yet can get a PO.")
        if (request.purchaseOrderId) return request.purchaseOrderId
        if (["SCRAPPED", "LOST"].includes(request.assetStatus))
          throw new Error("A scrapped or lost Unit ID cannot be renewed.")
        const supplier = await client.query(
          `SELECT 1 FROM store.suppliers WHERE organization_id = $1 AND id = $2::uuid AND active`,
          [input.organizationId, requiredText(input.supplierId, "Supplier")]
        )
        if (!supplier.rows[0]) throw new Error("Select an active Supplier.")
        const billToCompanyId = await validBillToCompanyId(client, input.organizationId, input.billToCompanyId)
        const saved = await client.query<{ startsLater: boolean; unitPrice: string }>(
          `SELECT unit_price::text AS "unitPrice", valid_from > current_date AS "startsLater"
           FROM store.supplier_prices
           WHERE organization_id = $1 AND item_type_id = $2 AND supplier_id = $3
             AND price_type = 'RENEWAL' AND active`,
          [input.organizationId, request.itemTypeId, input.supplierId]
        )
        if (saved.rows[0]?.startsLater)
          throw new Error("The renewal price in the price master starts on a later date. Correct it in Store Masters first.")
        let price = saved.rows[0]?.unitPrice
        if (price === undefined) {
          price = renewalFirstPrice(input.firstPrice)
          await client.query(
            `INSERT INTO store.supplier_prices (organization_id, item_type_id, supplier_id,
               unit_price, price_type, created_by_user_id)
             VALUES ($1, $2, $3, $4, 'RENEWAL', $5)`,
            [input.organizationId, request.itemTypeId, input.supplierId, price, input.actorUserId]
          )
        }
        const orderNumber = await nextDocumentNumber(client, {
          counterKey: "PURCHASE_ORDER",
          organizationId: input.organizationId,
          prefix: "STR-PO",
        })
        const order = await client.query<{ id: string }>(
          `INSERT INTO store.purchase_orders (organization_id, order_number, supplier_id,
             order_date, order_type, origin_store_id, issuance_state, bill_to_company_id,
             created_by_user_id, updated_by_user_id)
           VALUES ($1, $2, $3, (now() AT TIME ZONE 'Asia/Kolkata')::date, 'REPAIR', $4,
             'pending', $5, $6, $6)
           RETURNING id`,
          [input.organizationId, orderNumber, input.supplierId, request.storeId,
            billToCompanyId, input.actorUserId]
        )
        await client.query(
          `INSERT INTO store.repair_purchase_order_items (organization_id, purchase_order_id,
             asset_id, service_description, service_price)
           VALUES ($1, $2, $3, $4, $5)`,
          [input.organizationId, order.rows[0]!.id, request.assetId,
            `Renewal: ${request.reason}`, price]
        )
        await client.query(
          `UPDATE store.renewal_requests SET purchase_order_id = $2, supplier_id = $3,
             updated_at = now(), updated_by_user_id = $4
           WHERE id = $1`,
          [input.requestId, order.rows[0]!.id, input.supplierId, input.actorUserId]
        )
        return order.rows[0]!.id
      }).catch((error) => {
        if (constraintName(error) === "store_repair_purchase_order_items_one_open_asset_unique")
          throw new Error("This Unit ID already has an open Repair PO. Close it first.")
        throw error
      })
      await issuePurchaseOrder({
        organizationId: input.organizationId,
        purchaseOrderId,
        storeIssuedPdf: input.storeIssuedPdf,
      })
    },

    async completeRepairPurchaseOrder(input: {
      accountableStoreId: string
      actorUserId?: string | null
      assetCode: string
      organizationId: string
      purchaseOrderId: string
      storeLocationId?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const order = await client.query<{
          id: string
          orderNumber: string
          originStoreId: string
          supplierId: string
        }>(
          `SELECT purchase_order.id,
             purchase_order.order_number AS "orderNumber",
             purchase_order.origin_store_id AS "originStoreId",
             purchase_order.supplier_id AS "supplierId"
           FROM store.purchase_orders purchase_order
           WHERE purchase_order.id = $1 AND purchase_order.organization_id = $2
             AND purchase_order.order_type = 'REPAIR'
             AND purchase_order.issuance_state = 'issued'
             AND purchase_order.status = 'Open'
             AND purchase_order.origin_store_id = $3
             AND NOT EXISTS (
               SELECT 1 FROM store.calibration_visits visit
               WHERE visit.purchase_order_id = purchase_order.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM store.renewal_requests renewal
               WHERE renewal.purchase_order_id = purchase_order.id
             )
           FOR UPDATE OF purchase_order`,
          [input.purchaseOrderId, input.organizationId,
            input.accountableStoreId]
        )
        if (!order.rows[0]) {
          throw new Error("Open Repair PO was not found for this Unit ID.")
        }
        const item = await client.query<{
          assetId: string
          accountableStoreId: string
          currentHolderName: string | null
          currentHolderReference: string | null
          currentHolderType: StoreHolderType
          currentLocationId: string | null
          currentSupplierId: string | null
          id: string
          itemTypeId: string
          reassignmentRequisitionId: string | null
          status: string
        }>(
          `SELECT repair_item.id, asset.id AS "assetId",
             asset.item_type_id AS "itemTypeId", asset.status,
             asset.accountable_store_id AS "accountableStoreId",
             asset.current_holder_type AS "currentHolderType",
             asset.current_holder_reference AS "currentHolderReference",
             asset.current_holder_name AS "currentHolderName",
             asset.current_supplier_id AS "currentSupplierId",
             asset.current_location_id AS "currentLocationId",
             repair_item.reassignment_requisition_id
               AS "reassignmentRequisitionId"
           FROM store.repair_purchase_order_items repair_item
           JOIN store.assets asset ON asset.id = repair_item.asset_id
           WHERE repair_item.purchase_order_id = $1
             AND repair_item.organization_id = $2
             AND asset.organization_id = $2
             AND lower(asset.asset_code) = lower($3)
             AND repair_item.status = 'Open'
           FOR UPDATE OF repair_item, asset`,
          [
            input.purchaseOrderId,
            input.organizationId,
            requiredText(input.assetCode, "Unit ID"),
          ]
        )
        const unit = item.rows[0]
        if (!unit) {
          throw new Error("Open Repair PO was not found for this Unit ID.")
        }
        if (unit.accountableStoreId !== order.rows[0].originStoreId) {
          throw new Error("Unit ID accountability no longer matches this repair PO.")
        }
        if (unit.status === "SCRAPPED" || unit.status === "LOST") {
          throw new Error("A scrapped or lost Unit ID cannot be returned from repair.")
        }
        const location = await client.query<{
          code: string
          id: string
          name: string
        }>(
          `SELECT location.id, location.code, location.name
           FROM store.accountable_stores accountable
           JOIN store.locations location ON location.id = COALESCE(
             $2::uuid, accountable.default_location_id)
           WHERE accountable.id = $3 AND accountable.organization_id = $1
             AND location.organization_id = $1
             AND location.accountable_store_id = accountable.id
             AND location.location_type = 'STORE' AND location.active`,
          [input.organizationId, input.storeLocationId ?? null,
            order.rows[0].originStoreId]
        )
        if (!location.rows[0]) {
          throw new Error("Select an active location in the originating accountable store.")
        }
        if (unit.currentHolderType === "SUPPLIER" &&
          unit.currentSupplierId === order.rows[0].supplierId) {
          const openBreakdown = await client.query(
            `SELECT 1 FROM store.asset_breakdowns
             WHERE organization_id = $1 AND asset_id = $2
               AND status = 'In Progress'`,
            [input.organizationId, unit.assetId]
          )
          const calibrationHold = await client.query(
            `SELECT 1 FROM store.calibration_visits visit
             WHERE visit.organization_id = $1 AND visit.asset_id = $2
               AND (visit.status IN ('DISPATCHED', 'RETURNED')
                 OR (visit.status = 'FAILED' AND NOT EXISTS (
                   SELECT 1 FROM store.calibration_visits later
                   WHERE later.schedule_id = visit.schedule_id
                     AND later.asset_id = visit.asset_id
                     AND later.status = 'PASSED'
                     AND (later.created_at, later.id) >
                       (visit.created_at, visit.id)
                 )))
             LIMIT 1`,
            [input.organizationId, unit.assetId]
          )
          await client.query(
            `UPDATE store.assets SET status = $1,
               current_holder_type = 'STORE', current_holder_reference = $2,
               current_holder_name = $3, current_location_id = $4,
               current_supplier_id = NULL, current_vendor_id = NULL,
               current_machine_id = NULL,
               updated_at = now(), updated_by_user_id = $5
             WHERE id = $6`,
            [openBreakdown.rowCount ? "BROKEN" : calibrationHold.rowCount
              ? "UNDER_MAINTENANCE" : "AVAILABLE",
            location.rows[0].code, location.rows[0].name,
            location.rows[0].id, input.actorUserId ?? null, unit.assetId]
          )
          await client.query(
            `INSERT INTO store.stock_movements (
               organization_id, item_type_id, asset_id, location_id,
               movement_type, quantity, from_holder_type,
               from_holder_reference, from_holder_name, to_holder_type,
               to_holder_reference, to_holder_name, remark,
               created_by_user_id
             ) VALUES ($1, $2, $3, $4, 'RETURN', 1,
               $5, $6, $7, 'STORE', $8, $9, $10, $11)`,
            [input.organizationId, unit.itemTypeId, unit.assetId,
              location.rows[0].id, unit.currentHolderType,
              unit.currentHolderReference, unit.currentHolderName,
              location.rows[0].code, location.rows[0].name,
              `Returned from repair under ${order.rows[0].orderNumber}.`,
              input.actorUserId ?? null]
          )
        } else if (unit.currentHolderType === "STORE" && unit.currentLocationId) {
          if (unit.currentLocationId !== location.rows[0].id) {
            throw new Error("Select the Unit ID's current Store location.")
          }
          const currentLocation = await client.query<{ id: string }>(
            `SELECT id FROM store.locations WHERE id = $1
               AND organization_id = $2 AND location_type = 'STORE' AND active`,
            [unit.currentLocationId, input.organizationId]
          )
          if (!currentLocation.rows[0]) {
            throw new Error("Unit ID is not at an active Store location.")
          }
        } else {
          throw new Error("Unit ID is not held by this repair Supplier or Store.")
        }
        if (unit.reassignmentRequisitionId) {
          const request = await client.query<{
            headerId: string
            itemTypeId: string
            locationId: string
            requestedAssetId: string | null
            status: string
          }>(
            `SELECT request.request_header_id AS "headerId",
               request.item_type_id AS "itemTypeId",
               request.location_id AS "locationId",
               request.requested_asset_id AS "requestedAssetId",
               request.status
             FROM store.requisitions request
             JOIN store.requisition_headers header
               ON header.id = request.request_header_id
             WHERE request.id = $1 AND request.organization_id = $2
               AND header.organization_id = $2
             FOR UPDATE OF request, header`,
            [unit.reassignmentRequisitionId, input.organizationId]
          )
          const linkedRequest = request.rows[0]
          if (!linkedRequest || linkedRequest.itemTypeId !== unit.itemTypeId ||
            linkedRequest.requestedAssetId !== null) {
            throw new Error("Linked repair reassignment request is invalid.")
          }
          if (linkedRequest.status === "Pending" &&
            linkedRequest.locationId !== location.rows[0].id) {
            const availableAtRequestStore = await client.query<{ id: string }>(
              `SELECT asset.id FROM store.assets asset
               JOIN store.locations request_location
                 ON request_location.id = asset.current_location_id
               WHERE asset.organization_id = $1
                 AND asset.item_type_id = $2
                 AND asset.current_location_id = $3
                 AND asset.current_holder_type = 'STORE'
                 AND asset.status = 'AVAILABLE'
                 AND request_location.organization_id = $1
                 AND request_location.location_type = 'STORE'
                 AND request_location.active
                 AND NOT EXISTS (
                   SELECT 1 FROM store.repair_purchase_order_items repair_item
                   JOIN store.purchase_orders repair_order
                     ON repair_order.id = repair_item.purchase_order_id
                   WHERE repair_item.asset_id = asset.id
                     AND repair_item.organization_id = $1
                     AND repair_item.status = 'Open'
                     AND repair_order.issuance_state IN ('pending', 'issued')
                     AND repair_order.status = 'Open'
                 )
               LIMIT 1`,
              [input.organizationId, unit.itemTypeId,
                linkedRequest.locationId]
            )
            if (!availableAtRequestStore.rows[0]) {
              await client.query(
                `UPDATE store.requisition_headers
                 SET location_id = $1, updated_at = now(),
                   updated_by_user_id = $2 WHERE id = $3`,
                [location.rows[0].id, input.actorUserId ?? null,
                  linkedRequest.headerId]
              )
              await client.query(
                `UPDATE store.requisitions
                 SET location_id = $1, updated_at = now(),
                   updated_by_user_id = $2 WHERE id = $3`,
                [location.rows[0].id, input.actorUserId ?? null,
                  unit.reassignmentRequisitionId]
              )
            }
          }
        }
        await client.query(
          `UPDATE store.repair_purchase_order_items
           SET status = 'Completed' WHERE id = $1`,
          [unit.id]
        )
        const remaining = await client.query<{ id: string }>(
          `SELECT id FROM store.repair_purchase_order_items
           WHERE purchase_order_id = $1 AND status = 'Open' LIMIT 1`,
          [input.purchaseOrderId]
        )
        if (!remaining.rows[0]) {
          await client.query(
            `UPDATE store.purchase_orders SET status = 'Completed',
               updated_at = now(), updated_by_user_id = $1
             WHERE id = $2`,
            [input.actorUserId ?? null, input.purchaseOrderId]
          )
        }
        await assertToolingTransferAvailable(
          client, input.organizationId, input.assetCode
        )
        await queueDashboardRefresh(client, input.organizationId)
        return order.rows[0]
      })
    },

    async createPurchaseOrdersFromSelection(input: {
      actorUserId?: string | null
      billToCompanyId?: string | null
      issuanceId: string
      items: Array<{
        itemTypeId: string
        quantity: number
        supplierId?: string | null
      }>
      orderDate?: string | null
      organizationId: string
      remark?: string | null
      storeIssuedPdf: StoreIssuedPdfWriter
    }) {
      const prepared = await withTransaction(pool, async (client) => {
        if (!input.items.length) {
          throw new Error("Select at least one Store item to order.")
        }
        const issuanceId = requiredText(input.issuanceId, "Issuance ID")
        const selections = new Map<
          string,
          { quantity: number; supplierId: string | null }
        >()
        for (const item of input.items) {
          if (selections.has(item.itemTypeId)) {
            throw new Error("Each Store item can appear only once per order.")
          }
          selections.set(item.itemTypeId, {
            quantity: positiveQuantity(item.quantity, "Order quantity"),
            supplierId: item.supplierId?.trim() || null,
          })
        }
        const orderDate = input.orderDate?.trim() || null
        const billToCompanyId = await validBillToCompanyId(
          client, input.organizationId, input.billToCompanyId
        )
        const fingerprint = issuanceFingerprint({
          ...(billToCompanyId ? { billToCompanyId } : {}),
          items: [...selections]
            .map(([itemTypeId, selection]) => ({ itemTypeId, ...selection }))
            .sort((left, right) =>
              left.itemTypeId.localeCompare(right.itemTypeId)
            ),
          orderDate,
          orderType: "GOODS",
          remark: input.remark?.trim() || null,
        })
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `${input.organizationId}:store-po:${issuanceId}`,
        ])
        const existing = await client.query<{
          id: string
          issuance_fingerprint: string
          line_count: number
          order_number: string
          supplier_id: string
        }>(
          `
            SELECT purchase_order.id, purchase_order.issuance_fingerprint,
              purchase_order.order_number, purchase_order.supplier_id,
              count(line.id)::integer AS line_count
            FROM store.purchase_orders purchase_order
            LEFT JOIN store.purchase_order_lines line
              ON line.purchase_order_id = purchase_order.id
            WHERE purchase_order.organization_id = $1
              AND purchase_order.issuance_id = $2::uuid
            GROUP BY purchase_order.id
            ORDER BY purchase_order.order_number
          `,
          [input.organizationId, issuanceId]
        )
        if (existing.rows.length) {
          if (
            existing.rows.some(
              (order) => order.issuance_fingerprint !== fingerprint
            )
          ) {
            throw new Error(
              "Issuance ID was already used for another Store PO."
            )
          }
          return {
            orders: existing.rows.map((order) => ({
              id: order.id,
              lineCount: order.line_count,
              orderNumber: order.order_number,
              supplierId: order.supplier_id,
            })),
          }
        }
        // A chosen Supplier without a quote orders the line with no price.
        const prices = await client.query<{
          item_type_id: string
          supplier_id: string | null
          type_code: string | null
          unit: string | null
          unit_price: string | null
        }>(
          `
            WITH requested AS (
              SELECT *
              FROM unnest($2::uuid[], $4::uuid[])
                AS selection(item_type_id, supplier_id)
            )
            SELECT requested.item_type_id, ordered_item.type_code, ordered_item.unit,
              COALESCE(chosen.supplier_id, supplier.id) AS supplier_id,
              chosen.unit_price
            FROM requested
            LEFT JOIN store.item_types ordered_item
              ON ordered_item.id = requested.item_type_id
              AND ordered_item.organization_id = $1
            LEFT JOIN store.suppliers supplier
              ON supplier.id = requested.supplier_id
              AND supplier.organization_id = $1 AND supplier.active
            LEFT JOIN LATERAL (
              SELECT price.supplier_id, price.unit_price::text
              FROM store.supplier_prices price
              JOIN store.item_types item ON item.id = price.item_type_id
              JOIN store.suppliers supplier ON supplier.id = price.supplier_id
              WHERE price.organization_id = $1
                AND price.item_type_id = requested.item_type_id
                AND price.active AND price.price_type = 'PURCHASE'
                AND price.valid_from <= COALESCE(
                  NULLIF($3, '')::date,
                  current_date
                )
                AND (
                  requested.supplier_id IS NULL
                  OR price.supplier_id = requested.supplier_id
                )
                AND item.active AND supplier.active
              ORDER BY price.unit_price, price.valid_from DESC,
                price.created_at DESC, price.id DESC
              LIMIT 1
            ) chosen ON true
          `,
          [
            input.organizationId,
            [...selections.keys()],
            orderDate,
            [...selections.values()].map(({ supplierId }) => supplierId),
          ]
        )
        const bySupplier = new Map<string, typeof prices.rows>()
        for (const price of prices.rows) {
          if (price.unit !== null) {
            assertStoreQuantityForUnit(
              selections.get(price.item_type_id)!.quantity, price.unit,
              `Order quantity for ${price.type_code}`
            )
          }
          if (!price.supplier_id) {
            throw new Error(
              "Choose a Supplier for every selected Store item that has no Supplier Price."
            )
          }
          const supplierLines = bySupplier.get(price.supplier_id) ?? []
          supplierLines.push(price)
          bySupplier.set(price.supplier_id, supplierLines)
        }
        const orders: Array<{
          id: string
          lineCount: number
          orderNumber: string
          supplierId: string
        }> = []
        for (const [supplierId, supplierLines] of bySupplier) {
          const orderNumber = await nextDocumentNumber(client, {
            counterKey: "PURCHASE_ORDER",
            organizationId: input.organizationId,
            prefix: "STR-PO",
          })
          const order = await client.query<{ id: string }>(
            `
              INSERT INTO store.purchase_orders (
                organization_id, order_number, supplier_id, order_date,
                remark, issuance_id, issuance_fingerprint, issuance_state,
                created_by_user_id, updated_by_user_id, bill_to_company_id
              ) VALUES ($1, $2, $3,
                COALESCE(NULLIF($4, '')::date, current_date),
                $5, $6::uuid, $7, 'pending', $8, $8, $9::uuid)
              RETURNING id
            `,
            [
              input.organizationId,
              orderNumber,
              supplierId,
              orderDate,
              input.remark?.trim() || null,
              issuanceId,
              fingerprint,
              input.actorUserId ?? null,
              billToCompanyId,
            ]
          )
          for (const line of supplierLines) {
            await client.query(
              `
                INSERT INTO store.purchase_order_lines (
                  organization_id, purchase_order_id, item_type_id,
                  ordered_quantity, unit_price, created_by_user_id,
                  updated_by_user_id
                ) VALUES ($1, $2, $3, $4, $5, $6, $6)
              `,
              [
                input.organizationId,
                order.rows[0]!.id,
                line.item_type_id,
                selections.get(line.item_type_id)!.quantity,
                line.unit_price,
                input.actorUserId ?? null,
              ]
            )
          }
          orders.push({
            id: order.rows[0]!.id,
            lineCount: supplierLines.length,
            orderNumber,
            supplierId,
          })
        }
        return { orders }
      })
      for (const order of prepared.orders) {
        await issuePurchaseOrder({
          organizationId: input.organizationId,
          purchaseOrderId: order.id,
          storeIssuedPdf: input.storeIssuedPdf,
        })
      }
      return prepared
    },

    /** Cancel part or all of a line's remaining quantity, by the supplier or by us. */
    async cancelPurchaseOrderLine(input: {
      actorUserId?: string | null
      cancelledBy: string
      organizationId: string
      party: "SUPPLIER" | "COMPANY"
      purchaseOrderLineId: string
      quantity: number
      reason: string
    }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{
          purchaseOrderId: string
          remaining: string
          status: string
          trackingMode: StoreTrackingMode
          unit: string
        }>(
          `
            SELECT line.purchase_order_id AS "purchaseOrderId",
              (line.ordered_quantity - line.received_quantity
                - line.cancelled_quantity)::text AS remaining,
              purchase_order.status, item.tracking_mode AS "trackingMode", item.unit
            FROM store.purchase_order_lines line
            JOIN store.purchase_orders purchase_order
              ON purchase_order.id = line.purchase_order_id
            JOIN store.item_types item ON item.id = line.item_type_id
            WHERE line.id = $1 AND line.organization_id = $2
              AND purchase_order.issuance_state = 'issued'
              AND purchase_order.order_type = 'GOODS'
            FOR UPDATE OF line, purchase_order
          `,
          [requiredText(input.purchaseOrderLineId, "Purchase Order line"), input.organizationId]
        )
        const line = result.rows[0]
        if (!line) throw new Error("Purchase Order line was not found.")
        const remaining = Number(line.remaining)
        if (line.status === "Cancelled" || remaining <= 0) {
          throw new Error("This line has nothing left to cancel.")
        }
        const quantity = positiveQuantity(input.quantity, "Cancel quantity")
        if (quantity > remaining) {
          throw new Error(`Only ${remaining} can be cancelled on this line.`)
        }
        if (line.trackingMode === "SERIALIZED" && !Number.isInteger(quantity)) {
          throw new Error("Non Consumable quantity must be a whole number.")
        }
        assertStoreQuantityForUnit(quantity, line.unit, "Cancel quantity")
        if (input.party !== "SUPPLIER" && input.party !== "COMPANY") {
          throw new Error("Choose who cancelled the line.")
        }
        await client.query(
          `
            UPDATE store.purchase_order_lines
            SET cancelled_quantity = cancelled_quantity + $1,
              updated_at = now(), updated_by_user_id = $2
            WHERE id = $3
          `,
          [quantity, input.actorUserId ?? null, input.purchaseOrderLineId]
        )
        await client.query(
          `
            INSERT INTO store.purchase_order_line_cancellations (
              organization_id, purchase_order_line_id, quantity,
              cancelled_by_party, reason, cancelled_by, created_by_user_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)
          `,
          [input.organizationId, input.purchaseOrderLineId, quantity, input.party,
            requiredText(input.reason, "Reason"),
            requiredText(input.cancelledBy, "Cancelled by"), input.actorUserId ?? null]
        )
        await refreshPurchaseOrderStatus(client, line.purchaseOrderId, input.actorUserId)
      })
    },

    async listPurchaseOrders(
      organizationId: string,
      options: { originStoreId?: string; repairOnly?: boolean } = {}
    ) {
      const result = await pool.query<{
        assetCategory: string | null
        assetName: string | null
        assetSubcategory: string | null
        calibrationVisitId: string | null
        cancellationNote: string | null
        cancelledQuantity: string
        id: string
        itemName: string
        itemTypeId: string | null
        makeModel: string | null
        orderDate: string
        orderType: "GOODS" | "REPAIR"
        orderedQuantity: string
        orderNumber: string
        originStoreCode: string | null
        originStoreName: string | null
        purchaseOrderId: string
        receivedQuantity: string
        remainingQuantity: string
        /** Set when the PO is for a renewal; that request closes it. */
        renewalRequestId: string | null
        /** New tooling on this line: units waiting for, failing and past their sample check. */
        sampleChecksApproved: number
        sampleChecksNotOk: number
        sampleChecksPending: number
        status: string
        supplierId: string
        supplierEmail: string | null
        supplierName: string
        trackingMode: StoreTrackingMode | null
        typeCode: string
        unit: string
        unitPrice: string | null
      }>(
        `
          SELECT COALESCE(line.id, repair_item.id, purchase_order.id) AS id,
            calibration_visit.id AS "calibrationVisitId",
            renewal.id AS "renewalRequestId",
            purchase_order.id AS "purchaseOrderId",
            purchase_order.order_number AS "orderNumber",
            accountable.code AS "originStoreCode",
            accountable.name AS "originStoreName",
            purchase_order.order_date::text AS "orderDate",
            purchase_order.order_type AS "orderType",
            purchase_order.supplier_id AS "supplierId",
            supplier.name AS "supplierName",
            supplier.email AS "supplierEmail",
            line.item_type_id AS "itemTypeId",
            COALESCE(item.type_code, repair_asset.asset_code) AS "typeCode",
            item.tracking_mode AS "trackingMode",
            COALESCE(
              item.identification_name,
              repair_item.service_description
            ) AS "itemName",
            COALESCE(item.unit, 'Job') AS unit,
            CASE WHEN purchase_order.order_type = 'REPAIR' THEN '1'
              ELSE trim_scale(line.ordered_quantity)::text
            END AS "orderedQuantity",
            CASE WHEN purchase_order.order_type = 'REPAIR'
                AND repair_item.status = 'Completed' THEN '1'
              WHEN purchase_order.order_type = 'REPAIR' THEN '0'
              ELSE trim_scale(line.received_quantity)::text
            END AS "receivedQuantity",
            COALESCE(trim_scale(line.cancelled_quantity)::text, '0') AS "cancelledQuantity",
            cancellation.note AS "cancellationNote",
            CASE WHEN purchase_order.order_type = 'REPAIR'
                AND repair_item.status = 'Completed' THEN '0'
              WHEN purchase_order.order_type = 'REPAIR' THEN '1'
              ELSE trim_scale(
                line.ordered_quantity - line.received_quantity - line.cancelled_quantity
              )::text
            END AS "remainingQuantity",
            COALESCE(
              line.unit_price,
              repair_item.service_price
            )::text AS "unitPrice",
            COALESCE(item.asset_category, repair_type.asset_category) AS "assetCategory",
            COALESCE(item.asset_subcategory, repair_type.asset_subcategory) AS "assetSubcategory",
            COALESCE(item.asset_name, repair_type.asset_name) AS "assetName",
            make_model.name AS "makeModel",
            CASE WHEN purchase_order.order_type = 'REPAIR'
                THEN repair_item.status
              WHEN purchase_order.status = 'Cancelled'
                OR (line.received_quantity = 0
                  AND line.cancelled_quantity = line.ordered_quantity)
                THEN 'Cancelled'
              WHEN line.received_quantity + line.cancelled_quantity >= line.ordered_quantity
                THEN 'Received'
              WHEN line.received_quantity > 0 THEN 'Partially Received'
              ELSE 'Open'
            END AS status,
            sample_checks.approved AS "sampleChecksApproved",
            sample_checks.not_ok AS "sampleChecksNotOk",
            sample_checks.pending AS "sampleChecksPending"
          FROM store.purchase_orders purchase_order
          LEFT JOIN store.accountable_stores accountable
            ON accountable.id = purchase_order.origin_store_id
          LEFT JOIN LATERAL (
            SELECT visit.id
            FROM store.calibration_visits visit
            WHERE visit.purchase_order_id = purchase_order.id
            ORDER BY visit.created_at DESC, visit.id DESC
            LIMIT 1
          ) calibration_visit ON true
          LEFT JOIN store.renewal_requests renewal
            ON renewal.purchase_order_id = purchase_order.id
          JOIN store.suppliers supplier ON supplier.id = purchase_order.supplier_id
          LEFT JOIN store.purchase_order_lines line
            ON line.purchase_order_id = purchase_order.id
          LEFT JOIN store.item_types item ON item.id = line.item_type_id
          LEFT JOIN LATERAL (
            SELECT string_agg(
              format('%s cancelled by %s: %s', trim_scale(cancelled.quantity),
                CASE cancelled.cancelled_by_party WHEN 'SUPPLIER' THEN 'supplier' ELSE 'us' END,
                cancelled.reason),
              '; ' ORDER BY cancelled.created_at) AS note
            FROM store.purchase_order_line_cancellations cancelled
            WHERE cancelled.purchase_order_line_id = line.id
          ) cancellation ON true
          LEFT JOIN LATERAL (
            SELECT count(*) FILTER (WHERE request.status = 'COMPLETED')::int AS approved,
              count(*) FILTER (WHERE request.status IN ('SAMPLE_FAILED', 'AT_VENDOR'))::int AS not_ok,
              count(*) FILTER (WHERE request.status IN ('REQUESTED', 'SAMPLING'))::int AS pending
            FROM store.receipt_lines receipt_line
            JOIN store.assets received_asset ON received_asset.receipt_line_id = receipt_line.id
            JOIN store.renewal_requests request
              ON request.asset_id = received_asset.id AND request.kind = 'NEW'
            WHERE receipt_line.purchase_order_line_id = line.id
          ) sample_checks ON true
          LEFT JOIN store.repair_purchase_order_items repair_item
            ON repair_item.purchase_order_id = purchase_order.id
          LEFT JOIN store.assets repair_asset
            ON repair_asset.id = repair_item.asset_id
          LEFT JOIN store.item_types repair_type
            ON repair_type.id = repair_asset.item_type_id
          LEFT JOIN store.make_models make_model
            ON make_model.id = COALESCE(item.make_model_id, repair_type.make_model_id)
          WHERE purchase_order.organization_id = $1
            AND purchase_order.issuance_state = 'issued'
            AND ($2::boolean = false OR
              (purchase_order.order_type = 'REPAIR'
                AND calibration_visit.id IS NULL AND renewal.id IS NULL))
            AND ($3::uuid IS NULL OR purchase_order.origin_store_id = $3)
          ORDER BY CASE
            WHEN purchase_order.order_type = 'REPAIR'
              AND calibration_visit.id IS NULL
              AND repair_item.status = 'Open' THEN 0
            WHEN purchase_order.order_type = 'GOODS'
              AND purchase_order.status IN ('Open', 'Partially Received') THEN 1
            ELSE 2 END,
            purchase_order.order_date DESC, purchase_order.created_at DESC
          LIMIT 500
        `,
        [organizationId, options.repairOnly ?? false,
          options.originStoreId ?? null]
      )
      return result.rows
    },

    async getPurchaseOrder(input: {
      organizationId: string
      purchaseOrderId: string
    }) {
      return withTransaction(pool, (client) =>
        getStorePurchaseOrderWithClient(client, input)
      )
    },

    async getPurchaseOrderOrigin(input: {
      organizationId: string
      purchaseOrderId: string
    }) {
      const result = await pool.query<{
        orderType: "GOODS" | "REPAIR"
        originStoreCode: string | null
      }>(
        `SELECT purchase_order.order_type AS "orderType",
           accountable.code AS "originStoreCode"
         FROM store.purchase_orders purchase_order
         LEFT JOIN store.accountable_stores accountable
           ON accountable.id = purchase_order.origin_store_id
         WHERE purchase_order.id = $1
           AND purchase_order.organization_id = $2
           AND purchase_order.issuance_state = 'issued'`,
        [input.purchaseOrderId, input.organizationId]
      )
      return result.rows[0] ?? null
    },

    async getPurchaseOrderPdfArtifact(input: {
      organizationId: string
      purchaseOrderId: string
    }) {
      const result = await pool.query<{
        available: boolean
        byteSize: string
        fileName: string
        mediaType: string | null
        physicalObjectId: string
        provider: ArtifactStorageProviderIdentifier
        providerKey: string
        sha256: string
      }>(
        `
          SELECT file.file_name AS "fileName", file.media_type AS "mediaType",
            object.byte_size::text AS "byteSize", object.sha256,
            file.physical_object_id AS "physicalObjectId",
            object.provider, object.provider_key AS "providerKey",
            (file.lifecycle_state <> 'deleted'
              AND object.lifecycle_state <> 'deleted') AS available
          FROM store.purchase_orders purchase_order
          JOIN core.file_links link
            ON link.organization_id = purchase_order.organization_id
           AND link.target_schema = 'store'
           AND link.target_table = 'purchase_orders'
           AND link.target_id = purchase_order.id
           AND link.purpose = $3
          JOIN core.files file ON file.id = link.file_id
          JOIN core.file_objects object ON object.id = file.physical_object_id
          WHERE purchase_order.id = $1
            AND purchase_order.organization_id = $2
            AND purchase_order.issuance_state = 'issued'
          ORDER BY link.version DESC, file.created_at DESC, file.id DESC
          LIMIT 1
        `,
        [
          input.purchaseOrderId,
          input.organizationId,
          storePurchaseOrderPdfArtifactPurpose,
        ]
      )
      const row = result.rows[0]
      return row
        ? {
            ...row,
            byteSize: Number(row.byteSize),
            storageKey: null,
          }
        : null
    },

    async listSupplierPrices(organizationId: string) {
      const result = await pool.query<{
        active: boolean
        id: string
        itemTypeId: string
        itemName: string
        priceType: StorePriceType
        quoteReference: string | null
        supplierId: string
        supplierName: string
        typeCode: string
        unitPrice: string
        validFrom: string
      }>(
        `
          SELECT price.id, price.active, price.price_type AS "priceType",
            price.item_type_id AS "itemTypeId",
            price.supplier_id AS "supplierId", item.type_code AS "typeCode",
            item.identification_name AS "itemName",
            supplier.name AS "supplierName",
            price.unit_price::text AS "unitPrice",
            price.valid_from::text AS "validFrom",
            price.quote_reference AS "quoteReference"
          FROM store.supplier_prices price
          JOIN store.item_types item ON item.id = price.item_type_id
          JOIN store.suppliers supplier ON supplier.id = price.supplier_id
          WHERE price.organization_id = $1
          ORDER BY price.active DESC, price.valid_from DESC,
            item.type_code, supplier.name
        `,
        [organizationId]
      )
      return result.rows
    },

    async listItemTypeDrawings(organizationId: string) {
      const result = await pool.query<{
        fileName: string
        id: string
        itemTypeId: string
      }>(
        `
          SELECT drawing.id, drawing."itemTypeId", drawing."fileName"
          FROM (
            SELECT file.id, link.target_id AS "itemTypeId",
              file.file_name AS "fileName", file.created_at
            FROM core.file_links link
            JOIN core.files file ON file.id = link.file_id
            JOIN core.file_objects object ON object.id = file.physical_object_id
            JOIN store.item_types item ON item.id = link.target_id
            WHERE link.organization_id = $1
              AND link.target_schema = 'store'
              AND link.target_table = 'item_types'
              AND link.purpose = 'asset_drawing' AND link.is_current
              AND file.lifecycle_state = 'current'
              AND object.lifecycle_state <> 'deleted'
              AND item.organization_id = $1 AND item.active
            UNION ALL
            SELECT document.id, document.item_type_id AS "itemTypeId",
              document.file_name AS "fileName", document.created_at
            FROM store.documents document
            JOIN store.item_types item ON item.id = document.item_type_id
            WHERE document.organization_id = $1
              AND document.document_type = 'ASSET_DRAWING'
              AND document.file_name IS NOT NULL
              AND document.storage_key IS NOT NULL
              AND item.active
              AND NOT EXISTS (
                SELECT 1 FROM core.file_links link
                WHERE link.organization_id = document.organization_id
                  AND link.target_schema = 'store'
                  AND link.target_table = 'item_types'
                  AND link.target_id = document.item_type_id
                  AND link.purpose = 'asset_drawing' AND link.is_current
              )
          ) drawing
          ORDER BY drawing.created_at DESC
        `,
        [organizationId]
      )
      return result.rows
    },

    async recordItemTypeDrawing(input: {
      actorUserId?: string | null
      fileName: string
      itemTypeId: string
      organizationId: string
      storageKey: string
    }) {
      return withTransaction(pool, async (client) => {
        const existing = await client.query<{
          id: string
          storage_key: string | null
        }>(
          `
            SELECT document.id, document.storage_key
            FROM store.documents document
            WHERE document.organization_id = $1
              AND document.item_type_id = $2
              AND document.document_type = 'ASSET_DRAWING'
            FOR UPDATE
          `,
          [input.organizationId, input.itemTypeId]
        )
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO store.documents (
              organization_id, item_type_id, document_type,
              file_name, storage_key, created_by_user_id
            )
            SELECT $1, item.id, 'ASSET_DRAWING', $3, $4, $5
            FROM store.item_types item
            WHERE item.organization_id = $1 AND item.id = $2 AND item.active
            ON CONFLICT (organization_id, item_type_id)
              WHERE document_type = 'ASSET_DRAWING'
            DO UPDATE SET file_name = EXCLUDED.file_name,
              storage_key = EXCLUDED.storage_key,
              created_at = now(),
              created_by_user_id = EXCLUDED.created_by_user_id
            RETURNING id
          `,
          [
            input.organizationId,
            input.itemTypeId,
            requiredText(input.fileName, "Drawing file name"),
            requiredText(input.storageKey, "Drawing storage key"),
            input.actorUserId ?? null,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Item Type was not found.")
        return {
          id: result.rows[0].id,
          previousStorageKey: existing.rows[0]?.storage_key ?? null,
        }
      })
    },

    async getCodeRequestPhoto(input: {
      codeRequestId: string
      organizationId: string
      photoId: string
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
        `
          SELECT file.file_name AS "fileName", file.media_type AS "mediaType",
            object.byte_size::text AS "byteSize", object.sha256,
            file.physical_object_id AS "physicalObjectId", object.provider,
            object.provider_key AS "providerKey"
          FROM core.file_links link
          JOIN core.files file ON file.id = link.file_id
          JOIN core.file_objects object ON object.id = file.physical_object_id
          WHERE file.id = $1 AND link.organization_id = $2
            AND link.target_schema = 'store'
            AND link.target_table = 'code_requests' AND link.target_id = $3
            AND link.purpose = 'item_photo' AND link.is_current
            AND file.lifecycle_state = 'current'
            AND object.lifecycle_state <> 'deleted'
          LIMIT 1
        `,
        [input.photoId, input.organizationId, input.codeRequestId]
      )
      const row = result.rows[0]
      if (!row) throw new Error("Item photo was not found.")
      return {
        ...row,
        byteSize: Number(row.byteSize),
        storageKey: null,
      }
    },

    async getItemTypeDrawing(input: {
      documentId: string
      itemTypeId: string
      organizationId: string
    }) {
      const result = await pool.query<{
        byteSize: string | null
        fileName: string
        mediaType: string | null
        physicalObjectId: string | null
        provider: ArtifactStorageProviderIdentifier | null
        providerKey: string | null
        sha256: string | null
        storageKey: string | null
      }>(
        `
          SELECT drawing."fileName", drawing."mediaType", drawing."byteSize",
            drawing.sha256, drawing."storageKey", drawing."physicalObjectId",
            drawing.provider, drawing."providerKey"
          FROM (
            SELECT file.id, file.file_name AS "fileName",
              file.media_type AS "mediaType", object.byte_size::text AS "byteSize",
              object.sha256, file.storage_key AS "storageKey",
              file.physical_object_id AS "physicalObjectId", object.provider,
              object.provider_key AS "providerKey"
            FROM core.file_links link
            JOIN core.files file ON file.id = link.file_id
            JOIN core.file_objects object ON object.id = file.physical_object_id
            WHERE file.id = $1 AND link.organization_id = $2
              AND link.target_schema = 'store'
              AND link.target_table = 'item_types' AND link.target_id = $3
              AND link.purpose = 'asset_drawing' AND link.is_current
              AND file.lifecycle_state = 'current'
              AND object.lifecycle_state <> 'deleted'
            UNION ALL
            SELECT document.id, document.file_name AS "fileName",
              NULL::text AS "mediaType", NULL::text AS "byteSize",
              NULL::text AS sha256, document.storage_key AS "storageKey",
              NULL::uuid AS "physicalObjectId", NULL::text AS provider,
              NULL::text AS "providerKey"
            FROM store.documents document
            WHERE document.id = $1 AND document.organization_id = $2
              AND document.item_type_id = $3
              AND document.document_type = 'ASSET_DRAWING'
              AND document.file_name IS NOT NULL
              AND document.storage_key IS NOT NULL
          ) drawing
          LIMIT 1
        `,
        [input.documentId, input.organizationId, input.itemTypeId]
      )
      if (!result.rows[0]) throw new Error("Asset drawing was not found.")
      const row = result.rows[0]
      return {
        ...row,
        byteSize: row.byteSize === null ? null : Number(row.byteSize),
      }
    },

    async getSupplierPriceQuote(input: {
      documentId: string
      organizationId: string
      supplierPriceId: string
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
        `
          SELECT file.file_name AS "fileName", file.media_type AS "mediaType",
            object.byte_size::text AS "byteSize", object.sha256,
            file.physical_object_id AS "physicalObjectId", object.provider,
            object.provider_key AS "providerKey"
          FROM core.file_links link
          JOIN core.files file ON file.id = link.file_id
          JOIN core.file_objects object ON object.id = file.physical_object_id
          JOIN store.supplier_prices price ON price.id = link.target_id
          WHERE file.id = $1 AND link.organization_id = $2
            AND link.target_schema = 'store'
            AND link.target_table = 'supplier_prices' AND link.target_id = $3
            AND link.purpose = 'supplier_quote' AND link.is_current
            AND file.lifecycle_state = 'current'
            AND object.lifecycle_state <> 'deleted'
            AND price.organization_id = $2
          LIMIT 1
        `,
        [input.documentId, input.organizationId, input.supplierPriceId]
      )
      if (!result.rows[0]) throw new Error("Supplier quote was not found.")
      return {
        ...result.rows[0],
        byteSize: Number(result.rows[0].byteSize),
        storageKey: null,
      }
    },

    async createItemType(input: {
      rejectDuplicates?: boolean
      actorUserId?: string | null
      assetCategoryId: string
      assetNameId: string
      assetSubcategoryId: string
      assetType: StoreAssetType
      identificationName?: string
      makeModelId?: string
      minimumStock?: number
      modelNumber?: string | null
      organizationId: string
      ratedLoad?: string | null
      unit: string
    }) {
      return withTransaction(pool, async (client) => {
        const classification = await assetClassificationPath(client, input)
        const makeModelId = await selectedMakeModelId(client, input.organizationId, input.makeModelId)
        const assetType = storeAssetType(input.assetType)
        const trackingMode = trackingModeForAssetType(assetType)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [
            [
              "store-item-type",
              input.organizationId,
              assetType,
              input.assetCategoryId,
              input.assetSubcategoryId,
              input.assetNameId,
              makeModelId,
            ].join(":"),
          ]
        )
        const existing = await client.query<{
          id: string
          typeCode: string
        }>(
          `SELECT id, type_code AS "typeCode"
           FROM store.item_types
           WHERE organization_id = $1 AND tracking_mode = $2
             AND asset_category_id = $3 AND asset_subcategory_id = $4
             AND asset_name_id = $5 AND make_model_id = $6
           LIMIT 1`,
          [
            input.organizationId,
            trackingMode,
            input.assetCategoryId,
            input.assetSubcategoryId,
            input.assetNameId,
            makeModelId,
          ]
        )
        rejectDuplicateMaster(input.rejectDuplicates, !!existing.rows[0])
        if (existing.rows[0]) return existing.rows[0]
        const typeCode = await nextStoreTypeCode(
          client,
          input.organizationId,
          assetType
        )
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO store.item_types (
              organization_id, type_code, asset_type, asset_category,
              asset_subcategory, asset_name, asset_category_id,
              asset_subcategory_id, asset_name_id, identification_name,
              drawing_number, tracking_mode, unit,
              minimum_stock, model_number, rated_load,
              make_model_id,
              created_by_user_id, updated_by_user_id
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
              $13, $14, $15, $16, $17, $18, $18
            )
            RETURNING id
          `,
          [
            input.organizationId,
            typeCode,
            assetType === "NON_CONSUMABLE" ? "Non Consumable" : "Consumable",
            classification.asset_category,
            classification.asset_subcategory,
            classification.asset_name,
            input.assetCategoryId,
            input.assetSubcategoryId,
            input.assetNameId,
            input.identificationName?.trim() ?? "",
            typeCode,
            trackingMode,
            requiredText(input.unit, "Unit"),
            input.minimumStock ?? 0,
            input.modelNumber?.trim() || null,
            input.ratedLoad?.trim() || null,
            makeModelId,
            input.actorUserId ?? null,
          ]
        )
        return { id: result.rows[0]!.id, typeCode }
      })
    },

    async updateItemType(input: {
      actorUserId?: string | null
      assetCategoryId: string
      assetNameId: string
      assetSubcategoryId: string
      assetType: StoreAssetType
      id: string
      identificationName?: string
      makeModelId?: string
      minimumStock?: number
      modelNumber?: string | null
      organizationId: string
      ratedLoad?: string | null
      unit: string
    }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const classification = await assetClassificationPath(client, input)
        const currentMakeModel = input.makeModelId
          ? null
          : await client.query<{ make_model_id: string }>(
              `SELECT make_model_id FROM store.item_types
               WHERE id = $1 AND organization_id = $2`,
              [input.id, input.organizationId]
            )
        const makeModelId = await selectedMakeModelId(
          client,
          input.organizationId,
          input.makeModelId ?? currentMakeModel?.rows[0]?.make_model_id
        )
        const assetType = storeAssetType(input.assetType)
        // Pieces still carrying the item's old Identification follow the new one.
        await client.query(
          `UPDATE store.assets asset SET identification_name = ''
           FROM store.item_types item
           WHERE item.id = $1 AND item.organization_id = $2
             AND asset.item_type_id = item.id
             AND asset.identification_name <> ''
             AND asset.identification_name = item.identification_name
             AND item.identification_name <> $3`,
          [input.id, input.organizationId, input.identificationName?.trim() ?? ""]
        )
        const result = await client.query<{ id: string }>(
          `UPDATE store.item_types
           SET asset_type = $1, asset_category = $2, asset_subcategory = $3,
             asset_name = $4, asset_category_id = $5,
             asset_subcategory_id = $6, asset_name_id = $7,
             identification_name = $8,
             drawing_number = type_code, tracking_mode = $9, unit = $10,
             minimum_stock = $11, updated_by_user_id = $12,
             model_number = $15, rated_load = $16,
             make_model_id = $17,
             updated_at = now()
           WHERE id = $13 AND organization_id = $14
           RETURNING id`,
          [
            assetType === "NON_CONSUMABLE" ? "Non Consumable" : "Consumable",
            classification.asset_category,
            classification.asset_subcategory,
            classification.asset_name,
            input.assetCategoryId,
            input.assetSubcategoryId,
            input.assetNameId,
            input.identificationName?.trim() ?? "",
            trackingModeForAssetType(assetType),
            requiredText(input.unit, "Unit"),
            input.minimumStock ?? 0,
            input.actorUserId ?? null,
            input.id,
            input.organizationId,
            input.modelNumber?.trim() || null,
            input.ratedLoad?.trim() || null,
            makeModelId,
          ]
        )
        if (!result.rows[0]) throw new Error("Store Item Type was not found.")
        await queueDashboardRefresh(client, input.organizationId)
        return result.rows[0]
      })
    },

    async listItemTypes(organizationId: string) {
      const result = await pool.query<{
        assetCategory: string
        assetCategoryId: string
        assetName: string
        assetNameId: string
        assetSubcategory: string
        assetSubcategoryId: string
        assetType: string
        availableStock: string
        availableUnitIds: string[]
        companyOnHand: string
        currentPriceValidFrom: string | null
        currentSupplierEmail: string | null
        currentSupplierId: string | null
        currentSupplierName: string | null
        currentUnitPrice: string | null
        drawingNumber: string | null
        id: string
        identificationName: string
        makeModel: string
        makeModelId: string
        minimumStock: string
        modelNumber: string | null
        ratedLoad: string | null
        storageLocations: string
        trackingMode: StoreTrackingMode
        typeCode: string
        unit: string
      }>(
        `
          SELECT item.id, item.type_code AS "typeCode",
            CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN 'NON_CONSUMABLE' ELSE 'CONSUMABLE' END AS "assetType",
            item.asset_category AS "assetCategory",
            item.asset_category_id AS "assetCategoryId",
            item.asset_subcategory AS "assetSubcategory",
            item.asset_subcategory_id AS "assetSubcategoryId",
            item.asset_name AS "assetName",
            item.asset_name_id AS "assetNameId",
            item.identification_name AS "identificationName",
            make_model.name AS "makeModel",
            item.make_model_id AS "makeModelId",
            item.model_number AS "modelNumber",
            item.rated_load AS "ratedLoad",
            item.type_code AS "drawingNumber",
            item.tracking_mode AS "trackingMode", item.unit,
            trim_scale(item.minimum_stock)::text AS "minimumStock",
            current_price.supplier_id AS "currentSupplierId",
            current_price.supplier_name AS "currentSupplierName",
            current_price.supplier_email AS "currentSupplierEmail",
            current_price.unit_price AS "currentUnitPrice",
            current_price.valid_from AS "currentPriceValidFrom",
            COALESCE((
              SELECT string_agg(location.name, ', ' ORDER BY location.name)
              FROM store.locations location
              WHERE location.organization_id = item.organization_id
                AND location.location_type = 'STORE' AND location.active
                AND EXISTS (
                  SELECT 1 FROM store.accountable_stores accountable
                  WHERE accountable.id = location.accountable_store_id
                    AND accountable.kind = 'MAIN'
                )
                AND CASE WHEN item.tracking_mode = 'SERIALIZED'
                  THEN EXISTS (
                    SELECT 1 FROM store.assets asset
                    WHERE asset.item_type_id = item.id
                      AND asset.accountable_store_id = location.accountable_store_id
                      AND asset.current_location_id = location.id
                      AND asset.current_holder_type = 'STORE'
                      AND asset.status = 'AVAILABLE'
                  )
                  ELSE EXISTS (
                    SELECT 1 FROM store.consumable_storage_locations storage
                    WHERE storage.organization_id = item.organization_id
                      AND storage.item_type_id = item.id
                      AND storage.accountable_store_id = location.accountable_store_id
                      AND storage.location_id = location.id
                  )
                END
            ), CASE WHEN item.tracking_mode = 'CONSUMABLE' THEN 'Not assigned'
              ELSE 'Not in stock' END) AS "storageLocations",
            trim_scale((CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN (SELECT count(*)::numeric FROM store.assets asset
                JOIN store.accountable_stores accountable
                  ON accountable.id = asset.accountable_store_id
                JOIN store.locations location
                  ON location.id = asset.current_location_id
                  AND location.accountable_store_id = accountable.id
                  AND location.location_type = 'STORE' AND location.active
                WHERE asset.item_type_id = item.id AND asset.status = 'AVAILABLE'
                  AND asset.current_holder_type = 'STORE'
                  AND accountable.kind = 'MAIN')
              ELSE (SELECT COALESCE(sum(movement.quantity), 0)
                FROM store.stock_movements movement
                JOIN store.locations location ON location.id = movement.location_id
                JOIN store.accountable_stores accountable
                  ON accountable.id = location.accountable_store_id
                WHERE movement.organization_id = item.organization_id
                  AND movement.item_type_id = item.id
                  AND accountable.kind = 'MAIN')
            END)::numeric)::text AS "availableStock",
            trim_scale((CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN (SELECT count(*)::numeric FROM store.assets asset
                WHERE asset.item_type_id = item.id
                  AND asset.organization_id = item.organization_id
                  AND asset.status NOT IN ('SCRAPPED', 'LOST'))
              ELSE (SELECT COALESCE(sum(movement.quantity), 0)
                FROM store.stock_movements movement
                WHERE movement.organization_id = item.organization_id
                  AND movement.item_type_id = item.id
                  AND movement.asset_id IS NULL)
            END)::numeric)::text AS "companyOnHand",
            CASE WHEN item.tracking_mode = 'SERIALIZED' THEN ARRAY(
                SELECT asset.asset_code
                FROM store.assets asset
                JOIN store.accountable_stores accountable
                  ON accountable.id = asset.accountable_store_id
                JOIN store.locations location
                  ON location.id = asset.current_location_id
                  AND location.accountable_store_id = accountable.id
                  AND location.location_type = 'STORE' AND location.active
                WHERE asset.item_type_id = item.id
                  AND asset.status = 'AVAILABLE'
                  AND asset.current_holder_type = 'STORE'
                  AND accountable.kind = 'MAIN'
                ORDER BY asset.asset_code
              ) ELSE ARRAY[]::text[] END AS "availableUnitIds"
          FROM store.item_types item
          JOIN store.make_models make_model ON make_model.id = item.make_model_id
          LEFT JOIN LATERAL (
            SELECT price.supplier_id, supplier.name AS supplier_name,
              supplier.email AS supplier_email,
              price.unit_price::text AS unit_price,
              price.valid_from::text AS valid_from
            FROM store.supplier_prices price
            JOIN store.suppliers supplier ON supplier.id = price.supplier_id
            WHERE price.organization_id = item.organization_id
              AND price.item_type_id = item.id
              AND price.active AND price.price_type = 'PURCHASE'
              AND price.valid_from <= current_date AND supplier.active
            ORDER BY price.unit_price, price.valid_from DESC,
              price.created_at DESC, price.id DESC
            LIMIT 1
          ) current_price ON true
          WHERE item.organization_id = $1 AND item.active
          ORDER BY item.type_code
        `,
        [organizationId]
      )
      return result.rows
    },

    async listStockPhysicalUnits(
      organizationId: string,
      scope: "MAIN" | "COMPANY" = "MAIN"
    ) {
      const result = await pool.query<{
        accountableStoreCode: string
        accountableStoreName: string
        assetCode: string
        holderName: string | null
        holderReference: string | null
        holderType: StoreHolderType
        id: string
        identificationName: string
        isAvailableToIssueHere: boolean
        isMainAccountable: boolean
        itemTypeId: string
        locationName: string | null
        status: string
        supplierName: string | null
        unitPrice: string | null
      }>(
        `SELECT asset.id, asset.item_type_id AS "itemTypeId",
            asset.asset_code AS "assetCode", asset.status,
            COALESCE(NULLIF(asset.identification_name, ''), item.identification_name) AS "identificationName",
            accountable.code AS "accountableStoreCode",
            accountable.name AS "accountableStoreName",
            (accountable.kind = 'MAIN') AS "isMainAccountable",
            COALESCE((accountable.kind = 'MAIN' AND asset.status = 'AVAILABLE'
              AND asset.current_holder_type = 'STORE'
              AND location.accountable_store_id = accountable.id
              AND location.location_type = 'STORE' AND location.active), false)
              AS "isAvailableToIssueHere",
            asset.current_holder_type AS "holderType",
            asset.current_holder_name AS "holderName",
            asset.current_holder_reference AS "holderReference",
            location.name AS "locationName",
            COALESCE(supplier.name, legacy_supplier.name) AS "supplierName",
            COALESCE(receipt_line.unit_price,
              asset.acquisition_unit_price)::text AS "unitPrice"
          FROM store.assets asset
          JOIN store.item_types item ON item.id = asset.item_type_id
          JOIN store.accountable_stores accountable
            ON accountable.id = asset.accountable_store_id
          LEFT JOIN store.locations location ON location.id = asset.current_location_id
          LEFT JOIN store.receipt_lines receipt_line
            ON receipt_line.id = asset.receipt_line_id
          LEFT JOIN store.receipts receipt ON receipt.id = receipt_line.receipt_id
          LEFT JOIN store.suppliers supplier ON supplier.id = receipt.supplier_id
          LEFT JOIN store.suppliers legacy_supplier
            ON legacy_supplier.id = asset.acquisition_supplier_id
          WHERE asset.organization_id = $1
            AND ($2 = 'COMPANY' OR accountable.kind = 'MAIN')
          ORDER BY asset.asset_code`,
        [organizationId, scope]
      )
      return result.rows
    },

    async listStoreTransferUnitChoices(organizationId: string) {
      const result = await pool.query<{
        acquiredOn: string | null
        assetCode: string
        itemTypeId: string
        reservedRequestId: string | null
      }>(
        `SELECT asset.asset_code AS "assetCode",
           asset.item_type_id AS "itemTypeId",
           asset.acquired_on::text AS "acquiredOn",
           reserved.id AS "reservedRequestId"
         FROM store.assets asset
         JOIN store.accountable_stores accountable
           ON accountable.id = asset.accountable_store_id
           AND accountable.organization_id = asset.organization_id
           AND accountable.kind = 'MAIN'
         JOIN store.locations location
           ON location.id = asset.current_location_id
           AND location.accountable_store_id = accountable.id
           AND location.location_type = 'STORE'
           AND location.active
         LEFT JOIN store.requisitions reserved
           ON reserved.requested_asset_id = asset.id
           AND reserved.status IN ('Pending', 'Partially Issued')
         WHERE asset.organization_id = $1
           AND asset.status = 'AVAILABLE' AND asset.current_holder_type = 'STORE'
           AND NOT EXISTS (
             SELECT 1 FROM store.repair_purchase_order_items repair
             JOIN store.purchase_orders purchase_order
               ON purchase_order.id = repair.purchase_order_id
             WHERE repair.asset_id = asset.id AND repair.status = 'Open'
               AND purchase_order.status = 'Open'
           )
           AND NOT EXISTS (
             SELECT 1 FROM store.calibration_visits visit
             WHERE visit.asset_id = asset.id
               AND visit.status IN ('OPEN', 'DISPATCHED', 'RETURNED')
           )
           AND NOT EXISTS (
             SELECT 1 FROM store.gauge_set_memberships membership
             JOIN store.gauge_sets gauge_set
               ON gauge_set.id = membership.gauge_set_id AND gauge_set.active
             WHERE membership.asset_id = asset.id AND membership.removed_at IS NULL
           )
         ORDER BY asset.acquired_on NULLS FIRST, asset.created_at, asset.asset_code`,
        [organizationId]
      )
      return result.rows
    },

    async listConnectedEquipmentUnits(organizationId: string) {
      const result = await pool.query<{
        assetName: string
        status: string
        typeCode: string
        unitId: string
      }>(
        `SELECT asset.asset_code AS "unitId", item.type_code AS "typeCode",
            item.asset_name AS "assetName", asset.status
         FROM store.assets asset
         JOIN store.item_types item ON item.id = asset.item_type_id
         WHERE asset.organization_id = $1 AND asset.status NOT IN ('SCRAPPED', 'LOST')
         ORDER BY item.type_code, asset.asset_code`,
        [organizationId]
      )
      return result.rows
    },

    async recordAssetAcquisition(input: {
      actorUserId?: string | null
      assetCode: string
      organizationId: string
      supplierId: string
      unitPrice: string
    }) {
      const unitPrice = requiredText(input.unitPrice, "Purchase price")
      if (!/^\d+(?:\.\d{1,2})?$/.test(unitPrice)) {
        throw new Error("Purchase price must be zero or greater, with up to two decimals.")
      }
      const result = await pool.query<{ id: string }>(
        `UPDATE store.assets asset
          SET acquisition_supplier_id = $3,
            acquisition_unit_price = $4::numeric,
            acquisition_recorded_at = now(),
            acquisition_recorded_by_user_id = $5,
            updated_at = now(), updated_by_user_id = $5
          WHERE asset.organization_id = $1
            AND lower(asset.asset_code) = lower($2)
            AND asset.receipt_line_id IS NULL
            AND EXISTS (
              SELECT 1 FROM store.suppliers supplier
              WHERE supplier.id = $3 AND supplier.organization_id = $1
                AND supplier.active
            )
          RETURNING asset.id`,
        [input.organizationId, requiredText(input.assetCode, "Unit ID"),
          requiredText(input.supplierId, "Supplier"), unitPrice,
          input.actorUserId ?? null]
      )
      if (!result.rows[0]) {
        throw new Error("Receiptless Unit ID or active Store Supplier was not found.")
      }
      return result.rows[0]
    },

    async listRecentStockMovements(organizationId: string) {
      const result = await pool.query<{
        assetCode: string | null
        billNumber: string | null
        identificationName: string
        locationName: string
        movedAt: Date
        movedBy: string | null
        movementType: string
        quantity: string
        supplierName: string | null
        toHolder: string | null
        typeCode: string
        unit: string
      }>(
        `
          SELECT item.type_code AS "typeCode",
            item.identification_name AS "identificationName", item.unit,
            asset.asset_code AS "assetCode",
            movement.movement_type AS "movementType",
            trim_scale(movement.quantity)::text AS quantity,
            location.name AS "locationName",
            concat_ws(' / ', movement.to_holder_type,
              movement.to_holder_name, movement.to_holder_reference) AS "toHolder",
            movement.moved_at AS "movedAt", movement.moved_by AS "movedBy",
            receipt.bill_number AS "billNumber",
            supplier.name AS "supplierName"
          FROM store.stock_movements movement
          JOIN store.item_types item ON item.id = movement.item_type_id
          JOIN store.locations location ON location.id = movement.location_id
          LEFT JOIN store.assets asset ON asset.id = movement.asset_id
          LEFT JOIN store.receipt_lines line ON line.id = movement.receipt_line_id
          LEFT JOIN store.receipts receipt ON receipt.id = line.receipt_id
          LEFT JOIN store.suppliers supplier ON supplier.id = receipt.supplier_id
          WHERE movement.organization_id = $1
          ORDER BY movement.moved_at DESC
          LIMIT 300
        `,
        [organizationId]
      )
      return result.rows
    },

    async listRecentAssetMovements(organizationId: string) {
      const result = await pool.query<{
        assetCode: string
        assetCategory: string
        assetName: string
        assetSubcategory: string
        department: string | null
        fromHolder: string | null
        fromHolderType: StoreHolderType | null
        makeModel: string
        movedAt: Date
        movedBy: string | null
        movementType: string
        remark: string | null
        toHolder: string | null
        toHolderType: StoreHolderType | null
        typeCode: string
      }>(
        `SELECT asset.asset_code AS "assetCode",
            item.type_code AS "typeCode",
            item.asset_category AS "assetCategory",
            item.asset_subcategory AS "assetSubcategory",
            item.asset_name AS "assetName", make_model.name AS "makeModel",
            movement.movement_type AS "movementType",
            movement.from_holder_type AS "fromHolderType",
            movement.to_holder_type AS "toHolderType",
            ${movementHolderSql("from")} AS "fromHolder",
            ${movementHolderSql("to")} AS "toHolder",
            CASE WHEN movement.to_holder_type = 'DEPARTMENT'
              THEN COALESCE(movement.to_holder_name, movement.to_holder_reference)
              WHEN movement.from_holder_type = 'DEPARTMENT'
              THEN COALESCE(movement.from_holder_name, movement.from_holder_reference)
              END AS department,
            movement.moved_at AS "movedAt", movement.moved_by AS "movedBy",
            movement.remark
          FROM store.stock_movements movement
          JOIN store.assets asset ON asset.id = movement.asset_id
          JOIN store.item_types item ON item.id = movement.item_type_id
          JOIN store.make_models make_model ON make_model.id = item.make_model_id
          WHERE movement.organization_id = $1
          ORDER BY movement.moved_at DESC
          LIMIT 300`,
        [organizationId]
      )
      return result.rows
    },

    async createCodeRequest(input: {
      actorUserId?: string | null
      assetCategory?: string | null
      assetCategoryId?: string | null
      assetName?: string | null
      assetNameId?: string | null
      assetSubcategory?: string | null
      assetSubcategoryId?: string | null
      assetType: StoreAssetType
      department: string
      identificationName: string
      organizationId: string
      reason?: string | null
      requestedBy: string
    }) {
      return withTransaction(pool, async (client) => {
        const classification = await requestedAssetClassificationPath(
          client,
          input
        )
        const assetType = storeAssetType(input.assetType)
        const requestNumber = await nextDocumentNumber(client, {
          counterKey: "CODE_REQUEST",
          organizationId: input.organizationId,
          prefix: "STR-CODE",
        })
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO store.code_requests (
              organization_id, request_number, requested_asset_type,
              requested_category, requested_subcategory, requested_asset_name,
              requested_category_id, requested_subcategory_id,
              requested_asset_name_id,
              identification_name, requested_by, department, reason,
              created_by_user_id
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
            )
            RETURNING id
          `,
          [
            input.organizationId,
            requestNumber,
            assetType === "NON_CONSUMABLE" ? "Non Consumable" : "Consumable",
            classification.asset_category,
            classification.asset_subcategory,
            classification.asset_name,
            classification.asset_category_id,
            classification.asset_subcategory_id,
            classification.asset_name_id,
            requiredText(input.identificationName, "Identification name"),
            requiredText(input.requestedBy, "Requested by"),
            requiredText(input.department, "Department"),
            input.reason?.trim() || null,
            input.actorUserId ?? null,
          ]
        )
        return { id: result.rows[0]!.id, requestNumber }
      })
    },

    async listCodeRequests(organizationId: string) {
      const result = await pool.query<{
        assetCategory: string
        assetName: string
        assetSubcategory: string
        assetType: string
        cancellationReason: string | null
        createdAt: Date
        department: string
        id: string
        identificationName: string
        linkedAssetCode: string | null
        linkedAssetName: string | null
        linkedAssetType: string | null
        photoId: string | null
        requestNumber: string
        requestedBy: string
        status: string
      }>(
        `
          SELECT request.id, request.request_number AS "requestNumber",
            (SELECT link.file_id FROM core.file_links link
              JOIN core.files file ON file.id = link.file_id
              WHERE link.organization_id = request.organization_id
                AND link.target_schema = 'store'
                AND link.target_table = 'code_requests'
                AND link.target_id = request.id
                AND link.purpose = 'item_photo' AND link.is_current
                AND file.lifecycle_state = 'current'
              LIMIT 1) AS "photoId",
            request.requested_asset_type AS "assetType",
            request.requested_category AS "assetCategory",
            request.requested_subcategory AS "assetSubcategory",
            request.requested_asset_name AS "assetName",
            request.identification_name AS "identificationName",
            request.requested_by AS "requestedBy", request.department,
            request.status, request.created_at AS "createdAt",
            item.type_code AS "linkedAssetCode",
            item.asset_name AS "linkedAssetName",
            CASE item.tracking_mode WHEN 'SERIALIZED' THEN 'Non Consumable'
              WHEN 'CONSUMABLE' THEN 'Consumable' END AS "linkedAssetType",
            request.cancellation_reason AS "cancellationReason"
          FROM store.code_requests request
          LEFT JOIN store.item_types item ON item.id = request.resolved_item_type_id
          WHERE request.organization_id = $1
          ORDER BY request.created_at DESC
          LIMIT 200
        `,
        [organizationId]
      )
      return result.rows
    },

    async resolveCodeRequest(input: {
      actorUserId?: string | null
      codeRequestId: string
      itemTypeId: string
      organizationId: string
      resolution: "Code Created" | "Existing Code Found"
    }) {
      const result = await pool.query<{ id: string }>(
        `
          UPDATE store.code_requests request
          SET status = $1, resolved_item_type_id = item.id,
            resolved_at = now(), resolved_by_user_id = $2
          FROM store.item_types item
          WHERE request.id = $3 AND request.organization_id = $4
            AND request.status = 'Pending'
            AND item.id = $5 AND item.organization_id = request.organization_id
          RETURNING request.id
        `,
        [
          input.resolution,
          input.actorUserId ?? null,
          input.codeRequestId,
          input.organizationId,
          input.itemTypeId,
        ]
      )
      if (!result.rows[0])
        throw new Error("Choose an Asset Code for a pending request.")
      return result.rows[0]
    },

    async cancelCodeRequest(input: {
      actorUserId?: string | null
      codeRequestId: string
      organizationId: string
      reason: string
    }) {
      const result = await pool.query<{ id: string }>(
        `
          UPDATE store.code_requests
          SET status = 'Cancelled', cancellation_reason = $1,
            resolved_at = now(), resolved_by_user_id = $2
          WHERE id = $3 AND organization_id = $4 AND status = 'Pending'
          RETURNING id
        `,
        [
          requiredText(input.reason, "Reason"),
          input.actorUserId ?? null,
          input.codeRequestId,
          input.organizationId,
        ]
      )
      if (!result.rows[0])
        throw new Error("This New Item Request is no longer pending.")
      return result.rows[0]
    },

    recordExistingStock(input: ExistingStockInput) {
      return withTransaction(pool, client => recordExistingStock(client, input))
    },

    recordExistingStockBatch(inputs: ExistingStockInput[]) {
      return withTransaction(pool, client => recordExistingStockBatch(client, inputs))
    },

    /** With checkOnly, every check runs but nothing is saved. */
    async recordAssetHistoryBatch(
      input: AssetHistoryBatchInput,
      { checkOnly = false }: { checkOnly?: boolean } = {}
    ) {
      class CheckOnlyResult {
        constructor(readonly result: Awaited<ReturnType<typeof recordAssetHistoryBatch>>) {}
      }
      try {
        return await withTransaction(pool, async (client) => {
          const result = await recordAssetHistoryBatch(client, input)
          if (checkOnly) throw new CheckOnlyResult(result)
          return result
        })
      } catch (error) {
        if (error instanceof CheckOnlyResult) return error.result
        throw error
      }
    },

    listExistingStockEntries(organizationId: string) {
      return listExistingStockEntries(pool, organizationId)
    },

    async receiveStock(input: {
      actorUserId?: string | null
      billDate?: string | null
      billNumber?: string | null
      locationId?: string | null
      manufacturerSerialNumbers?: string[]
      organizationId: string
      purchaseOrderLineId: string
      quantity: number
      receivedBy?: string | null
      unitDetails?: StoreReceiptLineInput["unitDetails"]
      unitPrice?: string | null
      warrantyPeriod?: string | null
      warrantyUntil?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        const received = await receiveStockWithClient(client, {
          actorUserId: input.actorUserId,
          billDate: input.billDate,
          billNumber: input.billNumber,
          lines: [
            {
              manufacturerSerialNumbers: input.manufacturerSerialNumbers,
              purchaseOrderLineId: input.purchaseOrderLineId,
              quantity: input.quantity,
              unitDetails: input.unitDetails,
              unitPrice: input.unitPrice,
            },
          ],
          locationId: input.locationId,
          organizationId: input.organizationId,
          receivedBy: input.receivedBy,
          warrantyPeriod: input.warrantyPeriod,
          warrantyUntil: input.warrantyUntil,
        })
        await queueDashboardRefresh(client, input.organizationId)
        return received
      })
    },

    async receiveRemainingStockBatch(input: {
      actorUserId?: string | null
      billDate?: string | null
      billNumber?: string | null
      locationId?: string | null
      lineLocationIds?: Record<string, string>
      organizationId: string
      purchaseOrderId: string
      purchaseOrderLineIds: string[]
      receivedBy?: string | null
      warrantyPeriod?: string | null
      warrantyUntil?: string | null
    }) {
      const purchaseOrderLineIds = [
        ...new Set(
          input.purchaseOrderLineIds
            .map((purchaseOrderLineId) => purchaseOrderLineId.trim())
            .filter(Boolean)
        ),
      ].sort()
      if (!purchaseOrderLineIds.length) {
        throw new Error("Select at least one Purchase Order line to receive.")
      }
      if (purchaseOrderLineIds.length > 500) {
        throw new Error("Bulk receipt is limited to 500 Purchase Order lines.")
      }
      return withTransaction(pool, async (client) => {
        const receipt = await receiveStockWithClient(client, {
          actorUserId: input.actorUserId,
          billDate: input.billDate,
          billNumber: input.billNumber,
          expectedPurchaseOrderId: input.purchaseOrderId,
          lines: purchaseOrderLineIds.map((purchaseOrderLineId) => ({
            locationId: input.lineLocationIds?.[purchaseOrderLineId],
            purchaseOrderLineId,
            quantity: "remaining",
          })),
          locationId: input.locationId,
          organizationId: input.organizationId,
          receivedBy: input.receivedBy,
          warrantyPeriod: input.warrantyPeriod,
          warrantyUntil: input.warrantyUntil,
        })
        await queueDashboardRefresh(client, input.organizationId)
        return receipt
      })
    },

    createRequisitionBatch,

    async createRequisition(input: {
      actorUserId?: string | null
      department: string
      itemTypeId: string
      locationId: string
      organizationId: string
      purpose?: string | null
      quantity: number
      requestedBy: string
      requiredOn?: string | null
    }) {
      const result = await createRequisitionBatch({
        ...input,
        items: [{ itemTypeId: input.itemTypeId, quantity: input.quantity }],
      })
      return { id: result.lineIds[0]!, requestNumber: result.requestNumber }
    },

    async listRequisitions(input: {
      locationId?: string
      organizationId: string
      requesterUserId?: string
    }) {
      const result = await pool.query<{
        assetCategory: string
        assetName: string
        assetSubcategory: string
        assetCodeRequired: boolean
        availableStock: string
        availableUnitIds: string[]
        department: string
        fulfillmentKind: "DEPARTMENT_USE" | "PERSON_USE" | "STORE_TRANSFER"
        id: string
        identificationName: string
        issuedQuantity: string
        itemTypeId: string
        locationName: string
        onOrderQuantity: string
        openOrderNumbers: string[]
        remainingQuantity: string
        receivingStoreCode: string | null
        receivingStoreName: string | null
        recipientName: string | null
        requestNumber: string
        requestedUnitCode: string | null
        requestedUnitId: string | null
        requestedAt: Date
        requestedBy: string
        requestedQuantity: string
        status: string
        trackingMode: StoreTrackingMode
        typeCode: string
        unit: string
      }>(
        `
          SELECT request.id, request.item_type_id AS "itemTypeId",
            request.requested_asset_id AS "requestedUnitId",
            requested_asset.asset_code AS "requestedUnitCode",
            header.request_number AS "requestNumber",
            header.department, header.requested_by AS "requestedBy",
            header.fulfillment_kind AS "fulfillmentKind",
            receiving_store.code AS "receivingStoreCode",
            receiving_store.name AS "receivingStoreName",
            header.recipient_name AS "recipientName",
            trim_scale(request.requested_quantity)::text AS "requestedQuantity",
            trim_scale(request.issued_quantity)::text AS "issuedQuantity",
            trim_scale(request.requested_quantity - request.issued_quantity)::text AS "remainingQuantity",
            request.status, header.created_at AS "requestedAt",
            item.type_code AS "typeCode",
            item.asset_category AS "assetCategory",
            item.asset_subcategory AS "assetSubcategory",
            item.asset_name AS "assetName",
            item.identification_name AS "identificationName",
            item.tracking_mode AS "trackingMode", item.unit,
            (item.tracking_mode = 'SERIALIZED') AS "assetCodeRequired",
            location.name AS "locationName",
            trim_scale((CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN (SELECT count(*)::numeric FROM store.assets asset
                WHERE asset.organization_id = request.organization_id
                  AND asset.item_type_id = request.item_type_id
                  AND asset.accountable_store_id = location.accountable_store_id
                  AND (header.fulfillment_kind = 'STORE_TRANSFER'
                    AND asset.status NOT IN ('SCRAPPED', 'LOST')
                    OR header.fulfillment_kind <> 'STORE_TRANSFER'
                    AND asset.current_location_id = request.location_id
                    AND asset.current_holder_type = 'STORE'
                    AND asset.status = 'AVAILABLE')
                  AND (request.requested_asset_id IS NULL
                    OR asset.id = request.requested_asset_id)
                  AND NOT EXISTS (
                    SELECT 1 FROM store.repair_purchase_order_items repair_item
                    JOIN store.purchase_orders repair_order
                      ON repair_order.id = repair_item.purchase_order_id
                    WHERE repair_item.asset_id = asset.id
                      AND repair_item.organization_id = request.organization_id
                      AND repair_item.status = 'Open'
                      AND repair_order.issuance_state IN ('pending', 'issued')
                      AND repair_order.status = 'Open'
                  ))
              ELSE (SELECT COALESCE(sum(movement.quantity), 0)
                FROM store.stock_movements movement
                JOIN store.locations balance_location
                  ON balance_location.id = movement.location_id
                WHERE movement.item_type_id = request.item_type_id
                  AND movement.organization_id = request.organization_id
                  AND movement.asset_id IS NULL
                  AND balance_location.accountable_store_id = location.accountable_store_id
                  AND balance_location.location_type = 'STORE' AND balance_location.active)
            END)::numeric)::text AS "availableStock",
            CASE WHEN item.tracking_mode = 'SERIALIZED' THEN ARRAY(
              SELECT asset.asset_code
              FROM store.assets asset
              WHERE asset.organization_id = request.organization_id
                AND asset.item_type_id = request.item_type_id
                AND asset.accountable_store_id = location.accountable_store_id
                AND (header.fulfillment_kind = 'STORE_TRANSFER'
                  AND asset.status NOT IN ('SCRAPPED', 'LOST')
                  OR header.fulfillment_kind <> 'STORE_TRANSFER'
                  AND asset.current_location_id = request.location_id
                  AND asset.current_holder_type = 'STORE'
                  AND asset.status = 'AVAILABLE')
                AND (request.requested_asset_id IS NULL
                  OR asset.id = request.requested_asset_id)
                AND NOT EXISTS (
                  SELECT 1 FROM store.repair_purchase_order_items repair_item
                  JOIN store.purchase_orders repair_order
                    ON repair_order.id = repair_item.purchase_order_id
                  WHERE repair_item.asset_id = asset.id
                    AND repair_item.organization_id = request.organization_id
                    AND repair_item.status = 'Open'
                    AND repair_order.issuance_state IN ('pending', 'issued')
                    AND repair_order.status = 'Open'
                )
              ORDER BY asset.asset_code
            ) ELSE ARRAY[]::text[] END AS "availableUnitIds",
            trim_scale(COALESCE(open_order.quantity, 0))::text AS "onOrderQuantity",
            COALESCE(open_order.order_numbers, ARRAY[]::text[]) AS "openOrderNumbers"
          FROM store.requisitions request
          JOIN store.requisition_headers header
            ON header.id = request.request_header_id
          -- Goods still to arrive on issued Purchase Orders for this Asset Code.
          LEFT JOIN LATERAL (
            SELECT sum(line.ordered_quantity - line.received_quantity
                - line.cancelled_quantity) AS quantity,
              array_agg(DISTINCT purchase_order.order_number) AS order_numbers
            FROM store.purchase_order_lines line
            JOIN store.purchase_orders purchase_order
              ON purchase_order.id = line.purchase_order_id
            WHERE request.status IN ('Pending', 'Partially Issued')
              AND line.organization_id = request.organization_id
              AND line.item_type_id = request.item_type_id
              AND purchase_order.order_type = 'GOODS'
              AND purchase_order.status IN ('Open', 'Partially Received')
              AND purchase_order.issuance_state = 'issued'
              AND line.ordered_quantity >
                line.received_quantity + line.cancelled_quantity
          ) open_order ON true
          LEFT JOIN store.accountable_stores receiving_store
            ON receiving_store.id = header.receiving_store_id
          JOIN store.item_types item ON item.id = request.item_type_id
          LEFT JOIN store.assets requested_asset
            ON requested_asset.id = request.requested_asset_id
          JOIN store.locations location ON location.id = request.location_id
          JOIN store.accountable_stores accountable
            ON accountable.id = location.accountable_store_id
            AND accountable.organization_id = request.organization_id
            AND accountable.kind = 'MAIN'
          WHERE request.organization_id = $1
            AND ($2::uuid IS NULL OR request.location_id = $2)
            AND ($3::uuid IS NULL OR header.created_by_user_id = $3)
          ORDER BY
            CASE request.status WHEN 'Pending' THEN 0 WHEN 'Partially Issued' THEN 1 ELSE 2 END,
            header.created_at DESC, request.created_at
        `,
        [input.organizationId, input.locationId ?? null,
          input.requesterUserId ?? null]
      )
      return { rows: result.rows }
    },

    async cancelRequisition(input: {
      actorUserId?: string | null
      organizationId: string
      requisitionId: string
    }) {
      const result = await pool.query<{ id: string }>(
        `
          UPDATE store.requisitions
          SET status = 'Cancelled', updated_at = now(),
            updated_by_user_id = $3
          WHERE id = $1 AND organization_id = $2
            AND status IN ('Pending', 'Partially Issued')
          RETURNING id
        `,
        [
          requiredText(input.requisitionId, "Store request line"),
          input.organizationId,
          input.actorUserId ?? null,
        ]
      )
      if (!result.rows[0]) {
        throw new Error("Only an open Store request line can be cancelled.")
      }
      return result.rows[0]
    },

    async issueRequisition(input: {
      actorUserId?: string | null
      assetCode?: string | null
      holderName?: string | null
      holderReference?: string | null
      holderType?: StoreHolderType
      issuedBy?: string | null
      organizationId: string
      quantity: number
      remark?: string | null
      requisitionId: string
    }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const allocation = await issueRequisitionWithClient(client, input)
        await queueDashboardRefresh(client, input.organizationId)
        return allocation
      })
    },

    async issueRemainingRequisitionBatch(input: {
      actorUserId?: string | null
      issuedBy?: string | null
      lines: Array<{
        assetCodes?: string[]
        requisitionId: string
      }>
      organizationId: string
    }) {
      const linesById = new Map(
        input.lines
          .map((line) => ({
            assetCodes: line.assetCodes,
            requisitionId: line.requisitionId.trim(),
          }))
          .filter((line) => line.requisitionId)
          .map((line) => [line.requisitionId, line] as const)
      )
      if (!linesById.size) {
        throw new Error("Select at least one Store request line to allocate.")
      }
      if (linesById.size !== input.lines.length) {
        throw new Error(
          "A Store request line can be selected only once per allocation."
        )
      }
      if (linesById.size > 500) {
        throw new Error(
          "Bulk allocation is limited to 500 Store request lines."
        )
      }
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const selectedRequests = await client.query<{
          department: string
          fulfillment_kind: string
          id: string
        }>(
          `
            SELECT request.id, header.department, header.fulfillment_kind
            FROM store.requisitions request
            JOIN store.requisition_headers header
              ON header.id = request.request_header_id
            WHERE request.organization_id = $1
              AND request.id = ANY($2::uuid[])
            ORDER BY request.id
            FOR UPDATE OF request
          `,
          [input.organizationId, [...linesById.keys()].sort()]
        )
        if (selectedRequests.rows.length !== linesById.size) {
          throw new Error("A selected Store request line was not found.")
        }
        if (selectedRequests.rows.some((request) =>
          request.fulfillment_kind !== "DEPARTMENT_USE")) {
          throw new Error("Only Department use requests can be allocated together.")
        }
        const departments = new Set(
          selectedRequests.rows.map((request) => request.department)
        )
        if (departments.size !== 1) {
          throw new Error(
            "Bulk allocation can contain request lines for only one Department."
          )
        }
        const allocations = []
        for (const requisitionId of [...linesById.keys()].sort()) {
          const line = linesById.get(requisitionId)!
          allocations.push(
            await issueRequisitionWithClient(client, {
              actorUserId: input.actorUserId,
              assetCodes: line.assetCodes,
              holderType: "DEPARTMENT",
              issuedBy: input.issuedBy,
              organizationId: input.organizationId,
              quantity: "remaining",
              requisitionId,
            })
          )
        }
        await queueDashboardRefresh(client, input.organizationId)
        return {
          allocations,
          department: selectedRequests.rows[0]!.department,
        }
      })
    },

    async listAssets(input: { organizationId: string; query?: string }) {
      const result = await pool.query<{
        assetCode: string
        assetName: string
        holderName: string | null
        holderReference: string | null
        holderType: StoreHolderType
        id: string
        identificationName: string
        itemTypeId: string
        locationName: string | null
        nextDueOn: string | null
        status: string
        typeCode: string
      }>(
        `
          SELECT asset.id, asset.item_type_id AS "itemTypeId",
            asset.asset_code AS "assetCode",
            item.type_code AS "typeCode", item.asset_name AS "assetName",
            COALESCE(NULLIF(asset.identification_name, ''), item.identification_name) AS "identificationName",
            asset.status, asset.current_holder_type AS "holderType",
            asset.current_holder_name AS "holderName",
            asset.current_holder_reference AS "holderReference",
            location.name AS "locationName",
            (SELECT min(schedule.next_due_on)::text
              FROM store.asset_maintenance_schedules schedule
              WHERE schedule.asset_id = asset.id AND schedule.active) AS "nextDueOn"
          FROM store.assets asset
          JOIN store.item_types item ON item.id = asset.item_type_id
          LEFT JOIN store.locations location ON location.id = asset.current_location_id
          WHERE asset.organization_id = $1
            AND ($2 = '' OR concat_ws(' ', asset.asset_code, item.type_code,
              item.asset_name, item.identification_name, asset.identification_name,
              asset.manufacturer_make,
              asset.current_holder_name) ILIKE '%' || $2 || '%')
          ORDER BY asset.asset_code
        `,
        [input.organizationId, input.query?.trim() ?? ""]
      )
      return result.rows
    },

    async getItemTypeWorkspace(input: {
      organizationId: string
      typeCode: string
    }) {
      const item = await pool.query<{
        assetCategory: string
        assetName: string
        assetSubcategory: string
        assetType: StoreAssetType
        availableStock: string
        id: string
        identificationName: string
        makeModel: string
        minimumStock: string
        modelNumber: string | null
        ratedLoad: string | null
        storageLocations: string
        typeCode: string
        unit: string
      }>(
        `
          SELECT item.id, item.type_code AS "typeCode",
            CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN 'NON_CONSUMABLE' ELSE 'CONSUMABLE' END AS "assetType",
            item.asset_category AS "assetCategory",
            item.asset_subcategory AS "assetSubcategory",
            item.asset_name AS "assetName",
            item.identification_name AS "identificationName", item.unit,
            make_model.name AS "makeModel",
            item.model_number AS "modelNumber",
            item.rated_load AS "ratedLoad",
            trim_scale(item.minimum_stock)::text AS "minimumStock",
            trim_scale((CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN (SELECT count(*)::numeric FROM store.assets asset
                JOIN store.accountable_stores accountable
                  ON accountable.id = asset.accountable_store_id
                JOIN store.locations location
                  ON location.id = asset.current_location_id
                  AND location.accountable_store_id = accountable.id
                  AND location.location_type = 'STORE' AND location.active
                WHERE asset.item_type_id = item.id AND asset.status = 'AVAILABLE'
                  AND asset.current_holder_type = 'STORE'
                  AND accountable.kind = 'MAIN')
              ELSE (SELECT COALESCE(sum(movement.quantity), 0)
                FROM store.stock_movements movement
                JOIN store.locations location ON location.id = movement.location_id
                JOIN store.accountable_stores accountable
                  ON accountable.id = location.accountable_store_id
                WHERE movement.organization_id = item.organization_id
                  AND movement.item_type_id = item.id
                  AND accountable.kind = 'MAIN')
            END)::numeric)::text AS "availableStock",
            COALESCE((
              SELECT string_agg(location.name, ', ' ORDER BY location.name)
              FROM store.locations location
              WHERE location.organization_id = item.organization_id
                AND location.location_type = 'STORE' AND location.active
                AND EXISTS (
                  SELECT 1 FROM store.accountable_stores accountable
                  WHERE accountable.id = location.accountable_store_id
                    AND accountable.kind = 'MAIN'
                )
                AND CASE WHEN item.tracking_mode = 'SERIALIZED'
                  THEN EXISTS (
                    SELECT 1 FROM store.assets asset
                    WHERE asset.item_type_id = item.id
                      AND asset.accountable_store_id = location.accountable_store_id
                      AND asset.current_location_id = location.id
                      AND asset.current_holder_type = 'STORE'
                      AND asset.status = 'AVAILABLE'
                  )
                  ELSE EXISTS (
                    SELECT 1 FROM store.consumable_storage_locations storage
                    WHERE storage.organization_id = item.organization_id
                      AND storage.item_type_id = item.id
                      AND storage.accountable_store_id = location.accountable_store_id
                      AND storage.location_id = location.id
                  )
                END
            ), CASE WHEN item.tracking_mode = 'CONSUMABLE' THEN 'Not assigned'
              ELSE 'Not in stock' END) AS "storageLocations"
          FROM store.item_types item
          JOIN store.make_models make_model ON make_model.id = item.make_model_id
          WHERE item.organization_id = $1 AND item.active
            AND lower(item.type_code) = lower($2)
        `,
        [input.organizationId, requiredText(input.typeCode, "Asset Code")]
      )
      if (!item.rows[0]) return null
      const [
        assets,
        drawing,
        supplierPrices,
        schedules,
        maintenance,
        maintenanceMasters,
        maintenancePlans,
      ] = await Promise.all([
        pool.query<{
          acquiredOn: string | null
          assetCode: string
          holderName: string | null
          holderType: StoreHolderType
          id: string
          locationName: string | null
          manufacturerMake: string | null
          nextDueOn: string | null
          status: string
        }>(
          `
            SELECT asset.id, asset.asset_code AS "assetCode", asset.status,
              asset.current_holder_type AS "holderType",
              asset.current_holder_name AS "holderName",
              location.name AS "locationName",
              asset.acquired_on::text AS "acquiredOn",
              asset.manufacturer_make AS "manufacturerMake",
              (SELECT min(schedule.next_due_on)::text
                FROM store.asset_maintenance_schedules schedule
                WHERE schedule.asset_id = asset.id AND schedule.active
              ) AS "nextDueOn"
            FROM store.assets asset
            LEFT JOIN store.locations location
              ON location.id = asset.current_location_id
            WHERE asset.organization_id = $1 AND asset.item_type_id = $2
            ORDER BY asset.asset_code
          `,
          [input.organizationId, item.rows[0].id]
        ),
        pool.query<{
          fileName: string
          id: string
        }>(
          `
            SELECT drawing.id, drawing."fileName"
            FROM (
              SELECT file.id, file.file_name AS "fileName",
                file.created_at
              FROM core.file_links link
              JOIN core.files file ON file.id = link.file_id
              JOIN core.file_objects object ON object.id = file.physical_object_id
              WHERE link.organization_id = $1
                AND link.target_schema = 'store'
                AND link.target_table = 'item_types' AND link.target_id = $2
                AND link.purpose = 'asset_drawing' AND link.is_current
                AND file.lifecycle_state = 'current'
                AND object.lifecycle_state <> 'deleted'
              UNION ALL
              SELECT document.id, document.file_name AS "fileName",
                document.created_at
              FROM store.documents document
              WHERE document.organization_id = $1 AND document.item_type_id = $2
                AND document.document_type = 'ASSET_DRAWING'
                AND document.file_name IS NOT NULL
                AND document.storage_key IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM core.file_links link
                  WHERE link.organization_id = document.organization_id
                    AND link.target_schema = 'store'
                    AND link.target_table = 'item_types'
                    AND link.target_id = document.item_type_id
                    AND link.purpose = 'asset_drawing' AND link.is_current
                )
            ) drawing
            ORDER BY drawing.created_at DESC
            LIMIT 1
          `,
          [input.organizationId, item.rows[0].id]
        ),
        pool.query<{
          active: boolean
          priceType: StorePriceType
          contactDetails: string | null
          email: string | null
          id: string
          quoteDocumentId: string | null
          quoteFileName: string | null
          quoteReference: string | null
          supplierCode: string
          supplierName: string
          unitPrice: string
          validFrom: string
        }>(
          `
            SELECT price.id, price.active, price.price_type AS "priceType",
              supplier.code AS "supplierCode",
              supplier.name AS "supplierName", supplier.email,
              supplier.contact_details AS "contactDetails",
              price.unit_price::text AS "unitPrice",
              price.valid_from::text AS "validFrom",
              price.quote_reference AS "quoteReference",
              quote.id AS "quoteDocumentId", quote.file_name AS "quoteFileName"
            FROM store.supplier_prices price
            JOIN store.suppliers supplier ON supplier.id = price.supplier_id
            LEFT JOIN LATERAL (
              SELECT file.id, file.file_name
              FROM core.file_links link
              JOIN core.files file ON file.id = link.file_id
                AND file.lifecycle_state = 'current'
              JOIN core.file_objects object ON object.id = file.physical_object_id
                AND object.lifecycle_state <> 'deleted'
              WHERE link.organization_id = price.organization_id
                AND link.target_schema = 'store'
                AND link.target_table = 'supplier_prices'
                AND link.target_id = price.id
                AND link.purpose = 'supplier_quote' AND link.is_current
              ORDER BY file.created_at DESC
              LIMIT 1
            ) quote ON true
            WHERE price.organization_id = $1 AND price.item_type_id = $2
            ORDER BY price.active DESC, price.valid_from DESC,
              price.created_at DESC
          `,
          [input.organizationId, item.rows[0].id]
        ),
        pool.query<{
          assetCode: string
          code: string
          frequencyDays: number
          id: string
          lastCompletedOn: string | null
          name: string
          nextDueOn: string
          scheduleType: "MAINTENANCE" | "CALIBRATION"
        }>(
          `SELECT schedule.id, asset.asset_code AS "assetCode",
              COALESCE(definition.code, schedule.schedule_type) AS code,
              COALESCE(definition.name, schedule.name) AS name,
              COALESCE(definition.frequency_value, schedule.frequency_days) AS "frequencyDays",
              schedule.schedule_type AS "scheduleType",
              schedule.last_completed_on::text AS "lastCompletedOn",
              schedule.next_due_on::text AS "nextDueOn"
            FROM store.asset_maintenance_schedules schedule
            JOIN store.assets asset ON asset.id = schedule.asset_id
            LEFT JOIN maintenance.definitions definition ON definition.id = schedule.definition_id
            WHERE schedule.organization_id = $1 AND asset.item_type_id = $2
              AND schedule.active
            ORDER BY schedule.next_due_on, asset.asset_code`,
          [input.organizationId, item.rows[0].id]
        ),
        pool.query<{
          assetCode: string
          certificateNumber: string | null
          completedBy: string
          completedOn: string
          id: string
          maintenanceType: string
          result: string | null
          workDone: string | null
        }>(
          `SELECT record.id, asset.asset_code AS "assetCode",
              record.maintenance_type AS "maintenanceType",
              record.completed_on::text AS "completedOn",
              record.completed_by AS "completedBy",
              record.certificate_number AS "certificateNumber",
              record.work_done AS "workDone", record.result
            FROM store.asset_maintenance_records record
            JOIN store.assets asset ON asset.id = record.asset_id
            WHERE record.organization_id = $1 AND asset.item_type_id = $2
            ORDER BY record.completed_on DESC, record.created_at DESC`,
          [input.organizationId, item.rows[0].id]
        ),
        pool.query<{
          checklistCode: string | null
          code: string
          frequencyDays: number
          id: string
          name: string
        }>(
          `SELECT definition.id, definition.code, definition.name,
              definition.frequency_value AS "frequencyDays",
              definition.checklist_code AS "checklistCode"
            FROM maintenance.definitions definition
            WHERE definition.organization_id = $1 AND definition.active
              AND definition.source_table IN ('dataEntries', 'maintenance_master')
              AND definition.code <> 'BREAKDOWN'
              AND definition.frequency_unit = 'day'
              AND lower(btrim(COALESCE(definition.frequency_basis, 'Calendar days')))
                = 'calendar days'
            ORDER BY definition.code`,
          [input.organizationId]
        ),
        pool.query<{
          code: string
          definitionId: string
          firstDueOn: string
          frequencyDays: number
          id: string
          name: string
        }>(
          `SELECT plan.id, plan.definition_id AS "definitionId",
              definition.code, definition.name,
              definition.frequency_value AS "frequencyDays",
              plan.first_due_on::text AS "firstDueOn"
            FROM store.item_type_maintenance_plans plan
            JOIN maintenance.definitions definition ON definition.id = plan.definition_id
            WHERE plan.organization_id = $1 AND plan.item_type_id = $2
              AND plan.active
            ORDER BY definition.code`,
          [input.organizationId, item.rows[0].id]
        ),
      ])
      return {
        assets: assets.rows,
        drawing: drawing.rows[0] ?? null,
        item: item.rows[0],
        maintenance: maintenance.rows,
        maintenanceMasters: maintenanceMasters.rows,
        maintenancePlans: maintenancePlans.rows,
        schedules: schedules.rows,
        supplierPrices: supplierPrices.rows,
      }
    },

    async updateAssetIdentifications(input: {
      actorUserId?: string | null
      organizationId: string
      units: { identification: string; unitId: string }[]
    }) {
      const result = await pool.query<{ unitId: string }>(
        `WITH input AS (
           SELECT * FROM jsonb_to_recordset($2::jsonb) AS unit("unitId" text, identification text)
         ), updated AS (
           UPDATE store.assets asset
           SET identification_name = input.identification,
             updated_by_user_id = $3, updated_at = now()
           FROM input
           WHERE asset.organization_id = $1
             AND lower(asset.asset_code) = lower(input."unitId")
           RETURNING lower(asset.asset_code) AS code
         )
         SELECT "unitId" FROM input
         WHERE lower("unitId") NOT IN (SELECT code FROM updated)`,
        [input.organizationId, JSON.stringify(input.units), input.actorUserId ?? null]
      )
      return { missingUnitIds: result.rows.map((row) => row.unitId) }
    },

    async updateAssetEquipmentDetails(input: {
      actorUserId?: string | null
      assetCode: string
      installedOn?: string | null
      manufacturerMake?: string | null
      manufacturerSerialNumber?: string | null
      mcbNumber?: string | null
      organizationId: string
      stabilizerUnitId?: string | null
      warrantyPeriod?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        const warrantyDays = warrantyPeriodDays(input.warrantyPeriod)
        const calculatedWarrantyEnd = warrantyEndDate(input.installedOn, warrantyDays)
        const asset = await client.query<{
          id: string
          installedOn: string | null
          mcbNumber: string | null
          warrantyPeriod: string | null
          warrantyUntil: string | null
        }>(
          `SELECT id, installed_on::text AS "installedOn",
              mcb_number AS "mcbNumber", warranty_period AS "warrantyPeriod",
              warranty_until::text AS "warrantyUntil"
           FROM store.assets
           WHERE organization_id = $1 AND lower(asset_code) = lower($2)
           FOR UPDATE`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Unit ID was not found.")
        const connectedStabilizerId = await stabilizerAssetId(
          client,
          input.organizationId,
          input.stabilizerUnitId
        )
        if (connectedStabilizerId === asset.rows[0].id) {
          throw new Error("A Unit ID cannot be its own stabiliser.")
        }
        const connectedMcbUnitId = input.mcbNumber?.trim() === asset.rows[0].mcbNumber
          ? asset.rows[0].mcbNumber
          : await mcbUnitCode(client, input.organizationId, input.mcbNumber)
        if (connectedMcbUnitId?.toLowerCase() === input.assetCode.toLowerCase()) {
          throw new Error("A Unit ID cannot be its own MCB.")
        }
        const previous = asset.rows[0]
        const legacyPeriod = previous.warrantyPeriod &&
          !isWarrantyDayCount(previous.warrantyPeriod)
          ? previous.warrantyPeriod
          : null
        const historicalEnd = previous.warrantyUntil &&
          (!previous.installedOn || !isWarrantyDayCount(previous.warrantyPeriod))
          ? previous.warrantyUntil
          : null
        await client.query(
          `UPDATE store.assets
           SET manufacturer_make = $1, manufacturer_serial_number = $2,
             warranty_period = $3, warranty_until = $4::date,
             installed_on = NULLIF($5, '')::date,
             stabilizer_asset_id = $6, mcb_number = $7,
             updated_by_user_id = $8,
             updated_at = now()
           WHERE id = $9`,
          [
            input.manufacturerMake?.trim() || null,
            input.manufacturerSerialNumber?.trim() || null,
            warrantyDays?.toString() ?? legacyPeriod,
            calculatedWarrantyEnd ?? historicalEnd,
            input.installedOn ?? null,
            connectedStabilizerId,
            connectedMcbUnitId,
            input.actorUserId ?? null,
            asset.rows[0].id,
          ]
        )
      })
    },

    async getAssetWorkspace(input: {
      assetCode: string
      organizationId: string
    }) {
      const asset = await pool.query<{
        acquiredOn: string | null
        accountableStoreCode: string
        accountableStoreName: string
        assetCode: string
        assetName: string
        assetType: string
        category: string
        holderName: string | null
        holderReference: string | null
        holderType: StoreHolderType
        id: string
        identificationName: string
        installedOn: string | null
        itemTypeId: string
        locationName: string | null
        manufacturerSerialNumber: string | null
        makeModel: string
        manufacturerMake: string | null
        mcbNumber: string | null
        modelNumber: string | null
        orderNumber: string | null
        ratedLoad: string | null
        receiptLineId: string | null
        runningIssue: string | null
        stabilizerUnitId: string | null
        status: string
        subcategory: string
        supplierName: string | null
        typeCode: string
        unitPrice: string | null
        warrantyUntil: string | null
        warrantyPeriod: string | null
      }>(
        `
          SELECT asset.id, asset.item_type_id AS "itemTypeId",
            asset.asset_code AS "assetCode",
            accountable.code AS "accountableStoreCode",
            accountable.name AS "accountableStoreName",
            item.type_code AS "typeCode",
            CASE WHEN item.tracking_mode = 'SERIALIZED'
              THEN 'NON_CONSUMABLE' ELSE 'CONSUMABLE' END AS "assetType",
            item.asset_category AS category,
            item.asset_subcategory AS subcategory,
            item.asset_name AS "assetName",
            make_model.name AS "makeModel",
            COALESCE(NULLIF(asset.identification_name, ''), item.identification_name) AS "identificationName",
            asset.manufacturer_serial_number AS "manufacturerSerialNumber",
            asset.manufacturer_make AS "manufacturerMake",
            item.model_number AS "modelNumber",
            item.rated_load AS "ratedLoad",
            asset.warranty_period AS "warrantyPeriod",
            asset.installed_on::text AS "installedOn",
            stabilizer.asset_code AS "stabilizerUnitId",
            asset.mcb_number AS "mcbNumber",
            asset.status, asset.current_holder_type AS "holderType",
            asset.current_holder_reference AS "holderReference",
            asset.current_holder_name AS "holderName",
            location.name AS "locationName",
            asset.warranty_until::text AS "warrantyUntil",
            asset.acquired_on::text AS "acquiredOn",
            purchase_order.order_number AS "orderNumber",
            asset.receipt_line_id AS "receiptLineId",
            COALESCE(supplier.name, legacy_supplier.name) AS "supplierName",
            COALESCE(receipt_line.unit_price,
              asset.acquisition_unit_price)::text AS "unitPrice",
            (SELECT issue.issue_description FROM store.asset_breakdowns issue
              WHERE issue.asset_id = asset.id AND issue.status = 'Running Issue'
              ORDER BY issue.issue_reported_at DESC LIMIT 1) AS "runningIssue"
          FROM store.assets asset
          JOIN store.item_types item ON item.id = asset.item_type_id
          JOIN store.make_models make_model ON make_model.id = item.make_model_id
          LEFT JOIN store.assets stabilizer ON stabilizer.id = asset.stabilizer_asset_id
          JOIN store.accountable_stores accountable
            ON accountable.id = asset.accountable_store_id
          LEFT JOIN store.locations location ON location.id = asset.current_location_id
          LEFT JOIN store.receipt_lines receipt_line
            ON receipt_line.id = asset.receipt_line_id
          LEFT JOIN store.receipts receipt ON receipt.id = receipt_line.receipt_id
          LEFT JOIN store.purchase_order_lines purchase_order_line
            ON purchase_order_line.id = COALESCE(
              receipt_line.purchase_order_line_id,
              receipt.purchase_order_line_id
            )
          LEFT JOIN store.purchase_orders purchase_order
            ON purchase_order.id = purchase_order_line.purchase_order_id
          LEFT JOIN store.suppliers supplier ON supplier.id = receipt.supplier_id
          LEFT JOIN store.suppliers legacy_supplier
            ON legacy_supplier.id = asset.acquisition_supplier_id
          WHERE asset.organization_id = $1 AND lower(asset.asset_code) = lower($2)
        `,
        [input.organizationId, requiredText(input.assetCode, "Unit ID")]
      )
      if (!asset.rows[0]) return null
      const accountabilityTransfers = await pool.query<{
        fromStore: string
        remark: string | null
        toStore: string
        transferredAt: Date
        transferredBy: string | null
      }>(
        `SELECT source.name AS "fromStore", destination.name AS "toStore",
           transfer.transferred_at AS "transferredAt",
           transfer.transferred_by AS "transferredBy", transfer.remark
         FROM store.asset_accountability_transfers transfer
         JOIN store.accountable_stores source
           ON source.id = transfer.source_store_id
         JOIN store.accountable_stores destination
           ON destination.id = transfer.destination_store_id
         WHERE transfer.organization_id = $1 AND transfer.asset_id = $2
         ORDER BY transfer.transferred_at DESC, transfer.id DESC`,
        [input.organizationId, asset.rows[0].id]
      )
      const movements = await pool.query<{
        fromHolder: string | null
        movedAt: Date
        movedBy: string | null
        movementType: string
        quantity: string
        remark: string | null
        toHolder: string | null
      }>(
        `
          SELECT movement.movement_type AS "movementType",
            movement.quantity::text,
            ${movementHolderSql("from")} AS "fromHolder",
            ${movementHolderSql("to")} AS "toHolder",
            movement.moved_at AS "movedAt",
            movement.moved_by AS "movedBy", movement.remark
          FROM store.stock_movements movement
          WHERE movement.organization_id = $1 AND movement.asset_id = $2
          ORDER BY movement.moved_at DESC
        `,
        [input.organizationId, asset.rows[0].id]
      )
      const schedules = await pool.query<{
        active: boolean
        code: string
        frequencyDays: number
        id: string
        lastCompletedOn: string | null
        name: string
        nextDueOn: string
        scheduleType: "MAINTENANCE" | "CALIBRATION"
      }>(
        `
          SELECT schedule.id,
            COALESCE(definition.code, schedule.schedule_type) AS code,
            COALESCE(definition.name, schedule.name) AS name,
            COALESCE(definition.frequency_value, schedule.frequency_days) AS "frequencyDays",
            schedule.schedule_type AS "scheduleType",
            schedule.last_completed_on::text AS "lastCompletedOn",
            schedule.next_due_on::text AS "nextDueOn", schedule.active
          FROM store.asset_maintenance_schedules schedule
          LEFT JOIN maintenance.definitions definition ON definition.id = schedule.definition_id
          WHERE schedule.organization_id = $1 AND schedule.asset_id = $2
          ORDER BY schedule.next_due_on
        `,
        [input.organizationId, asset.rows[0].id]
      )
      const [calibrationVisits, calibrationSuppliers] = await Promise.all([
        calibration.listCalibrationVisits({
          assetId: asset.rows[0].id,
          organizationId: input.organizationId,
        }),
        this.listSuppliers(input.organizationId),
      ])
      const maintenanceMasters = await pool.query<{
        checklistCode: string | null
        code: string
        frequencyDays: number
        id: string
        name: string
      }>(
        `SELECT definition.id, definition.code, definition.name,
            definition.frequency_value AS "frequencyDays",
            definition.checklist_code AS "checklistCode"
          FROM maintenance.definitions definition
          WHERE definition.organization_id = $1 AND definition.active
            AND definition.source_table IN ('dataEntries', 'maintenance_master')
            AND definition.code <> 'BREAKDOWN'
            AND definition.frequency_unit = 'day'
            AND lower(btrim(COALESCE(definition.frequency_basis, 'Calendar days')))
              = 'calendar days'
            AND NOT EXISTS (
              SELECT 1 FROM store.asset_maintenance_schedules schedule
              WHERE schedule.asset_id = $2 AND schedule.definition_id = definition.id
            )
          ORDER BY definition.code`,
        [input.organizationId, asset.rows[0].id]
      )
      const maintenance = await pool.query<{
        certificateNumber: string | null
        completedBy: string
        completedOn: string
        cost: string | null
        id: string
        maintenanceType: string
        nextDueOn: string | null
        result: string | null
        supplierName: string | null
        billNumber: string | null
        workDone: string | null
      }>(
        `
          SELECT id, maintenance_type AS "maintenanceType",
            completed_on::text AS "completedOn", completed_by AS "completedBy",
            certificate_number AS "certificateNumber", work_done AS "workDone",
            result, cost::text, next_due_on::text AS "nextDueOn",
            supplier_name AS "supplierName", bill_number AS "billNumber"
          FROM store.asset_maintenance_records
          WHERE organization_id = $1 AND asset_id = $2
          ORDER BY completed_on DESC, created_at DESC
        `,
        [input.organizationId, asset.rows[0].id]
      )
      const repairOrders = await pool.query<{
        id: string
        orderDate: string
        orderNumber: string
        serviceDescription: string
        servicePrice: string
        status: string
        supplierName: string
      }>(
        `
          SELECT purchase_order.id,
            purchase_order.order_number AS "orderNumber",
            purchase_order.order_date::text AS "orderDate",
            repair_item.service_description AS "serviceDescription",
            repair_item.service_price::text AS "servicePrice",
            repair_item.status, supplier.name AS "supplierName"
          FROM store.purchase_orders purchase_order
          JOIN store.repair_purchase_order_items repair_item
            ON repair_item.purchase_order_id = purchase_order.id
          JOIN store.suppliers supplier ON supplier.id = purchase_order.supplier_id
          WHERE purchase_order.organization_id = $1
            AND repair_item.asset_id = $2
            AND purchase_order.order_type = 'REPAIR'
            AND purchase_order.issuance_state = 'issued'
            AND NOT EXISTS (
              SELECT 1 FROM store.calibration_visits visit
              WHERE visit.purchase_order_id = purchase_order.id
            )
            AND NOT EXISTS (
              SELECT 1 FROM store.renewal_requests renewal
              WHERE renewal.purchase_order_id = purchase_order.id
            )
          ORDER BY purchase_order.order_date DESC, purchase_order.created_at DESC
        `,
        [input.organizationId, asset.rows[0].id]
      )
      const documents = await pool.query<{
        available: boolean
        billNumber: string | null
        documentType: string
        fileName: string | null
        id: string
      }>(
        `
          SELECT document.id, document."documentType", document."billNumber",
            document."fileName", document.available
          FROM (
            SELECT file.id,
              CASE link.purpose
                WHEN 'asset_drawing' THEN 'ASSET_DRAWING'
                WHEN 'guarantee_card' THEN 'GUARANTEE_CARD'
              END AS "documentType",
              NULL::text AS "billNumber", file.file_name AS "fileName",
              true AS available, file.created_at
            FROM store.assets linked_asset
            LEFT JOIN store.receipt_lines receipt_line
              ON receipt_line.id = linked_asset.receipt_line_id
            JOIN core.file_links link ON link.organization_id = linked_asset.organization_id
              AND link.target_schema = 'store'
              AND (
                (link.target_table = 'item_types'
                  AND link.target_id = linked_asset.item_type_id
                  AND link.purpose = 'asset_drawing')
                OR (link.target_table = 'receipts'
                  AND link.target_id = receipt_line.receipt_id
                  AND link.purpose = 'guarantee_card')
              )
              AND link.is_current
            JOIN core.files file ON file.id = link.file_id
              AND file.lifecycle_state = 'current'
            JOIN core.file_objects object ON object.id = file.physical_object_id
              AND object.lifecycle_state <> 'deleted'
            WHERE linked_asset.organization_id = $1 AND linked_asset.id = $2
            UNION ALL
            SELECT legacy.id, legacy.document_type AS "documentType",
              legacy.bill_number AS "billNumber", legacy.file_name AS "fileName",
              (legacy.storage_key IS NOT NULL) AS available, legacy.created_at
            FROM store.documents legacy
            WHERE legacy.organization_id = $1
              AND (
                legacy.asset_id = $2
                OR legacy.receipt_id = (
                  SELECT line.receipt_id FROM store.assets linked_asset
                  JOIN store.receipt_lines line ON line.id = linked_asset.receipt_line_id
                  WHERE linked_asset.id = $2
                )
                OR legacy.item_type_id = (
                  SELECT linked_asset.item_type_id FROM store.assets linked_asset
                  WHERE linked_asset.id = $2
                )
              )
              AND NOT EXISTS (
                SELECT 1 FROM core.file_links link
                WHERE link.organization_id = legacy.organization_id
                  AND link.target_schema = 'store' AND link.is_current
                  AND (
                    (legacy.document_type = 'ASSET_DRAWING'
                      AND link.target_table = 'item_types'
                      AND link.target_id = legacy.item_type_id
                      AND link.purpose = 'asset_drawing')
                    OR (legacy.document_type = 'GUARANTEE_CARD'
                      AND link.target_table = 'receipts'
                      AND link.target_id = legacy.receipt_id
                      AND link.purpose = 'guarantee_card')
                  )
              )
          ) document
          ORDER BY document.created_at DESC
        `,
        [input.organizationId, asset.rows[0].id]
      )
      const supplierPrices = await pool.query<{
        active: boolean
        priceType: StorePriceType
        quoteReference: string | null
        supplierName: string
        unitPrice: string
        validFrom: string
      }>(
        `
          SELECT price.active, price.price_type AS "priceType",
            supplier.name AS "supplierName",
            price.unit_price::text AS "unitPrice",
            price.valid_from::text AS "validFrom",
            price.quote_reference AS "quoteReference"
          FROM store.supplier_prices price
          JOIN store.suppliers supplier ON supplier.id = price.supplier_id
          JOIN store.assets linked_asset ON linked_asset.item_type_id = price.item_type_id
          WHERE price.organization_id = $1 AND linked_asset.id = $2
          ORDER BY price.valid_from DESC, price.created_at DESC
          LIMIT 100
        `,
        [input.organizationId, asset.rows[0].id]
      )
      return {
        accountabilityTransfers: accountabilityTransfers.rows,
        asset: asset.rows[0],
        calibrationSuppliers,
        calibrationVisits: calibrationVisits.map((visit) => ({
          ...visit,
          certificateHref: visit.certificateFileId
            ? `/store/assets/${encodeURIComponent(asset.rows[0]!.assetCode)}/calibrations/${visit.id}/certificate`
            : null,
          dispatchedOn: visit.dispatchedOn?.toLocaleDateString("en-IN", {
            day: "2-digit", month: "2-digit", year: "numeric",
            timeZone: "Asia/Kolkata",
          }) ?? null,
          returnedOn: visit.returnedOn?.toLocaleDateString("en-IN", {
            day: "2-digit", month: "2-digit", year: "numeric",
            timeZone: "Asia/Kolkata",
          }) ?? null,
        })),
        documents: documents.rows,
        maintenance: maintenance.rows,
        maintenanceMasters: maintenanceMasters.rows,
        movements: movements.rows,
        repairOrders: repairOrders.rows,
        schedules: schedules.rows,
        supplierPrices: supplierPrices.rows,
      }
    },

    async moveAsset(input: {
      actorUserId?: string | null
      assetCode: string
      holderReference?: string | null
      holderType: "DEPARTMENT" | "MACHINE" | "STORE" | "VENDOR"
      movedBy?: string | null
      organizationId: string
      remark?: string | null
      vendorId?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const asset = await client.query<{
          accountable_store_id: string
          accountable_store_code: string
          current_holder_name: string | null
          current_holder_reference: string | null
          current_holder_type: StoreHolderType
          current_location_id: string | null
          id: string
          item_type_id: string
          status: string
        }>(
          `
            SELECT asset.id, asset.item_type_id, asset.current_location_id,
              asset.status, asset.current_holder_type,
              asset.current_holder_reference, asset.current_holder_name,
              asset.accountable_store_id,
              accountable.code AS accountable_store_code
            FROM store.assets asset
            JOIN store.accountable_stores accountable
              ON accountable.id = asset.accountable_store_id
            WHERE asset.organization_id = $1
              AND lower(asset.asset_code) = lower($2)
            FOR UPDATE OF asset
          `,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Asset was not found.")
        if (asset.rows[0].accountable_store_code !== "MAIN") {
          throw new Error("Move this Unit ID from its accountable departmental store.")
        }
        if (asset.rows[0].status === "SCRAPPED" || asset.rows[0].status === "LOST") {
          throw new Error("A scrapped or lost asset cannot be moved or reassigned.")
        }
        if (asset.rows[0].status === "SAMPLE_CHECK") throw new Error(sampleCheckPendingMessage)
        const openRepair = await client.query(
          `SELECT 1 FROM store.repair_purchase_order_items repair_item
           JOIN store.purchase_orders purchase_order
             ON purchase_order.id = repair_item.purchase_order_id
           WHERE repair_item.organization_id = $1
             AND repair_item.asset_id = $2 AND repair_item.status = 'Open'
             AND purchase_order.organization_id = $1
             AND purchase_order.order_type = 'REPAIR'
             AND purchase_order.issuance_state IN ('pending', 'issued')
             AND purchase_order.status = 'Open'
             AND NOT EXISTS (
               SELECT 1 FROM store.calibration_visits visit
               WHERE visit.purchase_order_id = purchase_order.id
             )
           LIMIT 1`,
          [input.organizationId, asset.rows[0].id]
        )
        if (openRepair.rows[0]) {
          throw new Error(
            "Finish issuing or complete the Repair PO line before moving this Unit ID."
          )
        }
        const calibrationHold = await client.query<{ id: string }>(
          `SELECT visit.id FROM store.calibration_visits visit
            WHERE visit.organization_id = $1 AND visit.asset_id = $2
              AND (
                visit.status IN ('DISPATCHED', 'RETURNED')
                OR (visit.status = 'FAILED' AND NOT EXISTS (
                  SELECT 1 FROM store.calibration_visits later
                  WHERE later.schedule_id = visit.schedule_id
                    AND later.asset_id = visit.asset_id
                    AND later.status = 'PASSED'
                    AND (later.created_at, later.id) >
                      (visit.created_at, visit.id)
                ))
              )
            LIMIT 1`,
          [input.organizationId, asset.rows[0].id]
        )
        if (calibrationHold.rows[0]) {
          throw new Error(
            "Complete a passing calibration before moving this Unit ID."
          )
        }
        const openBreakdown = await client.query(
          `SELECT 1 FROM store.asset_breakdowns WHERE organization_id = $1
            AND asset_id = $2 AND status = 'In Progress'`,
          [input.organizationId, asset.rows[0].id]
        )
        const destinationDepartment =
          input.holderType === "DEPARTMENT"
            ? await client.query<{ code: string; name: string }>(
                `SELECT code, name FROM recruitment.departments
                 WHERE organization_id = $1 AND lower(code) = lower($2)
                   AND active`,
                [
                  input.organizationId,
                  requiredText(input.holderReference, "Department"),
                ]
              )
            : null
        if (
          input.holderType === "DEPARTMENT" &&
          !destinationDepartment?.rows[0]
        ) {
          throw new Error("Select a Department from Department Master.")
        }
        const destinationMachine =
          input.holderType === "MACHINE"
            ? await client.query<{
                id: string
                machineNumber: string
                name: string | null
              }>(
                `SELECT id, machine_number AS "machineNumber", name
                 FROM catalog.machines
                 WHERE organization_id = $1 AND lower(machine_number) = lower($2)
                   AND active`,
                [
                  input.organizationId,
                  requiredText(input.holderReference, "Machine"),
                ]
              )
            : null
        if (input.holderType === "MACHINE" && !destinationMachine?.rows[0]) {
          throw new Error("Select a Machine from Machine Master.")
        }
        const destinationVendor =
          input.holderType === "VENDOR"
            ? await client.query<{ code: string; id: string; name: string }>(
                `
                  SELECT id, code, name FROM store.vendors
                  WHERE organization_id = $1 AND id = $2 AND active
                `,
                [input.organizationId, input.vendorId ?? null]
              )
            : null
        if (input.holderType === "VENDOR" && !destinationVendor?.rows[0]) {
          throw new Error("Select a Vendor from Vendor Master.")
        }
        const destinationStore =
          input.holderType === "STORE"
            ? await client.query<{ code: string; id: string; name: string }>(
                `
                  SELECT id, code, name FROM store.locations
                  WHERE organization_id = $1 AND location_type = 'STORE'
                    AND active AND accountable_store_id = $3
                    AND (id::text = $2 OR lower(code) = lower($2))
                `,
                [input.organizationId, input.holderReference,
                  asset.rows[0].accountable_store_id]
              )
            : null
        if (input.holderType === "STORE" && !destinationStore?.rows[0]) {
          throw new Error("Destination Store location was not found.")
        }
        const fallbackLocation = await client.query<{ id: string }>(
          `SELECT id FROM store.locations
           WHERE organization_id = $1 AND active ORDER BY created_at LIMIT 1`,
          [input.organizationId]
        )
        const locationId =
          asset.rows[0].current_location_id ??
          destinationStore?.rows[0]?.id ??
          fallbackLocation.rows[0]?.id
        if (!locationId) throw new Error("A Store location is required.")
        const destinationReference =
          destinationVendor?.rows[0]?.code ??
          destinationStore?.rows[0]?.code ??
          destinationDepartment?.rows[0]?.code ??
          destinationMachine?.rows[0]?.machineNumber
        const destinationName =
          destinationVendor?.rows[0]?.name ??
          destinationStore?.rows[0]?.name ??
          destinationDepartment?.rows[0]?.name ??
          (destinationMachine?.rows[0]?.name?.trim() ||
            destinationMachine?.rows[0]?.machineNumber)
        if (!destinationReference || !destinationName) {
          throw new Error("Select a destination from its Master.")
        }
        await client.query(
          `
            UPDATE store.assets SET status = $1,
              current_holder_type = $2, current_holder_reference = $3,
              current_holder_name = $4, current_machine_id = $5,
              current_vendor_id = $6, current_supplier_id = NULL,
              current_location_id = $7,
              updated_at = now(), updated_by_user_id = $8
            WHERE id = $9
          `,
          [
            openBreakdown.rowCount
              ? "BROKEN"
              : input.holderType === "STORE"
                ? "AVAILABLE"
                : "ASSIGNED",
            input.holderType,
            destinationReference,
            destinationName,
            destinationMachine?.rows[0]?.id ?? null,
            destinationVendor?.rows[0]?.id ?? null,
            destinationStore?.rows[0]?.id ?? null,
            input.actorUserId ?? null,
            asset.rows[0].id,
          ]
        )
        const movement = await client.query<{ id: string }>(
          `
            INSERT INTO store.stock_movements (
              organization_id, item_type_id, asset_id, location_id,
              movement_type, quantity, from_holder_type,
              from_holder_reference, from_holder_name, to_holder_type,
              to_holder_reference, to_holder_name, moved_by, remark,
              created_by_user_id
            ) VALUES ($1, $2, $3, $4, $5, $6,
              $7, $8, $9, $10, $11, $12, $13, $14, $15)
            RETURNING id
          `,
          [
            input.organizationId,
            asset.rows[0].item_type_id,
            asset.rows[0].id,
            locationId,
            input.holderType === "STORE" ? "RETURN" : "TRANSFER_OUT",
            input.holderType === "STORE" ? 1 : -1,
            asset.rows[0].current_holder_type,
            asset.rows[0].current_holder_reference,
            asset.rows[0].current_holder_name,
            input.holderType,
            destinationReference,
            destinationName,
            input.movedBy?.trim() || null,
            input.remark?.trim() || null,
            input.actorUserId ?? null,
          ]
        )
        await recordChallanItem(client, {
          actorUserId: input.actorUserId,
          movementId: movement.rows[0]!.id,
          organizationId: input.organizationId,
        })

        await assertToolingTransferAvailable(
          client,
          input.organizationId,
          input.assetCode
        )
        await queueDashboardRefresh(client, input.organizationId)
      })
    },

    async scheduleAssetMaintenanceMaster(input: {
      actorUserId?: string | null
      assetCode: string
      definitionId: string
      firstDueOn: string
      organizationId: string
    }) {
      return withTransaction(pool, async (client) => {
        const asset = await client.query<{ id: string; typeCode: string }>(
          `SELECT asset.id, item.type_code AS "typeCode"
            FROM store.assets asset
            JOIN store.item_types item ON item.id = asset.item_type_id
            WHERE asset.organization_id = $1
              AND lower(asset.asset_code) = lower($2)
              AND asset.status NOT IN ('SCRAPPED', 'LOST')
            FOR UPDATE`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) {
          throw new Error("Active physical Unit ID was not found.")
        }
        const definition = await client.query<{ id: string }>(
          `SELECT id FROM maintenance.definitions
            WHERE id = $1 AND organization_id = $2 AND active
              AND source_table IN ('dataEntries', 'maintenance_master')
              AND code <> 'BREAKDOWN' AND frequency_unit = 'day'
              AND lower(btrim(COALESCE(frequency_basis, 'Calendar days')))
                = 'calendar days'`,
          [requiredText(input.definitionId, "Maintenance Master"), input.organizationId]
        )
        if (!definition.rows[0]) {
          throw new Error("Active Calendar Days Maintenance Master was not found.")
        }
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM store.asset_maintenance_schedules
            WHERE asset_id = $1 AND definition_id = $2`,
          [asset.rows[0].id, definition.rows[0].id]
        )
        if (existing.rows[0]) {
          throw new Error("This Maintenance Master is already assigned to the Unit ID.")
        }
        const schedule = await client.query<{ id: string }>(
          `INSERT INTO store.asset_maintenance_schedules (
              organization_id, asset_id, definition_id, first_due_on,
              next_due_on,
              created_by_user_id, updated_by_user_id
            ) VALUES ($1, $2, $3, $4::date, $4::date, $5, $5)
            RETURNING id`,
          [input.organizationId, asset.rows[0].id, definition.rows[0].id,
            requiredText(input.firstDueOn, "First due date"), input.actorUserId ?? null]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return { id: schedule.rows[0]!.id, typeCode: asset.rows[0].typeCode }
      })
    },

    async scheduleAssetMaintenance(input: {
      actorUserId?: string | null
      assetCode: string
      firstDueOn: string
      frequencyDays: number
      name: string
      organizationId: string
      scheduleType: "MAINTENANCE" | "CALIBRATION"
    }) {
      if (!Number.isInteger(input.frequencyDays) || input.frequencyDays <= 0) {
        throw new Error("Frequency must be a positive number of days.")
      }
      const result = await pool.query<{ id: string; typeCode: string }>(
        `
          INSERT INTO store.asset_maintenance_schedules (
            organization_id, asset_id, schedule_type, name, frequency_days,
            first_due_on, next_due_on, created_by_user_id, updated_by_user_id
          )
          SELECT $1, asset.id, $3, $4, $5, $6::date, $6::date, $7, $7
          FROM store.assets asset
          WHERE asset.organization_id = $1 AND lower(asset.asset_code) = lower($2)
          RETURNING id, (SELECT item.type_code FROM store.assets asset
            JOIN store.item_types item ON item.id = asset.item_type_id
            WHERE asset.id = asset_id) AS "typeCode"
        `,
        [
          input.organizationId,
          requiredText(input.assetCode, "Unit ID"),
          input.scheduleType,
          requiredText(input.name, "Schedule name"),
          input.frequencyDays,
          requiredText(input.firstDueOn, "First due date"),
          input.actorUserId ?? null,
        ]
      )
      if (!result.rows[0]) {
        throw new Error("Unit ID was not found.")
      }
      return result.rows[0]
    },

    async listBreakdownAssets(organizationId: string) {
      const [assets, breakdowns] = await Promise.all([
        pool.query<{
          assetCategory: string
          assetCode: string
          assetName: string
          assetSubcategory: string
          holderName: string | null
          itemCode: string
          status: string
        }>(
          `SELECT asset.asset_code AS "assetCode", item.type_code AS "itemCode",
              item.asset_name AS "assetName", asset.current_holder_name AS "holderName",
              item.asset_category AS "assetCategory",
              item.asset_subcategory AS "assetSubcategory",
              asset.status
            FROM store.assets asset
            JOIN store.item_types item ON item.id = asset.item_type_id
            WHERE asset.organization_id = $1 AND asset.status NOT IN ('SCRAPPED', 'LOST')
            ORDER BY asset.asset_code`,
          [organizationId]
        ),
        pool.query<{
          assetCode: string
          id: string
          reasonName: string
          startedAt: Date
        }>(
          `SELECT breakdown.id, asset.asset_code AS "assetCode",
              breakdown.reason_name AS "reasonName",
              breakdown.started_at AS "startedAt"
            FROM store.asset_breakdowns breakdown
            JOIN store.assets asset ON asset.id = breakdown.asset_id
            WHERE breakdown.organization_id = $1
              AND breakdown.status = 'In Progress'
            ORDER BY breakdown.started_at DESC`,
          [organizationId]
        ),
      ])
      const runningIssues = await pool.query<{
        assetCode: string
        id: string
        issue: string
        priority: "Urgent" | "Normal"
        remark: string | null
        reportedAt: Date
        reportedBy: string | null
      }>(
        `SELECT issue.id, asset.asset_code AS "assetCode",
            issue.issue_description AS issue, issue.issue_priority AS priority,
            issue.remark, issue.issue_reported_at AS "reportedAt",
            issue.issue_reported_by AS "reportedBy"
          FROM store.asset_breakdowns issue
          JOIN store.assets asset ON asset.id = issue.asset_id
          WHERE issue.organization_id = $1 AND issue.status = 'Running Issue'
          ORDER BY issue.issue_reported_at DESC`,
        [organizationId]
      )
      return {
        assets: assets.rows,
        breakdowns: breakdowns.rows,
        runningIssues: runningIssues.rows,
      }
    },

    async raiseAssetRunningIssue(input: {
      actorUserId: string
      assetCode: string
      issue: string
      organizationId: string
      priority: "Urgent" | "Normal"
      remark?: string | null
      reportedAt: string
      reportedBy: string
    }) {
      return withTransaction(pool, async (client) => {
        const asset = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM store.assets
            WHERE organization_id = $1 AND lower(asset_code) = lower($2)
            FOR UPDATE`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Unit ID was not found.")
        if (asset.rows[0].status === "SCRAPPED" || asset.rows[0].status === "LOST") {
          throw new Error("A scrapped or lost unit cannot have a running issue.")
        }
        const reportedAt = new Date(input.reportedAt)
        if (!Number.isFinite(reportedAt.getTime())) throw new Error("Reported time is invalid.")
        if (reportedAt > new Date()) throw new Error("Reported time cannot be in the future.")
        const issue = await client.query<{ id: string }>(
          `INSERT INTO store.asset_breakdowns (
              organization_id, asset_id, started_at, status, remark,
              issue_description, issue_priority, issue_reported_at,
              issue_reported_by, created_by_user_id
            ) VALUES ($1, $2, $3, 'Running Issue', $4, $5, $6, $3, $7, $8)
            RETURNING id`,
          [input.organizationId, asset.rows[0].id, reportedAt,
            input.remark?.trim() || null,
            requiredText(input.issue, "Issue"),
            input.priority,
            requiredText(input.reportedBy, "Reported by"),
            input.actorUserId]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return issue.rows[0]
      })
    },

    async startAssetBreakdown(input: {
      actorUserId: string
      assetCode: string
      organizationId: string
      reasonCode: string
      reasonName: string
      remark?: string | null
      runningIssueId?: string | null
      startedAt: string
    }) {
      return withTransaction(pool, async (client) => {
        const asset = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM store.assets
            WHERE organization_id = $1 AND lower(asset_code) = lower($2)
            FOR UPDATE`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Unit ID was not found.")
        if (asset.rows[0].status === "SCRAPPED" || asset.rows[0].status === "LOST") {
          throw new Error("A scrapped or lost unit cannot start a breakdown.")
        }
        if (asset.rows[0].status === "SAMPLE_CHECK") throw new Error(sampleCheckPendingMessage)
        const open = await client.query(
          `SELECT 1 FROM store.asset_breakdowns
            WHERE organization_id = $1 AND asset_id = $2
              AND status = 'In Progress'`,
          [input.organizationId, asset.rows[0].id]
        )
        if (open.rowCount) throw new Error("This unit already has an open breakdown.")
        const startedAt = new Date(input.startedAt)
        if (!Number.isFinite(startedAt.getTime())) throw new Error("Start time is invalid.")
        const reasonCode = requiredText(input.reasonCode, "Reason code")
        const reasonName = requiredText(input.reasonName, "Reason")
        const remark = input.remark?.trim() || null
        if (input.runningIssueId) {
          const issue = await client.query<{ reportedAt: Date }>(
            `SELECT issue_reported_at AS "reportedAt" FROM store.asset_breakdowns
              WHERE organization_id = $1 AND id = $2 AND asset_id = $3
                AND status = 'Running Issue'
              FOR UPDATE`,
            [input.organizationId, input.runningIssueId, asset.rows[0].id]
          )
          if (!issue.rows[0]) throw new Error("Open running issue was not found for this unit.")
          if (startedAt < issue.rows[0].reportedAt) {
            throw new Error("Breakdown cannot start before the running issue was reported.")
          }
        }
        const breakdown = input.runningIssueId
          ? await client.query<{ id: string }>(
            `UPDATE store.asset_breakdowns SET status = 'In Progress',
                started_at = $3, reason_code = $4, reason_name = $5,
                remark = COALESCE($6, remark)
              WHERE organization_id = $1 AND id = $2
              RETURNING id`,
            [input.organizationId, input.runningIssueId, startedAt,
              reasonCode, reasonName, remark]
          )
          : await client.query<{ id: string }>(
            `INSERT INTO store.asset_breakdowns (
                organization_id, asset_id, started_at, reason_code,
                reason_name, remark, created_by_user_id
              ) VALUES ($1, $2, $3, $4, $5, $6, $7)
              RETURNING id`,
            [input.organizationId, asset.rows[0].id, startedAt,
              reasonCode, reasonName, remark, input.actorUserId]
          )
        await client.query(
          `UPDATE store.assets SET status = 'BROKEN', updated_at = now(),
              updated_by_user_id = $2 WHERE id = $1`,
          [asset.rows[0].id, input.actorUserId]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return breakdown.rows[0]
      })
    },

    async completeAssetBreakdown(input: {
      actorUserId: string
      breakdownId: string
      changedItems: string[]
      completedAt: string
      completedBy: string
      completedByEmployeeCode: string | null
      organizationId: string
      remark?: string | null
      workDone: string
    }) {
      return withTransaction(pool, async (client) => {
        const breakdown = await client.query<{
          assetId: string
          breakdownStatus: string
          holderType: string
          startedAt: Date
          status: string
        }>(
          `SELECT breakdown.asset_id AS "assetId", breakdown.started_at AS "startedAt",
              breakdown.status AS "breakdownStatus",
              asset.current_holder_type AS "holderType", asset.status
            FROM store.asset_breakdowns breakdown
            JOIN store.assets asset ON asset.id = breakdown.asset_id
            WHERE breakdown.organization_id = $1 AND breakdown.id = $2
              AND breakdown.status IN ('In Progress', 'Running Issue')
            FOR UPDATE OF breakdown, asset`,
          [input.organizationId, input.breakdownId]
        )
        const row = breakdown.rows[0]
        if (!row) throw new Error("Open asset breakdown was not found.")
        if (row.status === "SCRAPPED" || row.status === "LOST") {
          throw new Error("A scrapped or lost unit cannot be repaired.")
        }
        const completedAt = new Date(input.completedAt)
        if (!Number.isFinite(completedAt.getTime()) || completedAt < row.startedAt) {
          throw new Error("Completion must follow the breakdown start.")
        }
        const workDone = requiredText(input.workDone, "Work done")
        const completedBy = requiredText(input.completedBy, "Completed by")
        const record = await client.query<{ id: string }>(
          `INSERT INTO store.asset_maintenance_records (
              organization_id, asset_id, maintenance_type, completed_on,
              completed_by, work_done, result, remark, created_by_user_id
            ) VALUES ($1, $2, 'BREAKDOWN',
              ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, $4, $5,
              'Completed', $6, $7) RETURNING id`,
          [input.organizationId, row.assetId, input.completedAt,
            completedBy,
            workDone, input.remark?.trim() || null, input.actorUserId]
        )
        if (!record.rows[0]) throw new Error("Breakdown maintenance record was not created.")
        await client.query(
          `UPDATE store.asset_breakdowns SET status = 'Completed',
              completed_at = $3, completed_by = $4,
              completed_by_employee_code = $5, work_done = $6,
              changed_items = $7::jsonb, maintenance_record_id = $8,
              completed_by_user_id = $9
            WHERE organization_id = $1 AND id = $2`,
          [input.organizationId, input.breakdownId, completedAt, completedBy,
            input.completedByEmployeeCode?.trim() || null,
            workDone, JSON.stringify(input.changedItems.map((item) => item.trim()).filter(Boolean)),
            record.rows[0].id, input.actorUserId]
        )
        if (row.breakdownStatus === "Running Issue") {
          // The unit stayed usable, so its status never changed.
          await queueDashboardRefresh(client, input.organizationId)
          return record.rows[0]
        }
        const serviceHold = await client.query(
          `SELECT 1 FROM store.calibration_visits visit
           WHERE visit.organization_id = $1 AND visit.asset_id = $2
             AND (visit.status IN ('OPEN', 'DISPATCHED', 'RETURNED')
               OR (visit.status = 'FAILED' AND NOT EXISTS (
                 SELECT 1 FROM store.calibration_visits later
                 WHERE later.organization_id = visit.organization_id
                   AND later.asset_id = visit.asset_id
                   AND later.schedule_id = visit.schedule_id
                   AND later.status = 'PASSED'
                   AND (later.created_at, later.id) >
                     (visit.created_at, visit.id)
               )))
           UNION ALL
           SELECT 1 FROM store.repair_purchase_order_items repair_item
           JOIN store.purchase_orders purchase_order
             ON purchase_order.id = repair_item.purchase_order_id
           WHERE repair_item.organization_id = $1 AND repair_item.asset_id = $2
             AND repair_item.status = 'Open'
             AND purchase_order.status = 'Open'
           LIMIT 1`,
          [input.organizationId, row.assetId]
        )
        await client.query(
          `UPDATE store.assets SET status = $2, updated_at = now(),
              updated_by_user_id = $3 WHERE id = $1`,
          [row.assetId, serviceHold.rows[0] ? "UNDER_MAINTENANCE" :
            row.holderType === "STORE" ? "AVAILABLE" : "ASSIGNED",
            input.actorUserId]
        )
        await queueDashboardRefresh(client, input.organizationId)
        return record.rows[0]
      })
    },

    async setAssetLifecycleStatus(input: {
      actorUserId?: string | null
      assetCode: string
      changedBy?: string | null
      organizationId: string
      remark?: string | null
      status: "BROKEN" | "SCRAPPED" | "UNDER_MAINTENANCE"
    }) {
      return withTransaction(pool, async (client) => {
        await lockToolingAllocation(client, input.organizationId)
        const asset = await client.query<{
          current_holder_name: string | null
          current_holder_reference: string | null
          current_holder_type: StoreHolderType
          current_location_id: string | null
          id: string
          item_type_id: string
          status: string
        }>(
          `SELECT asset.id, asset.item_type_id, asset.status, asset.current_location_id,
              asset.current_holder_type, asset.current_holder_reference,
              asset.current_holder_name
            FROM store.assets asset
            JOIN store.accountable_stores accountable
              ON accountable.id = asset.accountable_store_id
              AND accountable.organization_id = asset.organization_id
              AND accountable.kind = 'MAIN'
            WHERE asset.organization_id = $1
              AND lower(asset.asset_code) = lower($2)
            FOR UPDATE OF asset`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) {
          throw new Error("Unit ID is not accountable to Main Store.")
        }
        if (asset.rows[0].status === "LOST") {
          throw new Error("A lost Unit ID cannot change lifecycle status.")
        }
        // A new unit that cannot be corrected may still be scrapped.
        if (asset.rows[0].status === "SAMPLE_CHECK" && input.status !== "SCRAPPED") {
          throw new Error(sampleCheckPendingMessage)
        }
        const activeCalibration = await client.query(
          `SELECT 1 FROM store.calibration_visits
           WHERE organization_id = $1 AND asset_id = $2
             AND status IN ('OPEN', 'DISPATCHED', 'RETURNED')
           LIMIT 1`,
          [input.organizationId, asset.rows[0].id]
        )
        if (activeCalibration.rowCount) {
          throw new Error("Finish or cancel the active calibration visit before changing this Unit ID's lifecycle status.")
        }
        if (input.status === "SCRAPPED") {
          const openBreakdown = await client.query(
            `SELECT 1 FROM store.asset_breakdowns WHERE organization_id = $1
              AND asset_id = $2 AND status = 'In Progress'`,
            [input.organizationId, asset.rows[0].id]
          )
          if (openBreakdown.rowCount) {
            throw new Error("Complete the open breakdown before scrapping this unit.")
          }
        }
        const fallbackLocation = await client.query<{ id: string }>(
          `SELECT id FROM store.locations
           WHERE organization_id = $1 AND active ORDER BY created_at LIMIT 1`,
          [input.organizationId]
        )
        const locationId =
          asset.rows[0].current_location_id ?? fallbackLocation.rows[0]?.id
        if (!locationId) throw new Error("A Store location is required.")
        await client.query(
          `
            UPDATE store.assets SET status = $1,
              current_machine_id = CASE WHEN $1 = 'SCRAPPED' THEN NULL ELSE current_machine_id END,
              updated_at = now(), updated_by_user_id = $2
            WHERE id = $3
          `,
          [input.status, input.actorUserId ?? null, asset.rows[0].id]
        )
        await client.query(
          `
            INSERT INTO store.stock_movements (
              organization_id, item_type_id, asset_id, location_id,
              movement_type, quantity, from_holder_type,
              from_holder_reference, from_holder_name, to_holder_type,
              to_holder_reference, to_holder_name, moved_by, remark,
              created_by_user_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
              $7, $8, $9, $10, $11, $12)
          `,
          [
            input.organizationId,
            asset.rows[0].item_type_id,
            asset.rows[0].id,
            locationId,
            input.status === "SCRAPPED" ? "SCRAP" : "ADJUSTMENT",
            input.status === "SCRAPPED" ? -1 : 1,
            asset.rows[0].current_holder_type,
            asset.rows[0].current_holder_reference,
            asset.rows[0].current_holder_name,
            input.changedBy?.trim() || null,
            input.remark?.trim() || `Status changed to ${input.status}.`,
            input.actorUserId ?? null,
          ]
        )

        await queueDashboardRefresh(client, input.organizationId)
      })
    },

    async listAssetMaintenanceWork(organizationId: string) {
      const result = await pool.query<{
        assetCode: string
        assetName: string
        changedItems: string[]
        checklistCode: string | null
        checklistSteps: Array<{ sequence: number; value: string; remark: string }>
        completedBy: string | null
        endedAt: string | null
        frequencyDays: number
        holderName: string | null
        itemCode: string
        maintenanceCode: string
        maintenanceTitle: string
        nextDueOn: string
        scheduleId: string
        startedAt: string | null
        taskStatus: string | null
        workDone: string | null
      }>(
        `SELECT schedule.id AS "scheduleId", asset.asset_code AS "assetCode",
            item.type_code AS "itemCode", item.asset_name AS "assetName",
            asset.current_holder_name AS "holderName",
            COALESCE(definition.code, 'MAINTENANCE') AS "maintenanceCode",
            COALESCE(definition.name, schedule.name) AS "maintenanceTitle",
            definition.checklist_code AS "checklistCode",
            COALESCE(definition.frequency_value, schedule.frequency_days) AS "frequencyDays",
            schedule.next_due_on::text AS "nextDueOn",
            task.status AS "taskStatus", task.started_at::text AS "startedAt",
            task.ended_at::text AS "endedAt", task.completed_by AS "completedBy",
            COALESCE(task.checklist_steps, '[]'::jsonb) AS "checklistSteps",
            COALESCE(task.changed_items, '[]'::jsonb) AS "changedItems",
            task.work_done AS "workDone"
          FROM store.asset_maintenance_schedules schedule
          JOIN store.assets asset ON asset.id = schedule.asset_id
            AND asset.organization_id = schedule.organization_id
          JOIN store.item_types item ON item.id = asset.item_type_id
          LEFT JOIN maintenance.definitions definition ON definition.id = schedule.definition_id
          LEFT JOIN store.asset_maintenance_tasks task ON task.schedule_id = schedule.id
            AND task.due_on = schedule.next_due_on AND task.status = 'In Progress'
          WHERE schedule.organization_id = $1 AND schedule.active
            AND schedule.schedule_type = 'MAINTENANCE' AND asset.status NOT IN ('SCRAPPED', 'LOST')
          ORDER BY schedule.next_due_on, asset.asset_code, schedule.id`,
        [organizationId]
      )
      return result.rows
    },

    async saveAssetMaintenanceTask(input: {
      actorUserId?: string | null
      changedItems: string[]
      checklistSteps: Array<{ sequence: number; value: string; remark: string }>
      completedBy: string
      completedByEmployeeCode: string | null
      dueOn: string
      endedAt?: string | null
      organizationId: string
      scheduleId: string
      startedAt: string
      status: "In Progress" | "Completed"
      workDone: string
    }) {
      return withTransaction(pool, async (client) => {
        const schedule = await client.query<{
          assetId: string
          definitionId: string | null
          dueOn: string
          frequencyDays: number
        }>(
          `SELECT schedule.asset_id AS "assetId", schedule.definition_id AS "definitionId",
              schedule.next_due_on::text AS "dueOn",
              COALESCE(definition.frequency_value, schedule.frequency_days) AS "frequencyDays"
            FROM store.asset_maintenance_schedules schedule
            JOIN store.assets asset ON asset.id = schedule.asset_id
            LEFT JOIN maintenance.definitions definition ON definition.id = schedule.definition_id
            WHERE schedule.id = $1 AND schedule.organization_id = $2 AND schedule.active
              AND schedule.schedule_type = 'MAINTENANCE' AND asset.status NOT IN ('SCRAPPED', 'LOST')
            FOR UPDATE OF schedule`,
          [input.scheduleId, input.organizationId]
        )
        const current = schedule.rows[0]
        if (!current) throw new Error("Active asset maintenance schedule was not found.")
        if (current.dueOn !== input.dueOn) {
          throw new Error("This due occurrence has changed. Reload Mechanical and open it again.")
        }
        const startedAt = new Date(input.startedAt)
        const endedAt = input.endedAt ? new Date(input.endedAt) : null
        if (Number.isNaN(startedAt.getTime()) ||
          (endedAt && (Number.isNaN(endedAt.getTime()) || endedAt < startedAt)) ||
          (input.status === "Completed" && !endedAt)) {
          throw new Error("Enter valid maintenance start and end times.")
        }
        const checklist = await client.query<{
          prompt: string
          required: boolean
          sequence: number
        }>(
          `SELECT item.sequence, item.prompt, item.required
            FROM maintenance.checklist_items item
            JOIN maintenance.definitions checklist ON checklist.id = item.definition_id
            JOIN maintenance.definitions definition ON definition.id = $1
              AND definition.organization_id = checklist.organization_id
            WHERE checklist.organization_id = $2 AND item.active
              AND lower(checklist.code) = lower(COALESCE(definition.checklist_code, definition.code))`,
          [current.definitionId, input.organizationId]
        )
        const permitted = new Map(checklist.rows.map((item) => [item.sequence, item.prompt]))
        const answers = new Map<number, { sequence: number; prompt: string; value: string; remark: string }>()
        for (const step of input.checklistSteps) {
          const prompt = permitted.get(step.sequence)
          if (prompt === undefined || answers.has(step.sequence)) {
            throw new Error("Maintenance checklist points are invalid.")
          }
          answers.set(step.sequence, {
            sequence: step.sequence,
            prompt,
            value: step.value.trim(),
            remark: step.remark.trim(),
          })
        }
        if (input.status === "Completed" && checklist.rows.some((item) =>
          item.required && !answers.get(item.sequence)?.value)) {
          throw new Error("Complete every required maintenance checklist point.")
        }
        if (input.status === "Completed" && !checklist.rows.length && !input.workDone.trim()) {
          throw new Error("Enter the maintenance work done.")
        }
        const existing = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM store.asset_maintenance_tasks
            WHERE schedule_id = $1 AND due_on = $2::date FOR UPDATE`,
          [input.scheduleId, current.dueOn]
        )
        if (existing.rows[0]?.status === "Completed") {
          throw new Error("This asset maintenance task is already complete.")
        }
        const task = await client.query<{ id: string }>(
          `INSERT INTO store.asset_maintenance_tasks (
              organization_id, schedule_id, due_on, status, started_at, ended_at,
              completed_by, completed_by_employee_code, checklist_steps,
              changed_items, work_done, created_by_user_id, updated_by_user_id
            ) VALUES ($1, $2, $3::date, 'In Progress', $4::timestamptz,
              $5::timestamptz, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $11)
            ON CONFLICT (schedule_id, due_on) DO UPDATE SET
              started_at = EXCLUDED.started_at, ended_at = EXCLUDED.ended_at,
              completed_by = EXCLUDED.completed_by,
              completed_by_employee_code = EXCLUDED.completed_by_employee_code,
              checklist_steps = EXCLUDED.checklist_steps,
              changed_items = EXCLUDED.changed_items, work_done = EXCLUDED.work_done,
              updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
            RETURNING id`,
          [input.organizationId, input.scheduleId, current.dueOn,
            startedAt.toISOString(), endedAt?.toISOString() ?? null,
            input.completedBy.trim(), input.completedByEmployeeCode,
            JSON.stringify([...answers.values()]),
            JSON.stringify(input.changedItems.map((item) => item.trim()).filter(Boolean)),
            input.workDone.trim(), input.actorUserId ?? null]
        )
        if (input.status === "In Progress") return { id: task.rows[0]!.id }
        const completedOn = await client.query<{ date: string }>(
          `SELECT ($1::timestamptz AT TIME ZONE 'Asia/Kolkata')::date::text AS date`,
          [endedAt!.toISOString()]
        )
        const record = await client.query<{ id: string }>(
          `INSERT INTO store.asset_maintenance_records (
              organization_id, asset_id, schedule_id, maintenance_type,
              completed_on, completed_by, work_done, result, next_due_on,
              created_by_user_id
            ) VALUES ($1, $2, $3, 'MAINTENANCE', $4::date, $5, $6,
              'Completed', $4::date + $7::integer, $8) RETURNING id`,
          [input.organizationId, current.assetId, input.scheduleId,
            completedOn.rows[0]!.date, input.completedBy.trim(),
            input.workDone.trim() || null, current.frequencyDays, input.actorUserId ?? null]
        )
        await client.query(
          `UPDATE store.asset_maintenance_tasks SET status = 'Completed',
              completed_at = $1::timestamptz, maintenance_record_id = $2,
              updated_at = now() WHERE id = $3`,
          [endedAt!.toISOString(), record.rows[0]!.id, task.rows[0]!.id]
        )
        await client.query(
          `UPDATE store.asset_maintenance_schedules
            SET last_completed_on = $1::date,
              next_due_on = $1::date + $2::integer,
              updated_at = now(), updated_by_user_id = $3 WHERE id = $4`,
          [completedOn.rows[0]!.date, current.frequencyDays,
            input.actorUserId ?? null, input.scheduleId]
        )
        return { id: task.rows[0]!.id }
      })
    },

    async completeAssetMaintenance(input: {
      actorUserId?: string | null
      assetCode: string
      certificateNumber?: string | null
      completedBy: string
      completedOn: string
      cost?: string | null
      maintenanceType: "CALIBRATION" | "MAINTENANCE"
      organizationId: string
      result?: string | null
      scheduleId?: string | null
      supplierName?: string | null
      workDone?: string | null
    }) {
      return withTransaction(pool, async (client) => {
        const asset = await client.query<{ id: string }>(
          `SELECT id FROM store.assets
           WHERE organization_id = $1 AND lower(asset_code) = lower($2)`,
          [input.organizationId, requiredText(input.assetCode, "Unit ID")]
        )
        if (!asset.rows[0]) throw new Error("Asset was not found.")
        let nextDueOn: string | null = null
        if (input.scheduleId) {
          const schedule = await client.query<{
            frequency_value: number
            schedule_type: "MAINTENANCE" | "CALIBRATION"
            definition_id: string | null
          }>(
            `
              SELECT COALESCE(definition.frequency_value, schedule.frequency_days)
                AS frequency_value,
                schedule.schedule_type, schedule.definition_id
              FROM store.asset_maintenance_schedules schedule
              LEFT JOIN maintenance.definitions definition ON definition.id = schedule.definition_id
              WHERE schedule.id = $1 AND schedule.asset_id = $2 AND schedule.active
              FOR UPDATE OF schedule
            `,
            [input.scheduleId, asset.rows[0].id]
          )
          if (!schedule.rows[0])
            throw new Error("Asset maintenance schedule was not found.")
          if (
            !schedule.rows[0].definition_id &&
            schedule.rows[0].schedule_type !== input.maintenanceType
          ) {
            throw new Error(
              "The selected timetable has a different maintenance type."
            )
          }
          const due = await client.query<{ next_due_on: string }>(
            `SELECT ($1::date + $2::integer)::text AS next_due_on`,
            [input.completedOn, schedule.rows[0].frequency_value]
          )
          nextDueOn = due.rows[0]!.next_due_on
          await client.query(
            `
              UPDATE store.asset_maintenance_schedules
              SET last_completed_on = $1::date, next_due_on = $2::date,
                updated_at = now(), updated_by_user_id = $3
              WHERE id = $4
            `,
            [
              input.completedOn,
              nextDueOn,
              input.actorUserId ?? null,
              input.scheduleId,
            ]
          )
        }
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO store.asset_maintenance_records (
              organization_id, asset_id, schedule_id, maintenance_type,
              completed_on, completed_by, supplier_name, certificate_number,
              work_done, result, cost, next_due_on, created_by_user_id
            ) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10,
              NULLIF($11, '')::numeric, $12::date, $13)
            RETURNING id
          `,
          [
            input.organizationId,
            asset.rows[0].id,
            input.scheduleId ?? null,
            input.maintenanceType,
            requiredText(input.completedOn, "Completed date"),
            requiredText(input.completedBy, "Completed by"),
            input.supplierName?.trim() || null,
            input.certificateNumber?.trim() || null,
            input.workDone?.trim() || null,
            input.result?.trim() || null,
            input.cost ?? null,
            nextDueOn,
            input.actorUserId ?? null,
          ]
        )
        return { id: result.rows[0]!.id, nextDueOn }
      })
    },

    async listAssetsForMachine(input: {
      machineNumber: string
      organizationId: string
    }) {
      const result = await pool.query<{
        assetCode: string
        assetName: string
        assignedAt: Date | null
        identificationName: string
        status: string
        typeCode: string
      }>(
        `
          SELECT asset.asset_code AS "assetCode", item.type_code AS "typeCode",
            item.asset_name AS "assetName",
            COALESCE(NULLIF(asset.identification_name, ''), item.identification_name) AS "identificationName", asset.status,
            (SELECT max(movement.moved_at) FROM store.stock_movements movement
              WHERE movement.asset_id = asset.id
                AND movement.to_holder_type = 'MACHINE'
                AND lower(movement.to_holder_reference) = lower(machine.machine_number)
            ) AS "assignedAt"
          FROM store.assets asset
          JOIN store.item_types item ON item.id = asset.item_type_id
          JOIN catalog.machines machine ON machine.id = asset.current_machine_id
          WHERE asset.organization_id = $1
            AND lower(machine.machine_number) = lower($2)
          ORDER BY asset.asset_code
        `,
        [
          input.organizationId,
          requiredText(input.machineNumber, "Machine number"),
        ]
      )
      return result.rows
    },

    async listAssetHistoryForMachine(input: {
      machineNumber: string
      organizationId: string
    }) {
      const result = await pool.query<{
        assetCode: string
        assetName: string
        fromHolder: string | null
        identificationName: string
        movedAt: Date
        movementType: string
        toHolder: string | null
        typeCode: string
      }>(
        `
          SELECT asset.asset_code AS "assetCode", item.type_code AS "typeCode",
            item.asset_name AS "assetName",
            COALESCE(NULLIF(asset.identification_name, ''), item.identification_name) AS "identificationName",
            movement.movement_type AS "movementType",
            ${movementHolderSql("from")} AS "fromHolder",
            ${movementHolderSql("to")} AS "toHolder",
            movement.moved_at AS "movedAt"
          FROM store.stock_movements movement
          JOIN store.assets asset ON asset.id = movement.asset_id
          JOIN store.item_types item ON item.id = asset.item_type_id
          WHERE movement.organization_id = $1
            AND (
              (movement.to_holder_type = 'MACHINE'
                AND lower(movement.to_holder_reference) = lower($2))
              OR (movement.from_holder_type = 'MACHINE'
                AND lower(movement.from_holder_reference) = lower($2))
            )
          ORDER BY movement.moved_at DESC
          LIMIT 500
        `,
        [
          input.organizationId,
          requiredText(input.machineNumber, "Machine number"),
        ]
      )
      return result.rows
    },

    async getAssetDocument(input: {
      assetCode: string
      documentId: string
      organizationId: string
    }) {
      const result = await pool.query<{
        byteSize: string | null
        fileName: string
        mediaType: string | null
        physicalObjectId: string | null
        provider: ArtifactStorageProviderIdentifier | null
        providerKey: string | null
        sha256: string | null
        storageKey: string | null
      }>(
        `
          SELECT document."fileName", document."mediaType", document."byteSize",
            document.sha256, document."storageKey", document."physicalObjectId",
            document.provider, document."providerKey"
          FROM (
            SELECT file.id, file.file_name AS "fileName",
              file.media_type AS "mediaType", object.byte_size::text AS "byteSize",
              object.sha256, file.storage_key AS "storageKey",
              file.physical_object_id AS "physicalObjectId", object.provider,
              object.provider_key AS "providerKey"
            FROM store.assets asset
            LEFT JOIN store.receipt_lines line ON line.id = asset.receipt_line_id
            JOIN core.file_links link ON link.organization_id = asset.organization_id
              AND link.target_schema = 'store'
              AND (
                (link.target_table = 'item_types'
                  AND link.target_id = asset.item_type_id
                  AND link.purpose = 'asset_drawing')
                OR (link.target_table = 'receipts'
                  AND link.target_id = line.receipt_id
                  AND link.purpose = 'guarantee_card')
              )
              AND link.is_current
            JOIN core.files file ON file.id = link.file_id
              AND file.lifecycle_state = 'current'
            JOIN core.file_objects object ON object.id = file.physical_object_id
              AND object.lifecycle_state <> 'deleted'
            WHERE file.id = $1 AND asset.organization_id = $2
              AND lower(asset.asset_code) = lower($3)
            UNION ALL
            SELECT legacy.id, legacy.file_name AS "fileName",
              NULL::text AS "mediaType", NULL::text AS "byteSize",
              NULL::text AS sha256, legacy.storage_key AS "storageKey",
              NULL::uuid AS "physicalObjectId", NULL::text AS provider,
              NULL::text AS "providerKey"
            FROM store.documents legacy
            JOIN store.assets asset ON asset.organization_id = legacy.organization_id
            LEFT JOIN store.receipt_lines line ON line.id = asset.receipt_line_id
            WHERE legacy.id = $1 AND legacy.organization_id = $2
              AND lower(asset.asset_code) = lower($3)
              AND (
                legacy.asset_id = asset.id
                OR legacy.receipt_id = line.receipt_id
                OR legacy.item_type_id = asset.item_type_id
              )
              AND legacy.file_name IS NOT NULL
              AND legacy.storage_key IS NOT NULL
          ) document
          LIMIT 1
        `,
        [input.documentId, input.organizationId, input.assetCode]
      )
      if (!result.rows[0]) throw new Error("Store document was not found.")
      const row = result.rows[0]
      return {
        ...row,
        byteSize: row.byteSize === null ? null : Number(row.byteSize),
      }
    },
  }
}
