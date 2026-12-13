import type { PoolClient } from "pg"

export type AssetHistoryRow = {
  event: "PURCHASE" | "RENEWAL"
  unitId: string
  /** ISO date, YYYY-MM-DD. */
  date: string
  cost: string | null
  vendor: string | null
  billNumber: string | null
  remark: string | null
}

export type AssetHistoryBatchInput = {
  organizationId: string
  actorUserId: string | null
  recordedBy: string
  rows: AssetHistoryRow[]
}

export const assetHistoryBatchLimit = 2000

/**
 * Loads past purchase dates and renewals for existing Unit IDs.
 * PURCHASE sets the unit's Acquired On; RENEWAL adds a completed renewal to its
 * service history. Re-uploading the same file adds nothing new.
 */
export async function recordAssetHistoryBatch(
  client: PoolClient,
  { organizationId, actorUserId, recordedBy, rows }: AssetHistoryBatchInput
) {
  if (!rows.length || rows.length > assetHistoryBatchLimit)
    throw new Error("Upload between 1 and 2,000 rows at a time.")
  const fail = (index: number, message: string): never => {
    throw new Error(`CSV row ${index + 2}: ${message}`)
  }
  const today = await client.query<{ today: string }>(
    "SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS today"
  )
  const found = await client.query<{
    id: string
    code: string
    acquired_on: string | null
  }>(
    `SELECT id, lower(asset_code) AS code, acquired_on::text FROM store.assets
     WHERE organization_id = $1 AND lower(asset_code) = ANY($2::text[])
     ORDER BY id FOR UPDATE`,
    [organizationId, [...new Set(rows.map((row) => row.unitId.toLowerCase()))]]
  )
  const assetByCode = new Map(found.rows.map((asset) => [asset.code, asset]))
  const checked = rows.map((row, index) => {
    const asset =
      assetByCode.get(row.unitId.toLowerCase()) ??
      fail(index, `Unit ID ${row.unitId} was not found.`)
    if (row.date > today.rows[0]!.today)
      fail(index, "Date cannot be in the future.")
    return { row, index, asset }
  })

  const purchasedOn = new Map<string, string>()
  for (const { row, index, asset } of checked) {
    if (row.event !== "PURCHASE") continue
    if (purchasedOn.has(asset.id))
      fail(index, `${row.unitId} has more than one PURCHASE row.`)
    purchasedOn.set(asset.id, row.date)
  }

  const renewals = checked.filter(({ row }) => row.event === "RENEWAL")
  const renewalKeys = new Set<string>()
  for (const { row, index, asset } of renewals) {
    const purchase = purchasedOn.get(asset.id) ?? asset.acquired_on
    if (purchase && row.date < purchase)
      fail(index, `Renewal date is before the purchase date of ${row.unitId}.`)
    const key = `${asset.id}|${row.date}`
    if (renewalKeys.has(key))
      fail(index, `${row.unitId} has two renewals on the same date.`)
    renewalKeys.add(key)
  }

  const saved = await client.query<{ key: string }>(
    `SELECT asset_id::text || '|' || completed_on::text AS key
     FROM store.asset_maintenance_records
     WHERE organization_id = $1 AND maintenance_type = 'RENEWAL'
       AND result IS DISTINCT FROM 'REJECTED'
       AND asset_id = ANY($2::uuid[])`,
    [organizationId, [...new Set(renewals.map(({ asset }) => asset.id))]]
  )
  const savedKeys = new Set(saved.rows.map(({ key }) => key))
  const newRenewals = renewals.filter(
    ({ row, asset }) => !savedKeys.has(`${asset.id}|${row.date}`)
  )

  const purchaseUpdate = await client.query(
    `UPDATE store.assets asset
     SET acquired_on = row.acquired_on, updated_at = now(), updated_by_user_id = $3
     FROM jsonb_to_recordset($2::jsonb) AS row(id uuid, acquired_on date)
     WHERE asset.organization_id = $1 AND asset.id = row.id
       AND asset.acquired_on IS DISTINCT FROM row.acquired_on`,
    [
      organizationId,
      JSON.stringify(
        [...purchasedOn].map(([id, acquired_on]) => ({ id, acquired_on }))
      ),
      actorUserId,
    ]
  )
  if (newRenewals.length) {
    await client.query(
      `INSERT INTO store.asset_maintenance_records (organization_id, asset_id, maintenance_type,
         completed_on, completed_by, supplier_name, bill_number, work_done, cost, remark, created_by_user_id)
       SELECT $1, row.asset_id, 'RENEWAL', row.completed_on, COALESCE(row.vendor, $3), row.vendor,
         row.bill_number, row.remark, row.cost, $4, $5
       FROM jsonb_to_recordset($2::jsonb) AS row(asset_id uuid, completed_on date, vendor text,
         bill_number text, remark text, cost numeric)`,
      [
        organizationId,
        JSON.stringify(
          newRenewals.map(({ row, asset }) => ({
            asset_id: asset.id,
            completed_on: row.date,
            vendor: row.vendor,
            bill_number: row.billNumber,
            remark: row.remark,
            cost: row.cost,
          }))
        ),
        recordedBy,
        `Uploaded from Asset History CSV by ${recordedBy}`,
        actorUserId,
      ]
    )
  }
  return {
    purchaseDates: purchasedOn.size,
    purchaseDatesChanged: purchaseUpdate.rowCount ?? 0,
    renewalsAdded: newRenewals.length,
    renewalsAlreadySaved: renewals.length - newRenewals.length,
  }
}
