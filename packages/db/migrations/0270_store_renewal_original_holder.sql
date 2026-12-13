-- Who had the Unit ID when it first went for renewal (machine, department, vendor
-- or store), so completing the renewal can hand it back to them.
ALTER TABLE store.renewal_requests
  ADD COLUMN original_holder_type text,
  ADD COLUMN original_holder_reference text,
  ADD COLUMN original_holder_name text;
