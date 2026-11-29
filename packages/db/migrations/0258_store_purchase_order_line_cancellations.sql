-- Part or all of a Purchase Order line can be cancelled, by the supplier or by us.
-- A line is closed when received + cancelled reaches the ordered quantity.

ALTER TABLE store.purchase_order_lines
  ADD COLUMN cancelled_quantity numeric(18,3) NOT NULL DEFAULT 0
    CHECK (cancelled_quantity >= 0),
  ADD CONSTRAINT purchase_order_lines_closed_quantity_check
    CHECK (received_quantity + cancelled_quantity <= ordered_quantity);

CREATE TABLE store.purchase_order_line_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  purchase_order_line_id uuid NOT NULL REFERENCES store.purchase_order_lines(id),
  quantity numeric(18,3) NOT NULL CHECK (quantity > 0),
  cancelled_by_party text NOT NULL CHECK (cancelled_by_party IN ('SUPPLIER', 'COMPANY')),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  cancelled_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL
);
CREATE INDEX store_purchase_order_line_cancellations_line_idx
  ON store.purchase_order_line_cancellations (purchase_order_line_id, created_at);

GRANT SELECT, INSERT ON store.purchase_order_line_cancellations TO mrmpl_web;
GRANT SELECT ON store.purchase_order_line_cancellations TO mrmpl_worker, mrmpl_reporting;
