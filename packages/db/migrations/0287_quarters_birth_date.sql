-- Staff quarters keep each person's birth date; the app works out the age from it so it never goes stale.
-- The old age text stays for records that came from the HR Excel without a birth date.
ALTER TABLE recruitment.quarters_stays ADD COLUMN date_of_birth date;
