-- Approving a renewal issues its Purchase Order. The renewal price of an Asset Code
-- at a supplier is kept in the supplier price master, apart from the purchase price.
ALTER TABLE store.supplier_prices
  ADD COLUMN price_type text NOT NULL DEFAULT 'PURCHASE'
    CHECK (price_type IN ('PURCHASE', 'RENEWAL'));

DROP INDEX store.store_supplier_prices_one_active_unique;
CREATE UNIQUE INDEX store_supplier_prices_one_active_unique
  ON store.supplier_prices (organization_id, item_type_id, supplier_id, price_type)
  WHERE active;

-- The PO is a REPAIR order with one unit; it closes when the final check is OK.
ALTER TABLE store.renewal_requests
  ADD COLUMN purchase_order_id uuid UNIQUE REFERENCES store.purchase_orders(id),
  ADD COLUMN bill_remark text;
