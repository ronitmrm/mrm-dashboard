-- The time a person leaves the staff quarters: entered with the leaving date, or when HR confirms they left. Kept in history.
ALTER TABLE recruitment.quarters_stays ADD COLUMN out_time time;
