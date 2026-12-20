-- The Company Calendar is now the only place to set off days. Uploading or changing it
-- rewrites that year's production Planning Calendar, so the app needs to delete old rows.
GRANT DELETE ON manufacturing.planning_calendar_exceptions TO mrmpl_web;

-- The separate Planning Calendar editor is removed; drop its access rights.
DELETE FROM identity.permissions WHERE key LIKE 'masters.universal.planning_holiday.%';
