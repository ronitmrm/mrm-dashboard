-- PF settings HR sets for CTC move from CTC Rates (0285) to their own Salary tabs, one row per
-- April–March year (year_start 2026 = 2026-27). A year without its own row uses the latest earlier year's.
-- Company PF cost = percentages × PF basic, where PF basic = Gross Salary, at most basic_cap.
CREATE TABLE recruitment.pf_basic_caps (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  year_start smallint NOT NULL CHECK (year_start BETWEEN 2026 AND 2100),
  basic_cap numeric(12, 2) NOT NULL CHECK (basic_cap > 0),
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, year_start)
);

CREATE TABLE recruitment.pf_percentages (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  year_start smallint NOT NULL CHECK (year_start BETWEEN 2026 AND 2100),
  -- Company PF: EPS 8.33% + EPF 3.67%.
  employer_pf_percent numeric(5, 2) NOT NULL CHECK (employer_pf_percent BETWEEN 0 AND 100),
  edli_percent numeric(5, 2) NOT NULL CHECK (edli_percent BETWEEN 0 AND 100),
  admin_percent numeric(5, 2) NOT NULL CHECK (admin_percent BETWEEN 0 AND 100),
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, year_start)
);

-- Keep any PF values already saved on CTC Rates.
INSERT INTO recruitment.pf_basic_caps (organization_id, year_start, basic_cap, updated_by, updated_at)
SELECT organization_id, year_start, pf_wage_limit, updated_by, updated_at FROM recruitment.ctc_rates WHERE pf_wage_limit > 0;

INSERT INTO recruitment.pf_percentages (organization_id, year_start, employer_pf_percent, edli_percent, admin_percent, updated_by, updated_at)
SELECT organization_id, year_start, employer_pf_percent, edli_percent, pf_admin_percent, updated_by, updated_at FROM recruitment.ctc_rates;

ALTER TABLE recruitment.ctc_rates
  DROP COLUMN pf_wage_limit,
  DROP COLUMN employer_pf_percent,
  DROP COLUMN edli_percent,
  DROP COLUMN pf_admin_percent;

GRANT SELECT, INSERT, UPDATE ON recruitment.pf_basic_caps, recruitment.pf_percentages TO mrmpl_web;
