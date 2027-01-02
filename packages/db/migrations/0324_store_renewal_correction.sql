-- A fault found after a completed renewal sends the unit back to the supplier on the
-- same request and PO. FAULT keeps who sent it back and why, after that trip's final check.
ALTER TABLE store.renewal_checks
  DROP CONSTRAINT renewal_checks_stage_check,
  ADD CONSTRAINT renewal_checks_stage_check CHECK (stage IN ('FIRST', 'FINAL', 'FAULT'));
