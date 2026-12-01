import type { Pool, PoolClient } from "pg"
import { describe, expect, test, vi } from "vitest"

import {
  createRecruitmentRepository,
  deriveRecruitmentEmployeeAssignment,
  deriveRecruitmentPostStatus,
  isActiveRecruitmentApplicationStatus,
  recruitmentPostDeletionBlocker,
} from "./recruitment"
import {
  nextRecruitmentCombinedRoleIdentity,
  nextRecruitmentPostIdentity,
  nextRecruitmentTemplateCode,
  recruitmentAdvisoryLockKey,
} from "./recruitment-codes"

test("job templates save free-text questions with audit and reject stale edits", async () => {
  const existing = { id: "template-1", row_version: "7" }
  const query = vi.fn(async (statement: string, parameters?: readonly unknown[]) => ({
    rows: statement.startsWith("SELECT * FROM recruitment.requirement_templates")
      ? [existing]
      : statement.includes("INSERT INTO recruitment.requirement_templates")
        ? [{ ...existing, questions: parameters?.[16] }]
        : [],
  }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })
  const input = {
    organizationId: "org-1", templateId: existing.id, templateCode: "JRT-1",
    name: "Operator", designationCode: "OP", expectedVersion: 7,
    shiftType: "Day", shiftStartTime: "09:00", shiftEndTime: "17:00",
    roleResponsibilities: "Check and record dimensions.",
    questions: "How do you check dimensions?\nWhat would you do with a rejected part?",
  }
  await expect(repository.upsertTemplate(input)).resolves.toMatchObject({ questions: input.questions })
  const insert = query.mock.calls.find(([statement]) => statement.includes("INSERT INTO recruitment.requirement_templates"))
  expect(insert?.[1]?.[8]).toBe(input.roleResponsibilities)
  expect(query.mock.calls.some(([statement]) => statement.includes("INSERT INTO audit.events"))).toBe(true)
  await expect(repository.upsertTemplate({ ...input, expectedVersion: 6 })).rejects.toThrow("Refresh")
})

test("job register returns the template selected for each job", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{
    applicant_count: 0,
    id: "job-1",
    job_number: "POST-1",
    post_code: "POST-1",
    post_date: "2026-10-03",
    requirement_template_code: "JRT-0001",
    shift_type: "Night",
    start_time: "22:00:00",
    end_time: "06:00:00",
    status: "Open",
    target_date: null,
    title: "Operator",
    vacancy_code: "POST-1",
  }] })
  const repository = createRecruitmentRepository({ pool: { query } as unknown as Pool })

  await expect(repository.listJobs("org-1")).resolves.toMatchObject([
    {
      id: "job-1",
      requirementTemplateCode: "JRT-0001",
      shiftType: "Night",
      shiftStartTime: "22:00",
      shiftEndTime: "06:00",
    },
  ])
  expect(query.mock.calls[0]?.[0]).toContain(
    "template.id = job.requirement_template_id"
  )
  expect(query.mock.calls[0]?.[1]).toEqual(["org-1"])
})

test("job post documents read saved requirements within the organization", async () => {
  const job = { jobNumber: "POST-1", description: "Saved job description" }
  const query = vi.fn().mockResolvedValue({ rows: [job] })
  const repository = createRecruitmentRepository({ pool: { query } as unknown as Pool })
  await expect(repository.getJobPostDocument("org-1", "job-1")).resolves.toEqual(job)
  const [sql, parameters] = query.mock.calls[0]!
  expect(parameters).toEqual(["org-1", "job-1"])
  expect(sql).toContain("WHERE job.organization_id = $1 AND job.id = $2")
  expect(sql).toContain("job.minimum_salary::text")
  expect(sql).toContain("job.description")
  expect(sql).not.toContain("template.role_responsibilities")
  query.mockResolvedValue({ rows: [] })
  await expect(repository.getJobPostDocument("org-2", "job-1")).resolves.toBeNull()
})

test("job description templates require a permitted shift and both times", async () => {
  const query = vi.fn(async (statement: string, parameters?: readonly unknown[]) => {
    void parameters
    return {
      rows: statement.includes("INSERT INTO recruitment.requirement_templates")
        ? [{ id: "template-1" }]
        : [],
    }
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })
  const input = {
    organizationId: "org-1",
    templateCode: "JRT-1",
    name: "Night Operator",
    designationCode: "OP",
    shiftType: "Night",
    shiftStartTime: "22:00",
    shiftEndTime: "06:00",
  }

  await expect(repository.upsertTemplate(input)).resolves.toEqual({ id: "template-1" })
  const insert = query.mock.calls.find(([statement]) =>
    statement.includes("INSERT INTO recruitment.requirement_templates")
  )
  expect(insert?.[0]).toContain("shift_type, shift_start_time, shift_end_time")
  expect(insert?.[0]).not.toContain("department_id")
  expect(insert?.[1]?.slice(13,16)).toEqual(["Night", "22:00", "06:00"])
  await expect(repository.upsertTemplate({ ...input, shiftEndTime: "" }))
    .rejects.toThrow("Shift End Time is required")
})

test("applying an individual template updates linked posts only", async () => {
  const query = vi.fn(async (statement: string) => ({
    rows: statement.includes("SELECT * FROM recruitment.requirement_templates") ||
      statement.includes("INSERT INTO recruitment.requirement_templates")
      ? [{ id: "template-1" }]
      : [],
    rowCount: 0,
  }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })

  await repository.upsertTemplate({
    organizationId: "org-1",
    templateId: "template-1",
    templateCode: "JRT-1",
    name: "Inprocess Quality Assistant",
    designationCode: "AS",
    shiftType: "Day",
    shiftStartTime: "09:00",
    shiftEndTime: "17:00",
    applyToApprovedPosts: true,
  })

  const update = query.mock.calls.find(([statement]) =>
    statement.includes("UPDATE recruitment.posts post SET")
  )?.[0]
  expect(update).toContain("post.requirement_template_id = template.id")
  expect(update).not.toContain("post.department_id = template.department_id")
  expect(update).not.toContain("post.designation_id = template.designation_id")
})

test("assigning a template to an Approved Post links its unassigned job", async () => {
  const query = vi.fn(async (statement: string) => {
    if (statement.includes("SELECT post.*")) return { rows: [{ id: "post-1" }], rowCount: 1 }
    if (statement.includes("SELECT id") && statement.includes("FROM recruitment.requirement_templates")) {
      return { rows: [{ id: "template-1" }], rowCount: 1 }
    }
    if (statement.includes("UPDATE recruitment.posts")) {
      return { rows: [{ id: "post-1", requirement_template_id: "template-1" }], rowCount: 1 }
    }
    if (statement.includes("SELECT job.*") && statement.includes("FOR UPDATE OF job")) {
      return { rows: [{ id: "job-1", requirement_template_id: null }], rowCount: 1 }
    }
    if (statement.includes("UPDATE recruitment.job_posts job")) {
      return { rows: [{ id: "job-1", requirement_template_id: "template-1" }], rowCount: 1 }
    }
    return { rows: [], rowCount: 0 }
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })

  await repository.updatePost({
    organizationId: "org-1",
    postId: "post-1",
    requirementTemplateCode: "JRT-0011",
  })

  const jobUpdate = query.mock.calls.find(([statement]) =>
    statement.includes("SELECT job.*")
  )
  expect(jobUpdate?.[0]).toContain("job.requirement_template_id IS NULL")
  expect(jobUpdate?.[0]).toContain("post.requirement_template_id = $2")
})

test("pending offer responses are scoped to approved applications without a response", async () => {
  const rows = [{ applicationId: "application-1", candidateName: "Pending Candidate" }]
  const query = vi.fn().mockResolvedValue({ rows })
  const repository = createRecruitmentRepository({ pool: { query } as unknown as Pool })
  await expect(repository.listAwaitingOfferResponses("org-1")).resolves.toEqual(rows)
  const [sql, values] = query.mock.calls[0]!
  expect(values).toEqual(["org-1"])
  expect(sql).toContain("application.organization_id = $1")
  expect(sql).toContain("application.status = 'Approved'")
  expect(sql).toContain("application.willing_to_join IS NULL")
  expect(sql).toContain("interview.round_name IN ('HR Round', 'Final HR Round')")
  expect(sql).toContain("interview.status = 'Approved'")
  expect(sql).not.toContain("LIMIT")
})

test("offer register keeps a joined outcome after the post changes", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{
    application_id: "application-1", candidate_id: "candidate-1",
    candidate_name: "Employee One", job_id: "job-1", job_number: "JOB-1",
    candidate_phone: "9876543210",
    job_title: "Operator", offer_id: "letter-1", offer_reference: "OL-1",
    offer_issued_on: "2026-09-01", offer_file_available: true,
    planned_joining_on: "2026-09-05", joined_on: "2026-09-05",
    did_not_join_on: null, application_status: "Approved", willing_to_join: true,
  }] })
  const repository = createRecruitmentRepository({ pool: { query } as unknown as Pool })
  await expect(repository.listOfferOutcomes("org-1")).resolves.toMatchObject([
    { applicationId: "application-1", candidatePhone: "9876543210", outcome: "Joined", joinedOn: "2026-09-05" },
  ])
  expect(query.mock.calls[0]?.[0]).toContain("recruitment.employee_post_assignments")
  expect(query.mock.calls[0]?.[0]).toContain("candidate.phone AS candidate_phone")
  expect(query.mock.calls[0]?.[1]).toEqual(["org-1"])
})

test("employee assignments expose the generated offer retained for their own application", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{
    id: "assignment-1", offer_letter_id: "letter-1", offer_letter_reference: "OL-1",
  }] })
  const repository = createRecruitmentRepository({ pool: { query } as unknown as Pool })
  await expect(repository.listEmployeeAssignments("org-1")).resolves.toMatchObject([
    { id: "assignment-1", offerLetterId: "letter-1", offerLetterReference: "OL-1" },
  ])
  const [sql, values] = query.mock.calls[0]!
  expect(values).toEqual(["org-1"])
  expect(sql).toContain("letter.application_id = assignment.application_id")
  expect(sql).toContain("letter.organization_id = assignment.organization_id")
  expect(sql).toContain("letter.letter_type = 'offer'")
  expect(sql).toContain("letter.pdf_bytes IS NOT NULL")
  expect(sql).toContain("ORDER BY letter.created_at DESC, letter.id DESC LIMIT 1")
})

test("extends probation with the review comment and retains both dates in assignment history", async () => {
  const assignment = {
    id: "assignment-1", probation_due_on: "2026-10-28", ended_on: null,
    legacy_probation_completed: false, has_appointment_letter: false,
  }
  const history = { recordedAt: "2026-10-28T10:00:00Z", previousDueOn: "2026-10-28", nextDueOn: "2026-11-28", note: "More supervised work needed" }
  const query = vi.fn(async (sql: string) => ({ rows:
    sql.includes("SELECT assignment.id, assignment.probation_due_on") ? [assignment]
      : sql.includes("UPDATE recruitment.employee_post_assignments") ? [{ probation_due_on: "2026-11-28" }]
        : sql.includes("SELECT assignment.id, assignment.post_code") ? [{ id: assignment.id, probation_history: [history] }]
          : [],
  }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({ pool: { query, connect: async () => client } as unknown as Pool })
  await repository.updateEmployeeProbation({
    organizationId: "org-1", assignmentId: assignment.id, extend: true,
    probationDueOn: history.nextDueOn, remark: history.note,
  })
  expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.employee_post_assignments"),
    [history.nextDueOn, assignment.id, "org-1"])
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO audit.events"), [expect.stringContaining('"eventType":"recruitment.employee.probation_extended"')])
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO audit.events"), [expect.stringContaining('"probation_due_on":"2026-10-28"')])
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO audit.events"), [expect.stringContaining(history.note)])
  await expect(repository.listEmployeeAssignments("org-1")).resolves.toMatchObject([{ id: assignment.id, probationHistory: [history] }])
})

test("rejects a probation extension that does not move the end date forward", async () => {
  const query = vi.fn(async (sql: string) => ({ rows: sql.includes("SELECT assignment.id, assignment.probation_due_on")
    ? [{ id: "assignment-1", probation_due_on: "2026-10-28", ended_on: null, legacy_probation_completed: false, has_appointment_letter: false }]
    : [],
  }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({ pool: { connect: async () => client } as unknown as Pool })
  await expect(repository.updateEmployeeProbation({
    organizationId: "org-1", assignmentId: "assignment-1", extend: true,
    probationDueOn: "2026-10-28", remark: "Review needs more time",
  })).rejects.toThrow("must be later")
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  expect(query.mock.calls.some(([sql]) => sql.trimStart().startsWith("UPDATE") || sql.includes("INSERT INTO audit.events"))).toBe(false)
})

test("joined employees must resign instead of removing the assignment", async () => {
  const query = vi.fn(async (statement: string) => ({ rows: statement.includes("SELECT id, employee_name, employee_code")
    ? [{ id: "post-1", employee_name: "Employee One", employee_code: "101",
      status: "Occupied", combined_role_id: null, can_replace: false,
      last_working_date: null }]
    : [] }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })
  await expect(repository.assignEmployee({
    organizationId: "org-1", postId: "post-1", employeeEvent: "Removed",
  })).rejects.toThrow("Use Resigned or Resigned Without Process")
  expect(query.mock.calls.some(([statement]) => statement.includes("UPDATE recruitment.posts"))).toBe(false)
})

test("joining directly from Employee Master closes the linked open job", async () => {
  const query = vi.fn(async (statement: string, parameters?: readonly unknown[]) => {
    if (statement.includes("SELECT id, employee_name, employee_code")) return { rows: [{
      id: "post-1", employee_name: null, employee_code: null,
      status: "Vacant", combined_role_id: null, can_replace: true,
      joining_date: null, last_working_date: null,
    }] }
    if (statement.includes("UPDATE recruitment.posts")) {
      expect(parameters?.[2]).toBe("Occupied")
      return { rows: [{ id: "post-1" }] }
    }
    if (statement.includes("UPDATE recruitment.job_posts")) {
      return { rows: [{ id: "job-1", post_id: "post-1" }] }
    }
    return { rows: [], rowCount: 0 }
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })

  await repository.assignEmployee({
    organizationId: "org-1", postId: "post-1", employeeEvent: "Joined",
    employeeName: "Bhavesh Khichda", employeeCode: "36", joiningDate: "2026-09-08",
  })

  const close = query.mock.calls.find(([statement]) => statement.includes("UPDATE recruitment.job_posts"))
  expect(close?.[0]).toContain("status = 'Closed'")
  expect(close?.[1]?.[2]).toContain("post-1")
  const audits = query.mock.calls
    .filter(([statement]) => statement.includes("INSERT INTO audit.events"))
    .map(([, parameters]) => parameters?.[0])
  expect(audits.join(" ")).toContain("recruitment.job.closed")
})

test("designation correction moves the retained assignment and records its previous designation", async () => {
  const source = { id: "old-post", post_code: "HR-AS-1", department_id: "hr", designation_id: "assistant", designation: "Assistant", status: "Occupied", combined_role_id: null, employee_code: "65", employee_name: "Test Employee", appointed_application_id: null }
  const destination = { ...source, id: "new-post", post_code: "HR-HO-1", designation_id: "hod", designation: "HOD", status: "Vacant", employee_code: null, employee_name: null }
  const snapshot = { id: "retained-assignment", post_id: source.id, post_code: source.post_code, joined_on: "2024-07-13", probation_due_on: "2024-08-12", legacy_probation_completed: true, ended_on: null }
  const after = { ...snapshot, post_id: destination.id, post_code: destination.post_code }
  const history = { recordedAt: "2026-10-28T10:00:00Z", previousPostCode: source.post_code, postCode: destination.post_code, previousDesignation: "Assistant", designation: "HOD", note: "Legacy title correction" }
  const query = vi.fn(async (sql: string, parameters?: readonly unknown[]) => {
    if (sql.includes("SELECT post.id, post.post_code")) return { rows: [source, destination] }
    if (sql.includes("SELECT assignment.id, assignment.joined_on")) return { rows: [{ id: snapshot.id, joined_on: snapshot.joined_on, application_id: null, snapshot }] }
    if (sql.includes("UPDATE recruitment.employee_post_assignments")) {
      expect(parameters).toEqual([destination.id, destination.post_code, snapshot.id, "org-1"])
      expect(sql).not.toMatch(/(?:probation_due_on|joined_on|legacy_probation_completed|ended_on)\s*=/)
      return { rows: [{ snapshot: after }] }
    }
    if (sql.includes("SELECT assignment.id, assignment.post_code")) return { rows: [{ id: snapshot.id, designation_history: [history] }] }
    return { rows: [] }
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({ pool: { query, connect: async () => client } as unknown as Pool })
  await expect(repository.correctEmployeeDesignation({ organizationId: "org-1", postId: source.id,
    destinationPostId: destination.id, expectedEmployeeCode: "65", reason: history.note,
  })).resolves.toEqual({ id: destination.id })
  expect(query).toHaveBeenCalledWith("SELECT set_config('mrm.designation_correction', 'true', true)")
  expect(query).toHaveBeenCalledWith("SELECT set_config('mrm.designation_correction', 'false', true)")
  expect(query).toHaveBeenCalledWith(expect.stringContaining("status = 'Occupied'"), ["Test Employee", "65", snapshot.joined_on, null, null, destination.id, "org-1"])
  const audit = query.mock.calls.find(([sql]) => sql.includes("INSERT INTO audit.events"))
  const events = JSON.parse(String(audit?.[1]?.[0])) as Array<{ eventType: string; beforeState: typeof snapshot; afterState: typeof snapshot; reason: string }>
  expect(events[0]).toMatchObject({ eventType: "recruitment.employee.designation_corrected", beforeState: snapshot, afterState: after, reason: history.note })
  await expect(repository.listEmployeeAssignments("org-1")).resolves.toMatchObject([{ id: snapshot.id, designationHistory: [history] }])
})

test("transfer to a combined job keeps the original assignment and records each overlapping handover", async () => {
  const source = { id: "source", post_code: "MM-AS-1", status: "Occupied",
    combined_role_id: null, employee_code: "65", employee_name: "Incoming Employee" }
  const primary = { id: "primary", post_code: "ST-HO-1", status: "Resigned",
    combined_role_id: "combined", active_role_member: true, is_primary: true,
    employee_code: "20", last_working_date: "2099-11-30" }
  const secondary = { ...primary, id: "secondary", post_code: "ST-2-HO-1", is_primary: false, status: "Occupied" }
  const assignment = { id: "retained", joined_on: "2024-07-13", snapshot: { post_code: source.post_code } }
  const query = vi.fn(async (sql: string) => ({ rows:
    sql.includes("JOIN recruitment.posts requested") ? [source, primary, secondary] :
    sql.includes("SELECT assignment.id, assignment.employee_name") ? [assignment] :
    sql.includes("RETURNING to_jsonb(assignment)") ? [{ snapshot: { post_code: primary.post_code } }] : [] }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({ pool: { connect: async () => client } as unknown as Pool })
  const input = { organizationId: "org-1", postId: source.id, destinationPostId: primary.id,
    expectedEmployeeCode: "65", reason: "Department transfer",
    postChangedOn: "2026-12-01", newProbationDueOn: "2027-05-31" }

  await expect(repository.transferEmployee(input)).rejects.toThrow("Every destination post")
  expect(query).not.toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.posts"), expect.anything())

  secondary.status = "Resigned"
  await expect(repository.transferEmployee(input)).resolves.toEqual({ id: primary.id })
  expect(query).toHaveBeenCalledWith(expect.stringContaining("to_jsonb(post), 'Joined'"),
    ["org-1", [primary.id, secondary.id], source.employee_name, "65", null])
  expect(query).toHaveBeenCalledWith(expect.stringContaining("SET post_id = $1, post_code = $2"),
    [primary.id, primary.post_code, assignment.id, "org-1", "2026-12-01", "2027-05-31"])
  expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO recruitment.employee_post_assignments"),
    [assignment.id, [secondary.id]])
})

test("designation correction rejects an occupied destination before changing either assignment", async () => {
  const query = vi.fn(async (sql: string) => ({ rows: sql.includes("SELECT post.id, post.post_code") ? [
    { id: "old-post", status: "Occupied", employee_code: "65", combined_role_id: null, department_id: "hr", designation_id: "assistant" },
    { id: "new-post", status: "Occupied", employee_code: "66", combined_role_id: null, department_id: "hr", designation_id: "hod" },
  ] : [] }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({ pool: { connect: async () => client } as unknown as Pool })
  await expect(repository.correctEmployeeDesignation({ organizationId: "org-1", postId: "old-post",
    destinationPostId: "new-post", expectedEmployeeCode: "65", reason: "Legacy correction",
  })).rejects.toThrow("vacant standalone post")
  expect(query).toHaveBeenCalledWith("ROLLBACK")
  expect(query.mock.calls.some(([sql]) => sql.trimStart().startsWith("UPDATE"))).toBe(false)
})

test("role change releases only the standalone post and records a non-departure event", async () => {
  const query = vi.fn(async (statement: string, parameters?: unknown[]) => {
    if (statement.includes("SELECT id, employee_name, employee_code")) return { rows: [{
      id: "post-1", employee_name: "Khattar Ronit", employee_code: "34",
      status: "Occupied", combined_role_id: null, can_replace: false,
      joining_date: "2025-01-01", last_working_date: null,
    }] }
    if (statement.includes("SELECT 1 FROM recruitment.posts")) return { rows: [{ "?column?": 1 }] }
    if (statement.includes("UPDATE recruitment.posts")) {
      expect(parameters?.[2]).toBe("Vacant")
      expect(parameters?.[7]).toEqual(["post-1"])
      return { rows: [{ id: "post-1" }] }
    }
    return { rows: [] }
  })
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })
  await repository.assignEmployee({
    organizationId: "org-1", postId: "post-1", employeeEvent: "Role Changed",
    lastWorkingDate: "2026-09-20", exitNote: "Combined role split",
  })
  const lifecycle = query.mock.calls.find(([statement]) => statement.includes("mrm.employee_exit_type"))
  expect(lifecycle?.[1]?.slice(0, 3)).toEqual(["2026-09-20", "Role Changed", "Combined role split"])
  const audit = query.mock.calls.find(([statement]) => statement.includes("INSERT INTO audit.events"))
  expect(audit?.[1]?.[0]).toContain("recruitment.employee.role_changed")
})

test("role change cannot release a whole combined job", async () => {
  const query = vi.fn(async (statement: string) => ({ rows: statement.includes("SELECT id, employee_name, employee_code")
    ? [{ id: "post-1", employee_name: "Employee One", employee_code: "101",
      status: "Occupied", combined_role_id: "combined-1", can_replace: false,
      joining_date: "2025-01-01", last_working_date: null }]
    : statement.includes("FROM recruitment.combined_role_posts")
      ? [{ id: "post-1", employee_name: "Employee One", employee_code: "101",
        status: "Occupied", can_replace: false, joining_date: "2025-01-01",
        last_working_date: null }]
      : [] }))
  const client = { query, release: vi.fn() } as unknown as PoolClient
  const repository = createRecruitmentRepository({
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
  })
  await expect(repository.assignEmployee({
    organizationId: "org-1", postId: "post-1", employeeEvent: "Role Changed",
    lastWorkingDate: "2026-09-20",
  })).rejects.toThrow("standalone post")
  expect(query.mock.calls.some(([statement]) => statement.includes("UPDATE recruitment.posts"))).toBe(false)
})

describe("reviseCandidateAppointment", () => {
  function fixture() {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("JOIN recruitment.combined_roles combined")) return { rows: [] }
      if (sql.includes("FROM recruitment.applications application")) return { rows: [{
        id: "application-1", candidate_id: "candidate-1", job_id: "job-1",
        post_id: "post-1", status: "Approved", willing_to_join: true, joining_date: "2026-11-03",
      }] }
      if (sql.includes("FROM recruitment.posts post")) return { rows: [
        { id: "post-1", status: "Appointed", employee_code: null, appointed_application_id: "application-1" },
        { id: "post-2", status: "Appointed", employee_code: null, appointed_application_id: "application-1" },
      ] }
      if (sql.includes("FROM recruitment.employment_letters")) return { rows: [{
        id: "letter-1", post_id: "post-1", employee_name: "Harsh Maniar",
        department: "HR", designation: "HOD", reference_number: "MRMPL-HR-202627-OL-3",
      }] }
      if (sql.includes("nextval")) return { rows: [{ value: "5" }] }
      if (sql.includes("INSERT INTO recruitment.employment_letters")) return { rows: [{ id: "letter-2" }] }
      return { rows: [], rowCount: 1 }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({ pool: { connect: vi.fn(async () => client) } as unknown as Pool })
    const input = {
      organizationId: "org-1", applicationId: "application-1", previousLetterId: "letter-1",
      joiningDate: "2026-10-03", previousJoiningDate: "2026-11-03", reason: "Correct offer terms",
      salaryBeforeProbation: 26000, salaryAfterProbationMinimum: 28000, salaryAfterProbationMaximum: 32000,
      issuedOn: "2026-09-14",
      details: { dutyStartTime: "09:00", dutyEndTime: "19:00", payPeriod: "month" as const,
        postalAddress: "Jamnagar", probationLength: 3, probationUnit: "months" as const,
        signatoryName: "Ankit Khattar", signatoryDesignation: "Engineering Lead" },
      renderPdf: vi.fn(async () => Buffer.from("%PDF-revised")),
    }
    return { query, repository, input }
  }

  test("saves corrected terms and a new PDF together while retaining the old offer", async () => {
    const { query, repository, input } = fixture()
    await expect(repository.reviseCandidateAppointment(input)).resolves.toMatchObject({ letterId: "letter-2" })
    expect(input.renderPdf).toHaveBeenCalledWith(expect.objectContaining({
      identity: expect.objectContaining({ joiningDate: "2026-10-03" }), salary: 26000,
      details: expect.objectContaining({ dutyStartTime: "09:00", dutyEndTime: "19:00",
        salaryAfterProbationMinimum: 28000, salaryAfterProbationMaximum: 32000 }),
    }))
    expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.posts"),
      ["2026-10-03", null, ["post-1", "post-2"], "org-1"])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.applications"),
      ["2026-10-03", null, "application-1", "org-1", 26000, 28000, 32000])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO recruitment.employment_letters"),
      expect.arrayContaining([Buffer.from("%PDF-revised"), "MRMPL-HR-202627-OL-5-offer-letter.pdf"]))
    expect(query.mock.calls.some(([sql]) => sql.includes("UPDATE recruitment.employment_letters"))).toBe(false)
    expect(query).toHaveBeenCalledWith("COMMIT")
  })

  test("PDF failure rolls back without changing the appointment", async () => {
    const { query, repository, input } = fixture()
    input.renderPdf.mockRejectedValueOnce(new Error("PDF generation failed"))
    await expect(repository.reviseCandidateAppointment(input)).rejects.toThrow("PDF generation failed")
    expect(query.mock.calls.some(([sql]) => sql.includes("UPDATE recruitment.") || sql.includes("INSERT INTO"))).toBe(false)
    expect(query).toHaveBeenCalledWith("ROLLBACK")
  })
})

describe("assignEmployee", () => {
  test("rejects actions that bypass the retained employee or candidate lifecycle", async () => {
    const post = { id: "post-1", status: "Occupied", can_replace: false, combined_role_id: null,
      employee_name: "Test Employee", employee_code: "65", joining_date: "2020-01-01",
      last_working_date: null as string | null, appointed_application_id: null as string | null }
    const query = vi.fn(async (sql: string) => ({ rows:
      sql.includes("SELECT id, employee_name, employee_code") ? [{ ...post }]
        : sql.includes("UPDATE recruitment.posts") ? [{ id: post.id }] : [] }))
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({ pool: { connect: async () => client } as unknown as Pool })
    const input = { organizationId: "org-1", postId: post.id, employeeName: post.employee_name,
      employeeCode: post.employee_code, joiningDate: post.joining_date, identityCorrection: true }
    await expect(repository.assignEmployee({ ...input, employeeEvent: "Appointed" }))
      .rejects.toThrow("already joined")
    post.status = "Resigned"
    post.last_working_date = "2099-01-01"
    await expect(repository.assignEmployee({ ...input, employeeEvent: "Joined" }))
      .rejects.toThrow("different Employee ID")
    post.last_working_date = "2000-01-01"
    await expect(repository.assignEmployee({ ...input, employeeEvent: "Resignation Withdrawn", exitNote: "Stayed" }))
      .rejects.toThrow("before the last working date")
    post.status = "Appointed"
    post.appointed_application_id = "application-1"
    await expect(repository.assignEmployee({ ...input, employeeEvent: "Removed" }))
      .rejects.toThrow("Did Not Join")
    expect(query.mock.calls.some(([sql]) => sql.trimStart().startsWith("UPDATE"))).toBe(false)
  })

  test("joins a new employee directly to a resigned post and records the outgoing assignment", async () => {
    const query = vi.fn(async (sql: string) => ({ rows:
      sql.includes("SELECT id, employee_name, employee_code") ? [{
        id: "post-1", status: "Resigned", combined_role_id: null,
        employee_name: "Outgoing Employee", employee_code: "65", last_working_date: "2026-09-01",
      }] : [] }))
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({ pool: { connect: async () => client } as unknown as Pool })
    await expect(repository.assignEmployee({ organizationId: "org-1", postId: "post-1",
      employeeEvent: "Joined", employeeName: "Incoming Employee", employeeCode: "66",
      joiningDate: "2026-09-02" })).resolves.toEqual({ id: "post-1" })
    expect(query).toHaveBeenCalledWith(expect.stringContaining("to_jsonb(post), 'Joined'"),
      ["org-1", ["post-1"], "Incoming Employee", "66", null])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.posts"),
      ["Incoming Employee", "66", "Occupied", null, "org-1", ["post-1"], null, "2026-09-02"])
  })

  test.each([
    {
      event: "Replacement Joined",
      employeeCode: "104",
      canReplace: true,
      expectedError: "different Employee ID",
      expectedStatus: "Resigned",
      replacementStatus: "Pending",
    },
    {
      event: "Replacement Joined",
      canReplace: false,
      expectedError: null,
      expectedStatus: "Occupied",
      replacementStatus: "Joined",
    },
    {
      event: "Replacement Joined",
      canReplace: true,
      expectedError: null,
      expectedStatus: "Occupied",
      replacementStatus: "Joined",
    },
    {
      event: "Cancel Replacement",
      canReplace: false,
      expectedError: null,
      expectedStatus: "Resigned",
      replacementStatus: "Cancelled",
    },
  ])(
    "$event respects notice and preserves history (vacant: $canReplace)",
    async ({
      event,
      canReplace,
      expectedError,
      expectedStatus,
      replacementStatus,
      ...input
    }) => {
      const post = {
        id: "00000000-0000-4000-8000-000000000001",
        combined_role_id: null,
        employee_name: "Outgoing Employee",
        employee_code: "104",
        status: "Resigned",
        last_working_date: "2026-09-26",
        can_replace: canReplace,
        current_date: canReplace ? "2026-09-27" : "2026-09-10",
      }
      const history = {
        id: "replacement-1",
        employeeName: "Incoming Employee",
        employeeCode: "205",
        status: "Pending",
        outgoingEmployeeName: "Outgoing Employee",
        outgoingEmployeeCode: "104",
        outgoingLastWorkingDate: "2026-09-26",
      }
      const query = vi.fn(
        async (statement: string, parameters?: readonly unknown[]) => {
          if (statement.includes("SELECT id, employee_name, employee_code"))
            return { rows: [post] }
          if (statement.includes("SELECT id, post_id, employee_name"))
            return {
              rows:
                history.status === "Pending"
                  ? [
                      {
                        id: history.id,
                        post_id: post.id,
                        employee_name: history.employeeName,
                        employee_code: history.employeeCode,
                      },
                    ]
                  : [],
            }
          if (statement.includes("UPDATE recruitment.post_replacements"))
            history.status =
              event === "Replacement Joined" ? "Joined" : "Cancelled"
          if (statement.includes("UPDATE recruitment.posts")) {
            post.employee_name = String(parameters?.[0])
            post.employee_code = String(parameters?.[1])
            post.status = String(parameters?.[2])
          }
          if (statement.includes("FROM recruitment.posts post"))
            return { rows: [{ ...post, replacement_appointments: [history] }] }
          return { rows: [], rowCount: 1 }
        }
      )
      const client = { query, release: vi.fn() } as unknown as PoolClient
      const repository = createRecruitmentRepository({
        pool: { query, connect: vi.fn(async () => client) } as unknown as Pool,
      })
      const command = repository.assignEmployee({
        postId: post.id,
        organizationId: "00000000-0000-4000-8000-000000000010",
        employeeEvent: event,
        ...input,
      })
      if (expectedError) await expect(command).rejects.toThrow(expectedError)
      else await command
      expect(
        (await repository.listPosts("00000000-0000-4000-8000-000000000010"))[0]
      ).toMatchObject({
        status: expectedStatus,
        employeeName:
          expectedStatus === "Occupied"
            ? "Incoming Employee"
            : "Outgoing Employee",
        employeeCode: expectedStatus === "Occupied" ? "205" : "104",
        replacementAppointments: [
          {
            status: replacementStatus,
            outgoingEmployeeName: "Outgoing Employee",
            outgoingEmployeeCode: "104",
            outgoingLastWorkingDate: "2026-09-26",
          },
        ],
      })
    }
  )

  test("reserves a replacement during notice without overwriting the outgoing employee", async () => {
    const post = {
      id: "00000000-0000-4000-8000-000000000001",
      appointed_application_id: "outgoing-application",
      combined_role_id: null,
      employee_name: "Outgoing Employee",
      employee_code: "104",
      status: "Resigned",
      last_working_date: "2099-09-26",
      can_replace: false,
      post_code: "OCMM-AS-1",
      current_date: "2099-09-10",
    }
    let replacement:
      | { employeeName: string; employeeCode: string | null; status: string }
      | undefined
    const query = vi.fn(
      async (statement: string, parameters?: readonly unknown[]) => {
        if (statement.includes("INSERT INTO recruitment.post_replacements")) {
          replacement = {
            employeeName: String(parameters?.[2]),
            employeeCode: parameters?.[3] as string | null,
            status: "Pending",
          }
          return { rows: [{ id: "replacement-1" }], rowCount: 1 }
        }
        if (statement.includes("UPDATE recruitment.posts")) {
          post.employee_name = String(parameters?.[0])
          post.employee_code = String(parameters?.[1])
          post.status = String(parameters?.[2])
          return { rows: [{ id: post.id }], rowCount: 1 }
        }
        if (
          statement.includes("SELECT id, employee_name, employee_code") ||
          statement.includes("SELECT post.*")
        ) {
          return { rows: [post], rowCount: 1 }
        }
        if (statement.includes("FROM recruitment.posts post")) {
          return {
            rows: [
              {
                ...post,
                replacement_appointments: replacement ? [replacement] : [],
              },
            ],
            rowCount: 1,
          }
        }
        return { rows: [], rowCount: 0 }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { query, connect: vi.fn(async () => client) } as unknown as Pool,
    })
    await repository.assignEmployee({
      employeeName: "Incoming Employee",
      employeeEvent: "Appointed",
      organizationId: "00000000-0000-4000-8000-000000000010",
      postId: post.id,
    })
    expect(
      (await repository.listPosts("00000000-0000-4000-8000-000000000010"))[0]
    ).toMatchObject({
      appointedApplicationId: "outgoing-application",
      employeeName: "Outgoing Employee",
      employeeCode: "104",
      lastWorkingDate: "2099-09-26",
      status: "Resigned",
      replacementAppointments: [
        {
          employeeName: "Incoming Employee",
          employeeCode: null,
          status: "Pending",
        },
      ],
    })
  })

  test("rejects replacing an occupied employee before the post is vacated", async () => {
    const postId = "00000000-0000-4000-8000-000000000001"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT id, employee_name, employee_code")) {
        return {
          rows: [
            {
              can_replace: false,
              combined_role_id: null,
              employee_code: "EMP-1",
              employee_name: "Current Employee",
              id: postId,
              last_working_date: null,
              status: "Occupied",
            },
          ],
        }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await expect(
      repository.assignEmployee({
        employeeCode: "EMP-2",
        employeeEvent: "Joined",
        employeeName: "Replacement Employee",
        organizationId: "00000000-0000-4000-8000-000000000010",
        postId,
      })
    ).rejects.toThrow("vacate the post before assigning a different person")
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.posts")
      )
    ).toBe(false)
  })

  test("assigns the employee to every post in a combined role", async () => {
    const selectedPostId = "00000000-0000-4000-8000-000000000001"
    const relatedPostId = "00000000-0000-4000-8000-000000000002"

    const query = vi.fn(
      async (statement: string, parameters?: readonly unknown[]) => {
        if (statement.includes("FROM recruitment.combined_role_posts")) {
          return {
            rowCount: 2,
            rows: [
              {
                employee_code: null,
                employee_name: null,
                id: selectedPostId,
              },
              {
                employee_code: null,
                employee_name: null,
                id: relatedPostId,
              },
            ],
          }
        }
        if (statement.includes("SELECT id, employee_name, employee_code")) {
          return {
            rowCount: 1,
            rows: [
              {
                combined_role_id: "00000000-0000-4000-8000-000000000003",
                employee_code: null,
                employee_name: null,
                id: selectedPostId,
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.posts")) {
          return {
            rowCount: 2,
            rows: [{ id: selectedPostId }, { id: relatedPostId }],
          }
        }
        return { rowCount: 0, rows: [], parameters }
      }
    )
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await repository.assignEmployee({
      employeeCode: "104",
      employeeEvent: "Appointed",
      employeeName: "Combined employee",
      organizationId: "00000000-0000-4000-8000-000000000010",
      postId: selectedPostId,
    })

    const updateCall = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.posts")
    )
    expect(updateCall?.[1]?.[7]).toEqual([selectedPostId, relatedPostId])
  })

  test("corrects the employee ID for the same occupied employee", async () => {
    const postId = "00000000-0000-4000-8000-000000000001"
    const query = vi.fn(
      async (statement: string, parameters?: readonly unknown[]) => {
        if (statement.includes("SELECT id, employee_name, employee_code")) {
          return {
            rows: [
              {
                can_replace: false,
                combined_role_id: null,
                employee_code: "10A4",
                employee_name: "Current Employee",
                id: postId,
                last_working_date: null,
                status: "Occupied",
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.posts")) {
          return { rows: [{ id: postId }] }
        }
        return { rows: [], parameters }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.assignEmployee({
      employeeCode: "104",
      employeeEvent: "Joined",
      employeeName: "Current Employee",
      organizationId: "00000000-0000-4000-8000-000000000010",
      postId,
    })

    const update = (
      query.mock.calls as unknown as Array<[string, unknown[]]>
    ).find(([statement]) => statement.includes("UPDATE recruitment.posts"))
    expect(update?.[1]?.[1]).toBe("104")
  })

  test("corrects identity and keeps joined dates consistent in explicit correction mode", async () => {
    const postId = "00000000-0000-4000-8000-000000000001"
    const query = vi.fn(
      async (statement: string, parameters?: readonly unknown[]) => {
        if (statement.includes("SELECT id, employee_name, employee_code")) {
          return {
            rows: [
              {
                can_replace: false,
                combined_role_id: null,
                employee_code: "104",
                employee_name: "Currnt Employee",
                id: postId,
                last_working_date: null,
                status: "Occupied",
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.posts")) {
          return { rows: [{ id: postId }] }
        }
        return { rows: [], parameters }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.assignEmployee({
      employeeCode: "105",
      employeeEvent: "Joined",
      employeeName: "Current Employee",
      identityCorrection: true,
      organizationId: "00000000-0000-4000-8000-000000000010",
      postId,
      joiningDate: "2026-10-01",
      probationDueOn: "2026-11-01",
    })

    const update = (
      query.mock.calls as unknown as Array<[string, unknown[]]>
    ).find(([statement]) => statement.includes("UPDATE recruitment.posts"))
    expect(update?.[1]?.slice(0, 3)).toEqual([
      "Current Employee",
      "105",
      "Occupied",
    ])
    expect(query).toHaveBeenCalledWith(expect.stringContaining("UPDATE recruitment.employee_post_assignments"),
      ["2026-11-01", "00000000-0000-4000-8000-000000000010", [postId], "105", "2026-10-01"])
    expect(query.mock.calls.find(([sql]) => sql.includes("UPDATE recruitment.employee_post_assignments"))?.[0])
      .toContain("joined_on = COALESCE($5::date, joined_on)")
  })

  test("rejects a bulk workbook before updating when any target is invalid", async () => {
    const combinedPostId = "00000000-0000-4000-8000-000000000001"
    const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
      void _parameters
      if (statement.includes("lower(combined.vacancy_code)")) {
        return {
          rowCount: 1,
          rows: [
            {
              post_id: combinedPostId,
              target_code: "cmb-1",
              target_type: "combined",
            },
          ],
        }
      }
      if (statement.includes("lower(post_code) AS target_code")) {
        return { rowCount: 0, rows: [] }
      }
      return { rowCount: 0, rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await expect(
      repository.bulkAssignEmployees({
        assignments: [
          {
            employeeCode: "EMP-1",
            employeeEvent: "Joined",
            employeeName: "Combined employee",
            rowNumber: 2,
            targetCode: "CMB-1",
            targetType: "combined",
          },
          {
            employeeCode: "EMP-2",
            employeeEvent: "Joined",
            employeeName: "Individual employee",
            rowNumber: 8,
            targetCode: "BAD-POST",
            targetType: "individual",
          },
        ],
        organizationId: "00000000-0000-4000-8000-000000000010",
      })
    ).rejects.toThrow(
      "Individual Posts row 8: BAD-POST is not an available individual post."
    )
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.posts")
      )
    ).toBe(false)
  })

  test("requires a CSV assignment target to be vacant", async () => {
    const postId = "00000000-0000-4000-8000-000000000001"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("lower(post.post_code) AS target_code")) {
        return {
          rowCount: 1,
          rows: [
            {
              combined_role_id: null,
              employee_code: "EMP-1",
              employee_name: "Existing Employee",
              is_primary: false,
              post_code: "POST-01",
              post_id: postId,
              post_status: "Occupied",
              target_code: "post-01",
              target_type: "individual",
            },
          ],
        }
      }
      return { rowCount: 0, rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await expect(
      repository.bulkAssignEmployees({
        assignments: [
          {
            employeeCode: "EMP-2",
            employeeEvent: "Joined",
            employeeName: "New Employee",
            rowNumber: 2,
            targetCode: "POST-01",
            targetType: "individual",
          },
        ],
        organizationId: "00000000-0000-4000-8000-000000000010",
        requireVacantTargets: true,
      })
    ).rejects.toThrow(
      "Individual Posts row 2: POST-01 is occupied. Vacate it manually before bulk assignment."
    )
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.posts")
      )
    ).toBe(false)
  })
})

describe("deleteCombinedRole", () => {
  test("deletes a combined grouping through the guarded database operation", async () => {
    const query = vi.fn(async () => ({ rows: [] }))
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: async () => client } as unknown as Pool,
    })
    await expect(repository.deleteCombinedRole({
      organizationId: "00000000-0000-4000-8000-000000000010",
      combinedRoleId: "00000000-0000-4000-8000-000000000020",
    })).resolves.toEqual({ id: "00000000-0000-4000-8000-000000000020" })
  })
})

describe("updateCombinedRole", () => {
  test("applies the selected template and occupied employee to every combined post", async () => {
    const organizationId = "00000000-0000-4000-8000-000000000010"
    const combinedRoleId = "00000000-0000-4000-8000-000000000020"
    const primaryPostId = "00000000-0000-4000-8000-000000000030"
    const memberPostId = "00000000-0000-4000-8000-000000000031"
    const templateId = "00000000-0000-4000-8000-000000000040"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT * FROM recruitment.combined_roles")) {
        return {
          rows: [
            {
              id: combinedRoleId,
              name: "Combined maintenance",
              status: "Active",
              vacancy_code: "CMB-1",
            },
          ],
        }
      }
      if (
        statement.includes("SELECT id FROM recruitment.requirement_templates")
      ) {
        return { rows: [{ id: templateId }] }
      }
      if (statement.includes("SELECT id, post_code, status")) {
        return {
          rows: [
            {
              appointedApplicationId: "00000000-0000-4000-8000-000000000050",
              employeeCode: "104",
              employeeName: "Combined Employee",
              id: primaryPostId,
              joiningDate: "2026-08-20",
              lastWorkingDate: null,
              post_code: "POST-1",
              status: "Occupied",
            },
            {
              appointedApplicationId: null,
              employeeCode: null,
              employeeName: null,
              id: memberPostId,
              joiningDate: null,
              lastWorkingDate: null,
              post_code: "POST-2",
              status: "Vacant",
            },
          ],
        }
      }
      if (statement.includes("SELECT DISTINCT post.post_code")) {
        return { rows: [] }
      }
      if (
        statement.includes(
          "SELECT post_id FROM recruitment.combined_role_posts"
        )
      ) {
        return {
          rows: [{ post_id: primaryPostId }, { post_id: memberPostId }],
        }
      }
      if (statement.includes("UPDATE recruitment.combined_roles")) {
        return { rows: [{ id: combinedRoleId }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await repository.updateCombinedRole({
      combinedRoleId,
      name: "Combined maintenance",
      organizationId,
      postIds: [primaryPostId, memberPostId],
      primaryPostId,
      requirementTemplateCode: "JRT-0001",
    })

    const updatePosts = (
      query.mock.calls as unknown as Array<[string, unknown[]]>
    ).find(([statement]) => statement.includes("requirement_template_id = $3"))
    expect(updatePosts?.[0]).toContain("employee_code = CASE")
    expect(updatePosts?.[1]).toEqual([
      combinedRoleId,
      "CMB-1",
      templateId,
      true,
      "Combined Employee",
      "104",
      "Occupied",
      "2026-08-20",
      null,
      "00000000-0000-4000-8000-000000000050",
      null,
      organizationId,
      [primaryPostId, memberPostId],
    ])
  })
})

describe("createCombinedRole", () => {
  test("copies an existing occupant to every newly combined post", async () => {
    const organizationId = "00000000-0000-4000-8000-000000000010"
    const combinedRoleId = "00000000-0000-4000-8000-000000000020"
    const primaryPostId = "00000000-0000-4000-8000-000000000030"
    const memberPostId = "00000000-0000-4000-8000-000000000031"
    const applicationId = "00000000-0000-4000-8000-000000000050"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT post.id, post.post_code")) {
        return {
          rows: [
            {
              appointedApplicationId: applicationId,
              belongs_to_active_combined_role: false,
              employeeCode: "104",
              employeeName: "Combined Employee",
              id: primaryPostId,
              joiningDate: "2026-08-20",
              lastWorkingDate: null,
              post_code: "POST-1",
              status: "Occupied",
            },
            {
              appointedApplicationId: null,
              belongs_to_active_combined_role: false,
              employeeCode: null,
              employeeName: null,
              id: memberPostId,
              joiningDate: null,
              lastWorkingDate: null,
              post_code: "POST-2",
              status: "Vacant",
            },
          ],
        }
      }
      if (
        statement.includes(
          "SELECT vacancy_code FROM recruitment.combined_roles"
        )
      ) {
        return { rows: [] }
      }
      if (statement.includes("INSERT INTO recruitment.combined_roles")) {
        return { rows: [{ id: combinedRoleId }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.createCombinedRole({
      organizationId,
      postIds: [primaryPostId, memberPostId],
      primaryPostId,
    })

    const updatePosts = (
      query.mock.calls as unknown as Array<[string, unknown[]]>
    ).find(([statement]) => statement.includes("SET combined_role_id = $1"))
    expect(updatePosts?.[0]).toContain("employee_code = CASE")
    expect(updatePosts?.[1]).toEqual([
      combinedRoleId,
      expect.any(String),
      true,
      "Combined Employee",
      "104",
      "Occupied",
      "2026-08-20",
      null,
      applicationId,
      null,
      organizationId,
      [primaryPostId, memberPostId],
    ])
  })
})

describe("masters", () => {
  test.each([
    ["department", "departments", "Human Resources", "HR"],
    ["designation", "designations", "Assistant", "AS"],
  ] as const)(
    "generates the %s code from its name",
    async (kind, table, name, expectedCode) => {
      const query = vi.fn(
        async (
          ...args: [statement: string, parameters?: readonly unknown[]]
        ) => {
          const [statement] = args
          if (statement.includes(`INSERT INTO recruitment.${table}`)) {
            return {
              rows: [
                {
                  code: expectedCode,
                  id: "00000000-0000-4000-8000-000000000020",
                },
              ],
            }
          }
          return { rows: [] }
        }
      )
      const client = { query, release: vi.fn() } as unknown as PoolClient
      const repository = createRecruitmentRepository({
        pool: { connect: vi.fn(async () => client) } as unknown as Pool,
      })

      await expect(
        repository.upsertMaster({
          kind,
          name,
          organizationId: "00000000-0000-4000-8000-000000000010",
        })
      ).resolves.toMatchObject({ code: expectedCode })

      const insert = query.mock.calls.find(([statement]) =>
        statement.includes(`INSERT INTO recruitment.${table}`)
      )
      expect(insert?.[1]?.[1]).toBe(expectedCode)
    }
  )

  test("adds the next suffix when a name-derived code is already used", async () => {
    const query = vi.fn(
      async (...args: [statement: string, parameters?: readonly unknown[]]) => {
        const [statement] = args
        if (statement.includes("SELECT code FROM recruitment.departments")) {
          return { rows: [{ code: "QA" }, { code: "QA-2" }] }
        }
        if (statement.includes("INSERT INTO recruitment.departments")) {
          return {
            rows: [
              {
                code: "QA-3",
                id: "00000000-0000-4000-8000-000000000020",
              },
            ],
          }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await expect(
      repository.upsertMaster({
        kind: "department",
        name: "Quality Analytics",
        organizationId: "00000000-0000-4000-8000-000000000010",
      })
    ).resolves.toMatchObject({ code: "QA-3" })

    const insert = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO recruitment.departments")
    )
    expect(insert?.[1]?.[1]).toBe("QA-3")
  })

  test("rejects a reused name", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT code, name FROM recruitment.departments")
      ) {
        return { rows: [{ code: "DEP001", name: "Human Resources" }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await expect(
      repository.upsertMaster({
        kind: "department",
        name: "Human Resources",
        organizationId: "00000000-0000-4000-8000-000000000010",
      })
    ).rejects.toThrow('name "Human Resources" is already used')
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("INSERT INTO recruitment.departments")
      )
    ).toBe(false)
  })

  test("can rename a department while clearing its existing references", async () => {
    const departmentId = "00000000-0000-4000-8000-000000000020"
    const organizationId = "00000000-0000-4000-8000-000000000010"
    const actorUserId = "00000000-0000-4000-8000-000000000030"
    const query = vi.fn(
      async (...args: [statement: string, parameters?: readonly unknown[]]) => {
        const [statement] = args
        if (statement.includes("recruitment.rename_department_master")) {
          return {
            rows: [
              {
                cleared_candidate_count: 3,
                cleared_post_count: 2,
                cleared_template_count: 1,
                id: departmentId,
                updated_job_count: 4,
              },
            ],
          }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await expect(
      repository.renameDepartmentMaster({
        actorUserId,
        departmentId,
        name: "People And Culture",
        organizationId,
        referenceMode: "clear",
      })
    ).resolves.toEqual({
      clearedCandidateCount: 3,
      clearedPostCount: 2,
      clearedTemplateCount: 1,
      id: departmentId,
      updatedJobCount: 4,
    })
    expect(
      query.mock.calls.find(([statement]) =>
        statement.includes("recruitment.rename_department_master")
      )?.[1]
    ).toEqual([
      organizationId,
      departmentId,
      "People And Culture",
      true,
      actorUserId,
    ])
  })
})

describe("combined job templates", () => {
  test("creates a distinct job for a vacant post with a closed recruitment history", async () => {
    const query = vi.fn(async (statement: string, parameters?: readonly unknown[]) => {
      if (statement.includes("SELECT selected.combined_role_id")) {
        return { rows: [{ post_id: "post-1", combined_role_id: null, vacancy_code: "PC0IQ-AS-7", has_pending_replacement: false }] }
      }
      if (statement.includes("FROM recruitment.job_posts job")) return { rows: [], rowCount: 0 }
      if (statement.includes("SELECT job_number FROM recruitment.job_posts")) {
        return { rows: [{ job_number: "PC0IQ-AS-7" }] }
      }
      if (statement.includes("INSERT INTO recruitment.job_posts")) {
        expect(parameters).toContain("PC0IQ-AS-7-2")
        return { rows: [{ id: "new-job" }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await expect(repository.createJobFromPost({
      organizationId: "org-1", postId: "post-1",
    })).resolves.toEqual({ id: "new-job" })
    expect(query.mock.calls.some(([statement]) => statement.includes("UPDATE recruitment.job_posts"))).toBe(false)
  })

  test("creates a job with the chosen template and target date, or explicitly no template", async () => {
    const query = vi.fn(async (statement: string, _parameters?: readonly unknown[]) => {
      void _parameters
      if (statement.includes("SELECT selected.combined_role_id")) {
        return { rows: [{ post_id: "post-1", combined_role_id: null, vacancy_code: "POST-1" }] }
      }
      if (statement.includes("FROM recruitment.job_posts job")) return { rows: [], rowCount: 0 }
      if (statement.includes("SELECT id FROM recruitment.requirement_templates")) return { rows: [{ id: "template-1" }] }
      if (statement.includes("INSERT INTO recruitment.job_posts")) return { rows: [{ id: "job-1" }] }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({ pool: { connect: vi.fn(async () => client) } as unknown as Pool })
    const input = { organizationId: "org-1", postId: "post-1", targetDate: "2026-10-01" }
    await repository.createJobFromPost({ ...input, requirementTemplateCode: "JT-1" })
    await repository.createJobFromPost({ ...input, requirementTemplateCode: "" })
    const inserts = query.mock.calls.filter(([sql]) => sql.includes("INSERT INTO recruitment.job_posts"))
    expect(inserts[0]?.[1]).toEqual(["2026-10-01", null, expect.any(String), "post-1", "org-1", true, "JT-1", "POST-1"])
    expect(inserts[1]?.[1]?.slice(-3)).toEqual([true, null, "POST-1"])
    expect(query.mock.calls.find(([sql]) => sql.includes("SELECT id FROM recruitment.requirement_templates"))?.[1]).toEqual(["org-1", "JT-1", null])
  })

  test("prefers the template explicitly selected on the combined posts", async () => {
    const postId = "00000000-0000-4000-8000-000000000001"
    const combinedRoleId = "00000000-0000-4000-8000-000000000002"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT selected.combined_role_id")) {
        return {
          rows: [{ combined_role_id: combinedRoleId, post_id: postId, vacancy_code: "CMB-1" }],
        }
      }
      if (statement.includes("FROM recruitment.job_posts job")) {
        return { rowCount: 0, rows: [] }
      }
      if (statement.includes("INSERT INTO recruitment.job_posts")) {
        expect(statement).toContain(
          "candidate.id = post.requirement_template_id"
        )
        expect(statement).toContain("candidate.combined_role_id = combined.id")
        expect(
          statement.indexOf("candidate.id = post.requirement_template_id")
        ).toBeLessThan(
          statement.indexOf("candidate.combined_role_id = combined.id) DESC")
        )
        return { rows: [{ id: "job-1" }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.createJobFromPost({
      organizationId: "00000000-0000-4000-8000-000000000010",
      postId,
    })

    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("INSERT INTO recruitment.job_posts")
      )
    ).toBe(true)
  })
})

describe("candidate conversation logs", () => {
  const organizationId = "00000000-0000-4000-8000-000000000010"
  const eventId = "00000000-0000-4000-8000-000000000011"

  test("includes department and a linked interview event without copying conversation logs", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("FROM recruitment.candidate_events event")) {
        return {
          rows: [
            {
              candidate_id: "00000000-0000-4000-8000-000000000012",
              candidate_name: "Candidate",
              candidate_phone: "9999999999",
              department: "Quality",
              event_type: "Phone Call",
              id: eventId,
              job_number: null,
              notes: "Follow up tomorrow",
              occurred_at: "2026-08-10T10:00:00.000Z",
              title: "Follow-up",
            },
            {
              candidate_id: "00000000-0000-4000-8000-000000000012",
              candidate_name: "Candidate",
              candidate_phone: "9999999999",
              department: "Quality",
              event_type: "Interview Outcome",
              id: "interview:outcome",
              job_number: "JOB-1",
              notes: "Interviewer: HR",
              occurred_at: "2026-08-10T11:00:00.000Z",
              title: "Screening Round — Approved",
              interview_href: "/hr/jobs/job-1#interview-round-1",
            },
          ],
        }
      }
      return { rows: [] }
    })
    const repository = createRecruitmentRepository({
      pool: { query } as unknown as Pool,
    })

    const events = await repository.listCandidateEvents(organizationId)

    expect(events[0]?.department).toBe("Quality")
    expect(events[0]?.interviewHref).toBeNull()
    expect(events[1]?.interviewHref).toBe("/hr/jobs/job-1#interview-round-1")
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0]?.[0]).toContain(
      "department.id = candidate.preferred_department_id"
    )
  })

  test("edits a log inside its organization and writes an audit record", async () => {
    const query = vi.fn(
      async (statement: string, _parameters?: readonly unknown[]) => {
        void _parameters
        if (statement.includes("SELECT * FROM recruitment.candidate_events")) {
          return {
            rows: [
              {
                event_type: "Phone Call",
                id: eventId,
                notes: "Original",
                title: "Initial Contact",
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.candidate_events")) {
          return {
            rows: [
              {
                event_type: "WhatsApp",
                id: eventId,
                notes: "Updated",
                title: "Follow-up",
              },
            ],
          }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.updateCandidateEvent({
      eventId,
      eventType: "WhatsApp",
      notes: "Updated",
      organizationId,
      title: "Follow-up",
    })

    const updateCall = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.candidate_events")
    )
    expect(updateCall?.[1]).toEqual([
      "WhatsApp",
      "Follow-up",
      "Updated",
      eventId,
      organizationId,
    ])
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("INSERT INTO audit.events")
      )
    ).toBe(true)
  })

  test("deletes a log inside its organization and retains audit evidence", async () => {
    const query = vi.fn(
      async (statement: string, _parameters?: readonly unknown[]) => {
        void _parameters
        if (statement.includes("recruitment.delete_candidate_event")) {
          return {
            rows: [
              {
                deleted_event: {
                  event_type: "Phone Call",
                  id: eventId,
                  notes: "Remove me",
                  title: "Follow-up",
                },
              },
            ],
          }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.deleteCandidateEvent({ eventId, organizationId })

    const deleteActionCall = query.mock.calls.find(([statement]) =>
      statement.includes("recruitment.delete_candidate_event")
    )
    expect(deleteActionCall?.[1]).toEqual([organizationId, eventId])
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("DELETE FROM recruitment.candidate_events")
      )
    ).toBe(false)
    const auditCall = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO audit.events")
    )
    expect(auditCall?.[1]?.[0]).toContain("recruitment.candidate_event.deleted")
    expect(auditCall?.[1]?.[0]).toContain("Remove me")
  })
})

describe("job workspace", () => {
  test("returns one job with its applications and every interview round", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("count(application.id)::int AS applicant_count")) {
        return {
          rows: [
            {
              applicant_count: 1,
              id: "job-1",
              job_number: "JOB-1",
              post_code: "QC-IN-1",
              post_date: "2026-08-06",
              status: "Open",
              target_date: "2026-08-20",
              title: "Inspector / Quality Control",
              vacancy_code: "QC-IN-1",
            },
          ],
        }
      }
      if (statement.includes("count(interview.id)::int AS interview_count")) {
        return {
          rows: [
            {
              candidate_email: "candidate@example.com",
              candidate_id: "candidate-1",
              candidate_name: "Candidate One",
              candidate_phone: "9999999999",
              current_company: null,
              experience: "4 years",
              has_resume: true,
              id: "application-1",
              interview_at: "2026-08-08 10:00:00+00",
              interview_count: 2,
              joining_date: null,
              planned_round: "Department Round",
              status: "Interview",
            },
          ],
        }
      }
      if (statement.includes("FROM recruitment.interviews interview")) {
        return {
          rows: [
            {
              application_id: "application-1",
              candidate_name: "Candidate One",
              comments: "Strong fundamentals",
              created_at: "2026-08-06 09:00:00+00",
              id: "interview-1",
              interviewer_name: "Manager",
              joining_date: null,
              round_name: "Screening Round",
              scheduled_at: "2026-08-07 10:00:00+00",
              score: "8",
              status: "Approved",
              updated_at: "2026-08-07 11:00:00+00",
            },
            {
              application_id: "application-1",
              candidate_name: "Candidate One",
              comments: null,
              created_at: "2026-08-07 11:05:00+00",
              id: "interview-2",
              interviewer_name: null,
              joining_date: null,
              round_name: "Department Round",
              scheduled_at: "2026-08-08 10:00:00+00",
              score: null,
              status: "Scheduled",
              updated_at: "2026-08-07 11:05:00+00",
            },
          ],
        }
      }
      return { rows: [] }
    })
    const repository = createRecruitmentRepository({
      pool: { query } as unknown as Pool,
    })

    const workspace = await repository.getJobWorkspace(
      "organization-1",
      "job-1"
    )

    expect(workspace?.job.jobNumber).toBe("JOB-1")
    expect(workspace?.applications[0]).toEqual(
      expect.objectContaining({
        candidateName: "Candidate One",
        hasResume: true,
        interviewCount: 2,
        nextRound: "Technical Round",
      })
    )
    expect(workspace?.interviews).toEqual([
      expect.objectContaining({ roundName: "Screening Round", score: 8 }),
      expect.objectContaining({
        roundName: "Department Round",
        status: "Scheduled",
      }),
    ])
  })

  test("stores a schedule on the interview round as well as the application", async () => {
    const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
      void _parameters
      if (
        statement.includes("SELECT id") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Assigned" }] }
      }
      if (statement.includes("SELECT round_name, status")) {
        return {
          rows: [
            {
              round_name: "Screening Round",
              scheduled_at: "2026-08-08 10:00:00+00",
              status: "Scheduled",
            },
          ],
        }
      }
      if (statement.includes("UPDATE recruitment.applications")) {
        return { rows: [{ id: "application-1", status: "Interview" }] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await repository.scheduleInterview({
      applicationId: "application-1",
      interviewAt: "2026-08-08T10:00",
      organizationId: "organization-1",
      roundName: "Screening Round",
    })

    expect(
      query.mock.calls.some(
        ([statement]) =>
          statement.includes("INSERT INTO recruitment.interviews") &&
          statement.includes("'Scheduled'") &&
          statement.includes("scheduled_at")
      )
    ).toBe(true)
    expect(
      query.mock.calls.some(
        ([statement, parameters]) =>
          statement.includes("INSERT INTO recruitment.interviews") &&
          parameters?.[2] === "Screening Round"
      )
    ).toBe(true)
  })

  test("rejects scheduling a round other than the next required round", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT id") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Assigned" }] }
      }
      if (statement.includes("SELECT round_name, status")) {
        return { rows: [] }
      }
      if (statement.includes("UPDATE recruitment.applications")) {
        return { rows: [{ id: "application-1" }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })
    const input = {
      applicationId: "application-1",
      interviewAt: "2026-08-10T10:00",
      organizationId: "organization-1",
      roundName: "Technical Round",
    }

    await expect(repository.scheduleInterview(input)).rejects.toThrow(
      "The next required round is Screening Round."
    )
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.applications")
      )
    ).toBe(false)
  })

  test("rejects a manually supplied later outcome round", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT id") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Interview" }] }
      }
      if (statement.includes("SELECT round_name, status")) {
        return { rows: [] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await expect(
      repository.recordInterview({
        applicationId: "application-1",
        organizationId: "organization-1",
        questionScores: {},
        roundName: "Technical Round",
        status: "Approved",
      })
    ).rejects.toThrow("The next required round is Screening Round.")
  })

  test("rejects scoring before the required round is scheduled", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT id") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Assigned" }] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.recordInterview({
        applicationId: "application-1",
        organizationId: "organization-1",
        questionScores: {},
        roundName: "Screening Round",
        status: "Approved",
      })
    ).rejects.toThrow("must be scheduled before scoring is allowed")
  })

  test("stores every preset question score with the interview", async () => {
    const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
      void _parameters
      if (
        statement.includes("SELECT id") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Interview" }] }
      }
      if (statement.includes("SELECT round_name, status")) {
        return {
          rows: [
            {
              round_name: "Screening Round",
              scheduled_at: "2026-08-08 10:00:00+00",
              status: "Scheduled",
            },
          ],
        }
      }
      if (statement.includes("INSERT INTO recruitment.interviews")) {
        return { rows: [{ id: "interview-1" }] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await repository.recordInterview({
      applicationId: "application-1",
      interviewerName: "HR Manager",
      organizationId: "organization-1",
      questionScores: {
        availability_suitability: 3,
        communication_clarity: 4,
        relevant_experience: 5,
        role_understanding: 4,
        screening_recommendation: 5,
      },
      roundName: "Screening Round",
      status: "Approved",
    })

    const insertCall = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO recruitment.interviews")
    )
    const storedScores = JSON.parse(String(insertCall?.[1]?.[5]))
    expect(storedScores.overall).toBe(4.2)
    expect(storedScores.questions).toEqual(
      expect.objectContaining({
        communication_clarity: 4,
        relevant_experience: 5,
      })
    )
  })

  test("updates a completed interview round without changing its decision", async () => {
    const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
      void _parameters
      if (
        statement.includes("SELECT *") &&
        statement.includes("FROM recruitment.interviews")
      ) {
        return {
          rows: [
            {
              id: "interview-1",
              round_name: "Screening Round",
              status: "Approved",
            },
          ],
        }
      }
      if (statement.includes("UPDATE recruitment.interviews")) {
        return {
          rows: [
            {
              id: "interview-1",
              round_name: "Screening Round",
              status: "Approved",
            },
          ],
        }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.updateInterviewRound({
      comments: "Updated comments",
      interviewAt: "2026-08-08T10:30:00.000Z",
      interviewId: "interview-1",
      interviewerName: "HR Manager",
      organizationId: "organization-1",
      questionScores: {
        availability_suitability: 4,
        communication_clarity: 4,
        relevant_experience: 5,
        role_understanding: 4,
        screening_recommendation: 5,
      },
    })

    const updateCall = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.interviews")
    )
    expect(updateCall?.[1]).toEqual(
      expect.arrayContaining([
        "interview-1",
        "organization-1",
        "Updated comments",
      ])
    )
    expect(updateCall?.[1]).toContain("Approved")
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.applications")
      )
    ).toBe(false)
  })

  test("changes the latest approved round to rejected and closes the application", async () => {
    const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
      void _parameters
      if (
        statement.includes("SELECT *") &&
        statement.includes("FROM recruitment.interviews")
      ) {
        return {
          rows: [
            {
              application_id: "application-1",
              id: "interview-2",
              round_name: "Technical Round",
              status: "Approved",
            },
          ],
        }
      }
      if (statement.includes("FROM recruitment.applications")) {
        return {
          rows: [{ status: "Interview", willing_to_join: null }],
        }
      }
      if (statement.includes("SELECT id, round_name")) return { rows: [] }
      if (statement.includes("UPDATE recruitment.interviews")) {
        return {
          rows: [
            {
              application_id: "application-1",
              id: "interview-2",
              round_name: "Technical Round",
              status: "Rejected",
            },
          ],
        }
      }
      if (statement.includes("UPDATE recruitment.applications")) {
        return { rows: [{ id: "application-1", status: "Rejected" }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.updateInterviewRound({
      comments: "Does not meet requirements",
      interviewAt: "2026-08-08T10:30:00.000Z",
      interviewId: "interview-2",
      interviewerName: "HR Manager",
      organizationId: "organization-1",
      questionScores: {
        independent_working: 2,
        practical_problem_solving: 2,
        process_equipment_knowledge: 2,
        quality_safety_awareness: 2,
        technical_knowledge: 2,
      },
      status: "Rejected",
    })

    const interviewUpdate = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.interviews")
    )
    expect(interviewUpdate?.[1]).toContain("Rejected")
    const applicationUpdate = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.applications")
    )
    expect(applicationUpdate?.[1]).toEqual([
      "Rejected",
      null,
      "application-1",
      "organization-1",
    ])
  })

  test("saves final HR approval before appointment details", async () => {
    const query = vi.fn(
      async (statement: string, parameters?: readonly unknown[]) => {
        void parameters
        if (
          statement.includes("SELECT id, status") &&
          statement.includes("FROM recruitment.applications")
        ) {
          return { rows: [{ id: "application-1", status: "Interview" }] }
        }
        if (statement.includes("SELECT round_name, status")) {
          return {
            rows: [
              { round_name: "Screening Round", status: "Approved" },
              { round_name: "Technical Round", status: "Approved" },
              {
                round_name: "HR Round",
                scheduled_at: "2026-08-11 10:00:00+00",
                status: "Scheduled",
              },
            ],
          }
        }
        if (statement.includes("INSERT INTO recruitment.interviews")) {
          return { rows: [{ id: "interview-1" }] }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.recordInterview({
      applicationId: "application-1",
      organizationId: "organization-1",
      questionScores: {
        final_hiring_recommendation: 5,
        motivation_retention: 4,
        policy_shift_acceptance: 4,
        reliability_discipline: 5,
        team_fit: 5,
      },
      roundName: "HR Round",
      status: "Approved",
    })

    const applicationUpdate = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.applications")
    )
    expect(applicationUpdate?.[1]).toEqual([
      "Approved",
      null,
      "application-1",
      "organization-1",
    ])
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("application.willing_to_join")
      )
    ).toBe(false)
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.posts")
      )
    ).toBe(false)
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("UPDATE recruitment.job_posts")
      )
    ).toBe(false)
  })
})

describe("job lifecycle", () => {
  test("closes an open recruitment job while retaining its history", async () => {
    const jobId = "00000000-0000-4000-8000-000000000101"
    const organizationId = "00000000-0000-4000-8000-000000000102"
    const query = vi.fn(
      async (statement: string, values?: readonly unknown[]) => {
        void values
        if (statement.includes("SELECT * FROM recruitment.job_posts")) {
          return { rows: [{ id: jobId, status: "Open" }] }
        }
        if (statement.includes("UPDATE recruitment.job_posts")) {
          return { rows: [{ id: jobId, status: "Closed" }] }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.closeJob({ jobId, organizationId })

    expect(
      query.mock.calls.some(
        ([statement, values]) =>
          statement.includes("SET status = 'Closed'") &&
          values?.includes(jobId) &&
          values?.includes(organizationId)
      )
    ).toBe(true)
  })

  test("deletes an empty recruitment job through the guarded database command", async () => {
    const jobId = "00000000-0000-4000-8000-000000000111"
    const organizationId = "00000000-0000-4000-8000-000000000112"
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("recruitment.delete_job_post")) {
        return {
          rows: [
            {
              deleted_job: {
                id: jobId,
                job_number: "HO-1",
                status: "Open",
              },
            },
          ],
        }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.deleteJob({ jobId, organizationId })

    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("SELECT recruitment.delete_job_post")
      )
    ).toBe(true)
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("DELETE FROM recruitment.job_posts")
      )
    ).toBe(false)
  })
})

describe("candidate application cycles", () => {
  test.each(["Assigned", "Interview", "Hold"])(
    "treats %s as an active application",
    (status) => {
      expect(isActiveRecruitmentApplicationStatus(status)).toBe(true)
    }
  )

  test.each(["Approved", "Rejected", "Withdrawn"])(
    "treats %s as a closed application",
    (status) => {
      expect(isActiveRecruitmentApplicationStatus(status)).toBe(false)
    }
  )

  test("does not reopen a closed application for another interview", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT id, status") &&
        statement.includes("FROM recruitment.applications")
      ) {
        return { rows: [{ id: "application-1", status: "Rejected" }] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.scheduleInterview({
        applicationId: "application-1",
        interviewAt: "2026-08-10T10:00",
        organizationId: "organization-1",
        roundName: "Screening Round",
      })
    ).rejects.toThrow("This candidate application is closed.")
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("SELECT round_name, status")
      )
    ).toBe(false)
  })

  test("rejects a second active application for the same candidate and job", async () => {
    const query = vi.fn(async (statement: string) => {
      if (
        statement.includes("SELECT candidate.name AS candidate_name") &&
        statement.includes("status IN ('Assigned', 'Interview', 'Hold')")
      ) {
        return { rows: [{ candidate_name: "Candidate One" }] }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.assignCandidate({
        candidateId: "candidate-1",
        jobId: "job-1",
        organizationId: "organization-1",
      })
    ).rejects.toThrow("Candidate One already has an active application")
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("INSERT INTO recruitment.applications")
      )
    ).toBe(false)
  })

  test("creates a new application cycle without overwriting closed history", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT candidate.name AS candidate_name")) {
        return { rows: [] }
      }
      if (statement.includes("INSERT INTO recruitment.applications")) {
        return {
          rows: [{ candidate_id: "candidate-1", id: "application-2" }],
        }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.assignCandidate({
        candidateId: "candidate-1",
        jobId: "job-1",
        organizationId: "organization-1",
      })
    ).resolves.toEqual({ id: "application-2" })

    const insertStatement = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO recruitment.applications")
    )?.[0]
    expect(insertStatement).toContain(
      "WHERE status IN ('Assigned', 'Interview', 'Hold')"
    )
    expect(insertStatement).toContain("DO NOTHING")
    expect(insertStatement).not.toContain("DO UPDATE")
  })

  test("assigns multiple selected candidates to one job atomically", async () => {
    const query = vi.fn(
      async (statement: string, _parameters?: readonly unknown[]) => {
        void _parameters
        if (statement.includes("SELECT candidate.name AS candidate_name")) {
          return { rows: [] }
        }
        if (statement.includes("INSERT INTO recruitment.applications")) {
          return {
            rows: [
              { candidate_id: "candidate-2", id: "application-2" },
              { candidate_id: "candidate-1", id: "application-1" },
            ],
          }
        }
        return { rows: [] }
      }
    )
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.assignCandidates({
        candidateIds: ["candidate-1", "candidate-2"],
        jobId: "job-1",
        organizationId: "organization-1",
      })
    ).resolves.toHaveLength(2)

    const insertCall = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO recruitment.applications")
    )
    expect(insertCall?.[1]?.[4]).toEqual(["candidate-1", "candidate-2"])
    const auditCalls = query.mock.calls.filter(([statement]) =>
      statement.includes("INSERT INTO audit.events")
    )
    expect(auditCalls).toHaveLength(1)
    const auditEvents = JSON.parse(String(auditCalls[0]![1]![0])) as Array<{
      metadata: {
        candidateId: string
        commandId: string
        commandOrdinal: number
        selectionOrdinal: number
      }
      sourceId: string
      targetId: string
    }>
    const commandId = auditEvents[0]!.metadata.commandId
    expect(auditEvents).toEqual([
      expect.objectContaining({
        metadata: expect.objectContaining({
          candidateId: "candidate-1",
          commandId,
          commandOrdinal: 0,
          selectionOrdinal: 0,
        }),
        sourceId: `recruitment:${commandId}:000000`,
        targetId: "application-1",
      }),
      expect.objectContaining({
        metadata: expect.objectContaining({
          candidateId: "candidate-2",
          commandId,
          commandOrdinal: 1,
          selectionOrdinal: 1,
        }),
        sourceId: `recruitment:${commandId}:000001`,
        targetId: "application-2",
      }),
    ])
  })

  test("rolls back the complete selection when one candidate becomes unavailable", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT candidate.name AS candidate_name")) {
        return { rows: [] }
      }
      if (statement.includes("INSERT INTO recruitment.applications")) {
        return {
          rows: [{ candidate_id: "candidate-1", id: "application-1" }],
        }
      }
      return { rows: [] }
    })
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: {
        connect: vi.fn(async () => client),
      } as unknown as Pool,
    })

    await expect(
      repository.assignCandidates({
        candidateIds: ["candidate-1", "candidate-2"],
        jobId: "job-1",
        organizationId: "organization-1",
      })
    ).rejects.toThrow("One or more selected candidates could not be assigned")
    expect(query).toHaveBeenCalledWith("ROLLBACK")
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("INSERT INTO audit.events")
      )
    ).toBe(false)
  })

  test("lists the jobs where each candidate has an active application", async () => {
    const query = vi.fn(async () => ({
      rows: [
        {
          active_application_job_ids: ["job-1", "job-2"],
          application_count: 3,
          current_company: null,
          departments: ["Quality Control"],
          email: "candidate@example.com",
          event_count: 1,
          experience: "4 years",
          id: "candidate-1",
          name: "Candidate One",
          offer_letter_count: 2,
          phone: "9999999999",
          source: "Referral",
          status: "Active",
        },
      ],
    }))
    const repository = createRecruitmentRepository({
      pool: { query } as unknown as Pool,
    })

    await expect(repository.listCandidates("organization-1")).resolves.toEqual([
      expect.objectContaining({
        activeApplicationJobIds: ["job-1", "job-2"],
        applicationCount: 3,
        id: "candidate-1",
        offerLetterCount: 2,
      }),
    ])
  })
})

describe("candidate appointment completion", () => {
  test("completes appointment terms for an already approved candidate", async () => {
    const applicationId = "00000000-0000-4000-8000-000000000101"
    const candidateId = "00000000-0000-4000-8000-000000000102"
    const jobId = "00000000-0000-4000-8000-000000000103"
    const organizationId = "00000000-0000-4000-8000-000000000104"
    const postId = "00000000-0000-4000-8000-000000000105"
    const query = vi.fn(
      async (statement: string, values?: readonly unknown[]) => {
        void values
        if (statement.includes("application.willing_to_join")) {
          return {
            rows: [
              {
                candidate_id: candidateId,
                candidate_name: "Rakesh Harebha",
                id: applicationId,
                job_id: jobId,
                post_id: postId,
                status: "Approved",
                willing_to_join: null,
              },
            ],
          }
        }
        if (statement.includes("SELECT round_name, status")) {
          return {
            rows: [
              { round_name: "Screening Round", status: "Approved" },
              { round_name: "Department Round", status: "Approved" },
              { round_name: "HR Round", status: "Approved" },
            ],
          }
        }
        if (statement.includes("SELECT id, employee_name, employee_code")) {
          return {
            rows: [
              {
                can_replace: true,
                combined_role_id: null,
                employee_code: null,
                employee_name: null,
                id: postId,
                last_working_date: null,
                status: "Vacant",
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.posts")) {
          return { rows: [{ id: postId }] }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.completeCandidateAppointment({
      actorUserId: "00000000-0000-4000-8000-000000000106",
      applicationId,
      joiningDate: "2026-08-08",
      organizationId,
      salaryAfterProbationMaximum: 20000,
      salaryAfterProbationMinimum: 15000,
      salaryBeforeProbation: 15000,
      willingToJoin: "yes",
    })

    const applicationUpdate = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.applications")
    )
    expect(applicationUpdate?.[1]).toEqual([
      "Approved",
      "2026-08-08",
      true,
      15000,
      15000,
      20000,
      "00000000-0000-4000-8000-000000000106",
      applicationId,
      organizationId,
    ])
    expect(
      query.mock.calls.some(
        ([statement, values]) =>
          statement.includes("UPDATE recruitment.posts") &&
          values?.includes("Rakesh Harebha") &&
          values?.includes("Appointed") &&
          values?.includes("2026-08-08")
      )
    ).toBe(true)
  })

  test("records a mid-process withdrawal reason in candidate history", async () => {
    const applicationId = "00000000-0000-4000-8000-000000000111"
    const candidateId = "00000000-0000-4000-8000-000000000112"
    const jobId = "00000000-0000-4000-8000-000000000113"
    const organizationId = "00000000-0000-4000-8000-000000000114"
    const reason = "Accepted another job offer"
    const query = vi.fn(
      async (statement: string, values?: readonly unknown[]) => {
        void values
        if (
          statement.includes("SELECT application.id, application.status") &&
          statement.includes("candidate.name")
        ) {
          return {
            rows: [
              {
                candidate_id: candidateId,
                candidate_name: "Candidate One",
                id: applicationId,
                job_id: jobId,
                job_title: "Assistant",
                status: "Interview",
              },
            ],
          }
        }
        if (statement.includes("UPDATE recruitment.applications")) {
          return { rows: [{ id: applicationId, status: "Withdrawn" }] }
        }
        if (statement.includes("INSERT INTO recruitment.candidate_events")) {
          return { rows: [{ id: "00000000-0000-4000-8000-000000000115" }] }
        }
        return { rows: [] }
      }
    )
    const client = { query, release: vi.fn() } as unknown as PoolClient
    const repository = createRecruitmentRepository({
      pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    })

    await repository.withdrawCandidateApplication({
      actorUserId: "00000000-0000-4000-8000-000000000116",
      applicationId,
      organizationId,
      reason,
    })

    expect(
      query.mock.calls.some(
        ([statement, values]) =>
          statement.includes("UPDATE recruitment.applications") &&
          statement.includes("status = 'Withdrawn'") &&
          values?.includes(applicationId)
      )
    ).toBe(true)
    expect(
      query.mock.calls.some(
        ([statement, values]) =>
          statement.includes("INSERT INTO recruitment.candidate_events") &&
          statement.includes("'Candidate Withdrawal'") &&
          values?.includes(reason) &&
          values?.includes(applicationId)
      )
    ).toBe(true)
  })
})

describe("deriveRecruitmentPostStatus", () => {
  test("marks a post occupied when an employee code is assigned", () => {
    expect(
      deriveRecruitmentPostStatus({
        employeeCode: "104",
        employeeName: null,
        storedStatus: "Vacant",
      })
    ).toBe("Occupied")
  })

  test("marks a post vacant when no employee is assigned", () => {
    expect(
      deriveRecruitmentPostStatus({
        employeeCode: " ",
        employeeName: null,
        storedStatus: "Occupied",
      })
    ).toBe("Vacant")
  })

  test("keeps a deliberately inactive post inactive", () => {
    expect(
      deriveRecruitmentPostStatus({
        employeeCode: "104",
        employeeName: "Assigned employee",
        storedStatus: "Inactive",
      })
    ).toBe("Inactive")
  })

  test.each(["Appointed", "Occupied", "Resigned"])(
    "keeps the software-driven %s status when a person is assigned",
    (storedStatus) => {
      expect(
        deriveRecruitmentPostStatus({
          employeeCode: "104",
          employeeName: "Assigned employee",
          storedStatus,
        })
      ).toBe(storedStatus)
    }
  )
})

describe("upsertCandidate", () => {
  test("edits an existing candidate by id and replaces the preferred department", async () => {
    const candidateId = "00000000-0000-4000-8000-000000000001"
    const departmentId = "00000000-0000-4000-8000-000000000002"
    const designationId = "00000000-0000-4000-8000-000000000003"
    const query = vi.fn(
      async (statement: string, _parameters?: readonly unknown[]) => {
        void _parameters
        if (statement.includes("SELECT id FROM recruitment.departments")) {
          return { rowCount: 1, rows: [{ id: departmentId }] }
        }
        if (statement.includes("SELECT id FROM recruitment.designations")) {
          return { rowCount: 1, rows: [{ id: designationId }] }
        }
        if (statement.includes("UPDATE recruitment.candidates")) {
          return { rowCount: 1, rows: [{ id: candidateId }] }
        }
        return { rowCount: 0, rows: [] }
      }
    )
    const client = {
      query,
      release: vi.fn(),
    } as unknown as PoolClient
    const pool = {
      connect: vi.fn(async () => client),
    } as unknown as Pool
    const repository = createRecruitmentRepository({ pool })

    await repository.upsertCandidate({
      candidateId,
      departmentCode: "QA",
      designationCode: "INSPECTOR",
      currentCompany: "ACME INDUSTRIES",
      name: "RAKESH HAREBHA",
      organizationId: "00000000-0000-4000-8000-000000000010",
      phone: "9999999999",
    })

    const updateCall = query.mock.calls.find(([statement]) =>
      statement.includes("UPDATE recruitment.candidates")
    )
    expect(updateCall?.[1]?.[1]).toBe("Rakesh Harebha")
    expect(updateCall?.[1]?.[4]).toBe("Acme Industries")
    expect(updateCall?.[1]?.[8]).toBe(designationId)
    expect(updateCall?.[1]?.[10]).toBe(candidateId)
    const replaceDepartmentCall = query.mock.calls.find(([statement]) =>
      statement.includes("recruitment.replace_candidate_department")
    )
    expect(replaceDepartmentCall?.[1]).toEqual([
      "00000000-0000-4000-8000-000000000010",
      candidateId,
      departmentId,
    ])
    expect(
      query.mock.calls.some(([statement]) =>
        statement.includes("DELETE FROM recruitment.candidate_departments")
      )
    ).toBe(false)
  })
})

describe("deriveRecruitmentEmployeeAssignment", () => {
  test("records an appointment before the person joins", () => {
    expect(
      deriveRecruitmentEmployeeAssignment({
        employeeCode: "104",
        employeeEvent: "Appointed",
        employeeName: "New employee",
      })
    ).toEqual({
      employeeCode: "104",
      employeeName: "New employee",
      lastWorkingDate: null,
      status: "Appointed",
    })
  })

  test("changes an existing appointment to occupied when the person joins", () => {
    expect(
      deriveRecruitmentEmployeeAssignment({
        currentEmployeeCode: "104",
        currentEmployeeName: "New employee",
        employeeEvent: "Joined",
      })
    ).toEqual({
      employeeCode: "104",
      employeeName: "New employee",
      lastWorkingDate: null,
      status: "Occupied",
    })
  })

  test.each(["Resigned", "Resigned Without Process"])("retains the employee identity for %s", (employeeEvent) => {
    expect(
      deriveRecruitmentEmployeeAssignment({
        currentEmployeeCode: "104",
        currentEmployeeName: "New employee",
        employeeEvent,
        lastWorkingDate: "2026-08-31",
      })
    ).toEqual({
      employeeCode: "104",
      employeeName: "New employee",
      lastWorkingDate: "2026-08-31",
      status: "Resigned",
    })
  })

  test("clears the assignment and returns the post to vacant", () => {
    expect(
      deriveRecruitmentEmployeeAssignment({
        currentEmployeeCode: "104",
        currentEmployeeName: "New employee",
        employeeEvent: "Removed",
      })
    ).toEqual({
      employeeCode: null,
      employeeName: null,
      lastWorkingDate: null,
      status: "Vacant",
    })
  })

  test.each(["Resigned", "Resigned Without Process"])("requires a last working date for %s", (employeeEvent) => {
    expect(() =>
      deriveRecruitmentEmployeeAssignment({
        currentEmployeeCode: "104",
        employeeEvent,
      })
    ).toThrow("Last working date is required")
  })
})

describe("listInterviewRecords", () => {
  test("returns global round results with job and candidate context", async () => {
    const query = vi.fn(async () => ({
      rows: [
        {
          application_id: "application-1",
          candidate_name: "Candidate One",
          comments: "Strong practical knowledge",
          created_at: "2026-08-09T04:00:00.000Z",
          id: "interview-1",
          interviewer_name: "Manager One",
          job_id: "job-1",
          job_number: "JOB-001",
          job_title: "Maintenance Engineer",
          joining_date: null,
          question_scores: { technical_knowledge: 4 },
          round_name: "Technical Round",
          scheduled_at: "2026-08-09T05:30:00.000Z",
          score: "4",
          status: "Approved",
          updated_at: "2026-08-09T06:00:00.000Z",
        },
      ],
    }))
    const repository = createRecruitmentRepository({
      pool: { query } as unknown as Pool,
    })

    const rows = await repository.listInterviewRecords("organization-1")

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("JOIN recruitment.job_posts job"),
      ["organization-1"]
    )
    expect(rows).toEqual([
      expect.objectContaining({
        candidateName: "Candidate One",
        jobNumber: "JOB-001",
        jobTitle: "Maintenance Engineer",
        questionScores: { technical_knowledge: 4 },
        roundName: "Technical Round",
        score: 4,
      }),
    ])
  })
})

describe("listInterviews", () => {
  test("includes the job and approved-post context needed for scheduling", async () => {
    const query = vi.fn(async () => ({
      rows: [
        {
          application_id: "application-1",
          approved_rounds: [],
          candidate_id: "candidate-1",
          candidate_name: "Candidate One",
          interview_at: null,
          job_id: "job-1",
          job_number: "JOB-001",
          requirement_template_code: "JRT-0001",
          job_title: "Maintenance Engineer",
          joining_date: null,
          latest_round: null,
          latest_status: null,
          planned_round: null,
          post_code: "ME-AS-1",
          scheduled_rounds: [],
          status: "Assigned",
        },
      ],
    }))
    const repository = createRecruitmentRepository({
      pool: { query } as unknown as Pool,
    })

    const rows = await repository.listInterviews("organization-1")

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining(
        "LEFT JOIN recruitment.posts post ON post.id = job.post_id"
      ),
      ["organization-1"]
    )
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("ON template.id = job.requirement_template_id"),
      ["organization-1"]
    )
    expect(rows[0]).toEqual(
      expect.objectContaining({
        applicationId: "application-1",
        candidateId: "candidate-1",
        jobId: "job-1",
        jobNumber: "JOB-001",
        requirementTemplateCode: "JRT-0001",
        nextRound: "Screening Round",
        postCode: "ME-AS-1",
      })
    )
  })
})

describe("recruitmentPostDeletionBlocker", () => {
  test("allows an unassigned post with no linked records to be deleted", () => {
    expect(
      recruitmentPostDeletionBlocker({
        combinedRoleLinks: 0,
        employeeCode: null,
        employeeName: null,
        nonClosedJobPostLinks: 0,
      })
    ).toBeNull()
  })

  test("protects an assigned post", () => {
    expect(
      recruitmentPostDeletionBlocker({
        combinedRoleLinks: 0,
        employeeCode: "104",
        employeeName: "Assigned employee",
        nonClosedJobPostLinks: 0,
      })
    ).toContain("employee assignment")
  })

  test("protects posts used by combined roles or job posts", () => {
    expect(
      recruitmentPostDeletionBlocker({
        combinedRoleLinks: 1,
        nonClosedJobPostLinks: 0,
      })
    ).toContain("combined role")
    expect(
      recruitmentPostDeletionBlocker({
        combinedRoleLinks: 0,
        nonClosedJobPostLinks: 1,
      })
    ).toContain("job post")
  })
})

describe("nextRecruitmentTemplateCode", () => {
  test("shows the next sequential JRT code", () => {
    expect(
      nextRecruitmentTemplateCode(["JRT-0001", "JRT-0012", "LEGACY-CODE"])
    ).toBe("JRT-0013")
  })

  test("starts an empty template register at JRT-0001", () => {
    expect(nextRecruitmentTemplateCode([])).toBe("JRT-0001")
  })
})

describe("nextRecruitmentPostIdentity", () => {
  test("generates the next post identity for a department and designation", () => {
    expect(
      nextRecruitmentPostIdentity({
        departmentCode: "CK",
        designationCode: "WK",
        existingPostCodes: ["CK-WK-1", "CK-WK-10", "CK-HD-2", "AF-WK-30"],
      })
    ).toEqual({
      postCode: "CK-WK-11",
      vacancyCode: "CK-WK-11",
      vacancyNumber: "11",
    })
  })

  test("waits until department and designation are selected", () => {
    expect(
      nextRecruitmentPostIdentity({
        departmentCode: "CK",
        designationCode: "",
        existingPostCodes: ["CK-WK-1"],
      })
    ).toBeNull()
  })
})

describe("nextRecruitmentCombinedRoleIdentity", () => {
  test("generates the next combined-role identity", () => {
    expect(
      nextRecruitmentCombinedRoleIdentity(["CMB-1", "CMB-8", "LEGACY"])
    ).toEqual({
      defaultName: "Combined 9",
      vacancyCode: "CMB-9",
    })
  })

  test("starts an empty combined-role register at CMB-1", () => {
    expect(nextRecruitmentCombinedRoleIdentity([])).toEqual({
      defaultName: "Combined 1",
      vacancyCode: "CMB-1",
    })
  })
})

describe("recruitmentAdvisoryLockKey", () => {
  test("builds one normalized text key for PostgreSQL advisory locks", () => {
    expect(recruitmentAdvisoryLockKey([" ORG-ID ", "AF", "Hd"])).toBe(
      "org-id:af:hd"
    )
  })
})
