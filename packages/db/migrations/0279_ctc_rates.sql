-- Company costs HR sets for CTC, one set per April–March year (year_start 2026 = 2026-27).
-- A year without its own rates uses the latest earlier year's, so old CTC letters keep their year's rates.
CREATE TABLE recruitment.ctc_rates (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  year_start smallint NOT NULL CHECK (year_start BETWEEN 2026 AND 2100),
  -- Meal Deduction per plate in the salary Excel; plates eaten = Meal Deduction ÷ this.
  meal_price_per_plate numeric(10, 2) NOT NULL CHECK (meal_price_per_plate > 0),
  -- Company cost per plate; the company's share (cost − price) per plate goes into CTC.
  meal_cost_per_plate numeric(10, 2) NOT NULL,
  uniform_yearly numeric(12, 2) NOT NULL CHECK (uniform_yearly >= 0),
  -- Room cost per person per month, for employees with Accommodation On.
  accommodation_monthly numeric(12, 2) NOT NULL CHECK (accommodation_monthly >= 0),
  -- Staff only: paid leave days encashed per year (valued at Gross Salary ÷ Working Days) and the yearly trip.
  leave_encashment_days numeric(5, 2) NOT NULL CHECK (leave_encashment_days >= 0),
  trip_yearly numeric(12, 2) NOT NULL CHECK (trip_yearly >= 0),
  updated_by uuid REFERENCES identity.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, year_start),
  CONSTRAINT ctc_rates_meal_cost_covers_price CHECK (meal_cost_per_plate >= meal_price_per_plate)
);

GRANT SELECT, INSERT, UPDATE ON recruitment.ctc_rates TO mrmpl_web;
