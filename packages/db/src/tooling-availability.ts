import type { PoolClient } from "pg"
import { productionFloorFromDepartment, type ProductionFloorCode } from "./production-floors"
import { isToolingToMake } from "./tooling-requirement"

export function requiredToolingCodes(row: Record<string, unknown>) {
  return [...new Set([
    row.fixture ?? row.FIXTURE,
    row.tooling ?? row.TOOLING,
    row.foamTool ?? row["FOAM TOOL"],
  ].map(value => String(value ?? "").trim().toUpperCase())
    .filter(value => value && !isToolingToMake(value) && !["-", "NA", "N/A", "NONE", "NOT REQUIRED", "NO"].includes(value)))]
}

export async function lockToolingAllocation(client: PoolClient, organizationId: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('production.tooling'), hashtext($1))", [organizationId])
}

export async function readToolingOccupancy(client: Pick<PoolClient, "query">, organizationId: string) {
  return (await client.query<{ assetCode: string; floorCode: ProductionFloorCode; occupiedQuantity: number }>(`
    SELECT upper(trim(tool.tool_code)) AS "assetCode", floor.code AS "floorCode", count(DISTINCT state.id)::integer AS "occupiedQuantity"
    FROM manufacturing.shop_floor_setup_state state
    JOIN manufacturing.operation_tooling tool ON tool.operation_setup_id=state.operation_setup_id AND tool.active AND tool.tool_code IS NOT NULL
    JOIN catalog.machines machine ON machine.id=state.machine_id
    JOIN manufacturing.production_floors floor ON floor.id=machine.production_floor_id
    WHERE state.organization_id=$1 AND state.active
      AND state.stage IN ('presetting','setting','quality_approval','trial_pieces','trial_approval','operator_started')
    GROUP BY upper(trim(tool.tool_code)), floor.code
  `, [organizationId])).rows
}

export async function assertToolingTransferAvailable(client: PoolClient, organizationId: string, unitId: string) {
  const item = await client.query<{ code: string }>(`SELECT upper(trim(item.type_code)) AS code FROM store.assets asset
    JOIN store.item_types item ON item.id=asset.item_type_id WHERE asset.organization_id=$1 AND lower(asset.asset_code)=lower($2)`, [organizationId, unitId])
  const code = item.rows[0]?.code
  if (!code) return
  const allocations = await readToolingAllocations(client, organizationId)
  const usage = await readToolingOccupancy(client, organizationId)
  if (usage.some(row => row.assetCode === code && row.occupiedQuantity > toolingCapacityOnFloor(allocations.get(code), row.floorCode))) {
    throw new Error(`Tooling ${code} is still required by active setups. Stop or complete them before transferring its allocated units.`)
  }
}

// Physical Store units are the quantity source. A unit assigned to a machine
// belongs to that machine's production department, not to every department.
// A unit in a production unit's own store (e.g. PPAC Forging Store) is
// allocated to that unit.
export type ToolingAllocation = {
  assetCode: string; makeModel: string; totalQuantity: number; storeQuantity: number
  floors: Map<ProductionFloorCode, number>; pieces: Map<ProductionFloorCode, ToolingPiece[]>
  /** Units with an open in-house order for this tool (Planning Control > Tools Missing), and the setting it was made in. */
  making: Map<ProductionFloorCode, InHouseToolMadeIn | null>
}

/** The first setting finished with the tool after it was ordered in-house: the tool exists since then. */
export type InHouseToolMadeIn = { jobCard: string; partCode: string; setup: number; machine: string }

/** Pieces a unit can plan with: its real ones, or the one it is making itself. */
export function toolingCapacityOnFloor(tool: ToolingAllocation | undefined, floor: ProductionFloorCode) {
  return tool?.floors.get(floor) || (tool?.making.has(floor) ? 1 : 0)
}

export type ToolingPiece = { unitId: string; oldCode: string; rack: string; itemCodes: string }

export async function readToolingAllocations(client: Pick<PoolClient, "query">, organizationId: string) {
  const result = await client.query<{
    assetCode: string; unitId: string; makeModel: string; holderType: string; holderReference: string | null;
    holderName: string | null; floorCode: ProductionFloorCode | null;
    storeFloorCode: ProductionFloorCode | null; racks: Partial<Record<ProductionFloorCode, string>> | null;
    oldCode: string | null; itemCodes: string | null;
  }>(`
    SELECT item.type_code AS "assetCode", asset.asset_code AS "unitId", make_model.name AS "makeModel", asset.current_holder_type AS "holderType",
      asset.current_holder_reference AS "holderReference", asset.current_holder_name AS "holderName",
      floor.code AS "floorCode", accountable.production_floor_code AS "storeFloorCode",
      saved.racks,
      -- Conventional-02 tools still carry their old marking; their stock entry keeps it,
      -- with the item codes each piece was made for.
      trim(substring(entry.remark from '^Old number ([^;]+)')) AS "oldCode",
      trim(substring(entry.remark from '^Old number .*; item code ([^;]+)')) AS "itemCodes"
    FROM store.assets asset
    JOIN store.item_types item ON item.id = asset.item_type_id AND item.active
    JOIN store.make_models make_model ON make_model.id = item.make_model_id
    LEFT JOIN catalog.machines machine ON machine.id = asset.current_machine_id
    LEFT JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
    LEFT JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
      AND accountable.kind = 'PRODUCTION'
    LEFT JOIN store.existing_stock_entries entry ON entry.id = asset.existing_stock_entry_id
    LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(rack_store.production_floor_code, rack.code) AS racks
      FROM store.asset_storage_locations storage
      JOIN store.accountable_stores rack_store ON rack_store.id = storage.accountable_store_id
        AND rack_store.kind = 'PRODUCTION'
      JOIN store.locations rack ON rack.id = storage.location_id
      WHERE storage.asset_id = asset.id
    ) saved ON true
    WHERE asset.organization_id = $1 AND asset.status IN ('AVAILABLE', 'ASSIGNED')
      AND item.tracking_mode = 'SERIALIZED'
    ORDER BY (asset.current_holder_type = 'STORE') DESC, asset.asset_code
  `, [organizationId])
  const totals = new Map<string, ToolingAllocation>()
  const newTotal = (assetCode: string, makeModel: string): ToolingAllocation =>
    ({ assetCode, makeModel, totalQuantity: 0, storeQuantity: 0, floors: new Map(), pieces: new Map(), making: new Map() })
  for (const asset of result.rows) {
    const assetCode = asset.assetCode.trim().toUpperCase()
    const total = totals.get(assetCode) ?? newTotal(assetCode, asset.makeModel)
    total.totalQuantity++
    if (asset.holderType === "STORE" && !asset.storeFloorCode) total.storeQuantity++
    const floor = asset.holderType === "MACHINE" ? asset.floorCode
      : asset.holderType === "STORE" ? asset.storeFloorCode
      : asset.holderType === "DEPARTMENT" || asset.holderType === "UNIT"
        ? productionFloorFromDepartment(asset.holderName, asset.holderReference)
          ?? productionFloorFromDepartment(asset.holderReference, asset.holderReference)
        : null
    if (floor) {
      total.floors.set(floor, (total.floors.get(floor) ?? 0) + 1)
      total.pieces.set(floor, [...(total.pieces.get(floor) ?? []),
        { unitId: asset.unitId, oldCode: asset.oldCode ?? "", rack: asset.racks?.[floor] ?? "", itemCodes: asset.itemCodes ?? "" }])
    }
    totals.set(assetCode, total)
  }
  const making = await client.query<{ assetCode: string; makeModel: string; floorCode: ProductionFloorCode; madeIn: InHouseToolMadeIn | null }>(`
    SELECT upper(trim(item.type_code)) AS "assetCode", make_model.name AS "makeModel", tool_order.production_floor_code AS "floorCode",
      made_in.detail AS "madeIn"
    FROM store.in_house_tool_orders tool_order
    JOIN store.item_types item ON item.id = tool_order.item_type_id
    JOIN store.make_models make_model ON make_model.id = item.make_model_id
    LEFT JOIN LATERAL (
      SELECT jsonb_build_object('jobCard', work_order.job_card_number, 'partCode', part.uid,
        'setup', setup.setup_number, 'machine', machine.machine_number) AS detail
      FROM manufacturing.shop_floor_stage_events event
      JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
      JOIN manufacturing.operation_tooling tool ON tool.operation_setup_id = state.operation_setup_id AND tool.active
        AND upper(trim(tool.tool_code)) = upper(trim(item.type_code))
      JOIN manufacturing.operation_setups setup ON setup.id = state.operation_setup_id
      JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
      JOIN catalog.items part ON part.id = work_order.item_id
      JOIN catalog.machines machine ON machine.id = COALESCE(event.machine_id, state.machine_id)
      JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id AND floor.code = tool_order.production_floor_code
      WHERE event.organization_id = $1 AND event.to_stage = 'setting' AND event.reversed_at IS NULL
        AND event.occurred_at >= tool_order.ordered_at
      ORDER BY event.occurred_at, event.id LIMIT 1
    ) made_in ON true
    WHERE tool_order.organization_id = $1 AND tool_order.status = 'OPEN'
  `, [organizationId])
  for (const { assetCode, makeModel, floorCode, madeIn } of making.rows) {
    const total = totals.get(assetCode) ?? newTotal(assetCode, makeModel)
    total.making.set(floorCode, madeIn)
    totals.set(assetCode, total)
  }
  return totals
}

export async function assertToolingAvailable(client: PoolClient, input: {
  organizationId: string; setupId: string; workOrderId: string; machineId: string; floorCode: ProductionFloorCode;
}) {
  // Serialize competing starts across different machines before reading occupancy.
  await lockToolingAllocation(client, input.organizationId)
  const required = await client.query<{ code: string }>(`
    SELECT DISTINCT upper(trim(tool_code)) AS code FROM manufacturing.operation_tooling
    WHERE organization_id=$1 AND operation_setup_id=$2 AND active AND tool_code IS NOT NULL
  `, [input.organizationId, input.setupId])
  if (!required.rows.length) return
  const allocations = await readToolingAllocations(client, input.organizationId)
  const occupied = await client.query<{ code: string; quantity: string }>(`
    SELECT upper(trim(tool.tool_code)) AS code, count(DISTINCT state.id)::text AS quantity
    FROM manufacturing.shop_floor_setup_state state
    JOIN manufacturing.operation_tooling tool ON tool.operation_setup_id=state.operation_setup_id AND tool.active
    JOIN catalog.machines machine ON machine.id=state.machine_id
    JOIN manufacturing.production_floors floor ON floor.id=machine.production_floor_id
    WHERE state.organization_id=$1 AND state.active AND floor.code=$2
      AND state.stage IN ('presetting','setting','quality_approval','trial_pieces','trial_approval','operator_started')
      AND NOT (state.work_order_id=$3 AND state.operation_setup_id=$4 AND state.machine_id=$5)
    GROUP BY upper(trim(tool.tool_code))
  `, [input.organizationId, input.floorCode, input.workOrderId, input.setupId, input.machineId])
  for (const { code } of required.rows) {
    const quantity = toolingCapacityOnFloor(allocations.get(code), input.floorCode)
    const busy = Number(occupied.rows.find(row => row.code === code)?.quantity ?? 0)
    if (quantity <= busy) throw new Error(`Tooling ${code}: ${quantity} allocated to this department, ${busy} occupied. Stop/complete the holding setup or request another usable unit from Store.`)
  }
}
