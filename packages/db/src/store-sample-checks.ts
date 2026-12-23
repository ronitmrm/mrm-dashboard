import type { PoolClient } from "pg"

/** Sub Categories whose new units need a sample check before the purchase is approved. */
export const sampleCheckSubcategories = ["forging die", "trimming punch", "trimming plate"]

export const sampleCheckPendingMessage =
  "This Unit ID is new and waiting for its sample check. Send or approve it from Store > Renewals."

/** Blocks the receipt's new tooling and puts each Unit ID on the Renewals screen as New. */
export async function openSampleChecksForReceipt(
  client: PoolClient,
  input: { organizationId: string; receiptId: string; actorUserId?: string | null }
) {
  await client.query(
    `WITH received AS (
       UPDATE store.assets asset SET status = 'SAMPLE_CHECK'
       FROM store.receipt_lines line
       JOIN store.item_types item ON item.id = line.item_type_id
       WHERE asset.receipt_line_id = line.id AND asset.organization_id = $1
         AND line.receipt_id = $2 AND lower(btrim(item.asset_subcategory)) = ANY($3::text[])
       RETURNING asset.id
     )
     INSERT INTO store.renewal_requests (organization_id, asset_id, kind, supplier_id,
       reason, requested_by, created_by_user_id, updated_by_user_id)
     SELECT $1, received.id, 'NEW', receipt.supplier_id,
       format('New unit received against %s (%s)', purchase_order.order_number, receipt.receipt_number),
       COALESCE(receipt.received_by, 'Main Store'), $4, $4
     FROM received
     JOIN store.receipts receipt ON receipt.id = $2
     JOIN store.purchase_orders purchase_order ON purchase_order.id = receipt.purchase_order_id`,
    [input.organizationId, input.receiptId, sampleCheckSubcategories, input.actorUserId ?? null]
  )
}
