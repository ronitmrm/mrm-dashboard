-- Rejected renewal requests now leave a RENEWAL row (result REJECTED) in the
-- unit's Service History. Backfill the ones rejected before this change.
DO $$
DECLARE
  rejected record;
  record_id uuid;
BEGIN
  FOR rejected IN
    SELECT request.id, request.organization_id, request.asset_id, request.reason,
      check_row.checked_by, check_row.remark, check_row.created_by_user_id,
      (check_row.checked_at AT TIME ZONE 'Asia/Kolkata')::date AS rejected_on
    FROM store.renewal_requests request
    JOIN LATERAL (
      SELECT * FROM store.renewal_checks renewal_check
      WHERE renewal_check.request_id = request.id AND renewal_check.stage = 'FIRST'
      LIMIT 1
    ) check_row ON true
    WHERE request.status = 'REJECTED' AND request.maintenance_record_id IS NULL
  LOOP
    INSERT INTO store.asset_maintenance_records (organization_id, asset_id,
      maintenance_type, completed_on, completed_by, work_done, result, remark,
      created_by_user_id)
    VALUES (rejected.organization_id, rejected.asset_id, 'RENEWAL', rejected.rejected_on,
      rejected.checked_by, format('Renewal rejected: %s', coalesce(rejected.remark, '')),
      'REJECTED', format('Request reason: %s', rejected.reason), rejected.created_by_user_id)
    RETURNING id INTO record_id;
    UPDATE store.renewal_requests SET maintenance_record_id = record_id
    WHERE id = rejected.id;
  END LOOP;
END $$;
