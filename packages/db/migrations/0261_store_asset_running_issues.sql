-- A Running Issue is a fault on a Unit ID that can still be used.
-- It lives on store.asset_breakdowns so "Start Breakdown" converts it in place.
DO $$
DECLARE check_name text;
BEGIN
  FOR check_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'store.asset_breakdowns'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE store.asset_breakdowns DROP CONSTRAINT %I', check_name);
  END LOOP;
END $$;

ALTER TABLE store.asset_breakdowns
  ADD COLUMN issue_description text,
  ADD COLUMN issue_priority text CHECK (issue_priority IN ('Urgent', 'Normal')),
  ADD COLUMN issue_reported_at timestamptz,
  ADD COLUMN issue_reported_by text,
  ALTER COLUMN reason_code DROP NOT NULL,
  ALTER COLUMN reason_name DROP NOT NULL,
  ADD CONSTRAINT asset_breakdowns_status_check
    CHECK (status IN ('Running Issue', 'In Progress', 'Completed')),
  ADD CONSTRAINT asset_breakdowns_completion_check
    CHECK ((status IN ('Running Issue', 'In Progress') AND completed_at IS NULL)
      OR (status = 'Completed' AND completed_at IS NOT NULL)),
  ADD CONSTRAINT asset_breakdowns_reason_check
    CHECK (issue_description IS NOT NULL
      OR (reason_code IS NOT NULL AND reason_name IS NOT NULL)),
  ADD CONSTRAINT asset_breakdowns_started_reason_check
    CHECK (status <> 'In Progress'
      OR (reason_code IS NOT NULL AND reason_name IS NOT NULL));

CREATE INDEX store_asset_running_issue_open_idx
  ON store.asset_breakdowns (organization_id, issue_reported_at DESC)
  WHERE status = 'Running Issue';
