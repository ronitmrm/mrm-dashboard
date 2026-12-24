-- Ideal first-piece approval time per route setup, next to the ideal setup time.
-- Blank uses the standard 45 min; Quality needs a reason when the approval takes longer.
ALTER TABLE manufacturing.operation_cycle_standards
  ADD COLUMN quality_approval_minutes numeric(20,8)
    CHECK (quality_approval_minutes IS NULL OR quality_approval_minutes > 0);
