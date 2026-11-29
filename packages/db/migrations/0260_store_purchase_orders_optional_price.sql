-- A Store PO line can be ordered before a price is agreed.
-- The price actually paid is entered on each receipt line.
ALTER TABLE store.purchase_order_lines
  ALTER COLUMN unit_price DROP NOT NULL;
