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

export type ToolingOccupancy = {
  assetCode: string; floorCode: ProductionFloorCode; occupiedQuantity: number
  /** Set when these jobs hold a piece ordered in-house for this Job Card alone, not a shared one. */
  ownWorkOrderId: string | null
  jobCards: string[]
}

export async function readToolingOccupancy(client: Pick<PoolClient, "query">, organizationId: string,
  except?: { workOrderId: string; setupId: string; machineId: string }) {
  return (await client.query<ToolingOccupancy>(`
    SELECT upper(trim(tool.tool_code)) AS "assetCode", floor.code AS "floorCode", own.work_order_id AS "ownWorkOrderId",
      count(DISTINCT state.id)::integer AS "occupiedQuantity", array_agg(DISTINCT work_order.job_card_number) AS "jobCards"
    FROM manufacturing.shop_floor_setup_state state
    JOIN manufacturing.work_orders work_order ON work_order.id=state.work_order_id
    JOIN manufacturing.operation_tooling tool ON tool.operation_setup_id=state.operation_setup_id AND tool.active AND tool.tool_code IS NOT NULL
    JOIN catalog.machines machine ON machine.id=state.machine_id
    JOIN manufacturing.production_floors floor ON floor.id=machine.production_floor_id
    LEFT JOIN LATERAL (SELECT tool_order.work_order_id FROM store.in_house_tool_orders tool_order
      JOIN store.item_types item ON item.id=tool_order.item_type_id
      WHERE tool_order.organization_id=$1 AND tool_order.status='OPEN' AND tool_order.work_order_id=state.work_order_id
        AND tool_order.production_floor_code=floor.code AND upper(trim(item.type_code))=upper(trim(tool.tool_code)) LIMIT 1) own ON true
    WHERE state.organization_id=$1 AND state.active
      AND state.stage IN ('presetting','setting','quality_approval','trial_pieces','trial_approval','operator_started')
      AND NOT COALESCE(state.work_order_id=$2 AND state.operation_setup_id=$3 AND state.machine_id=$4, false)
    GROUP BY upper(trim(tool.tool_code)), floor.code, own.work_order_id
  `, [organizationId, except?.workOrderId ?? null, except?.setupId ?? null, except?.machineId ?? null])).rows
}

export async function assertToolingTransferAvailable(client: PoolClient, organizationId: string, unitId: string) {
  const item = await client.query<{ code: string }>(`SELECT upper(trim(item.type_code)) AS code FROM store.assets asset
    JOIN store.item_types item ON item.id=asset.item_type_id WHERE asset.organization_id=$1 AND lower(asset.asset_code)=lower($2)`, [organizationId, unitId])
  const code = item.rows[0]?.code
  if (!code) return
  const allocations = await readToolingAllocations(client, organizationId)
  const usage = await readToolingOccupancy(client, organizationId)
  if (usage.some(row => row.assetCode === code && !row.ownWorkOrderId && row.occupiedQuantity > toolingCapacityOnFloor(allocations.get(code), row.floorCode))) {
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
  /** Units making the tool themselves for all their jobs (Planning Control > Tools Missing). */
  making: Map<ProductionFloorCode, InHouseToolMaking>
  /** Extra pieces a unit is making, each for one Job Card only. */
  ownPieces: Map<ProductionFloorCode, InHouseOwnPiece[]>
}

export type InHouseToolMaking = {
  madeIn: InHouseToolMadeIn | null
  /** A usable piece reached the unit some other way, so the tool need not be made. */
  inUnit: boolean
  /** Job Cards that made their own piece meanwhile. They never make the shared one. */
  ownPieceJobCards: string[]
}
export type InHouseOwnPiece = { workOrderId: string; jobCard: string; madeIn: InHouseToolMadeIn | null }

/** The first setting finished with the tool after it was ordered in-house: the tool exists since then. */
export type InHouseToolMadeIn = { jobCard: string; partCode: string; setup: number; machine: string }

/** Pieces the unit's jobs can share: its real ones, and the one it is making. Own pieces are not shared until confirmed. */
export function toolingCapacityOnFloor(tool: ToolingAllocation | undefined, floor: ProductionFloorCode) {
  const making = tool?.making.get(floor)
  return (tool?.floors.get(floor) ?? 0) + (making && !making.inUnit ? 1 : 0)
}

/** The name the plan uses for a piece made for one Job Card, so no other job takes it. */
export function ownPieceCode(tool: string, jobCard: string) {
  return `${tool} (${jobCard})`.toUpperCase()
}

export type ToolingPiece = { unitId: string; oldCode: string; rack: string; itemCodes: string }

export async function readToolingAllocations(client: Pick<PoolClient, "query">, organizationId: string) {
  const result = await client.query<{
    assetCode: string; unitId: string; makeModel: string; holderType: string; holderReference: string | null;
    holderName: string | null; floorCode: ProductionFloorCode | null;
    storeFloorCode: ProductionFloorCode | null; racks: Partial<Record<ProductionFloorCode, string>> | null;
    oldCode: string | null; itemCodes: string | null; madeInHouseAt: Date | null;
  }>(`
    SELECT item.type_code AS "assetCode", asset.asset_code AS "unitId", make_model.name AS "makeModel", asset.current_holder_type AS "holderType",
      asset.current_holder_reference AS "holderReference", asset.current_holder_name AS "holderName",
      floor.code AS "floorCode", accountable.production_floor_code AS "storeFloorCode",
      saved.racks,
      -- Conventional-02 tools still carry their old marking; their stock entry keeps it,
      -- with the item codes each piece was made for.
      trim(substring(entry.remark from '^Old number ([^;]+)')) AS "oldCode",
      trim(substring(entry.remark from '^Old number .*; item code ([^;]+)')) AS "itemCodes",
      made_order.closed_at AS "madeInHouseAt"
    FROM store.assets asset
    JOIN store.item_types item ON item.id = asset.item_type_id AND item.active
    JOIN store.make_models make_model ON make_model.id = item.make_model_id
    LEFT JOIN catalog.machines machine ON machine.id = asset.current_machine_id
    LEFT JOIN manufacturing.production_floors floor ON floor.id = machine.production_floor_id
    LEFT JOIN store.accountable_stores accountable ON accountable.id = asset.accountable_store_id
      AND accountable.kind = 'PRODUCTION'
    LEFT JOIN store.existing_stock_entries entry ON entry.id = asset.existing_stock_entry_id
    LEFT JOIN store.in_house_tool_orders made_order ON made_order.existing_stock_entry_id = asset.existing_stock_entry_id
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
  // When each piece in a unit was made in-house; 0 for pieces that came any other way.
  const arrivals = new Map<string, number[]>()
  const newTotal = (assetCode: string, makeModel: string): ToolingAllocation =>
    ({ assetCode, makeModel, totalQuantity: 0, storeQuantity: 0, floors: new Map(), pieces: new Map(), making: new Map(), ownPieces: new Map() })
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
      arrivals.set(`${assetCode}|${floor}`, [...(arrivals.get(`${assetCode}|${floor}`) ?? []), asset.madeInHouseAt?.getTime() ?? 0])
      total.pieces.set(floor, [...(total.pieces.get(floor) ?? []),
        { unitId: asset.unitId, oldCode: asset.oldCode ?? "", rack: asset.racks?.[floor] ?? "", itemCodes: asset.itemCodes ?? "" }])
    }
    totals.set(assetCode, total)
  }
  const making = await client.query<{ assetCode: string; makeModel: string; floorCode: ProductionFloorCode; madeIn: InHouseToolMadeIn | null
    orderedAt: Date; workOrderId: string | null; jobCard: string | null; ownPieceJobCards: string[] }>(`
    SELECT upper(trim(item.type_code)) AS "assetCode", make_model.name AS "makeModel", tool_order.production_floor_code AS "floorCode",
      made_in.detail AS "madeIn", tool_order.ordered_at AS "orderedAt",
      tool_order.work_order_id AS "workOrderId", own_job.job_card_number AS "jobCard",
      COALESCE((SELECT array_agg(job.job_card_number) FROM store.in_house_tool_orders own
        JOIN manufacturing.work_orders job ON job.id = own.work_order_id
        WHERE own.item_type_id = tool_order.item_type_id AND own.production_floor_code = tool_order.production_floor_code
          AND own.status <> 'CANCELLED' AND own.ordered_at >= tool_order.ordered_at), '{}') AS "ownPieceJobCards"
    FROM store.in_house_tool_orders tool_order
    JOIN store.item_types item ON item.id = tool_order.item_type_id
    JOIN store.make_models make_model ON make_model.id = item.make_model_id
    LEFT JOIN manufacturing.work_orders own_job ON own_job.id = tool_order.work_order_id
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
        -- A job with its own piece made that one, not the shared tool.
        AND CASE WHEN tool_order.work_order_id IS NOT NULL THEN state.work_order_id = tool_order.work_order_id
          ELSE NOT EXISTS (SELECT 1 FROM store.in_house_tool_orders own WHERE own.work_order_id = state.work_order_id
            AND own.item_type_id = tool_order.item_type_id AND own.production_floor_code = tool_order.production_floor_code
            AND own.status <> 'CANCELLED' AND own.ordered_at >= tool_order.ordered_at) END
      ORDER BY event.occurred_at, event.id LIMIT 1
    ) made_in ON true
    WHERE tool_order.organization_id = $1 AND tool_order.status = 'OPEN'
  `, [organizationId])
  for (const { assetCode, makeModel, floorCode, madeIn, orderedAt, workOrderId, jobCard, ownPieceJobCards } of making.rows) {
    const total = totals.get(assetCode) ?? newTotal(assetCode, makeModel)
    if (workOrderId && jobCard) total.ownPieces.set(floorCode, [...(total.ownPieces.get(floorCode) ?? []), { workOrderId, jobCard, madeIn }])
    else total.making.set(floorCode, { madeIn, ownPieceJobCards,
      inUnit: (arrivals.get(`${assetCode}|${floorCode}`) ?? []).some(madeAt => madeAt < orderedAt.getTime()) })
    totals.set(assetCode, total)
  }
  return totals
}

export type ToolingWhereabouts = {
  assetCode: string; makeModel: string
  /** Name for screens, such as "CT01 die". */
  toolName: string
  /** Where the piece nearest to use is, such as "at supplier for renewal". */
  whereabouts: string
}

/** Every tool a route needs, and where its pieces are, for the jobs of a unit that has none to use. */
export async function readToolingWhereabouts(client: Pick<PoolClient, "query">, organizationId: string): Promise<ToolingWhereabouts[]> {
  return (await client.query<ToolingWhereabouts>(`
    SELECT upper(trim(item.type_code)) AS "assetCode", make_model.name AS "makeModel",
      concat_ws(' ', make_model.name, lower(substring(trim(item.asset_subcategory) from '[^ /]+$'))) AS "toolName",
      COALESCE((SELECT CASE
          WHEN asset.status IN ('AVAILABLE', 'ASSIGNED') THEN 'at ' || COALESCE(
            CASE WHEN asset.current_holder_type = 'STORE' THEN store.name END,
            asset.current_holder_name, asset.current_holder_reference, store.name, 'another unit')
          WHEN asset.status = 'BROKEN' THEN 'broken'
          WHEN request.kind = 'NEW' THEN CASE WHEN request.status = 'AT_VENDOR'
            THEN 'new piece back at supplier for correction' ELSE 'new piece waiting for sample check' END
          WHEN request.status = 'AT_VENDOR' THEN 'at supplier for renewal'
          WHEN request.status = 'RETURNED' THEN 'back from renewal, waiting for final check'
          WHEN request.id IS NOT NULL THEN 'renewal not OK, to be sent again'
          ELSE 'under repair' END
        FROM store.assets asset
        LEFT JOIN store.accountable_stores store ON store.id = asset.accountable_store_id
        LEFT JOIN LATERAL (SELECT renewal.id, renewal.kind, renewal.status FROM store.renewal_requests renewal
          WHERE renewal.asset_id = asset.id AND renewal.status NOT IN ('REJECTED', 'COMPLETED', 'CANCELLED')
          ORDER BY renewal.created_at DESC LIMIT 1) request ON true
        WHERE asset.item_type_id = item.id AND asset.status IN ('AVAILABLE', 'ASSIGNED', 'UNDER_MAINTENANCE', 'BROKEN')
        ORDER BY asset.status IN ('AVAILABLE', 'ASSIGNED') DESC, asset.status = 'UNDER_MAINTENANCE' DESC,
          request.status = 'RETURNED' DESC NULLS LAST, asset.asset_code LIMIT 1), 'no piece in stock') AS "whereabouts"
    FROM store.item_types item
    JOIN store.make_models make_model ON make_model.id = item.make_model_id
    WHERE item.organization_id = $1 AND item.active AND item.tracking_mode = 'SERIALIZED'
      AND EXISTS (SELECT 1 FROM manufacturing.operation_tooling tool WHERE tool.organization_id = $1 AND tool.active
        AND upper(trim(tool.tool_code)) = upper(trim(item.type_code)))
    ORDER BY 1`, [organizationId])).rows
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
  const occupied = await readToolingOccupancy(client, input.organizationId, input)
  for (const { code } of required.rows) {
    const tool = allocations.get(code)
    // A job with its own piece uses that one; every other job shares the rest.
    const own = tool?.ownPieces.get(input.floorCode)?.some(piece => piece.workOrderId === input.workOrderId) ? input.workOrderId : null
    const quantity = own ? 1 : toolingCapacityOnFloor(tool, input.floorCode)
    const busy = occupied.find(row => row.assetCode === code && row.floorCode === input.floorCode && row.ownWorkOrderId === own)?.occupiedQuantity ?? 0
    if (quantity <= busy) throw new Error(`Tooling ${code}: ${quantity} allocated to this department, ${busy} occupied. Stop/complete the holding setup or request another usable unit from Store.`)
  }
}
