-- Which revision of the format (MRM-QA-122, MRM-QA-123) a certificate was made on.
-- Null for certificates made before the formats had revisions.
ALTER TABLE quality.customer_certificates
  ADD COLUMN form_revision integer CHECK (form_revision >= 0);
