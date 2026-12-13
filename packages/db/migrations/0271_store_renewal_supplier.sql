-- Renewal dies go to a supplier (Store Masters > Suppliers), not a forging vendor.
-- vendor_id stays for requests already sent to a vendor before this change.
ALTER TABLE store.renewal_requests
  ADD COLUMN supplier_id uuid REFERENCES store.suppliers(id);

ALTER TABLE store.renewal_requests DROP CONSTRAINT renewal_requests_check;
ALTER TABLE store.renewal_requests ADD CONSTRAINT renewal_requests_sent_check
  CHECK (status NOT IN ('AT_VENDOR', 'RETURNED', 'PASSED', 'COMPLETED')
    OR ((supplier_id IS NOT NULL OR vendor_id IS NOT NULL) AND trips > 0));
