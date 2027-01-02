import type { PoolClient } from "pg"

import type { ArtifactStorageProviderIdentifier } from "./artifacts"
import { repositoryPool, withTransaction, type RepositoryPoolOptions } from "./postgres-runtime"

export const signedChallanPurpose = "signed-challan"

/**
 * Puts a Unit ID that just moved to a supplier or vendor on a challan. Call right after
 * writing the stock movement; other moves are ignored. Returns the challan's id.
 */
export async function recordChallanItem(
  client: PoolClient,
  input: { actorUserId?: string | null; movementId: string; organizationId: string }
) {
  const sent = await client.query<{ storeId: string; supplierId: string | null; vendorId: string | null }>(
    `SELECT asset.accountable_store_id AS "storeId",
       asset.current_supplier_id AS "supplierId", asset.current_vendor_id AS "vendorId"
     FROM store.stock_movements movement
     JOIN store.assets asset ON asset.id = movement.asset_id
     WHERE movement.id = $1 AND movement.organization_id = $2
       AND movement.to_holder_type IN ('SUPPLIER', 'VENDOR')`,
    [input.movementId, input.organizationId]
  )
  const party = sent.rows[0]
  if (!party) return null
  const open = await client.query<{ id: string }>(
    `SELECT id FROM store.challans
     WHERE organization_id = $1 AND store_id = $2 AND finished_at IS NULL
       AND supplier_id IS NOT DISTINCT FROM $3::uuid AND vendor_id IS NOT DISTINCT FROM $4::uuid
       AND challan_date = (now() AT TIME ZONE 'Asia/Kolkata')::date
     LIMIT 1 FOR UPDATE`,
    [input.organizationId, party.storeId, party.supplierId, party.vendorId]
  )
  const challanId = open.rows[0]?.id ?? (await createChallan(client, { ...input, ...party }))
  await client.query(
    `INSERT INTO store.challan_items (movement_id, challan_id) VALUES ($1, $2)`,
    [input.movementId, challanId]
  )
  return challanId
}

/** The company has one challan series per financial year (April to March), whatever is sent. */
export async function nextChallanNumber(client: PoolClient, organizationId: string) {
  const counter = await client.query<{ value: number; year: number }>(
    `INSERT INTO store.number_counters (organization_id, counter_key, counter_year, current_value)
     VALUES ($1, 'CHALLAN',
       extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata') - interval '3 months')::integer, 1)
     ON CONFLICT (organization_id, counter_key, counter_year)
     DO UPDATE SET current_value = store.number_counters.current_value + 1
     RETURNING current_value AS value, counter_year AS year`,
    [organizationId]
  )
  const { value, year } = counter.rows[0]!
  return `DC/${String(year).slice(2)}-${String(year + 1).slice(2)}/${String(value).padStart(4, "0")}`
}

async function createChallan(
  client: PoolClient,
  input: {
    actorUserId?: string | null
    organizationId: string
    storeId: string
    supplierId: string | null
    vendorId: string | null
  }
) {
  const number = await nextChallanNumber(client, input.organizationId)
  const created = await client.query<{ id: string }>(
    `INSERT INTO store.challans (organization_id, challan_number, store_id, supplier_id,
       vendor_id, challan_date, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, (now() AT TIME ZONE 'Asia/Kolkata')::date, $6)
     RETURNING id`,
    [input.organizationId, number, input.storeId, input.supplierId, input.vendorId,
      input.actorUserId ?? null]
  )
  return created.rows[0]!.id
}

/** The movement that took the Unit ID away from the party: a return, or its scrap or loss there. */
const itemsJoin = `
  JOIN store.challan_items item ON item.challan_id = challan.id
  JOIN store.stock_movements sent ON sent.id = item.movement_id
  LEFT JOIN LATERAL (
    SELECT movement.moved_at, movement.moved_by, movement.movement_type
    FROM store.stock_movements movement
    WHERE movement.asset_id = sent.asset_id AND movement.moved_at > sent.moved_at
      AND movement.from_holder_type = sent.to_holder_type
      AND (movement.movement_type IN ('SCRAP', 'LOSS')
        OR (movement.to_holder_type, movement.to_holder_reference)
          IS DISTINCT FROM (movement.from_holder_type, movement.from_holder_reference))
    ORDER BY movement.moved_at LIMIT 1
  ) back ON true`

const signedCopyJoin = `
  LEFT JOIN core.file_links link ON link.target_schema = 'store'
    AND link.target_table = 'challans' AND link.target_id = challan.id
    AND link.organization_id = challan.organization_id
    AND link.purpose = '${signedChallanPurpose}' AND link.is_current
  LEFT JOIN core.files file ON file.id = link.file_id AND file.lifecycle_state = 'current'`

type ChallanHeader = {
  challanDate: string
  finishedAt: Date | null
  id: string
  number: string
  partyName: string
  partyType: "SUPPLIER" | "VENDOR"
  signedCopyId: string | null
  signedCopyName: string | null
  storeCode: string
  storeName: string
}

const headerColumns = `challan.id, challan.challan_number AS number,
  challan.challan_date::text AS "challanDate", challan.finished_at AS "finishedAt",
  CASE WHEN challan.supplier_id IS NULL THEN 'VENDOR' ELSE 'SUPPLIER' END AS "partyType",
  COALESCE(supplier.name, vendor.name) AS "partyName",
  accountable.code AS "storeCode", accountable.name AS "storeName",
  file.id AS "signedCopyId", file.file_name AS "signedCopyName"`

const headerJoins = `
  JOIN store.accountable_stores accountable ON accountable.id = challan.store_id
  LEFT JOIN store.suppliers supplier ON supplier.id = challan.supplier_id
  LEFT JOIN store.vendors vendor ON vendor.id = challan.vendor_id
  ${signedCopyJoin}`

export type ChallanListRow = ChallanHeader & {
  itemCount: number
  /** Unit IDs on the challan, so the table filter finds them. */
  assetCodes: string
  receivedCount: number
}

export function createStoreChallanRepository(options: RepositoryPoolOptions) {
  const { pool } = repositoryPool(options)
  return {
    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE code = $1",
        [code]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    async listChallans(organizationId: string, storeCodes: string[]) {
      const result = await pool.query<ChallanListRow>(
        `SELECT ${headerColumns}, items."itemCount", items."receivedCount", items."assetCodes"
         FROM store.challans challan
         ${headerJoins}
         JOIN LATERAL (
           SELECT count(*)::int AS "itemCount", count(back.moved_at)::int AS "receivedCount",
             string_agg(asset.asset_code, ', ' ORDER BY asset.asset_code) AS "assetCodes"
           FROM (SELECT challan.id) challan ${itemsJoin}
           JOIN store.assets asset ON asset.id = sent.asset_id
         ) items ON true
         WHERE challan.organization_id = $1 AND accountable.code = ANY($2::text[])
         ORDER BY challan.created_at DESC`,
        [organizationId, storeCodes]
      )
      return result.rows
    },

    async getChallan(organizationId: string, challanId: string) {
      const header = await pool.query<ChallanHeader & {
        partyAddress: string | null
        partyCode: string
        partyGstNumber: string | null
        /** Who finished the challan; until then, who started it. */
        sentBy: string | null
      }>(
        `SELECT ${headerColumns}, COALESCE(supplier.code, vendor.code) AS "partyCode",
           COALESCE(supplier.address, vendor.address, vendor.contact_details) AS "partyAddress",
           COALESCE(supplier.gst_number, vendor.gst_number) AS "partyGstNumber",
           COALESCE(sender.name, sender.email) AS "sentBy"
         FROM store.challans challan ${headerJoins}
         LEFT JOIN identity.users sender
           ON sender.id = COALESCE(challan.finished_by_user_id, challan.created_by_user_id)
         WHERE challan.organization_id = $1 AND challan.id::text = $2`,
        [organizationId, challanId]
      )
      if (!header.rows[0]) return null
      const items = await pool.query<{
        assetCode: string
        assetName: string
        backAs: string | null
        backAt: Date | null
        backBy: string | null
        makeModel: string
        purpose: string | null
        /** The open work a Unit ID is away for; it is received from that work's own screen. */
        calibrating: boolean
        renewalRequestId: string | null
        typeCode: string
      }>(
        `SELECT asset.asset_code AS "assetCode", type.type_code AS "typeCode",
           type.asset_name AS "assetName", make_model.name AS "makeModel",
           sent.remark AS purpose, back.moved_at AS "backAt", back.moved_by AS "backBy",
           back.movement_type AS "backAs",
           (SELECT renewal.id FROM store.renewal_requests renewal
            WHERE renewal.asset_id = asset.id AND renewal.status IN ('AT_VENDOR', 'SAMPLING')
            LIMIT 1) AS "renewalRequestId",
           EXISTS (SELECT 1 FROM store.calibration_visits visit
             WHERE visit.asset_id = asset.id AND visit.status = 'DISPATCHED') AS calibrating
         FROM store.challans challan ${itemsJoin}
         JOIN store.assets asset ON asset.id = sent.asset_id
         JOIN store.item_types type ON type.id = asset.item_type_id
         JOIN store.make_models make_model ON make_model.id = type.make_model_id
         WHERE challan.id = $1
         ORDER BY sent.moved_at, asset.asset_code`,
        [header.rows[0].id]
      )
      return { ...header.rows[0], items: items.rows }
    },

    /** The challan a Unit ID is out on now, if any (none for items sent before challans existed). */
    async openChallanForAsset(organizationId: string, assetCode: string) {
      const result = await pool.query<{ id: string; number: string }>(
        `SELECT challan.id, challan.challan_number AS number
         FROM store.challans challan ${itemsJoin}
         JOIN store.assets asset ON asset.id = sent.asset_id
         WHERE challan.organization_id = $1 AND asset.asset_code = $2 AND back.moved_at IS NULL
         ORDER BY sent.moved_at DESC LIMIT 1`,
        [organizationId, assetCode]
      )
      return result.rows[0] ?? null
    },

    /** Nothing more can be added once finished; it is then ready to print. */
    async finishChallan(input: { actorUserId: string; challanId: string; organizationId: string }) {
      await withTransaction(pool, (client) => client.query(
        `UPDATE store.challans SET finished_at = now(), finished_by_user_id = $3
         WHERE organization_id = $1 AND id = $2 AND finished_at IS NULL`,
        [input.organizationId, input.challanId, input.actorUserId]
      ))
    },

    async getSignedCopy(organizationId: string, challanId: string) {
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
           file.physical_object_id AS "physicalObjectId", object.provider,
           object.provider_key AS "providerKey", object.byte_size::text AS "byteSize", object.sha256
         FROM store.challans challan ${signedCopyJoin}
         JOIN core.file_objects object ON object.id = file.physical_object_id
           AND object.lifecycle_state <> 'deleted'
         WHERE challan.organization_id = $1 AND challan.id = $2 LIMIT 1`,
        [organizationId, challanId]
      )
      const file = result.rows[0]
      return file ? { ...file, byteSize: Number(file.byteSize), storageKey: null } : null
    },
  }
}
