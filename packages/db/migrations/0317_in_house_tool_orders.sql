-- A tool the unit makes itself, usually while setting its first job. The planner orders it in
-- Planning Control > Tools Missing. While the order is open the plan counts one piece in that
-- unit, so the job is not stopped; confirming the tool as made adds the real piece to stock.
CREATE TABLE store.in_house_tool_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  item_type_id uuid NOT NULL REFERENCES store.item_types(id),
  production_floor_code text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'MADE', 'CANCELLED')),
  ordered_at timestamptz NOT NULL DEFAULT now(),
  ordered_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  closed_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  cancel_reason text,
  existing_stock_entry_id uuid REFERENCES store.existing_stock_entries(id),
  CHECK ((status = 'OPEN') = (closed_at IS NULL)),
  CHECK ((status = 'MADE') = (existing_stock_entry_id IS NOT NULL)),
  CHECK ((status = 'CANCELLED') = (cancel_reason IS NOT NULL))
);
CREATE UNIQUE INDEX store_in_house_tool_orders_open_unique
  ON store.in_house_tool_orders (organization_id, item_type_id, production_floor_code)
  WHERE status = 'OPEN';

GRANT SELECT, INSERT, UPDATE ON store.in_house_tool_orders TO mrmpl_web;
GRANT SELECT ON store.in_house_tool_orders TO mrmpl_worker, mrmpl_reporting;
