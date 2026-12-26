import type { Pool, PoolClient } from "pg"
import { finalSetupJoinSql } from "./finished-goods"

export type FinishedShortRow = {
  workOrderId: string
  jobCard: string
  partCode: string
  unit: string
  finalSetup: number
  ordered: number
  good: number
  rejected: number
  rejectedBySetup: Record<string, number> | null
  requiredRmKg: number | null
  receivedRmKg: number
  rmShortReason: string | null
  completedAt: string
  reason: string | null
  reasonBy: string | null
  reasonAt: string | null
}

/**
 * Job Cards whose last setup was marked Item Complete (every machine on it)
 * with more than 10 good pieces fewer than the order quantity, finished on/after `oldest`.
 * Shortages of 10 pcs or less are left out.
 */
export async function readFinishedShortJobCards(
  executor: Pick<Pool | PoolClient, "query">,
  input: { organizationId: string; floor: string | null; oldest: string }
) {
  const { rows } = await executor.query<FinishedShortRow>(
    `WITH done AS (
       SELECT state.work_order_id, floor.code AS floor_code, state.operation_setup_id,
         bool_and(state.stage = 'item_complete') AS all_complete,
         max(COALESCE(state.completed_at, state.updated_at)) AS completed_at
       FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.route_options route ON route.id = state.route_option_id
       JOIN manufacturing.production_floors floor ON floor.id = route.production_floor_id
       WHERE state.organization_id = $1 AND ($2::text IS NULL OR floor.code = $2)
       GROUP BY 1, 2, 3
     ), final AS (
       SELECT work_order.id AS work_order_id, done.floor_code, final_setup.id AS setup_id,
         final_setup.setup_number, done.completed_at
       FROM done
       JOIN manufacturing.work_orders work_order ON work_order.id = done.work_order_id
       ${finalSetupJoinSql("work_order", "done.floor_code")}
       WHERE done.all_complete AND final_setup.id = done.operation_setup_id
         AND work_order.status <> 'Cancelled' AND done.completed_at >= $3::date
     ), output AS (
       SELECT entry.work_order_id, entry.operation_setup_id,
         sum(entry.quantity_good) AS good, sum(entry.quantity_rejected) AS rejected
       FROM manufacturing.production_entries entry
       WHERE entry.reversed_at IS NULL
         AND entry.work_order_id IN (SELECT work_order_id FROM final)
       GROUP BY 1, 2
     )
     SELECT work_order.id AS "workOrderId", work_order.job_card_number AS "jobCard",
       item.uid AS "partCode", final.floor_code AS "unit", final.setup_number AS "finalSetup",
       work_order.ordered_quantity::float8 AS "ordered",
       COALESCE(final_output.good, 0)::float8 AS "good",
       (SELECT COALESCE(sum(output.rejected), 0) FROM output
         WHERE output.work_order_id = work_order.id)::float8 AS "rejected",
       (SELECT jsonb_object_agg(setup.setup_number, output.rejected) FROM output
         JOIN manufacturing.operation_setups setup ON setup.id = output.operation_setup_id
         WHERE output.work_order_id = work_order.id AND output.rejected > 0) AS "rejectedBySetup",
       NULLIF(work_order.source_payload->>'requiredRmKg', '')::float8 AS "requiredRmKg",
       (SELECT COALESCE(sum(receipt.quantity_kg), 0) FROM manufacturing.raw_material_receipts receipt
         WHERE receipt.organization_id = work_order.organization_id AND receipt.reversed_at IS NULL
           AND lower(receipt.job_card_number) = lower(work_order.job_card_number))::float8 AS "receivedRmKg",
       work_order.source_payload->'rmShortAcceptance'->>'reason' AS "rmShortReason",
       final.completed_at::text AS "completedAt",
       work_order.source_payload->'finishedShortReason'->>'reason' AS "reason",
       COALESCE(actor.name, work_order.source_payload->'finishedShortReason'->>'byName') AS "reasonBy",
       work_order.source_payload->'finishedShortReason'->>'at' AS "reasonAt"
     FROM final
     JOIN manufacturing.work_orders work_order ON work_order.id = final.work_order_id
     JOIN catalog.items item ON item.id = work_order.item_id
     LEFT JOIN output final_output ON final_output.work_order_id = final.work_order_id
       AND final_output.operation_setup_id = final.setup_id
     LEFT JOIN identity.users actor
       ON actor.id::text = work_order.source_payload->'finishedShortReason'->>'by'
     WHERE work_order.ordered_quantity - COALESCE(final_output.good, 0) > 10
     ORDER BY final.completed_at DESC`,
    [input.organizationId, input.floor, input.oldest]
  )
  return rows
}

export type FinishedShortRepeat = {
  unit: string
  partCode: string
  shortPieces: number
  jobCards: FinishedShortRow[]
}

/**
 * Splits a year of short Job Cards into the planner's list (finished on/after
 * `since`, or still without a reason) and the items short 2 or more times.
 */
export function finishedShortView(rows: FinishedShortRow[], since: string) {
  const byItem = new Map<string, FinishedShortRow[]>()
  for (const row of rows) {
    const key = `${row.unit}|${row.partCode}`
    byItem.set(key, [...(byItem.get(key) ?? []), row])
  }
  const repeats: FinishedShortRepeat[] = [...byItem.values()]
    .filter((jobCards) => jobCards.length >= 2)
    .map((jobCards) => ({
      unit: jobCards[0]!.unit,
      partCode: jobCards[0]!.partCode,
      shortPieces: jobCards.reduce((sum, row) => sum + row.ordered - row.good, 0),
      jobCards,
    }))
    .sort((a, b) => b.jobCards.length - a.jobCards.length
      || b.jobCards[0]!.completedAt.localeCompare(a.jobCards[0]!.completedAt))
  return {
    rows: rows.filter((row) => row.completedAt.slice(0, 10) >= since || !row.reason),
    repeats,
  }
}
