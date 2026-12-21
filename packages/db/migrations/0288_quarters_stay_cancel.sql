-- A person given a room and an In Slip who never came. The entry is kept for the record but no longer counts:
-- not in the room, not on the slip, no accommodation in salary.
ALTER TABLE recruitment.quarters_stays
  ADD COLUMN cancelled_on date,
  ADD COLUMN cancel_reason text NOT NULL DEFAULT '';
