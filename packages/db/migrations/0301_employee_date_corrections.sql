-- HR compared its employee list with the software on 2026-12-26 and confirmed the
-- dates below. A finished period has no screen to correct it, so it is done here.
-- Each line matches the exact old value: a row HR has already changed is left alone.
DO $$
DECLARE
  correction record;
  before_row recruitment.employee_post_assignments;
BEGIN
  FOR correction IN
    SELECT * FROM (VALUES
      -- Left date
      ('62', 'DE-AS-1', DATE '2019-10-08', DATE '2026-11-04', NULL::date, DATE '2026-11-05', NULL::text),
      ('69', 'OCMM-AS-1', '2024-03-04', '2026-09-26', NULL, '2026-09-22', NULL),
      ('71', 'ST-2-HO-1', '2024-07-13', '2026-11-30', NULL, '2026-12-01', NULL),
      ('71', 'ST-HO-1', '2024-07-13', '2026-11-30', NULL, '2026-12-01', NULL),
      ('178', 'QC-AS-2', '2023-10-01', '2026-09-14', NULL, '2026-09-03', NULL),
      ('240', 'PC0SF-WO-32', '2026-09-12', '2026-10-17', NULL, '2026-10-15', NULL),
      ('375', 'PC0SF-WO-50', '2026-04-20', '2026-09-02', NULL, '2026-09-20', NULL),
      ('406', 'PC0SF-WO-56', '2026-07-08', '2026-09-03', NULL, '2026-09-02', NULL),
      ('415', 'PC0SF-WO-58', '2026-05-10', '2026-09-28', NULL, '2026-09-03', NULL),
      ('509', 'PFM-HO-1', '2026-08-08', '2026-10-01', NULL, '2026-10-03', NULL),
      ('511', 'PC0M-4-HO-1', '2026-08-12', '2026-10-25', NULL, '2026-10-26', NULL),
      ('518', 'AM-HO-1', '2026-08-13', '2026-08-13', NULL, '2026-11-19', NULL),
      ('551', 'PC0SF-WO-92', '2026-09-14', '2026-09-23', NULL, '2026-09-28', NULL),
      ('554', 'PC0IQ-AS-7', '2026-09-15', '2026-09-28', NULL, '2026-09-19', NULL),
      ('561', 'PC0SF-WO-106', '2026-09-19', '2026-10-01', NULL, '2026-09-23', NULL),
      ('575', 'PC0SF-WO-99', '2026-09-22', '2026-10-13', NULL, '2026-09-28', NULL),
      ('580', 'PC0IQ-AS-6', '2026-09-28', '2026-09-30', NULL, '2026-10-01', NULL),
      ('585', 'HR-HO-2', '2026-10-03', '2026-10-07', NULL, '2026-10-08', NULL),
      ('602', 'HR-HO-2', '2026-10-21', '2026-11-24', NULL, '2026-11-25', NULL),
      ('622', 'PC0M-4-HO-1', '2026-11-13', '2026-11-26', NULL, '2026-11-28', NULL),
      ('643', 'DE-AS-1', '2026-11-21', '2026-11-22', NULL, '2026-11-23', NULL),
      -- Joining date
      ('357', 'PC0SF-WO-129', '2026-11-28', NULL, '2026-11-25', NULL, NULL),
      ('595', 'PC0SF-WO-58', '2026-10-15', NULL, '2026-10-14', NULL, NULL),
      ('447', 'PC0SF-WO-71', '2026-05-17', NULL, '2026-10-11', NULL, NULL),
      -- Moved to another department, not left
      ('309', 'PC0SF-WO-79', '2026-10-05', '2026-12-01', NULL, NULL, 'Role Changed'),
      ('626', 'PC0SF-WO-32', '2026-11-14', '2026-12-01', NULL, NULL, 'Role Changed'),
      ('627', 'PC0SF-WO-33', '2026-11-15', '2026-12-01', NULL, NULL, 'Role Changed')
    ) AS entry(employee_code, post_code, old_joined, old_ended, new_joined, new_ended, new_exit)
  LOOP
    FOR before_row IN
      SELECT * FROM recruitment.employee_post_assignments
      WHERE btrim(employee_code) = correction.employee_code AND post_code = correction.post_code
        AND joined_on = correction.old_joined AND ended_on IS NOT DISTINCT FROM correction.old_ended
        AND (correction.new_exit IS NULL OR exit_type IS DISTINCT FROM correction.new_exit)
      FOR UPDATE
    LOOP
      UPDATE recruitment.employee_post_assignments
      SET joined_on = COALESCE(correction.new_joined, joined_on),
        ended_on = COALESCE(correction.new_ended, ended_on),
        planned_end_on = CASE WHEN planned_end_on IS NULL THEN NULL
          ELSE COALESCE(correction.new_ended, planned_end_on) END,
        exit_type = COALESCE(correction.new_exit, exit_type),
        updated_at = now()
      WHERE id = before_row.id;
      IF correction.new_joined IS NOT NULL THEN
        UPDATE recruitment.posts
        SET joining_date = correction.new_joined, updated_at = now(), row_version = row_version + 1
        WHERE id = before_row.post_id AND btrim(employee_code) = correction.employee_code;
      END IF;
      INSERT INTO audit.events (
        organization_id, event_type, target_schema, target_table, target_id, reason,
        before_state, after_state, source_system, source_table, source_id
      )
      SELECT organization_id, 'recruitment.employee.dates_corrected', 'recruitment',
        'employee_post_assignments', id, 'HR employee list check 2026-12-26',
        to_jsonb(before_row), to_jsonb(assignment), 'mrm-dashboard', 'migration_0301', id::text
      FROM recruitment.employee_post_assignments assignment WHERE id = before_row.id;
    END LOOP;
  END LOOP;

  -- Still shown as working, but already left. Emptying the post closes the period
  -- through the assignment trigger with the date set here.
  FOR correction IN
    SELECT entry.*, post.id AS post_id, post.organization_id, to_jsonb(post) AS before_state
    FROM (VALUES
      ('357', 'PC0SF-WO-129', DATE '2026-12-01'),
      ('613', 'PC0SF-WO-109', DATE '2026-11-03'),
      ('617', 'PFSF-WO-2', DATE '2026-11-01'),
      ('619', 'PC0SF-WO-113', DATE '2026-11-05')
    ) AS entry(employee_code, post_code, left_on)
    JOIN recruitment.posts post ON post.post_code = entry.post_code
      AND btrim(post.employee_code) = entry.employee_code AND post.status = 'Occupied'
  LOOP
    PERFORM set_config('mrm.employee_end_on', correction.left_on::text, true),
      set_config('mrm.employee_exit_type', 'Left Without Process', true);
    UPDATE recruitment.posts
    SET status = 'Vacant', employee_name = NULL, employee_code = NULL, joining_date = NULL,
      last_working_date = NULL, appointed_application_id = NULL,
      updated_at = now(), row_version = row_version + 1
    WHERE id = correction.post_id;
    INSERT INTO audit.events (
      organization_id, event_type, target_schema, target_table, target_id, reason,
      before_state, metadata, source_system, source_table, source_id
    ) VALUES (
      correction.organization_id, 'recruitment.post.released', 'recruitment', 'posts', correction.post_id,
      'HR employee list check 2026-12-26', correction.before_state,
      jsonb_build_object('lastWorkingDate', correction.left_on), 'mrm-dashboard', 'migration_0301', correction.post_id::text
    );
  END LOOP;
  PERFORM set_config('mrm.employee_end_on', '', true), set_config('mrm.employee_exit_type', '', true);

  -- 604 was marked left by mistake: reopen the same period on the same post.
  FOR before_row IN
    SELECT assignment.* FROM recruitment.employee_post_assignments assignment
    JOIN recruitment.posts post ON post.id = assignment.post_id AND post.status = 'Vacant'
      AND post.combined_role_id IS NULL AND post.employee_code IS NULL AND post.employee_name IS NULL
    WHERE btrim(assignment.employee_code) = '604' AND assignment.post_code = 'PC0IQ-AS-6'
      AND assignment.joined_on = DATE '2026-10-22' AND assignment.ended_on = DATE '2026-12-08'
      AND NOT EXISTS (
        SELECT 1 FROM recruitment.employee_post_assignments open_row
        WHERE open_row.organization_id = assignment.organization_id
          AND btrim(open_row.employee_code) = '604' AND open_row.ended_on IS NULL
      )
    FOR UPDATE OF assignment, post
  LOOP
    UPDATE recruitment.employee_post_assignments
    SET ended_on = NULL, planned_end_on = NULL, exit_type = NULL, exit_note = NULL, updated_at = now()
    WHERE id = before_row.id;
    UPDATE recruitment.posts
    SET status = 'Occupied', employee_name = before_row.employee_name, employee_code = before_row.employee_code,
      joining_date = before_row.joined_on, last_working_date = NULL,
      appointed_application_id = before_row.application_id, updated_at = now(), row_version = row_version + 1
    WHERE id = before_row.post_id;
    INSERT INTO audit.events (
      organization_id, event_type, target_schema, target_table, target_id, reason,
      before_state, after_state, source_system, source_table, source_id
    )
    SELECT organization_id, 'recruitment.employee.reinstated', 'recruitment',
      'employee_post_assignments', id, 'HR employee list check 2026-12-26: marked left by mistake',
      to_jsonb(before_row), to_jsonb(assignment), 'mrm-dashboard', 'migration_0301', id::text
    FROM recruitment.employee_post_assignments assignment WHERE id = before_row.id;
  END LOOP;
END $$;

-- People added by the employee list upload whose one-month probation was already over:
-- the same rule as the first load, so they do not all appear as probation due.
WITH completed AS (
  UPDATE recruitment.employee_post_assignments
  SET legacy_probation_completed = true, updated_at = now()
  WHERE created_at >= TIMESTAMPTZ '2026-12-26 19:00+05:30' AND ended_on IS NULL
    AND application_id IS NULL AND probation_started_on IS NULL
    AND joined_on <= DATE '2026-11-26' AND NOT legacy_probation_completed
  RETURNING id, organization_id, employee_code, joined_on
)
INSERT INTO audit.events (
  organization_id, event_type, target_schema, target_table, target_id, reason,
  metadata, source_system, source_table, source_id
)
SELECT organization_id, 'recruitment.employee.legacy_probation_imported', 'recruitment',
  'employee_post_assignments', id, 'HR confirmed completed, employee list upload 2026-12-26',
  jsonb_build_object('employeeCode', employee_code, 'joinedOn', joined_on),
  'mrm-dashboard', 'migration_0301_probation', id::text
FROM completed;
