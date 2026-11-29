-- Renewal measurement points use the same fields as Quality Parameter checks:
-- parameter, specification, instrument, tolerance + / -, input type and remark.
-- lower_limit / upper_limit stay as the computed range for numeric points.

ALTER TABLE store.item_type_renewal_points
  ADD COLUMN specification text NOT NULL DEFAULT '',
  ADD COLUMN instrument text NOT NULL DEFAULT '',
  ADD COLUMN tolerance_plus text NOT NULL DEFAULT '',
  ADD COLUMN tolerance_minus text NOT NULL DEFAULT '',
  ADD COLUMN input_type text NOT NULL DEFAULT 'number'
    CHECK (input_type IN ('number', 'text', 'pass_fail')),
  ADD COLUMN remark text NOT NULL DEFAULT '',
  ALTER COLUMN lower_limit DROP NOT NULL,
  ALTER COLUMN upper_limit DROP NOT NULL;

-- Existing min/max points become specification ± half the range.
UPDATE store.item_type_renewal_points
SET specification = trim_scale((lower_limit + upper_limit) / 2)::text,
  tolerance_plus = trim_scale((upper_limit - lower_limit) / 2)::text,
  tolerance_minus = trim_scale((upper_limit - lower_limit) / 2)::text,
  remark = unit;

ALTER TABLE store.item_type_renewal_points DROP COLUMN unit;
