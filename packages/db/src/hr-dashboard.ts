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

// A resigned post stands empty once the last working day has passed.
const vacantToday = `(post.status = 'Vacant' OR (post.status = 'Resigned'
  AND post.last_working_date < (now() AT TIME ZONE 'Asia/Kolkata')::date))`

/** Approved posts standing vacant today, by department. */
export async function readVacantPosts(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<{ department: string; vacant: number }>(
    `SELECT department.name AS department,
       count(*) FILTER (WHERE ${vacantToday})::int AS vacant
     FROM recruitment.posts post
     JOIN recruitment.departments department ON department.id = post.department_id
     WHERE post.organization_id = $1
     GROUP BY department.name ORDER BY department.name`,
    [organizationId]
  )
  return rows
}

export type HrPostWithoutHiringRow = {
  postCode: string
  department: string
  designation: string
  /** The last working day of the person before; null when nobody held it. */
  vacantSince: string | null
}

/** Vacant posts with no open job, for the post or its combined role, and nobody appointed. */
export async function readPostsWithoutHiring(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<HrPostWithoutHiringRow>(
    `SELECT post.post_code AS "postCode", department.name AS department,
       designation.name AS designation,
       COALESCE(post.last_working_date, (
         SELECT max(assignment.ended_on) FROM recruitment.employee_post_assignments assignment
         WHERE assignment.post_id = post.id
       ))::text AS "vacantSince"
     FROM recruitment.posts post
     JOIN recruitment.departments department ON department.id = post.department_id
     JOIN recruitment.designations designation ON designation.id = post.designation_id
     LEFT JOIN recruitment.combined_roles combined ON combined.id = post.combined_role_id
     WHERE post.organization_id = $1 AND ${vacantToday}
       AND NOT EXISTS (
         SELECT 1 FROM recruitment.post_replacements replacement
         WHERE replacement.post_id = post.id AND replacement.status = 'Pending')
       AND NOT EXISTS (
         SELECT 1 FROM recruitment.job_posts job
         LEFT JOIN recruitment.posts hiring ON hiring.id = job.post_id
         WHERE job.organization_id = post.organization_id AND job.status <> 'Closed'
           AND (job.post_id = post.id OR hiring.combined_role_id = post.combined_role_id
             OR (job.post_id IS NULL
               AND job.vacancy_code IN (post.post_code, post.vacancy_code, combined.vacancy_code))))
     ORDER BY 4 NULLS LAST, post.post_code`,
    [organizationId]
  )
  return rows
}

export type HrNotJoinedRow = {
  candidate: string
  jobNumber: string
  title: string
  department: string | null
  joiningDate: string | null
  /** The day it was recorded. */
  on: string
  declined: boolean
  reason: string | null
}

/** Selected people who refused the offer or did not come on the joining day. */
export async function readSelectedNotJoined(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<HrNotJoinedRow>(
    `SELECT candidate.name AS candidate, job.job_number AS "jobNumber", job.title,
       department.name AS department, application.joining_date::text AS "joiningDate",
       COALESCE(application.did_not_join_on,
         (application.updated_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS "on",
       application.status <> 'Did Not Join' AS declined,
       application.did_not_join_reason AS reason
     FROM recruitment.applications application
     JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
     JOIN recruitment.job_posts job ON job.id = application.job_post_id
     LEFT JOIN recruitment.posts post ON post.id = job.post_id
     LEFT JOIN recruitment.departments department ON department.id = post.department_id
     WHERE application.organization_id = $1
       AND (application.status = 'Did Not Join' OR application.willing_to_join = false)
     ORDER BY 6 DESC, candidate.name`,
    [organizationId]
  )
  return rows
}

/** Gender by employee code from Employee Data, else from Staff Quarters. Missing when not filled in. */
export async function readEmployeeGenders(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<{ code: string; gender: string }>(
    `SELECT DISTINCT ON (upper(btrim(known.code))) upper(btrim(known.code)) AS code,
       lower(btrim(known.gender)) AS gender
     FROM (
       SELECT profile.employee_code AS code, profile.details->>'gender' AS gender, 1 AS rank
       FROM recruitment.employee_profiles profile WHERE profile.organization_id = $1
       UNION ALL
       SELECT stay.employee_code, stay.gender, 2
       FROM recruitment.quarters_stays stay WHERE stay.organization_id = $1
     ) known
     WHERE btrim(known.code) <> '' AND btrim(known.gender) <> ''
     ORDER BY upper(btrim(known.code)), known.rank`,
    [organizationId]
  )
  return rows
}

export type HrSalaryTotalsRow = {
  month: string
  draft: boolean
  department: string | null
  codes: string[]
  presentDays: number
  absentDays: number
  paidLeave: number
  overtimeHours: number
  extraHours: number
  overtimeAmount: number
  extraHoursAmount: number
  grossEarning: number
  employerPf: number
  employerEsic: number
  bonus: number
}

const sumFigure = (key: string) =>
  `COALESCE(sum((slip.figures->>'${key}')::numeric), 0)::float8 AS "${key}"`
// Hours are kept as typed in the sheet: 12:30 or 12.5.
const sumHours = (key: string, name: string) =>
  `COALESCE(sum(CASE
     WHEN slip.figures->>'${key}' ~ '^[0-9]+:[0-9]{1,2}(:[0-9]{1,2})?$'
       THEN split_part(slip.figures->>'${key}', ':', 1)::numeric
         + split_part(slip.figures->>'${key}', ':', 2)::numeric / 60
     WHEN slip.figures->>'${key}' ~ '^[0-9]+([.][0-9]+)?$'
       THEN (slip.figures->>'${key}')::numeric
     ELSE 0 END), 0)::float8 AS "${name}"`

/** Uploaded salary sheets added up by month and department. */
export async function readSalaryTotals(
  executor: Pick<Pool | PoolClient, "query">,
  organizationId: string
) {
  const { rows } = await executor.query<HrSalaryTotalsRow>(
    `SELECT to_char(slip.month, 'YYYY-MM') AS month, salary_month.status = 'DRAFT' AS draft,
       slip.department, array_agg(slip.employee_code) AS codes,
       ${["presentDays", "absentDays", "paidLeave", "overtimeAmount", "extraHoursAmount",
         "grossEarning", "employerPf", "employerEsic"].map(sumFigure).join(", ")},
       ${sumHours("overTime", "overtimeHours")}, ${sumHours("extraHours", "extraHours")},
       COALESCE(sum(slip.bonus), 0)::float8 AS bonus
     FROM recruitment.salary_slips slip
     JOIN recruitment.salary_months salary_month
       ON salary_month.organization_id = slip.organization_id AND salary_month.month = slip.month
     WHERE slip.organization_id = $1
     GROUP BY slip.month, salary_month.status, slip.department
     ORDER BY slip.month, slip.department`,
    [organizationId]
  )
  return rows
}
