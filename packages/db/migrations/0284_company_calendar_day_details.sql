-- Longer text about a day (a celebration plan, a holiday note, a notice) that
-- everyone can open and read on the Company Calendar.
ALTER TABLE recruitment.company_calendar_days ADD COLUMN details text NOT NULL DEFAULT '';
