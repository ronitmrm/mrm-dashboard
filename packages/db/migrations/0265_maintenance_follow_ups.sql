-- Follow-up notes on open Breakdowns and Running Issues, so the maintenance
-- team can track what was done or chased next. A note stays with the record
-- when a Running Issue is converted to a Breakdown (same row in both cases).
-- asset_breakdown_id has no foreign key: store.asset_breakdowns is owned by
-- neondb_owner on some databases, so the migration role cannot reference it.
-- The repository checks the breakdown exists before inserting.
CREATE TABLE maintenance.follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  machine_task_id uuid REFERENCES maintenance.tasks(id) ON DELETE CASCADE,
  asset_breakdown_id uuid,
  note text NOT NULL CHECK (length(btrim(note)) > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  CHECK (num_nonnulls(machine_task_id, asset_breakdown_id) = 1)
);
CREATE INDEX maintenance_follow_ups_machine_task_idx
  ON maintenance.follow_ups (machine_task_id, created_at) WHERE machine_task_id IS NOT NULL;
CREATE INDEX maintenance_follow_ups_asset_breakdown_idx
  ON maintenance.follow_ups (asset_breakdown_id, created_at) WHERE asset_breakdown_id IS NOT NULL;

GRANT SELECT, INSERT ON maintenance.follow_ups TO mrmpl_web;
GRANT SELECT ON maintenance.follow_ups TO mrmpl_worker, mrmpl_reporting;
