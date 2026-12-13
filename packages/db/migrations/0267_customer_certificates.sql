-- Customer Certificates (Certificate of Conformance, PFAS Declaration, ...):
-- QA fills a form, the app renders a branded PDF and keeps the exact bytes
-- given to the customer. Rows are never edited; a correction is a new row.
CREATE TABLE quality.customer_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  kind text NOT NULL CHECK (kind IN ('coc', 'pfas')),
  serial_number integer NOT NULL CHECK (serial_number > 0),
  reference_number text NOT NULL CHECK (length(btrim(reference_number)) > 0),
  document_date date NOT NULL,
  part_number text NOT NULL CHECK (length(btrim(part_number)) > 0),
  po_number text NOT NULL DEFAULT '',
  customer_name text NOT NULL DEFAULT '',
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  pdf_bytes bytea NOT NULL CHECK (octet_length(pdf_bytes) BETWEEN 1 AND 5242880),
  pdf_file_name text NOT NULL,
  pdf_sha256 text NOT NULL,
  created_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, kind, serial_number),
  UNIQUE (organization_id, reference_number)
);
CREATE INDEX customer_certificates_register_idx
  ON quality.customer_certificates (organization_id, created_at DESC);

GRANT SELECT, INSERT ON quality.customer_certificates TO mrmpl_web;
GRANT SELECT ON quality.customer_certificates TO mrmpl_worker, mrmpl_reporting;

INSERT INTO identity.permissions (key, module, name, description) VALUES
  ('iso.customer_certificates.read', 'iso', 'View Customer Certificates',
    'View the Customer Certificate register and download issued PDFs.'),
  ('iso.customer_certificates.write', 'iso', 'Create Customer Certificates',
    'Create Certificates of Conformance and PFAS Declarations.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO identity.role_permissions (role_id, permission_id)
SELECT role.id, permission.id
FROM identity.roles role
JOIN identity.permissions permission ON permission.key IN (
  'iso.customer_certificates.read', 'iso.customer_certificates.write'
)
WHERE role.key IN ('administrator', 'quality-assurance-hod')
ON CONFLICT DO NOTHING;
