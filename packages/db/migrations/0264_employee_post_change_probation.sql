-- A transfer keeps the original joining date and records the date the post
-- changed. HR may start a new probation from that date; earlier Appointment
-- Letters and legacy completions then no longer complete it.
ALTER TABLE recruitment.employee_post_assignments
  ADD COLUMN post_changed_on date,
  ADD COLUMN probation_started_on date;

-- Earlier transfers take the day HR recorded them (IST) as the post change date.
UPDATE recruitment.employee_post_assignments assignment
SET post_changed_on = transfer.changed_on
FROM (
  SELECT DISTINCT ON (event.target_id) event.target_id,
    (event.occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS changed_on
  FROM audit.events event
  WHERE event.target_schema = 'recruitment'
    AND event.target_table = 'employee_post_assignments'
    AND event.event_type = 'recruitment.employee.transferred'
  ORDER BY event.target_id, event.occurred_at DESC, event.id DESC
) transfer
WHERE assignment.id = transfer.target_id;
