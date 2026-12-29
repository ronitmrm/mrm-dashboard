-- The product workbook import lost the degree sign: "90<U+FFFD> Elbow" is "90° Elbow".
-- Every damaged product has 45 or 90 straight before the character. Released design
-- revision snapshots are locked records and stay as they were.
UPDATE catalog.items
SET description = regexp_replace(description, '(45|90)' || chr(65533), '\1' || chr(176), 'g'),
  source_payload = CASE
    WHEN source_payload ->> 'subcategory' ~ ('(45|90)' || chr(65533))
    THEN jsonb_set(source_payload, '{subcategory}', to_jsonb(regexp_replace(
      source_payload ->> 'subcategory', '(45|90)' || chr(65533), '\1' || chr(176), 'g')))
    ELSE source_payload
  END,
  updated_at = now(), row_version = row_version + 1
WHERE description ~ ('(45|90)' || chr(65533))
  OR source_payload ->> 'subcategory' ~ ('(45|90)' || chr(65533));
