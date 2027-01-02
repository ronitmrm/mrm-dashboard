-- Samples are also given to our own departments, on the same challan.
ALTER TABLE store.material_sample_challans
  DROP CONSTRAINT material_sample_challans_party_type_check,
  ADD CONSTRAINT material_sample_challans_party_type_check
    CHECK (party_type IN ('DEPARTMENT', 'SUPPLIER', 'VENDOR', 'OTHER'));
