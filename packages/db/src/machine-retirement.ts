import { randomUUID } from "node:crypto"

import type { PoolClient } from "pg"

import type { ProductionFloorCode } from "./production-floors"

export type MachineRetirement =
  | { action: "scrap" }
  | { action: "shift"; productionFloorCode: ProductionFloorCode; location: string }

type MachineRow = {
  id: string
  active: boolean
  machine_number: string
  production_floor_id: string
  source_payload: Record<string, unknown> | null
}

const openTask = "status NOT IN ('Completed', 'Cancelled')"

/** Stops a machine without touching its history; a shift also opens it in the new unit under the same number. */
export async function retireMachine(
  client: PoolClient,
  input: MachineRetirement & {
    actorUserId?: string | null
    machineId: string
    organizationId: string
    reason: string
  }
) {
  const { rows: [machine] } = await client.query<MachineRow>(
    `SELECT id, active, machine_number, production_floor_id, source_payload
     FROM catalog.machines WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
    [input.machineId, input.organizationId]
  )
  if (!machine?.active) throw new Error("This machine is already removed. Reload the page.")
  // Same lock as starting a session or breakdown, so work cannot begin while the machine is leaving.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('production.session'), hashtext($1))",
    [machine.id]
  )
  const running = await client.query<{ job: string; setup: number }>(
    `SELECT work_order.job_card_number AS job, setup.setup_number AS setup
     FROM (
       SELECT work_order_id, operation_setup_id FROM manufacturing.production_sessions
       WHERE machine_id = $1 AND status = 'open' AND reversed_at IS NULL
       UNION
       SELECT work_order_id, operation_setup_id FROM manufacturing.shop_floor_setup_state
       WHERE machine_id = $1 AND active AND stage <> 'item_complete'
     ) work
     JOIN manufacturing.work_orders work_order ON work_order.id = work.work_order_id
     JOIN manufacturing.operation_setups setup ON setup.id = work.operation_setup_id
     ORDER BY 1, 2`,
    [machine.id]
  )
  if (running.rows.length) {
    const jobs = running.rows.map(({ job, setup }) => `${job} Setup ${setup}`).join(", ")
    throw new Error(
      `${machine.machine_number} still has running work: ${jobs}. Finish it or move it to another machine in Planner Actions first.`
    )
  }

  await client.query(
    `UPDATE catalog.machines SET active = false, updated_by_user_id = $2,
       updated_at = now(), row_version = row_version + 1 WHERE id = $1`,
    [machine.id, input.actorUserId ?? null]
  )

  let newMachineId: string | null = null
  if (input.action === "shift") {
    const location = input.location.trim()
    if (!location) throw new Error("Machine location in the new unit is required.")
    const { rows: [floor] } = await client.query<{ id: string }>(
      "SELECT id FROM manufacturing.production_floors WHERE organization_id = $1 AND code = $2",
      [input.organizationId, input.productionFloorCode]
    )
    if (!floor) throw new Error("Production Unit was not found.")
    if (floor.id === machine.production_floor_id) throw new Error("Select a different Production Unit.")
    const nested = machine.source_payload?.payload
    const payload: Record<string, unknown> = {
      ...(nested && typeof nested === "object" ? nested : machine.source_payload),
      productionFloorCode: input.productionFloorCode,
      location,
    }
    delete payload._id
    // Imported machines also carry the old unit as text; productionFloorCode is the one that counts.
    delete payload.productionUnit
    const { rows: [moved] } = await client.query<{ id: string }>(
      `INSERT INTO catalog.machines (organization_id, production_floor_id, machine_number, name,
         machine_type_id, created_by_user_id, updated_by_user_id, source_system, source_table,
         source_id, source_payload)
       SELECT organization_id, $2, machine_number, name, machine_type_id, $3, $3,
         'mrm-dashboard', 'machine_master', $4, $5 FROM catalog.machines WHERE id = $1
       ON CONFLICT (organization_id, production_floor_id, lower(machine_number)) DO UPDATE
       SET active = true, name = EXCLUDED.name, machine_type_id = EXCLUDED.machine_type_id,
         source_payload = EXCLUDED.source_payload, updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = now(), row_version = catalog.machines.row_version + 1
       RETURNING id`,
      [machine.id, floor.id, input.actorUserId ?? null, randomUUID(), payload]
    )
    newMachineId = moved!.id
    // The machine takes its maintenance and the tools fitted on it along.
    const unit = JSON.stringify({ productionFloorCode: input.productionFloorCode })
    await client.query(
      `UPDATE maintenance.tasks SET source_payload = source_payload || $2::jsonb,
         updated_at = now(), row_version = row_version + 1
       WHERE ${openTask} AND machine_schedule_id IN
         (SELECT id FROM maintenance.machine_schedules WHERE machine_id = $1)`,
      [machine.id, unit]
    )
    await client.query(
      `UPDATE maintenance.machine_schedules SET machine_id = $2,
         source_payload = CASE WHEN source_payload->>'generated' = 'true' THEN source_payload
           ELSE source_payload || $3::jsonb || jsonb_build_object('location', $4::text) END,
         updated_at = now(), row_version = row_version + 1
       WHERE machine_id = $1`,
      [machine.id, newMachineId, unit, location]
    )
    await client.query(
      "UPDATE store.assets SET current_machine_id = $2, updated_at = now() WHERE current_machine_id = $1",
      [machine.id, newMachineId]
    )
  } else {
    await client.query(
      `UPDATE maintenance.tasks SET status = 'Cancelled',
         source_payload = source_payload || '{"status":"Cancelled"}'::jsonb,
         updated_at = now(), row_version = row_version + 1
       WHERE ${openTask} AND machine_schedule_id IN
         (SELECT id FROM maintenance.machine_schedules WHERE machine_id = $1)`,
      [machine.id]
    )
    await client.query(
      `UPDATE maintenance.machine_schedules SET active = false,
         updated_at = now(), row_version = row_version + 1 WHERE machine_id = $1 AND active`,
      [machine.id]
    )
  }

  const { rows: [items] } = await client.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM store.assets WHERE current_machine_id = $1",
    [machine.id]
  )
  await client.query(
    `INSERT INTO audit.events (organization_id, event_type, target_schema, target_table,
       target_id, actor_user_id, reason, before_state, metadata, source_system, source_table, source_id)
     VALUES ($1, $2, 'catalog', 'machines', $3, $4, $5, $6, $7,
       'mrm-dashboard', 'master_data_lifecycle', $8)`,
    [
      input.organizationId,
      input.action === "shift" ? "master_data.machine_shifted" : "master_data.machine_scrapped",
      machine.id, input.actorUserId ?? null, input.reason, machine,
      {
        newMachineId,
        ...(input.action === "shift"
          ? { productionFloorCode: input.productionFloorCode, location: input.location }
          : {}),
      },
      randomUUID(),
    ]
  )
  return { machineNumber: machine.machine_number, storeItems: items!.count }
}
