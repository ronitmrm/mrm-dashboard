import type { Pool, PoolClient } from "pg"
import { finalSetupJoinSql } from "./finished-goods"
import type { ProductionFloorCode } from "./production-floors"
import { readToolingAllocations, readToolingOccupancy, requiredToolingCodes, toolingCapacityOnFloor, type InHouseToolMadeIn } from "./tooling-availability"
import { hasToolingToMake } from "./tooling-requirement"

export type ToolingShortageRow = {
  jobCard: string
  partCode: string
  optionNumber: string
  setup: number
  setupName: string
  rmReceived: boolean
  /** Store code of the tool; null when Tooling Master still says TO MAKE. */
  tool: string | null
  category: string
  subcategory: string
  size: string
  state: "elsewhere" | "ordered" | "not_ordered" | "to_make"
  /** Stores or units holding the usable pieces that are not in this unit. */
  places: string[]
  orders: string[]
  /** Pieces that exist but cannot be used: broken, or at repair, renewal or sample check. */
  unusable: number
}

/** A tool this unit is making itself. It stays listed until the planner confirms it is made. */
export type InHouseToolOrder = {
  id: string
  tool: string
  category: string
  subcategory: string
  size: string
  orderedAt: string
  orderedBy: string
  /** The setting this tool was made in; null until that setting is finished. Kept until the tool is marked. */
  madeIn: InHouseToolMadeIn | null
  /** A job is holding the tool on a machine now, from its setting until Item Complete. */
  onMachine: boolean
  /** A usable piece reached the unit some other way; the order is no longer needed. */
  inUnit: boolean
  /** Open jobs that still need the tool. */
  jobs: Array<Pick<ToolingShortageRow, "jobCard" | "partCode" | "setup"> & {
    workOrderId: string
    /** The planner can have a second piece made for this job, so it does not wait for this one. */
    canHaveOwn: boolean
  }>
  /** Set when this is an extra piece for one Job Card only. */
  forJobCard: string | null
  /** An extra piece not started yet, while the shared tool is still being made: the job can go back to sharing. */
  canShare: boolean
}

type Setup = Pick<ToolingShortageRow, "jobCard" | "partCode" | "optionNumber" | "setup" | "setupName" | "rmReceived"> & {
  workOrderId: string
  onMachine: boolean
  tooling: Record<string, unknown>
  remainingSetups: Array<Record<string, unknown>> | null
}

/**
 * Every tool an open Job Card of this unit still needs and the unit has no usable piece of,
 * and the tools the unit is making itself.
 * In the missing list, finished setups, setups already on a machine (their tool is there) and tools
 * lying with an outside vendor (the vendor does that work) are left out.
 */
export async function readToolingShortages(
  executor: Pick<Pool | PoolClient, "query">,
  input: { organizationId: string; floor: ProductionFloorCode }
): Promise<{ shortages: ToolingShortageRow[]; inHouse: InHouseToolOrder[]; racks: Array<{ id: string; name: string }> }> {
  const setups = (await executor.query<Setup>(
    `WITH open_orders AS (
       SELECT work_order.id, work_order.organization_id, work_order.job_card_number, work_order.item_id,
         work_order.ordered_quantity, current_route.id AS route_id
       FROM manufacturing.work_orders work_order
       ${finalSetupJoinSql("work_order", "$2")}
       WHERE work_order.organization_id = $1 AND work_order.status NOT IN ('Cancelled', 'Rejected')
         AND final_setup.id IS NOT NULL
         AND NOT COALESCE((SELECT bool_and(state.stage = 'item_complete')
           FROM manufacturing.shop_floor_setup_state state
           WHERE state.work_order_id = work_order.id AND state.operation_setup_id = final_setup.id), false)
         -- Nothing is left to make once the order is dispatched (old Job Cards have no pieces recorded).
         AND NOT EXISTS (SELECT 1 FROM manufacturing.dispatch_approval_events dispatch
           WHERE dispatch.work_order_id = work_order.id AND dispatch.decision = 'approved' AND dispatch.reversed_at IS NULL
           HAVING count(*) > 0 AND (bool_or(dispatch.quantity IS NULL) OR sum(dispatch.quantity) >= work_order.ordered_quantity))
     )
     SELECT COALESCE(progress.on_machine, false) AS "onMachine", open_orders.id AS "workOrderId", open_orders.job_card_number AS "jobCard", item.uid AS "partCode", route.route_code AS "optionNumber",
       setup.setup_number AS "setup", COALESCE(setup.operation_name, '') AS "setupName",
       EXISTS (SELECT 1 FROM manufacturing.raw_material_receipts receipt
         WHERE receipt.organization_id = $1 AND receipt.reversed_at IS NULL
           AND lower(receipt.job_card_number) = lower(open_orders.job_card_number)) AS "rmReceived",
       tooling.source_payload AS "tooling",
       (SELECT change.source_payload->'remainingSetups' FROM manufacturing.route_change_events change
         WHERE change.work_order_id = open_orders.id AND change.reversed_at IS NULL
         ORDER BY change.occurred_at DESC, change.id DESC LIMIT 1) AS "remainingSetups"
     FROM open_orders
     JOIN catalog.items item ON item.id = open_orders.item_id
     JOIN manufacturing.route_options route ON route.id = open_orders.route_id
     JOIN manufacturing.operation_setups setup ON setup.route_option_id = open_orders.route_id AND setup.active
     JOIN LATERAL (SELECT tool.source_payload FROM manufacturing.operation_tooling tool
       WHERE tool.operation_setup_id = setup.id AND tool.active AND tool.source_payload IS NOT NULL
       ORDER BY tool.updated_at DESC, tool.id DESC LIMIT 1) tooling ON true
     LEFT JOIN LATERAL (SELECT bool_and(state.stage = 'item_complete') AS finished, bool_or(state.active AND state.stage IN
           ('presetting', 'setting', 'quality_approval', 'trial_pieces', 'trial_approval', 'operator_started')) AS on_machine
         FROM manufacturing.shop_floor_setup_state state
         WHERE state.work_order_id = open_orders.id AND state.operation_setup_id = setup.id) progress ON true
     WHERE NOT COALESCE(progress.finished, false)
       AND COALESCE((SELECT sum(entry.quantity_good) FROM manufacturing.production_entries entry
         WHERE entry.work_order_id = open_orders.id AND entry.operation_setup_id = setup.id
           AND entry.reversed_at IS NULL), 0) < open_orders.ordered_quantity
     ORDER BY "rmReceived" DESC, open_orders.job_card_number, setup.sequence`,
    [input.organizationId, input.floor]
  )).rows.filter(({ setup, remainingSetups }) => {
    // After a route change only the setups the planner kept are still to be made.
    if (!Array.isArray(remainingSetups) || !remainingSetups.length) return true
    return remainingSetups.some((row) => Number(row.setupNumber ?? row.setupNo) === setup
      && row.plan !== false && Number(row.quantity ?? row.qty ?? row.remainingQty) > 0)
  })

  const allocations = await readToolingAllocations(executor, input.organizationId)
  const ownPiece = (code: string, workOrderId: string | null) =>
    allocations.get(code)?.ownPieces.get(input.floor)?.find(piece => piece.workOrderId === workOrderId)
  const missing = (code: string, workOrderId: string) =>
    !toolingCapacityOnFloor(allocations.get(code), input.floor) && !ownPiece(code, workOrderId)
  const waiting = setups.filter(({ onMachine }) => !onMachine)
  const codes = [...new Set(waiting.flatMap(({ tooling, workOrderId }) =>
    requiredToolingCodes(tooling).filter(code => missing(code, workOrderId))))]
  const tools = new Map((await executor.query<{
    code: string; category: string; subcategory: string; size: string; places: string[]; withVendor: boolean; unusable: number; orders: string[]
  }>(
    `SELECT upper(trim(item.type_code)) AS "code", item.asset_category AS "category", item.asset_subcategory AS "subcategory",
       make_model.name AS "size",
       COALESCE((SELECT array_agg(DISTINCT CASE WHEN asset.current_holder_type = 'STORE' THEN store.name
             ELSE COALESCE(asset.current_holder_name, asset.current_holder_reference, store.name) END)
           FILTER (WHERE asset.status IN ('AVAILABLE', 'ASSIGNED') AND asset.current_holder_type <> 'VENDOR')
         FROM store.assets asset LEFT JOIN store.accountable_stores store ON store.id = asset.accountable_store_id
         WHERE asset.item_type_id = item.id), '{}') AS "places",
       EXISTS (SELECT 1 FROM store.assets asset WHERE asset.item_type_id = item.id
         AND asset.status IN ('AVAILABLE', 'ASSIGNED') AND asset.current_holder_type = 'VENDOR') AS "withVendor",
       (SELECT count(*) FROM store.assets asset WHERE asset.item_type_id = item.id
         AND asset.status IN ('UNDER_MAINTENANCE', 'BROKEN'))::int AS "unusable",
       COALESCE((SELECT array_agg(DISTINCT purchase_order.order_number)
         FROM store.purchase_order_lines line
         JOIN store.purchase_orders purchase_order ON purchase_order.id = line.purchase_order_id
         WHERE line.item_type_id = item.id AND purchase_order.order_type = 'GOODS'
           AND purchase_order.status IN ('Open', 'Partially Received') AND purchase_order.issuance_state = 'issued'
           AND line.ordered_quantity > line.received_quantity + line.cancelled_quantity), '{}') AS "orders"
     FROM store.item_types item JOIN store.make_models make_model ON make_model.id = item.make_model_id
     WHERE item.organization_id = $1 AND upper(trim(item.type_code)) = ANY($2::text[])`,
    [input.organizationId, codes]
  )).rows.map((row) => [row.code, row]))

  const orders = (await executor.query<Pick<InHouseToolOrder, "id" | "tool" | "category" | "subcategory" | "size" | "orderedAt" | "orderedBy" | "forJobCard"> & { workOrderId: string | null }>(
    `SELECT tool_order.id, upper(trim(item.type_code)) AS "tool", item.asset_category AS "category",
       item.asset_subcategory AS "subcategory", make_model.name AS "size",
       tool_order.ordered_at::text AS "orderedAt", COALESCE(actor.name, '') AS "orderedBy",
       tool_order.work_order_id AS "workOrderId", own_job.job_card_number AS "forJobCard"
     FROM store.in_house_tool_orders tool_order
     JOIN store.item_types item ON item.id = tool_order.item_type_id
     JOIN store.make_models make_model ON make_model.id = item.make_model_id
     LEFT JOIN identity.users actor ON actor.id = tool_order.ordered_by_user_id
     LEFT JOIN manufacturing.work_orders own_job ON own_job.id = tool_order.work_order_id
     WHERE tool_order.organization_id = $1 AND tool_order.production_floor_code = $2 AND tool_order.status = 'OPEN'
     ORDER BY "tool", tool_order.work_order_id IS NOT NULL, tool_order.ordered_at`,
    [input.organizationId, input.floor]
  )).rows
  const occupancy = orders.length ? await readToolingOccupancy(executor, input.organizationId) : []
  const inHouse = orders.map(({ workOrderId: ownWorkOrderId, ...order }): InHouseToolOrder => {
    const shared = allocations.get(order.tool)?.making.get(input.floor)
    const madeIn = (ownWorkOrderId ? ownPiece(order.tool, ownWorkOrderId)?.madeIn : shared?.madeIn) ?? null
    const holders = occupancy.filter(row => row.assetCode === order.tool && row.floorCode === input.floor
      && row.ownWorkOrderId === ownWorkOrderId).flatMap(row => row.jobCards)
    // Jobs that made their own piece hold that one, not the shared tool.
    const onMachine = holders.some(job => ownWorkOrderId || !shared?.ownPieceJobCards.includes(job))
    const users = setups.filter(({ tooling, workOrderId, jobCard }) => requiredToolingCodes(tooling).includes(order.tool)
      && (ownWorkOrderId ? workOrderId === ownWorkOrderId : !shared?.ownPieceJobCards.includes(jobCard)))
    const jobCount = new Set(users.map(({ workOrderId }) => workOrderId)).size
    return { ...order, madeIn, onMachine,
      inUnit: !ownWorkOrderId && Boolean(shared?.inUnit),
      canShare: Boolean(ownWorkOrderId && shared && !shared.inUnit && !madeIn && !onMachine),
      jobs: users.map(({ jobCard, partCode, setup, workOrderId }, index) => ({ jobCard, partCode, setup, workOrderId,
        canHaveOwn: !ownWorkOrderId && !shared?.inUnit && madeIn?.jobCard !== jobCard && !holders.includes(jobCard)
          // One job must be left to make the shared tool, unless that is already happening.
          && (Boolean(madeIn) || onMachine || jobCount > 1)
          && users.findIndex(user => user.workOrderId === workOrderId) === index })),
    }
  })
  const racks = orders.length ? (await executor.query<{ id: string; name: string }>(
    `SELECT location.id, location.name FROM store.locations location
     JOIN store.accountable_stores unit ON unit.id = location.accountable_store_id
     WHERE unit.organization_id = $1 AND unit.kind = 'PRODUCTION' AND unit.production_floor_code = $2
       AND location.active AND location.location_type = 'STORE' AND location.id <> unit.default_location_id
     ORDER BY location.name`,
    [input.organizationId, input.floor]
  )).rows : []

  const shortages = waiting.flatMap(({ tooling, jobCard, partCode, optionNumber, setup, setupName, rmReceived, workOrderId }) => {
    const base = { jobCard, partCode, optionNumber, setup, setupName, rmReceived }
    const rows = requiredToolingCodes(tooling).filter(code => missing(code, workOrderId)).flatMap((code): ToolingShortageRow[] => {
      const tool = tools.get(code)
      if (tool?.withVendor && !tool.places.length) return []
      const places = tool?.places ?? []
      const orders = tool?.orders ?? []
      return [{ ...base, tool: code, category: tool?.category ?? "", subcategory: tool?.subcategory ?? "", size: tool?.size ?? "", places, orders, unusable: tool?.unusable ?? 0,
        state: places.length ? "elsewhere" : orders.length ? "ordered" : "not_ordered" }]
    })
    if (hasToolingToMake(tooling))
      rows.push({ ...base, tool: null, category: "", subcategory: "", size: "", places: [], orders: [], unusable: 0, state: "to_make" })
    return rows
  })
  return { shortages, inHouse, racks }
}
