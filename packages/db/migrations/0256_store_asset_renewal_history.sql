-- Renewal is its own kind of service, kept in the same per-unit history as
-- maintenance, calibration and breakdowns. Renewals are billed by a vendor.
ALTER TABLE store.asset_maintenance_records
  DROP CONSTRAINT asset_maintenance_records_maintenance_type_check,
  ADD CONSTRAINT asset_maintenance_records_maintenance_type_check
    CHECK (maintenance_type IN ('MAINTENANCE', 'CALIBRATION', 'BREAKDOWN', 'RENEWAL')),
  ADD COLUMN bill_number text;
