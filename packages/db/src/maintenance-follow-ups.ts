import { repositoryPool, type RepositoryPoolOptions } from "./postgres-runtime"

export type MaintenanceFollowUpTarget =
  | { kind: "machine"; taskKey: string }
  | { kind: "asset"; breakdownId: string }

export type MaintenanceFollowUp = {
  createdAt: string
  createdBy: string
  id: string
  note: string
  /** Lower-cased machine task key or asset breakdown id, matching the open-issue row. */
  targetKey: string
}

export function createMaintenanceFollowUpRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)
  return {
    close,

    async organizationIdForCode(code: string) {
      const result = await pool.query<{ id: string }>(
        "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
        [code]
      )
      if (!result.rows[0]) throw new Error("Organization was not found.")
      return result.rows[0].id
    },

    /** Follow-ups of every open Breakdown and Running Issue (machines and assets). */
    async listOpen(organizationId: string) {
      const result = await pool.query<MaintenanceFollowUp>(
        `SELECT follow_up.id, follow_up.note, follow_up.created_by AS "createdBy",
            to_json(follow_up.created_at) #>> '{}' AS "createdAt",
            lower(COALESCE(task.task_key, follow_up.asset_breakdown_id::text)) AS "targetKey"
          FROM maintenance.follow_ups follow_up
          LEFT JOIN maintenance.tasks task ON task.id = follow_up.machine_task_id
          LEFT JOIN store.asset_breakdowns breakdown ON breakdown.id = follow_up.asset_breakdown_id
          WHERE follow_up.organization_id = $1
            AND (task.status IN ('Open', 'In Progress')
              OR breakdown.status IN ('Running Issue', 'In Progress'))
          ORDER BY follow_up.created_at, follow_up.id`,
        [organizationId]
      )
      return result.rows
    },

    async add(input: {
      actorUserId: string
      createdBy: string
      note: string
      organizationId: string
      target: MaintenanceFollowUpTarget
    }) {
      const note = input.note.trim()
      if (!note) throw new Error("Follow-up note is required.")
      const target = input.target.kind === "machine"
        ? await pool.query<{ id: string }>(
          `SELECT id FROM maintenance.tasks WHERE organization_id = $1
            AND lower(task_key) = lower($2) AND status IN ('Open', 'In Progress')
            AND lower(task_type) IN ('breakdown', 'running issue')`,
          [input.organizationId, input.target.taskKey]
        )
        : await pool.query<{ id: string }>(
          `SELECT id FROM store.asset_breakdowns WHERE organization_id = $1
            AND id::text = $2 AND status IN ('Running Issue', 'In Progress')`,
          [input.organizationId, input.target.breakdownId]
        )
      const targetId = target.rows[0]?.id
      if (!targetId) throw new Error("This breakdown or running issue is already closed.")
      const isMachine = input.target.kind === "machine"
      await pool.query(
        `INSERT INTO maintenance.follow_ups (organization_id, machine_task_id,
            asset_breakdown_id, note, created_by, created_by_user_id)
          VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          input.organizationId,
          isMachine ? targetId : null,
          isMachine ? null : targetId,
          note,
          input.createdBy,
          input.actorUserId,
        ]
      )
    },
  }
}
