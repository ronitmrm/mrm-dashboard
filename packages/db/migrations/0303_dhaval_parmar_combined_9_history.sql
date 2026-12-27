-- 675 Dhaval Parmar held Combined 9 (PC0SF-3-AS-1 + PFSF-AS-1) from 15-12-2026 to
-- 16-12-2026, before 678 Rajat Parmar took it on 21-12-2026. A filled job cannot take
-- an earlier holder on screen. HR may already have uploaded the period as Past
-- Employment: that row is then moved onto the job instead of adding it twice.
UPDATE recruitment.employee_post_assignments assignment
SET post_id = post.id, post_code = post.post_code, past_upload = false,
  past_department = NULL, past_designation = NULL, exit_type = 'Resigned', updated_at = now()
FROM recruitment.posts post
WHERE post.organization_id = assignment.organization_id AND post.post_code = 'PC0SF-3-AS-1'
  AND btrim(assignment.employee_code) = '675' AND assignment.past_upload
  AND assignment.joined_on = DATE '2026-12-15' AND assignment.ended_on = DATE '2026-12-16';

WITH added AS (
  INSERT INTO recruitment.employee_post_assignments
    (organization_id, post_id, post_code, employee_name, employee_code, joined_on, ended_on, exit_type)
  SELECT post.organization_id, post.id, post.post_code, 'Dhaval Parmar', '675',
    DATE '2026-12-15', DATE '2026-12-16', 'Resigned'
  FROM recruitment.posts post
  JOIN recruitment.combined_roles combined ON combined.id = post.combined_role_id
    AND combined.vacancy_code = 'CMB-9'
  WHERE post.post_code IN ('PC0SF-3-AS-1', 'PFSF-AS-1')
    AND NOT EXISTS (
      SELECT 1 FROM recruitment.employee_post_assignments existing
      WHERE existing.organization_id = post.organization_id
        AND btrim(existing.employee_code) = '675' AND existing.post_id = post.id
    )
  RETURNING id, organization_id
)
INSERT INTO audit.events (
  organization_id, event_type, target_schema, target_table, target_id, reason,
  after_state, source_system, source_table, source_id
)
SELECT added.organization_id, 'recruitment.employee.past_employment_saved', 'recruitment',
  'employee_post_assignments', added.id, 'HR confirmed 2026-12-27: held Combined 9 before 678',
  jsonb_build_object('employeeCode', '675', 'joinedOn', '2026-12-15', 'endedOn', '2026-12-16'),
  'mrm-dashboard', 'migration_0303', added.id::text
FROM added;
