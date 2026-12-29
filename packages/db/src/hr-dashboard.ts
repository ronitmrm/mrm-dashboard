import type { Pool, PoolClient } from "pg"

export type HrVacancyRow = {
  jobNumber: string
  title: string
  department: string | null
  postDate: string
  targetDate: string | null
  status: string
  /** Someone is appointed on the post but has not joined yet. */
  waitingToJoin: boolean
  /** The day the hired person joined; null while nobody has joined. */
  joinedOn: string | null
  employeeName: string | null
  employeeCode: string | null
}

/**
 * Every job post with the person who joined on it. A job counts as filled by an
 * application's own assignment, or by the assignment that closed it from Employee
 * Master; one closed by hand with nobody hired has no joining date.
 */
export async function readHrVacancies(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<HrVacancyRow>(
    `SELECT job.job_number AS "jobNumber", job.title,
       COALESCE(department.name, hired.past_department, direct.past_department) AS department,
       job.post_date::text AS "postDate", job.target_date::text AS "targetDate", job.status,
       EXISTS (
         SELECT 1 FROM recruitment.applications application
         WHERE application.job_post_id = job.id
           AND post.status = 'Appointed' AND post.appointed_application_id = application.id
       ) AS "waitingToJoin",
       CASE WHEN job.status = 'Closed' THEN COALESCE(
         hired.joined_on, direct.started_on,
         CASE WHEN closed.occurred_at IS NOT NULL THEN job.closed_on END
       )::text END AS "joinedOn",
       COALESCE(hired.employee_name, direct.employee_name) AS "employeeName",
       COALESCE(hired.employee_code, direct.employee_code) AS "employeeCode"
     FROM recruitment.job_posts job
     LEFT JOIN recruitment.posts post ON post.id = job.post_id
     LEFT JOIN recruitment.departments department ON department.id = post.department_id
     LEFT JOIN LATERAL (
       SELECT assignment.employee_name, assignment.employee_code,
         assignment.joined_on, assignment.past_department
       FROM recruitment.applications application
       JOIN recruitment.employee_post_assignments assignment
         ON assignment.application_id = application.id
       WHERE application.job_post_id = job.id AND assignment.joined_on IS NOT NULL
       ORDER BY assignment.joined_on, assignment.created_at LIMIT 1
     ) hired ON true
     LEFT JOIN LATERAL (
       SELECT event.occurred_at FROM audit.events event
       WHERE event.organization_id = job.organization_id
         AND event.target_schema = 'recruitment' AND event.target_table = 'job_posts'
         AND event.target_id = job.id AND event.event_type = 'recruitment.job.closed'
         AND event.reason = 'Approved post assigned through Employee Master'
       ORDER BY event.occurred_at DESC LIMIT 1
     ) closed ON true
     -- The assignment saved in the same step that closed the job, or the employee
     -- transferred in that step, who started on the post change date.
     LEFT JOIN LATERAL (
       SELECT assignment.employee_name, assignment.employee_code, assignment.past_department,
         CASE WHEN assignment.created_at = closed.occurred_at THEN assignment.joined_on
           ELSE assignment.post_changed_on END AS started_on
       FROM recruitment.employee_post_assignments assignment
       WHERE assignment.organization_id = job.organization_id
         AND (assignment.post_id = job.post_id
           OR (job.post_id IS NULL AND assignment.post_code = job.vacancy_code))
         AND (assignment.created_at = closed.occurred_at OR EXISTS (
           SELECT 1 FROM audit.events moved
           WHERE moved.target_schema = 'recruitment'
             AND moved.target_table = 'employee_post_assignments'
             AND moved.target_id = assignment.id
             AND moved.event_type = 'recruitment.employee.transferred'
             AND moved.occurred_at = closed.occurred_at))
       LIMIT 1
     ) direct ON true
     WHERE job.organization_id = $1
     ORDER BY job.target_date NULLS LAST, job.job_number`,
    [organizationId]
  )
  return rows
}

/** Approved posts standing vacant today, by department. */
export async function readVacantPosts(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<{ department: string; vacant: number }>(
    `SELECT department.name AS department,
       count(*) FILTER (WHERE post.status = 'Vacant')::int AS vacant
     FROM recruitment.posts post
     JOIN recruitment.departments department ON department.id = post.department_id
     WHERE post.organization_id = $1
     GROUP BY department.name ORDER BY department.name`,
    [organizationId]
  )
  return rows
}
