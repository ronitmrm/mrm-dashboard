-- Leaving works like joining: HR enters the leaving date (and prints the Out Slip) first, and confirms when the
-- person has really gone. Until then they are still inside: the bed is held and out_date stays blank.
ALTER TABLE recruitment.quarters_stays
  ADD COLUMN leaving_date date,
  ADD COLUMN leaving_reason text NOT NULL DEFAULT '',
  ADD CONSTRAINT quarters_stays_leaving_after_in CHECK (leaving_date IS NULL OR leaving_date >= in_date);
