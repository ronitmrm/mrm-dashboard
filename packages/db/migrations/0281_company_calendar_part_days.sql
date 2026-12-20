-- Part Day: a working day where some shifts are off and/or work stops early
-- (e.g. Shift C off and work stops at 21:00, so CNC Shift B ends at 9 PM).
ALTER TABLE recruitment.company_calendar_days DROP CONSTRAINT company_calendar_days_kind_check;
ALTER TABLE recruitment.company_calendar_days
  ADD CONSTRAINT company_calendar_days_kind_check
    CHECK (kind IN ('WEEKLY_OFF', 'HOLIDAY', 'VACATION', 'WORKING_DAY', 'PART_DAY')),
  ADD COLUMN shifts_off text[] NOT NULL DEFAULT '{}'
    CHECK (shifts_off <@ ARRAY['A', 'B', 'C', 'General']::text[]),
  -- India time on that date.
  ADD COLUMN work_stops_at time,
  ADD CONSTRAINT company_calendar_days_part_day_check
    CHECK ((kind = 'PART_DAY') = (cardinality(shifts_off) > 0 OR work_stops_at IS NOT NULL));
