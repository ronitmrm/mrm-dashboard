-- The extra RM check was removed on 2026-12-28 and the user asked for what it saved to go too:
-- the compulsory reason and the "Extra RM received" flag. Receipts, kg, dates and POs stay.
UPDATE manufacturing.raw_material_receipts
SET source_payload = source_payload - 'extraRmReason' - 'extraRmFlag',
  updated_at = now(), row_version = row_version + 1
WHERE source_payload ?| ARRAY['extraRmReason', 'extraRmFlag'];
