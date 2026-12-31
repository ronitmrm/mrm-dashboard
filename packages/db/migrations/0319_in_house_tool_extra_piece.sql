-- A second (third…) piece of a tool the unit is already making, for one Job Card only.
-- work_order_id is empty on the first order, whose tool every Job Card shares.
ALTER TABLE store.in_house_tool_orders
  ADD COLUMN work_order_id uuid REFERENCES manufacturing.work_orders(id);
DROP INDEX store.store_in_house_tool_orders_open_unique;
CREATE UNIQUE INDEX store_in_house_tool_orders_open_unique
  ON store.in_house_tool_orders (organization_id, item_type_id, production_floor_code, work_order_id) NULLS NOT DISTINCT
  WHERE status = 'OPEN';
