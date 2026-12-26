-- Five Record Use entries were saved with a decimal slip on items counted in No.
-- The Store confirmed the pieces really used on 2026-12-26. Correct the entry and
-- its stock movement together, and keep the old figure in the remark.
DO $$
DECLARE
  correction record;
  operation record;
  changed integer;
BEGIN
  FOR correction IN
    SELECT * FROM (VALUES
      ('C010', DATE '2026-12-15', 5.999, 6),
      ('C025', DATE '2026-12-15', 0.998, 1),
      ('C011', DATE '2026-12-16', 0.001, 1),
      ('C036', DATE '2026-12-17', 0.002, 1),
      ('C002', DATE '2026-12-24', 0.001, 1)
    ) AS entry(type_code, entered_on, wrong_quantity, used_quantity)
  LOOP
    FOR operation IN
      SELECT stock_operation.id
      FROM store.department_stock_operations stock_operation
      JOIN store.item_types item ON item.id = stock_operation.item_type_id
      WHERE item.type_code = correction.type_code AND item.unit = 'No.'
        AND stock_operation.operation_type = 'CONSUMPTION'
        AND stock_operation.quantity = correction.wrong_quantity
        AND (stock_operation.created_at AT TIME ZONE 'Asia/Kolkata')::date = correction.entered_on
    LOOP
      UPDATE store.stock_movements
      SET quantity = -correction.used_quantity,
        remark = concat_ws(' | ', NULLIF(remark, ''),
          'Quantity corrected from ' || correction.wrong_quantity || ' to ' || correction.used_quantity)
      WHERE department_stock_operation_id = operation.id
        AND quantity = -correction.wrong_quantity;
      GET DIAGNOSTICS changed = ROW_COUNT;
      IF changed <> 1 THEN
        RAISE EXCEPTION 'Expected one stock movement for % use entry %, found %',
          correction.type_code, operation.id, changed;
      END IF;

      UPDATE store.department_stock_operations
      SET quantity = correction.used_quantity,
        remark = concat_ws(' | ', NULLIF(remark, ''),
          'Quantity corrected from ' || correction.wrong_quantity || ' to ' || correction.used_quantity)
      WHERE id = operation.id;
    END LOOP;
  END LOOP;
END $$;
