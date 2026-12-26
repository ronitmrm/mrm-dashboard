-- A New Item Request sent by mistake can be cancelled by Store with a reason.
ALTER TABLE store.code_requests
  ADD COLUMN cancellation_reason text,
  DROP CONSTRAINT code_requests_status_check,
  ADD CONSTRAINT code_requests_status_check
    CHECK (status IN ('Pending', 'Existing Code Found', 'Code Created', 'Closed', 'Cancelled')),
  ADD CONSTRAINT code_requests_cancellation_reason_check
    CHECK (status <> 'Cancelled' OR length(btrim(coalesce(cancellation_reason, ''))) > 0);
