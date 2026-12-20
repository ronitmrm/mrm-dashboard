-- Part Day: a working day where all work stops at a set time (e.g. 21:00, so CNC
-- Shift B ends at 9 PM and Shift C is off). Celebration: a working day with an event.
ALTER TABLE recruitment.company_calendar_days DROP CONSTRAINT company_calendar_days_kind_check;
ALTER TABLE recruitment.company_calendar_days
  ADD CONSTRAINT company_calendar_days_kind_check
    CHECK (kind IN ('WEEKLY_OFF', 'HOLIDAY', 'VACATION', 'WORKING_DAY', 'PART_DAY', 'CELEBRATION')),
  -- India time on that date.
  ADD COLUMN work_stops_at time,
  ADD CONSTRAINT company_calendar_days_part_day_check
    CHECK ((kind = 'PART_DAY') = (work_stops_at IS NOT NULL));
