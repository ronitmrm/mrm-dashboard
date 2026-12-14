-- A store request may name an item that is not in the catalogue yet, as plain text.
ALTER TABLE store.store_item_requests
  ALTER COLUMN item_type_id DROP NOT NULL,
  ADD COLUMN item_text text,
  ADD CONSTRAINT store_item_requests_item_check CHECK (
    (item_type_id IS NOT NULL) <> (nullif(btrim(item_text), '') IS NOT NULL)
  );
