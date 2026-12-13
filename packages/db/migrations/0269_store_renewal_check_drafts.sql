-- A sample check in progress: readings and remark saved before Design &
-- Engineering decides. One per request and check; removed once the check is recorded.
CREATE TABLE store.renewal_check_drafts (
  request_id uuid PRIMARY KEY REFERENCES store.renewal_requests(id),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  stage text NOT NULL CHECK (stage IN ('FIRST', 'FINAL')),
  trip integer NOT NULL CHECK (trip >= 0),
  readings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(readings) = 'object'),
  remark text,
  saved_by text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  saved_by_user_id uuid REFERENCES identity.users(id) ON DELETE SET NULL
);

GRANT SELECT, INSERT, UPDATE, DELETE ON store.renewal_check_drafts TO mrmpl_web;
GRANT SELECT ON store.renewal_check_drafts TO mrmpl_worker, mrmpl_reporting;
