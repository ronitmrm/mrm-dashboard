-- Company ESIC as % of ESIC wages, set with the PF percentages on Salary → CTC Rates.
-- The software works out company ESIC from the employee's ESIC (0.75%), so HR no longer gives it each month.
ALTER TABLE recruitment.pf_percentages
  ADD COLUMN employer_esic_percent numeric(5, 2) NOT NULL DEFAULT 3.25 CHECK (employer_esic_percent BETWEEN 0 AND 100);
