-- Drawing History moves to ISO Document as the Master List of Drawings
-- (MRM-QA-003): all units on one row, with remarks per drawing revision.
CREATE TABLE catalog.drawing_register_remarks (
  drawing_revision_id uuid PRIMARY KEY REFERENCES catalog.drawing_revisions(id),
  remarks text NOT NULL DEFAULT '' CHECK (length(remarks) <= 500),
  updated_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON catalog.drawing_register_remarks TO mrmpl_web;
GRANT SELECT ON catalog.drawing_register_remarks TO mrmpl_worker, mrmpl_reporting;

-- The list records quantities; the storage location is now optional.
ALTER TABLE catalog.printed_drawing_holdings
  DROP CONSTRAINT printed_drawing_holdings_check;

UPDATE identity.permissions
SET name = 'View Master List of Drawings',
  description = 'Open the Master List of Drawings, drawing files and Excel download.',
  updated_at = now()
WHERE key = 'pricing.drawing_history.read';

UPDATE identity.permissions
SET name = 'Edit Master List of Drawings',
  description = 'Save laminated drawing quantities and remarks.',
  updated_at = now()
WHERE key = 'pricing.drawing_history.update';
