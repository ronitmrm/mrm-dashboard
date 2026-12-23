-- New forging dies, trimming punches and trimming plates received against a
-- Purchase Order wait for a Design & Engineering sample check. They use the
-- renewal register with kind = 'NEW':
-- REQUESTED (Main Store sends for samples) -> SAMPLING (department or vendor
-- makes samples) -> COMPLETED, or SAMPLE_FAILED -> AT_VENDOR (supplier
-- corrects it) -> REQUESTED again.
ALTER TABLE store.assets
  DROP CONSTRAINT assets_status_check,
  ADD CONSTRAINT assets_status_check CHECK (status IN (
    'AVAILABLE', 'ASSIGNED', 'UNDER_MAINTENANCE', 'BROKEN', 'SCRAPPED', 'LOST',
    'SAMPLE_CHECK'
  ));

ALTER TABLE store.asset_maintenance_records
  DROP CONSTRAINT asset_maintenance_records_maintenance_type_check,
  ADD CONSTRAINT asset_maintenance_records_maintenance_type_check
    CHECK (maintenance_type IN (
      'MAINTENANCE', 'CALIBRATION', 'BREAKDOWN', 'RENEWAL', 'SAMPLE_CHECK'
    ));

ALTER TABLE store.renewal_requests
  ADD COLUMN kind text NOT NULL DEFAULT 'RENEWAL' CHECK (kind IN ('RENEWAL', 'NEW')),
  DROP CONSTRAINT renewal_requests_status_check,
  ADD CONSTRAINT renewal_requests_status_check CHECK (status IN (
    'REQUESTED', 'REJECTED', 'APPROVED', 'AT_VENDOR', 'RETURNED',
    'PASSED', 'COMPLETED', 'CANCELLED', 'SAMPLING', 'SAMPLE_FAILED'
  )),
  DROP CONSTRAINT renewal_requests_sent_check,
  -- A new unit can pass its first check without ever going back to the supplier.
  ADD CONSTRAINT renewal_requests_sent_check
    CHECK (status NOT IN ('AT_VENDOR', 'RETURNED', 'PASSED', 'COMPLETED')
      OR ((supplier_id IS NOT NULL OR vendor_id IS NOT NULL)
        AND (trips > 0 OR (kind = 'NEW' AND status = 'COMPLETED'))));

DROP INDEX store.store_renewal_requests_one_open_per_asset;
CREATE UNIQUE INDEX store_renewal_requests_one_open_per_asset
  ON store.renewal_requests (asset_id)
  WHERE status NOT IN ('REJECTED', 'COMPLETED', 'CANCELLED');
