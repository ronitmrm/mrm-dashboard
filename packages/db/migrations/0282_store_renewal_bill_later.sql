-- A renewal is now completed when its final check is OK (Service History row,
-- unit back with its holder). Cost and supplier bill are entered later.
DO $$
DECLARE
  completed_check text;
BEGIN
  SELECT conname INTO completed_check FROM pg_constraint
  WHERE conrelid = 'store.renewal_requests'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%bill_number%';
  IF completed_check IS NOT NULL THEN
    EXECUTE format('ALTER TABLE store.renewal_requests DROP CONSTRAINT %I', completed_check);
  END IF;
END $$;

ALTER TABLE store.renewal_requests ADD CONSTRAINT renewal_requests_completed_check
  CHECK (status <> 'COMPLETED' OR (maintenance_record_id IS NOT NULL AND completed_on IS NOT NULL));
