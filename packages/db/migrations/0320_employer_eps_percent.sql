-- Employer PF on Salary → CTC Rates is set as its two parts. employer_pf_percent stays the total (12);
-- the pension part (EPS) is kept beside it and EPF is the balance.
ALTER TABLE recruitment.pf_percentages
  ADD COLUMN employer_eps_percent numeric(5, 2) NOT NULL DEFAULT 8.33 CHECK (employer_eps_percent BETWEEN 0 AND 100);
UPDATE recruitment.pf_percentages SET employer_eps_percent = employer_pf_percent WHERE employer_pf_percent < employer_eps_percent;
ALTER TABLE recruitment.pf_percentages
  ADD CONSTRAINT pf_percentages_eps_within_pf CHECK (employer_eps_percent <= employer_pf_percent);
