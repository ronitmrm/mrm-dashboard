-- Company PF cost for CTC, per April–March year. PF wage = Gross Salary, at most pf_wage_limit.
-- Company pays employer PF (EPS 8.33% + EPF 3.67%) plus EDLI insurance and PF admin charges on it.
ALTER TABLE recruitment.ctc_rates
  ADD COLUMN pf_wage_limit numeric(12, 2) NOT NULL DEFAULT 25000 CHECK (pf_wage_limit >= 0),
  ADD COLUMN employer_pf_percent numeric(5, 2) NOT NULL DEFAULT 12 CHECK (employer_pf_percent BETWEEN 0 AND 100),
  ADD COLUMN edli_percent numeric(5, 2) NOT NULL DEFAULT 0.5 CHECK (edli_percent BETWEEN 0 AND 100),
  ADD COLUMN pf_admin_percent numeric(5, 2) NOT NULL DEFAULT 0.5 CHECK (pf_admin_percent BETWEEN 0 AND 100);
