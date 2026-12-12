-- An Employee ID may hold only one Appointed or Occupied post, unless every
-- such post belongs to the same combined job. Transfers move the employee in
-- one transaction, so the check runs at commit. It fires only when a post's
-- Employee ID or combined job changes, so posts already shared before this
-- rule can still be resigned, released (Role Changed) or corrected.
CREATE OR REPLACE FUNCTION recruitment.enforce_one_post_per_employee()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  post recruitment.posts%ROWTYPE;
  other_post_code text;
BEGIN
  SELECT * INTO post FROM recruitment.posts WHERE id = NEW.id;
  IF NOT FOUND OR nullif(btrim(post.employee_code), '') IS NULL
     OR post.status NOT IN ('Appointed', 'Occupied') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'employee-post:' || post.organization_id || ':' || lower(btrim(post.employee_code)), 0));
  SELECT other.post_code INTO other_post_code
  FROM recruitment.posts other
  WHERE other.organization_id = post.organization_id
    AND other.id <> post.id
    AND other.status IN ('Appointed', 'Occupied')
    AND lower(btrim(other.employee_code)) = lower(btrim(post.employee_code))
    AND (post.combined_role_id IS NULL
      OR other.combined_role_id IS DISTINCT FROM post.combined_role_id)
  ORDER BY other.post_code
  LIMIT 1;
  IF other_post_code IS NOT NULL THEN
    RAISE EXCEPTION 'Employee ID % is already on post %. Use Transfer Employee to move them, or record their exit there first.',
      btrim(post.employee_code), other_post_code;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER enforce_one_post_per_employee_insert
AFTER INSERT ON recruitment.posts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (NEW.employee_code IS NOT NULL)
EXECUTE FUNCTION recruitment.enforce_one_post_per_employee();

CREATE CONSTRAINT TRIGGER enforce_one_post_per_employee_update
AFTER UPDATE OF employee_code, combined_role_id ON recruitment.posts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (NEW.employee_code IS NOT NULL AND (
  NEW.employee_code IS DISTINCT FROM OLD.employee_code OR
  NEW.combined_role_id IS DISTINCT FROM OLD.combined_role_id))
EXECUTE FUNCTION recruitment.enforce_one_post_per_employee();
