-- An HOD asks for a document of their department; the Design & Engineering HOD
-- makes it. Progress after that is read from the document itself.
CREATE TABLE quality.document_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  document_type text NOT NULL
    CHECK (document_type IN ('controlled-document', 'sop', 'policy', 'work-instruction')),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
  department text NOT NULL CHECK (length(btrim(department)) > 0),
  details text NOT NULL CHECK (length(btrim(details)) BETWEEN 1 AND 2000),
  requested_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  requested_by_name text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  -- branding.documents has another owner in production, so no foreign key.
  document_id uuid UNIQUE,
  declined_at timestamptz,
  declined_by_name text,
  decline_reason text,
  CHECK (document_id IS NULL OR declined_at IS NULL),
  CHECK ((declined_at IS NULL) = (decline_reason IS NULL))
);
CREATE INDEX document_requests_register_idx
  ON quality.document_requests (organization_id, requested_at DESC);

GRANT SELECT, INSERT, UPDATE ON quality.document_requests TO mrmpl_web;
GRANT SELECT ON quality.document_requests TO mrmpl_reporting;
