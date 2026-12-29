-- People still on the first password given to them. They choose their own before salary opens.
CREATE TABLE identity.first_passwords (
  user_id uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  set_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, DELETE ON identity.first_passwords TO mrmpl_web;

-- No permissions on purpose: every login already opens its own salary record, the calendar and its password.
INSERT INTO identity.roles (key, name, description, is_system)
VALUES ('worker', 'Worker', 'Own salary record, company calendar and own password only.', false)
ON CONFLICT (key) DO NOTHING;
