-- People are added to a room (and its In Slip) first; HR confirms each one when they really join.
-- Until then the bed is held but nothing counts in salary. Everyone already recorded has joined.
ALTER TABLE recruitment.quarters_stays ADD COLUMN joined_on date;
UPDATE recruitment.quarters_stays SET joined_on = in_date WHERE cancelled_on IS NULL;
