-- An HOD can also ask for a revision of an existing document. One document can
-- be revised for many requests, so only a new document stays unique.
ALTER TABLE quality.document_requests
  ADD COLUMN revises_document_id uuid,
  -- The revision made for the request; its own progress is the request status.
  ADD COLUMN made_revision integer,
  DROP CONSTRAINT document_requests_document_id_key,
  ADD CONSTRAINT document_requests_revision_check CHECK (
    revises_document_id IS NULL
    OR (document_id IS NULL AND made_revision IS NULL)
    OR (document_id = revises_document_id AND made_revision IS NOT NULL)
  );
CREATE UNIQUE INDEX document_requests_new_document_idx
  ON quality.document_requests (document_id) WHERE revises_document_id IS NULL;
