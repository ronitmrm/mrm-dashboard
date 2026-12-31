import type { Pool, PoolClient } from "pg"
import { queueDashboardRefresh } from "./dashboard-refresh-queue"
import { createDepartmentStoreRepository, findStore } from "./department-stores"
import type { ProductionFloorCode } from "./production-floors"
import { recordExistingStock } from "./store-existing-stock"
import { saveAssetStorageLocation } from "./store-storage-locations"
import { lockToolingAllocation, readToolingAllocations, readToolingOccupancy } from "./tooling-availability"
import { readToolingShortages } from "./tooling-shortage"

type Actor = { organizationId: string; actorUserId?: string | null; floor: ProductionFloorCode }

async function openOrder(client: PoolClient, input: Actor & { orderId: string }) {
  await lockToolingAllocation(client, input.organizationId)
  const order = (await client.query<{ id: string; itemTypeId: string; tool: string; workOrderId: string | null }>(
    `SELECT tool_order.id, tool_order.work_order_id AS "workOrderId", item.id AS "itemTypeId", upper(trim(item.type_code)) AS "tool"
     FROM store.in_house_tool_orders tool_order JOIN store.item_types item ON item.id = tool_order.item_type_id
     WHERE tool_order.organization_id = $1 AND tool_order.id::text = $2 AND tool_order.production_floor_code = $3
       AND tool_order.status = 'OPEN' FOR UPDATE OF tool_order`,
    [input.organizationId, input.orderId, input.floor]
  )).rows[0]
  if (!order) throw new Error("This in-house order is already closed. Refresh the list.")
  return order
}

/** The unit will make this tool itself. From now on the plan does not stop for it. */
export async function orderToolInHouse(client: PoolClient, input: Actor & { tool: string }) {
  await lockToolingAllocation(client, input.organizationId)
  const item = (await client.query<{ id: string; code: string }>(
    `SELECT id, upper(trim(type_code)) AS "code" FROM store.item_types
     WHERE organization_id = $1 AND upper(trim(type_code)) = upper(trim($2)) AND active AND tracking_mode = 'SERIALIZED'`,
    [input.organizationId, input.tool]
  )).rows[0]
  if (!item) throw new Error(`Tool ${input.tool} is not in Store Masters. Add it there first.`)
  const stock = (await readToolingAllocations(client, input.organizationId)).get(item.code)
  if (stock?.floors.get(input.floor)) throw new Error(`Tool ${item.code} already has a usable piece in this unit. Refresh the list.`)
  if (stock?.making.has(input.floor)) throw new Error(`Tool ${item.code} is already ordered in-house for this unit. Refresh the list.`)
  await client.query(
    `INSERT INTO store.in_house_tool_orders (organization_id, item_type_id, production_floor_code, ordered_by_user_id)
     VALUES ($1, $2, $3, $4)`,
    [input.organizationId, item.id, input.floor, input.actorUserId ?? null]
  )
  await queueDashboardRefresh(client, input.organizationId)
  return { tool: item.code }
}

/** A second piece of a tool the unit is making, for one Job Card, so that job does not wait for the first piece. */
export async function orderOwnPieceInHouse(client: PoolClient, input: Actor & { orderId: string; workOrderId: string }) {
  const order = await openOrder(client, input)
  const job = (await readToolingShortages(client, input)).inHouse.find(({ id }) => id === order.id)
    ?.jobs.find(({ workOrderId, canHaveOwn }) => canHaveOwn && workOrderId === input.workOrderId)
  if (!job) throw new Error(`Another piece of ${order.tool} cannot be ordered for this Job Card now. Refresh the list.`)
  await client.query(
    `INSERT INTO store.in_house_tool_orders (organization_id, item_type_id, production_floor_code, ordered_by_user_id, work_order_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [input.organizationId, order.itemTypeId, input.floor, input.actorUserId ?? null, job.workOrderId]
  )
  await queueDashboardRefresh(client, input.organizationId)
  return { tool: order.tool, jobCard: job.jobCard }
}

/** The tool is made: one real piece goes into the unit's store, on its rack when given. */
export async function confirmToolMade(pool: Pool, client: PoolClient, input: Actor & { orderId: string; rackId?: string | null }) {
  const order = await openOrder(client, input)
  const main = await findStore(client, input.organizationId, "MAIN")
  const unit = (await client.query<{ id: string; code: string }>(
    `SELECT id, code FROM store.accountable_stores
     WHERE organization_id = $1 AND kind = 'PRODUCTION' AND production_floor_code = $2 AND active`,
    [input.organizationId, input.floor]
  )).rows[0]
  if (!unit) throw new Error("This unit has no store of its own.")
  const madeBy = (await client.query<{ name: string }>("SELECT name FROM identity.users WHERE id = $1", [input.actorUserId ?? null])).rows[0]?.name ?? "Planner"
  const remark = "Made in-house"
  // Stock always enters through Main Store; the same two entries a person would make by hand.
  const { entryId, assetCodes } = await recordExistingStock(client, {
    organizationId: input.organizationId, actorUserId: input.actorUserId, recordedBy: madeBy,
    entryKey: order.id, itemTypeId: order.itemTypeId, locationId: main.defaultLocationId,
    quantity: 1, condition: "AVAILABLE", remark,
  })
  const unitId = assetCodes[0]!
  await client.query(
    `UPDATE store.in_house_tool_orders SET status = 'MADE', closed_at = now(), closed_by_user_id = $2, existing_stock_entry_id = $3 WHERE id = $1`,
    [order.id, input.actorUserId ?? null, entryId]
  )
  await createDepartmentStoreRepository({ pool }).transferAssetAccountability({
    organizationId: input.organizationId, actorUserId: input.actorUserId, movedBy: madeBy, remark,
    assetCode: unitId, sourceStoreCode: main.code, destinationStoreCode: unit.code, destinationLocationId: input.rackId || null,
  }, client)
  if (input.rackId) {
    const asset = await client.query<{ id: string }>("SELECT id FROM store.assets WHERE organization_id = $1 AND asset_code = $2", [input.organizationId, unitId])
    await saveAssetStorageLocation(client, { organizationId: input.organizationId, assetId: asset.rows[0]!.id,
      storeId: unit.id, locationId: input.rackId, actorUserId: input.actorUserId, remark })
  }
  return { tool: order.tool, unitId }
}

export async function cancelInHouseTool(client: PoolClient, input: Actor & { orderId: string; reason: string }) {
  const order = await openOrder(client, input)
  const occupied = (await readToolingOccupancy(client, input.organizationId)).find(row => row.assetCode === order.tool
    && row.floorCode === input.floor && row.ownWorkOrderId === order.workOrderId)?.occupiedQuantity ?? 0
  // Jobs on machines may be using real pieces; an extra piece is only ever this one.
  const pieces = order.workOrderId ? 0
    : (await readToolingAllocations(client, input.organizationId)).get(order.tool)?.floors.get(input.floor) ?? 0
  if (occupied > pieces) throw new Error(`Tool ${order.tool} is in use on a machine now. Confirm it as made instead.`)
  await client.query(
    `UPDATE store.in_house_tool_orders SET status = 'CANCELLED', closed_at = now(), closed_by_user_id = $2, cancel_reason = $3 WHERE id = $1`,
    [order.id, input.actorUserId ?? null, input.reason]
  )
  await queueDashboardRefresh(client, input.organizationId)
  return { tool: order.tool }
}
