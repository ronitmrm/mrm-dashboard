-- Deleting an approved post cleared the department and designation of everyone who
-- once held it, because their history read both through the post. Copy them first.
CREATE FUNCTION recruitment.keep_assignment_department_on_post_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE recruitment.employee_post_assignments
  SET past_department = (SELECT name FROM recruitment.departments WHERE id = OLD.department_id),
    past_designation = (SELECT name FROM recruitment.designations WHERE id = OLD.designation_id),
    updated_at = now()
  WHERE post_id = OLD.id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER keep_assignment_department_on_post_delete
BEFORE DELETE ON recruitment.posts
FOR EACH ROW EXECUTE FUNCTION recruitment.keep_assignment_department_on_post_delete();

-- Five history rows had already lost theirs. Their post codes give both values.
UPDATE recruitment.employee_post_assignments assignment
SET past_department = lost.department, past_designation = 'Assistant', updated_at = now()
FROM (VALUES
  ('69', 'OCMM-AS-1', 'Operation Control - Material Management'),
  ('71', 'ST-AS-1', 'Stores'),
  ('217', 'PC0P-2-AS-5', 'Ppac Cnc-01 Programmer'),
  ('480', 'PC0IQ-2-AS-7', 'Ppac Conventional-01 Inprocess Quality'),
  ('518', 'AM-AS-1', 'Assembly & Marking')
) AS lost(employee_code, post_code, department)
WHERE btrim(assignment.employee_code) = lost.employee_code AND assignment.post_code = lost.post_code
  AND assignment.post_id IS NULL AND NOT assignment.past_upload AND assignment.past_department IS NULL;
