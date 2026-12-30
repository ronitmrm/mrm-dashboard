import { assertMasterAvailable } from "./master-duplicate"
import { insertOfferRevision } from "./recruitment-employment-letter-repository"
import type { OfferLetterDetails, PreparedEmploymentLetter } from "./recruitment-employment-letters"
import { randomUUID } from "node:crypto"

import type { Pool, PoolClient } from "pg"

import type { ArtifactStorageProviderIdentifier } from "./artifacts"
import { personalDetailsSaved } from "./employee-data"
import {
  readEmployeeGenders,
  readHrVacancies,
  readPostsWithoutHiring,
  readSalaryTotals,
  readSelectedNotJoined,
  readVacantPosts,
} from "./hr-dashboard"
import {
  repositoryPool,
  withTransaction as transaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"
import {
  nextRecruitmentCombinedRoleIdentity,
  nextRecruitmentMasterCode,
  nextRecruitmentPostIdentity,
  recruitmentAdvisoryLockKey,
} from "./recruitment-codes"
import {
  deriveCombinedPostAssignment,
  deriveRecruitmentEmployeeAssignment,
  deriveRecruitmentPostStatus,
  isActiveRecruitmentApplicationStatus,
  recruitmentPostDeletionBlocker,
} from "./recruitment-domain"
import {
  canonicalRecruitmentInterviewRound,
  nextRecruitmentInterviewRound,
  recruitmentInterviewRounds,
  scoreRecruitmentInterview,
  type RecruitmentInterviewRoundName,
} from "./recruitment-interview-workflow"
import { properCaseUserText } from "./user-entry-text"
import {
  applyReplacementAssignment,
  recordJoinedReplacements,
  type ReplacementAppointment,
} from "./recruitment-replacements"

export {
  deriveRecruitmentEmployeeAssignment,
  deriveRecruitmentPostStatus,
  isActiveRecruitmentApplicationStatus,
  recruitmentPostDeletionBlocker,
} from "./recruitment-domain"

export async function authorizeRecruitmentCandidateArtifactTarget(
  client: PoolClient,
  input: { candidateId: string; organizationId: string }
) {
  const candidate = await client.query<{ id: string }>(
    `
      SELECT id
      FROM recruitment.candidates
      WHERE id = $1 AND organization_id = $2
      FOR UPDATE
    `,
    [input.candidateId, input.organizationId]
  )
  if (!candidate.rows[0]) throw new Error("Candidate was not found.")
}

type MutationContext = {
  actorUserId?: string | null
  organizationId: string
}

export type RecruitmentMasterSnapshot = {
  departments: Array<{ code: string; id: string; name: string }>
  designations: Array<{ code: string; id: string; name: string }>
}

export type RecruitmentTemplateRow = {
  combinedRoleId: string | null
  combinedRoleName: string | null
  department: string | null
  departmentCode: string | null
  designation: string
  designationCode: string
  education: string | null
  experienceRequirement: string | null
  gender: string | null
  id: string
  maximumSalary: number | null
  minimumSalary: number | null
  name: string
  roleResponsibilities: string | null
  questions: string
  rowVersion: number
  shiftEndTime: string | null
  shiftStartTime: string | null
  shiftType: RecruitmentShiftType | null
  templateCode: string
}

export type RecruitmentShiftType = "Day" | "Night" | "Rotation"

export type RecruitmentCombinedRoleRow = {
  id: string
  name: string
  postCodes: string[]
  primaryPostCode: string | null
  status: string
  vacancyCode: string | null
}

export type RecruitmentPostRow = {
  appointedApplicationId?: string | null
  replacementAppointments?: ReplacementAppointment[]
  combinedRoleId: string | null
  combinedRoleName: string | null
  combinedVacancyCode: string | null
  department: string
  departmentCode: string | null
  designation: string
  employeeCode: string | null
  employeeName: string | null
  id: string
  isPrimaryCombinedPost: boolean
  joiningConfirmationDue: boolean
  joiningDate: string | null
  lastWorkingDate: string | null
  postCode: string
  requirementTemplateCode: string | null
  status: string
  vacancyCode: string
  vacancyNumber: string
}

export type RecruitmentCandidateRow = {
  activeApplicationJobIds: string[]
  applicationCount: number
  currentCompany: string | null
  departments: string[]
  email: string | null
  eventCount: number
  experience: string | null
  id: string
  hasResume: boolean
  name: string
  offerLetterCount: number
  phone: string
  preferredDepartmentCode: string | null
  preferredDesignation: string | null
  preferredDesignationCode: string | null
  resumeFileName: string | null
  source: string | null
  status: string
}

export type RecruitmentJobRow = {
  applicantCount: number
  id: string
  jobNumber: string
  postCode: string | null
  postDate: string
  requirementTemplateCode: string | null
  shiftEndTime: string | null
  shiftStartTime: string | null
  shiftType: RecruitmentShiftType | null
  status: string
  targetDate: string | null
  title: string
  vacancyCode: string
}

export type RecruitmentJobPostDocument = {
  jobNumber: string
  title: string
  vacancyCode: string
  postCode: string | null
  templateCode: string | null
  postDate: string
  targetDate: string | null
  status: string
  employeeCount: number
  minimumSalary: string | null
  maximumSalary: string | null
  shiftType: RecruitmentShiftType | null
  shiftStartTime: string | null
  shiftEndTime: string | null
  gender: string | null
  education: string | null
  experience: string | null
  description: string | null
}

export type RecruitmentPendingOfferRow = {
  applicationId: string
  candidateId: string
  candidateName: string
  candidatePhone: string
  jobId: string
  jobNumber: string
  jobTitle: string
  hrApprovedAt: string
}

export type RecruitmentOfferOutcomeRow = {
  applicationId: string
  candidateId: string
  candidateName: string
  candidatePhone: string
  jobId: string
  jobNumber: string
  jobTitle: string
  offerId: string | null
  offerReference: string | null
  offerIssuedOn: string | null
  offerFileAvailable: boolean
  plannedJoiningOn: string | null
  joinedOn: string | null
  didNotJoinOn: string | null
  outcome: "Awaiting Response" | "Awaiting Joining" | "Joined" | "Declined" | "Did Not Join" | "Withdrawn" | "Rejected"
}

export type RecruitmentEmployeeAssignmentRow = {
  id: string
  combinedVacancyCode: string | null
  personalDetailsSaved: boolean
  termDetailsSaved: boolean
  gender?: string | null
  postCode: string
  department: string | null
  designation: string | null
  employeeName: string
  employeeCode: string | null
  employeePhone: string | null
  offerLetterId: string | null
  offerLetterReference: string | null
  joinedOn: string | null
  /** Set by a transfer; the joining date stays the original one. */
  postChangedOn: string | null
  /** Set when a new probation started on the post change date. */
  probationStartedOn: string | null
  probationDueOn: string | null
  probationRemark: string | null
  legacyProbationCompleted: boolean
  legacyProbationRecordedOn: string | null
  plannedEndOn: string | null
  endedOn: string | null
  exitType: string | null
  exitNote: string | null
  appointmentLetterIssuedOn: string | null
  resignationHistory?: Array<{
    type: "Resigned" | "Resignation Withdrawn" | "Probation Not Confirmed"
    recordedAt: string
    lastWorkingDate: string | null
    note: string | null
  }>
  probationHistory?: Array<{
    recordedAt: string
    previousDueOn: string | null
    nextDueOn: string
    note: string | null
  }>
  designationHistory?: Array<{
    type?: "Transferred" | "Designation Corrected"
    recordedAt: string
    previousPostCode: string
    postCode: string
    previousDesignation: string
    designation: string
    note: string | null
  }>
}

export type RecruitmentInterviewRow = {
  applicationId: string
  candidateEmail: string | null
  candidateId: string
  candidateName: string
  candidatePhone: string
  interviewAt: string | null
  jobId: string
  jobNumber: string
  requirementTemplateCode: string | null
  joiningDate: string | null
  jobTitle: string
  latestRound: string | null
  latestStatus: string | null
  nextRound: RecruitmentInterviewRoundName | null
  plannedRound: string | null
  postCode: string | null
  scoreableRound: RecruitmentInterviewRoundName | null
  status: string
}

export type RecruitmentJobApplicationRow = {
  canRecordDidNotJoin: boolean
  didNotJoinOn: string | null
  didNotJoinReason: string | null
  allRoundsApproved: boolean
  candidateEmail: string | null
  candidateId: string
  candidateName: string
  candidatePhone: string
  currentCompany: string | null
  experience: string | null
  hasResume: boolean
  id: string
  interviewAt: string | null
  interviewCount: number
  joiningDate: string | null
  nextRound: RecruitmentInterviewRoundName | null
  plannedRound: string | null
  salaryAfterProbationMaximum: number | null
  salaryAfterProbationMinimum: number | null
  salaryBeforeProbation: number | null
  scoreableRound: RecruitmentInterviewRoundName | null
  status: string
  willingToJoin: boolean | null
}

export type RecruitmentJobInterviewRow = {
  applicationId: string
  candidateName: string
  comments: string | null
  createdAt: string
  id: string
  interviewerName: string | null
  joiningDate: string | null
  questionScores: Record<string, number>
  roundName: string
  salaryAfterProbationMaximum: number | null
  salaryAfterProbationMinimum: number | null
  salaryBeforeProbation: number | null
  scheduledAt: string | null
  score: number | null
  status: string
  updatedAt: string
  willingToJoin: boolean | null
}

export type RecruitmentInterviewRecordRow = RecruitmentJobInterviewRow & {
  jobId: string
  jobNumber: string
  jobTitle: string
}

export type RecruitmentJobWorkspace = {
  applications: RecruitmentJobApplicationRow[]
  interviews: RecruitmentJobInterviewRow[]
  job: RecruitmentJobRow
}

export type RecruitmentCandidateEventRow = {
  interviewHref?: string | null
  candidateId: string
  candidateName: string
  candidatePhone: string
  department: string | null
  eventType: string
  id: string
  jobNumber: string | null
  notes: string | null
  occurredAt: string
  title: string
}

export type RecruitmentCandidateApplicationHistoryRow = {
  applicationId: string
  interviewCount: number
  jobId: string
  jobNumber: string
  jobTitle: string
  status: string
}

export type RecruitmentCandidateWorkspace = {
  applications: RecruitmentCandidateApplicationHistoryRow[]
  candidate: RecruitmentCandidateRow
  events: RecruitmentCandidateEventRow[]
}

function required(value: unknown, label: string) {
  const normalized = String(value ?? "").trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}

function postChangeDates(input: { postChangedOn: string; newProbationDueOn?: string | null }) {
  const postChangedOn = required(input.postChangedOn, "Post change date")
  const newProbationDueOn = input.newProbationDueOn?.trim() || null
  const isoDate = /^\d{4}-\d{2}-\d{2}$/
  if (!isoDate.test(postChangedOn)) throw new Error("Enter a valid post change date.")
  if (newProbationDueOn && !isoDate.test(newProbationDueOn)) {
    throw new Error("Enter a valid new probation end date.")
  }
  if (newProbationDueOn && newProbationDueOn <= postChangedOn) {
    throw new Error("The new probation must end after the post change date.")
  }
  return { postChangedOn, newProbationDueOn }
}

function requiredShiftType(value: unknown): RecruitmentShiftType {
  const shiftType = required(value, "Shift Type")
  if (shiftType === "Day" || shiftType === "Night" || shiftType === "Rotation") {
    return shiftType
  }
  throw new Error("Shift Type must be Day, Night, or Rotation.")
}

function requiredShiftTime(value: unknown, label: string) {
  const time = required(value, label)
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(time)
  if (!match) throw new Error(`${label} must be a valid 24-hour time.`)
  return `${match[1]}:${match[2]}`
}

function optional(value: unknown) {
  const normalized = String(value ?? "").trim()
  return normalized || null
}

function requiredProperCase(value: unknown, label: string) {
  return properCaseUserText(required(value, label))
}

function optionalProperCase(value: unknown) {
  const normalized = optional(value)
  return normalized ? properCaseUserText(normalized) : null
}

function compareText(left: string, right: string) {
  return left === right ? 0 : left < right ? -1 : 1
}

function normalizedQuestionScores(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, score]) => [key, Number(score)] as const)
      .filter(([, score]) => Number.isFinite(score))
  )
}

function money(value: unknown) {
  const normalized = String(value ?? "")
    .replaceAll(",", "")
    .trim()
  if (!normalized) return null
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error("Salary must be a positive number.")
  }
  return parsed
}

function requiredMoney(value: unknown, label: string) {
  const parsed = money(value)
  if (parsed === null || parsed <= 0) {
    throw new Error(`${label} must be greater than zero.`)
  }
  return parsed
}

function requiredYesNo(value: unknown, label: string) {
  if (
    value === true ||
    String(value ?? "")
      .trim()
      .toLowerCase() === "yes"
  ) {
    return true
  }
  if (
    value === false ||
    String(value ?? "")
      .trim()
      .toLowerCase() === "no"
  ) {
    return false
  }
  throw new Error(`${label} is required.`)
}

type AuditInput = MutationContext & {
  afterState?: Record<string, unknown> | null
  beforeState?: Record<string, unknown> | null
  eventType: string
  metadata?: Record<string, unknown>
  reason?: string | null
  sourceId?: string
  targetId: string
  targetTable: string
}

async function auditMany(client: PoolClient, inputs: AuditInput[]) {
  if (!inputs.length) return
  const events = inputs.map((input) => ({
    actorUserId: input.actorUserId ?? null,
    afterState: input.afterState ?? null,
    beforeState: input.beforeState ?? null,
    eventType: input.eventType,
    metadata: input.metadata ?? {},
    organizationId: input.organizationId,
    reason: input.reason ?? null,
    sourceId: input.sourceId ?? randomUUID(),
    targetId: input.targetId,
    targetTable: input.targetTable,
  }))
  await client.query(
    `
      INSERT INTO audit.events (
        organization_id, event_type, target_schema, target_table, target_id,
        actor_user_id, reason, before_state, after_state, metadata,
        source_system, source_table, source_id
      )
      SELECT
        (event.value->>'organizationId')::uuid,
        event.value->>'eventType',
        'recruitment',
        event.value->>'targetTable',
        (event.value->>'targetId')::uuid,
        nullif(event.value->>'actorUserId', '')::uuid,
        event.value->>'reason',
        nullif(event.value->'beforeState', 'null'::jsonb),
        nullif(event.value->'afterState', 'null'::jsonb),
        coalesce(event.value->'metadata', '{}'::jsonb),
        'mrm-dashboard',
        'recruitment_events',
        event.value->>'sourceId'
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY
        AS event(value, sequence)
      ORDER BY event.sequence
    `,
    [JSON.stringify(events)]
  )
}

async function audit(client: PoolClient, input: AuditInput) {
  await auditMany(client, [input])
}

async function syncJobsWithTemplate(
  client: PoolClient,
  input: MutationContext,
  templateId: string,
  refreshActiveJobs = false
) {
  const before = await client.query<Record<string, unknown> & { id: string }>(
    `SELECT job.*
     FROM recruitment.job_posts job
     LEFT JOIN recruitment.posts post
       ON post.id = job.post_id AND post.organization_id = job.organization_id
     WHERE job.organization_id = $1
       AND ((job.requirement_template_id IS NULL AND post.requirement_template_id = $2)
         OR ($3::boolean AND job.requirement_template_id = $2 AND job.status <> 'Closed'))
     FOR UPDATE OF job`,
    [input.organizationId, templateId, refreshActiveJobs]
  )
  if (!before.rows.length) return 0

  const refresh = "$3::boolean AND job.status <> 'Closed'"
  const updated = await client.query<Record<string, unknown> & { id: string }>(
    `UPDATE recruitment.job_posts job SET
       requirement_template_id = template.id,
       minimum_salary = CASE WHEN ${refresh} THEN template.minimum_salary ELSE COALESCE(job.minimum_salary, template.minimum_salary) END,
       maximum_salary = CASE WHEN ${refresh} THEN template.maximum_salary ELSE COALESCE(job.maximum_salary, template.maximum_salary) END,
       gender = CASE WHEN ${refresh} THEN template.gender ELSE COALESCE(NULLIF(BTRIM(job.gender), ''), template.gender) END,
       education = CASE WHEN ${refresh} THEN template.education ELSE COALESCE(NULLIF(BTRIM(job.education), ''), template.education) END,
       experience_requirement = CASE WHEN ${refresh} THEN template.experience_requirement ELSE COALESCE(NULLIF(BTRIM(job.experience_requirement), ''), template.experience_requirement) END,
       description = CASE WHEN ${refresh} THEN template.role_responsibilities ELSE COALESCE(NULLIF(BTRIM(job.description), ''), template.role_responsibilities) END,
       shift_type = CASE WHEN ${refresh} THEN template.shift_type ELSE COALESCE(job.shift_type, template.shift_type) END,
       start_time = CASE WHEN ${refresh} THEN template.shift_start_time ELSE COALESCE(job.start_time, template.shift_start_time) END,
       end_time = CASE WHEN ${refresh} THEN template.shift_end_time ELSE COALESCE(job.end_time, template.shift_end_time) END,
       updated_by_user_id = $4,
       updated_at = now(), row_version = job.row_version + 1
     FROM recruitment.requirement_templates template
     WHERE template.id = $2 AND template.organization_id = $1
       AND job.organization_id = $1 AND job.id = ANY($5::uuid[])
     RETURNING job.*`,
    [input.organizationId, templateId, refreshActiveJobs, input.actorUserId ?? null, before.rows.map((job) => job.id)]
  )
  if (updated.rows.length !== before.rows.length) {
    throw new Error("Not every linked Job Post received its template.")
  }
  const afterById = new Map(updated.rows.map((job) => [job.id, job]))
  await auditMany(client, before.rows.map((job) => ({
    ...input,
    afterState: afterById.get(job.id),
    beforeState: job,
    eventType: job.requirement_template_id === null
      ? "recruitment.job.template_assigned"
      : "recruitment.job.requirements_updated",
    reason: refreshActiveJobs
      ? "Applied job description template changes"
      : "Assigned from linked Approved Post",
    targetId: job.id,
    targetTable: "job_posts",
  })))
  return updated.rows.length
}

function recruitmentAssignmentAudit(
  input: AuditInput,
  commandId: string,
  commandOrdinal: number
): AuditInput {
  return {
    ...input,
    metadata: {
      ...input.metadata,
      commandId,
      commandOrdinal,
    },
    sourceId: `recruitment:${commandId}:${String(commandOrdinal).padStart(6, "0")}`,
  }
}

type CandidateAssignmentInput = MutationContext & {
  candidateIds: string[]
  jobId: string
}

type CandidateAssignmentCommandInput = CandidateAssignmentInput & {
  commandId: string
}

const recruitmentAssignmentCommandLimit = 100

function normalizedCandidateAssignmentIds(candidateIds: string[]) {
  return [
    ...new Set(candidateIds.map((candidateId) => candidateId.trim())),
  ].filter(Boolean)
}

function assertCandidateAssignmentCount(candidateIds: string[]) {
  if (!candidateIds.length) throw new Error("Select at least one candidate.")
  if (candidateIds.length > recruitmentAssignmentCommandLimit) {
    throw new Error(
      `Select no more than ${recruitmentAssignmentCommandLimit} candidates.`
    )
  }
}

async function assignCandidatesInTransaction(
  client: PoolClient,
  input: CandidateAssignmentCommandInput
) {
  const candidateIds = input.candidateIds
  const jobId = input.jobId

  const activeApplications = await client.query<{
    candidate_name: string
  }>(
    `
      SELECT candidate.name AS candidate_name
      FROM recruitment.applications application
      JOIN recruitment.candidates candidate
        ON candidate.id = application.candidate_id
      WHERE application.organization_id = $1
        AND application.job_post_id = $2
        AND application.candidate_id = ANY($3::uuid[])
        AND application.status IN ('Assigned', 'Interview', 'Hold')
      ORDER BY candidate.name
    `,
    [input.organizationId, jobId, candidateIds]
  )
  if (activeApplications.rows.length) {
    const candidateNames = activeApplications.rows
      .map((row) => row.candidate_name)
      .join(", ")
    throw new Error(
      `${candidateNames} ${activeApplications.rows.length === 1 ? "already has" : "already have"} an active application for this job. Complete or close it before assigning again.`
    )
  }

  const result = await client.query<{ candidate_id: string; id: string }>(
    `
      INSERT INTO recruitment.applications (
        organization_id, candidate_id, job_post_id, status,
        created_by_user_id, updated_by_user_id, source_system,
        source_table, source_id
      )
      SELECT $1, candidate.id, job.id, 'Assigned', $2, $2,
        'mrm-dashboard', 'assignments', $3 || ':' || candidate.id::text
      FROM recruitment.candidates candidate
      JOIN recruitment.job_posts job
        ON job.id = $4 AND job.organization_id = $1
       AND job.status = 'Open'
      WHERE candidate.id = ANY($5::uuid[])
        AND candidate.organization_id = $1
      ON CONFLICT (candidate_id, job_post_id)
        WHERE status IN ('Assigned', 'Interview', 'Hold')
        DO NOTHING
      RETURNING id, candidate_id
    `,
    [
      input.organizationId,
      input.actorUserId ?? null,
      input.commandId,
      jobId,
      candidateIds,
    ]
  )
  if (result.rows.length !== candidateIds.length) {
    throw new Error(
      "One or more selected candidates could not be assigned. Refresh the candidate list and try again."
    )
  }
  const applicationsByCandidateId = new Map(
    result.rows.map((application) => [application.candidate_id, application])
  )
  const orderedApplications = candidateIds.map((candidateId) => {
    const application = applicationsByCandidateId.get(candidateId)
    if (!application) {
      throw new Error(
        "One or more selected candidates could not be assigned. Refresh the candidate list and try again."
      )
    }
    return application
  })
  await auditMany(
    client,
    orderedApplications.map((application, selectionOrdinal) =>
      recruitmentAssignmentAudit(
        {
          ...input,
          eventType: "recruitment.application.assigned",
          metadata: {
            candidateId: application.candidate_id,
            selectionOrdinal,
          },
          targetId: application.id,
          targetTable: "applications",
        },
        input.commandId,
        selectionOrdinal
      )
    )
  )
  return orderedApplications
}

type EmployeeAssignmentInput = MutationContext & {
  appointedApplicationId?: string | null
  employeeCode?: string | null
  employeeEvent?: string | null
  employeeName?: string | null
  exitNote?: string | null
  exitType?: "Resigned" | "Left Without Process" | null
  /** Asked on the joining form; kept with the employee's personal details. */
  gender?: string | null
  identityCorrection?: boolean
  joiningDate?: string | null
  lastWorkingDate?: string | null
  postId: string
  probationDueOn?: string | null
}

const departureEvents = new Set(["Resigned", "Resigned Without Process", "Probation Not Confirmed"])

function departureExitType(event: string) {
  return event === "Resigned Without Process" ? "Left Without Process"
    : event === "Probation Not Confirmed" ? event : "Resigned"
}

async function setEmployeeLifecycleContext(
  client: PoolClient,
  input: EmployeeAssignmentInput,
  identityCorrection = false
) {
  await client.query(
    `SELECT set_config('mrm.employee_end_on', $1, true),
      set_config('mrm.employee_exit_type', $2, true),
      set_config('mrm.employee_exit_note', $3, true),
      set_config('mrm.probation_due_on', $4, true),
      set_config('mrm.identity_correction', $5, true)`,
    [
      input.employeeEvent === "Removed" || input.employeeEvent === "Role Changed"
        ? optional(input.lastWorkingDate) ?? "" : "",
      input.employeeEvent === "Role Changed"
        ? "Role Changed" : input.employeeEvent === "Removed" ? input.exitType ?? "" : "",
      input.employeeEvent === "Removed" || input.employeeEvent === "Role Changed"
        ? optional(input.exitNote) ?? "" : "",
      optional(input.probationDueOn) ?? "",
      String(identityCorrection),
    ]
  )
}

async function closeOpenJobsForManualAssignment(
  client: PoolClient,
  input: EmployeeAssignmentInput,
  postIds: string[]
) {
  if (input.appointedApplicationId) return
  const closed = await client.query<{ id: string; post_id: string }>(
    `UPDATE recruitment.job_posts
     SET status = 'Closed', closed_on = current_date,
       updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
     WHERE organization_id = $2 AND post_id = ANY($3::uuid[]) AND status = 'Open'
     RETURNING id, post_id`,
    [input.actorUserId ?? null, input.organizationId, postIds]
  )
  await auditMany(client, closed.rows.map((job) => ({
    ...input,
    eventType: "recruitment.job.closed",
    reason: "Approved post assigned through Employee Master",
    beforeState: { status: "Open" },
    afterState: { status: "Closed" },
    metadata: { postId: job.post_id, employeeEvent: input.employeeEvent },
    targetId: job.id,
    targetTable: "job_posts",
  })))
}

function assertEmployeeAssignmentTransition(
  post: { status: string; appointedApplicationId?: string | null },
  employeeEvent: string,
  allowReplacement = false
) {
  const event = employeeEvent.trim() || "Appointed"
  if (event === "Removed" && (post.status === "Occupied" || post.status === "Resigned")) {
    throw new Error("Use Resigned or Resigned Without Process with a last working date to end this assignment.")
  }
  if (departureEvents.has(event) &&
      post.status !== "Occupied" && post.status !== "Resigned") {
    throw new Error("Only a joined employee can resign.")
  }
  if (post.status === "Occupied" && event === "Appointed") {
    throw new Error("This employee has already joined. Keep Joined to correct their details, or use Designation Correction.")
  }
  if (post.status === "Resigned" && event === "Joined" && !allowReplacement) {
    throw new Error("Use the individual assignment form to record joining against a resigned post.")
  }
  if (post.status === "Appointed" && post.appointedApplicationId && event === "Removed") {
    throw new Error("Use Did Not Join to cancel this candidate appointment and reopen its recruitment job.")
  }
}

async function assignEmployeeInTransaction(
  client: PoolClient,
  input: EmployeeAssignmentInput,
  commandId: string,
  allowReplacement = false
) {
  const current = await client.query<{
    can_replace: boolean
    combined_role_id: string | null
    employee_code: string | null
    employee_name: string | null
    id: string
    joining_date: string | null
    last_working_date: string | null
    appointed_application_id: string | null
    status: string
  }>(
    `
      SELECT id, employee_name, employee_code, combined_role_id,
        joining_date::text, appointed_application_id,
        last_working_date::text, status,
        (status = 'Vacant' OR (status = 'Resigned'
          AND last_working_date < current_date)) AS can_replace
      FROM recruitment.posts
      WHERE id = $1 AND organization_id = $2 AND status <> 'Inactive'
      FOR UPDATE
    `,
    [required(input.postId, "Approved post"), input.organizationId]
  )
  if (!current.rows[0]) throw new Error("Approved post was not found.")
  const currentPost = current.rows[0]
  const targets = currentPost.combined_role_id
    ? await client.query<{
        can_replace: boolean
        employee_code: string | null
        employee_name: string | null
        id: string
        joining_date: string | null
        last_working_date: string | null
        appointed_application_id: string | null
        status: string
      }>(
        `
          SELECT post.id, post.employee_name, post.employee_code,
            post.joining_date::text, post.appointed_application_id,
            post.last_working_date::text, post.status,
            (post.status = 'Vacant' OR (post.status = 'Resigned'
              AND post.last_working_date < current_date)) AS can_replace
          FROM recruitment.combined_role_posts link
          JOIN recruitment.combined_roles combined
            ON combined.id = link.combined_role_id
          JOIN recruitment.posts post ON post.id = link.post_id
          WHERE link.combined_role_id = $1
            AND combined.organization_id = $2
            AND combined.status = 'Active'
            AND post.organization_id = $2
            AND post.status <> 'Inactive'
          ORDER BY link.is_primary DESC, post.post_code, post.id
          FOR UPDATE OF post
        `,
        [currentPost.combined_role_id, input.organizationId]
      )
    : current
  if (!targets.rows.length) {
    throw new Error("The combined role has no active approved posts.")
  }
  for (const post of targets.rows) {
    assertEmployeeAssignmentTransition({ status: post.status,
      appointedApplicationId: post.appointed_application_id }, input.employeeEvent || "Appointed", allowReplacement)
  }
  if (input.employeeEvent === "Resignation Withdrawn") {
    const reason = required(input.exitNote, "Reason for withdrawing resignation")
    const targetIds = targets.rows.map((post) => post.id)
    if (targets.rows.some((post) => post.status !== "Resigned" ||
        !post.last_working_date ||
        post.employee_code !== currentPost.employee_code ||
        post.employee_name !== currentPost.employee_name)) {
      throw new Error("Only the same resigning employee can withdraw their resignation.")
    }
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())
    if (targets.rows.some((post) => post.last_working_date! <= today)) {
      throw new Error("Resignation can only be withdrawn before the last working date.")
    }
    const pending = await client.query(
      `SELECT id FROM recruitment.post_replacements
       WHERE organization_id = $1 AND post_id = ANY($2::uuid[])
         AND status = 'Pending' FOR UPDATE`,
      [input.organizationId, targetIds]
    )
    if (pending.rows.length) {
      throw new Error("Cancel the pending replacement before withdrawing this resignation.")
    }
    const assignments = await client.query<{
      id: string
      post_id: string
      employee_code: string | null
      employee_name: string
      joined_on: string | null
      application_id: string | null
      planned_end_on: string | null
      exit_type: string | null
      exit_note: string | null
    }>(
      `SELECT id, post_id, employee_code, employee_name, joined_on::text,
         application_id, planned_end_on::text, exit_type, exit_note
       FROM recruitment.employee_post_assignments
       WHERE organization_id = $1 AND post_id = ANY($2::uuid[])
         AND ended_on IS NULL ORDER BY post_id FOR UPDATE`,
      [input.organizationId, targetIds]
    )
    if (assignments.rows.length !== targetIds.length ||
        assignments.rows.some((assignment) =>
          assignment.employee_code !== currentPost.employee_code ||
          (currentPost.employee_name !== null && assignment.employee_name !== currentPost.employee_name))) {
      throw new Error("Only an employee whose current assignment has not ended can withdraw their resignation.")
    }
    const result = await client.query<{ id: string }>(
      `UPDATE recruitment.posts post SET status = 'Occupied', last_working_date = NULL,
         joining_date = COALESCE(assignment.joined_on, post.joining_date),
         appointed_application_id = COALESCE(assignment.application_id, post.appointed_application_id),
         updated_by_user_id = $3, updated_at = now(), row_version = post.row_version + 1
       FROM recruitment.employee_post_assignments assignment
       WHERE post.organization_id = $1 AND post.id = ANY($2::uuid[])
         AND assignment.organization_id = post.organization_id
         AND assignment.post_id = post.id AND assignment.ended_on IS NULL
       RETURNING post.id`,
      [input.organizationId, targetIds, input.actorUserId ?? null]
    )
    if (result.rows.length !== targetIds.length) {
      throw new Error("Not every approved post in the assignment was updated.")
    }
    await client.query(
      `UPDATE recruitment.employee_post_assignments
       SET planned_end_on = NULL, exit_type = NULL, exit_note = NULL, updated_at = now()
       WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [input.organizationId, assignments.rows.map((assignment) => assignment.id)]
    )
    await closeOpenJobsForManualAssignment(client, input, targetIds)
    await auditMany(client, assignments.rows.map((assignment, ordinal) =>
      recruitmentAssignmentAudit({
        ...input,
        eventType: "recruitment.employee.resignation_withdrawn",
        reason,
        beforeState: { ...assignment,
          lastWorkingDate: targets.rows.find((post) => post.id === assignment.post_id)!.last_working_date },
        afterState: { status: "Occupied", lastWorkingDate: null, plannedEndOn: null },
        metadata: { postId: assignment.post_id, combinedRoleId: currentPost.combined_role_id },
        targetId: assignment.id,
        targetTable: "employee_post_assignments",
      }, commandId, ordinal)
    ))
    return { selectedPost: { id: currentPost.id }, updatedPostCount: result.rows.length }
  }
  if (departureEvents.has(input.employeeEvent ?? "")) {
    const endOn = required(input.lastWorkingDate, "Last working date")
    const date = new Date(`${endOn}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endOn) || Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== endOn) {
      throw new Error("Enter a valid last working date.")
    }
    if (targets.rows.some((post) => post.joining_date && endOn < post.joining_date)) {
      throw new Error("Last working date cannot precede joining date.")
    }
  }
  if (input.employeeEvent === "Role Changed") {
    if (currentPost.combined_role_id || currentPost.status !== "Occupied" ||
        !currentPost.employee_code) {
      throw new Error("Role Changed requires an occupied standalone post with an employee ID.")
    }
    const endedOn = required(input.lastWorkingDate, "Role change date")
    const roleChangeDate = new Date(`${endedOn}T00:00:00Z`)
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date())
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endedOn) ||
        Number.isNaN(roleChangeDate.getTime()) ||
        roleChangeDate.toISOString().slice(0, 10) !== endedOn ||
        endedOn > today) {
      throw new Error("Enter a valid role change date that is not in the future.")
    }
    if (currentPost.joining_date && endedOn < currentPost.joining_date) {
      throw new Error("Role change date cannot precede joining date.")
    }
    const remaining = await client.query(
      `SELECT 1 FROM recruitment.posts
       WHERE organization_id = $1 AND id <> $2 AND status = 'Occupied'
         AND employee_code = $3 LIMIT 1`,
      [input.organizationId, currentPost.id, currentPost.employee_code]
    )
    if (!remaining.rows.length) {
      throw new Error("Role Changed requires another occupied post for this employee.")
    }
  }
  await setEmployeeLifecycleContext(client, input)
  if (allowReplacement) {
    const replacementEvent = await applyReplacementAssignment(
      client,
      {
        ...input,
        employeeName: optionalProperCase(input.employeeName),
      },
      targets.rows
    )
    if (replacementEvent) {
      if (replacementEvent === "replacement_appointed" || replacementEvent === "replacement_joined") {
        await closeOpenJobsForManualAssignment(client, input, targets.rows.map((post) => post.id))
      }
      await auditMany(
        client,
        targets.rows.map((post, ordinal) =>
          recruitmentAssignmentAudit(
            {
              ...input,
              eventType: `recruitment.employee.${replacementEvent}`,
              metadata: {
                postId: post.id,
                combinedRoleId: currentPost.combined_role_id,
              },
              targetId: post.id,
              targetTable: "posts",
            },
            commandId,
            ordinal
          )
        )
      )
      return {
        selectedPost: { id: currentPost.id },
        updatedPostCount: targets.rows.length,
      }
    }
  }
  const existingAssignment =
    targets.rows.find(
      (post) => optional(post.employee_name) || optional(post.employee_code)
    ) ?? currentPost
  const employeeEvent = optional(input.employeeEvent) ?? "Appointed"
  const currentEmployeeName = optional(existingAssignment.employee_name)
  const currentEmployeeCode = optional(existingAssignment.employee_code)
  const requestedEmployeeName =
    optionalProperCase(input.employeeName) ?? currentEmployeeName
  const requestedEmployeeCode =
    optional(input.employeeCode) ?? currentEmployeeCode
  const normal = (value: string | null) => value?.trim().toLowerCase() ?? ""
  const changesEmployeeName =
    normal(requestedEmployeeName) !== normal(currentEmployeeName)
  const changesEmployeeCode =
    normal(requestedEmployeeCode) !== normal(currentEmployeeCode)
  const changesAssignedPerson =
    changesEmployeeName || (!currentEmployeeName && changesEmployeeCode)
  const canAssignNewPerson = existingAssignment.can_replace
  const correctsExistingIdentity =
    input.identityCorrection === true &&
    ((existingAssignment.status === "Appointed" &&
      employeeEvent === "Appointed") ||
      (existingAssignment.status === "Occupied" && employeeEvent === "Joined"))
  if (correctsExistingIdentity) {
    await setEmployeeLifecycleContext(client, input, true)
  }
  if (
    (employeeEvent === "Appointed" || employeeEvent === "Joined") &&
    Boolean(currentEmployeeName || currentEmployeeCode) &&
    changesAssignedPerson &&
    !canAssignNewPerson &&
    !correctsExistingIdentity
  ) {
    throw new Error(
      "This post is assigned to another employee. Record their resignation and last working date, then vacate the post before assigning a different person."
    )
  }
  const assignment = deriveRecruitmentEmployeeAssignment({
    currentEmployeeCode,
    currentEmployeeName,
    employeeCode:
      employeeEvent === "Appointed" || employeeEvent === "Joined"
        ? input.employeeCode
        : null,
    employeeEvent,
    employeeName:
      employeeEvent === "Appointed" || employeeEvent === "Joined"
        ? optionalProperCase(input.employeeName)
        : null,
    lastWorkingDate: input.lastWorkingDate,
  })
  const targetIds = targets.rows.map((post) => post.id)
  const result = await client.query<{ id: string }>(
    `
      UPDATE recruitment.posts
      SET employee_name = $1, employee_code = $2,
        status = $3, last_working_date = migration.try_date($4),
        joining_date = CASE
          WHEN $3 = 'Appointed' THEN
            COALESCE(migration.try_date($5), joining_date)
          WHEN $3 = 'Occupied' THEN
            COALESCE(migration.try_date($5), joining_date)
          ELSE NULL
        END,
        appointed_application_id = CASE
          WHEN $3 IN ('Appointed', 'Occupied') THEN
            COALESCE($6::uuid, appointed_application_id)
          ELSE NULL
        END,
        updated_by_user_id = $7, updated_at = now(),
        row_version = row_version + 1
      WHERE id = ANY($8::uuid[]) AND organization_id = $9
      RETURNING id
    `,
    [
      assignment.employeeName,
      assignment.employeeCode,
      assignment.status,
      assignment.lastWorkingDate,
      optional(input.joiningDate),
      optional(input.appointedApplicationId),
      input.actorUserId ?? null,
      targetIds,
      input.organizationId,
    ]
  )
  if (result.rows.length !== targetIds.length) {
    throw new Error("Not every approved post in the assignment was updated.")
  }
  if (assignment.status === "Resigned") {
    await client.query(
      `UPDATE recruitment.employee_post_assignments
       SET exit_type = $1, exit_note = $2, updated_at = now()
       WHERE organization_id = $3 AND post_id = ANY($4::uuid[]) AND ended_on IS NULL`,
      [departureExitType(employeeEvent),
        optional(input.exitNote), input.organizationId, targetIds]
    )
  }
  if (correctsExistingIdentity && assignment.status === "Occupied" &&
      (optional(input.probationDueOn) || optional(input.joiningDate))) {
    await client.query(
      `UPDATE recruitment.employee_post_assignments
       SET probation_due_on = COALESCE($1::date, probation_due_on),
         joined_on = COALESCE($5::date, joined_on), updated_at = now()
       WHERE organization_id = $2 AND post_id = ANY($3::uuid[])
         AND employee_code = $4 AND ended_on IS NULL`,
      [optional(input.probationDueOn), input.organizationId, targetIds, assignment.employeeCode, optional(input.joiningDate)]
    )
  }
  if (assignment.status === "Appointed" || assignment.status === "Occupied") {
    await closeOpenJobsForManualAssignment(client, input, targetIds)
  }
  const updatedIds = new Set(result.rows.map((post) => post.id))
  const orderedAudits = targets.rows.map((post, commandOrdinal) => {
    if (!updatedIds.has(post.id)) {
      throw new Error("Not every approved post in the assignment was updated.")
    }
    return recruitmentAssignmentAudit(
      {
        ...input,
        eventType: input.employeeEvent === "Role Changed"
          ? "recruitment.employee.role_changed"
          : `recruitment.employee.${assignment.status.toLowerCase()}`,
        reason: input.employeeEvent === "Role Changed" || assignment.status === "Resigned" ? optional(input.exitNote) : null,
        metadata: {
          assignmentScope: currentPost.combined_role_id
            ? "combined-role"
            : "approved-post",
          combinedRoleId: currentPost.combined_role_id,
          appointedApplicationId: optional(input.appointedApplicationId),
          identityCorrection: correctsExistingIdentity,
          probationDueOn: optional(input.probationDueOn),
          joiningDate: optional(input.joiningDate),
          postId: post.id,
          status: assignment.status,
          lastWorkingDate: assignment.lastWorkingDate,
          exitType: assignment.status === "Resigned" ? departureExitType(employeeEvent) : null,
          exitNote: assignment.status === "Resigned" ? optional(input.exitNote) : null,
          roleChangedOn: input.employeeEvent === "Role Changed"
            ? optional(input.lastWorkingDate) : null,
        },
        targetId: post.id,
        targetTable: "posts",
      },
      commandId,
      commandOrdinal
    )
  })
  await auditMany(client, orderedAudits)
  if (!updatedIds.has(currentPost.id)) {
    throw new Error("Approved post was not found.")
  }
  const selectedPost = { id: currentPost.id }
  return { selectedPost, updatedPostCount: result.rows.length }
}

type CandidateAppointmentTermsInput = {
  joiningDate?: string | null
  salaryAfterProbationMaximum?: string | number | null
  salaryAfterProbationMinimum?: string | number | null
  salaryBeforeProbation?: string | number | null
  willingToJoin?: boolean | string | null
}

type CandidateAppointmentTerms = {
  joiningDate: string | null
  salaryAfterProbationMaximum: number | null
  salaryAfterProbationMinimum: number | null
  salaryBeforeProbation: number | null
  willingToJoin: boolean
}

function candidateAppointmentTerms(
  input: CandidateAppointmentTermsInput
): CandidateAppointmentTerms {
  const willingToJoin = requiredYesNo(
    input.willingToJoin,
    "Candidate willingness"
  )
  if (!willingToJoin) {
    return {
      joiningDate: null,
      salaryAfterProbationMaximum: null,
      salaryAfterProbationMinimum: null,
      salaryBeforeProbation: null,
      willingToJoin,
    }
  }
  const salaryAfterProbationMinimum = requiredMoney(
    input.salaryAfterProbationMinimum,
    "Minimum salary after probation"
  )
  const salaryAfterProbationMaximum = requiredMoney(
    input.salaryAfterProbationMaximum,
    "Maximum salary after probation"
  )
  if (salaryAfterProbationMaximum < salaryAfterProbationMinimum) {
    throw new Error(
      "Maximum salary after probation must be at least the minimum salary."
    )
  }
  return {
    joiningDate: required(input.joiningDate, "Joining date"),
    salaryAfterProbationMaximum,
    salaryAfterProbationMinimum,
    salaryBeforeProbation: requiredMoney(
      input.salaryBeforeProbation,
      "Salary before probation"
    ),
    willingToJoin,
  }
}

async function completeCandidateAppointmentInTransaction(
  client: PoolClient,
  input: MutationContext & {
    applicationId: string
    terms: CandidateAppointmentTerms
  }
) {
  const applicationResult = await client.query<{
    candidate_name: string
    id: string
    job_id: string
    post_id: string | null
    status: string
    willing_to_join: boolean | null
  }>(
    `
      SELECT application.id, application.status,
        application.willing_to_join,
        candidate.name AS candidate_name,
        job.id AS job_id, job.post_id
      FROM recruitment.applications application
      JOIN recruitment.candidates candidate
        ON candidate.id = application.candidate_id
      JOIN recruitment.job_posts job
        ON job.id = application.job_post_id
      WHERE application.id = $1
        AND application.organization_id = $2
      FOR UPDATE OF application, job
    `,
    [
      required(input.applicationId, "Candidate application"),
      input.organizationId,
    ]
  )
  const application = applicationResult.rows[0]
  if (!application) throw new Error("Candidate application was not found.")
  if (
    application.willing_to_join === true &&
    input.terms.willingToJoin &&
    application.status === "Approved"
  ) {
    return { id: application.id }
  }
  if (
    application.status !== "Approved" &&
    !isActiveRecruitmentApplicationStatus(application.status)
  ) {
    throw new Error("This candidate application cannot be appointed.")
  }
  if (application.willing_to_join !== null) {
    throw new Error("Appointment details are already completed.")
  }
  const interviews = await client.query<{
    round_name: string
    status: string
  }>(
    `
      SELECT round_name, status
      FROM recruitment.interviews
      WHERE application_id = $1 AND organization_id = $2
      FOR UPDATE
    `,
    [application.id, input.organizationId]
  )
  if (
    nextRecruitmentInterviewRound(
      interviews.rows.map((interview) => ({
        roundName: interview.round_name,
        status: interview.status,
      }))
    )
  ) {
    throw new Error(
      "All three interview rounds must be approved before completing appointment details."
    )
  }
  await client.query(
    `
      UPDATE recruitment.applications
      SET status = $1, joining_date = migration.try_date($2),
        willing_to_join = $3,
        salary_before_probation = $4,
        salary_after_probation_minimum = $5,
        salary_after_probation_maximum = $6,
        updated_by_user_id = $7, updated_at = now(),
        row_version = row_version + 1
      WHERE id = $8 AND organization_id = $9
    `,
    [
      input.terms.willingToJoin ? "Approved" : "Withdrawn",
      input.terms.joiningDate,
      input.terms.willingToJoin,
      input.terms.salaryBeforeProbation,
      input.terms.salaryAfterProbationMinimum,
      input.terms.salaryAfterProbationMaximum,
      input.actorUserId ?? null,
      application.id,
      input.organizationId,
    ]
  )
  if (input.terms.willingToJoin) {
    if (!application.post_id) {
      throw new Error(
        "The recruitment opening is not linked to an approved post."
      )
    }
    await assignEmployeeInTransaction(
      client,
      {
        actorUserId: input.actorUserId,
        appointedApplicationId: application.id,
        employeeEvent: "Appointed",
        employeeName: application.candidate_name,
        joiningDate: input.terms.joiningDate,
        organizationId: input.organizationId,
        postId: application.post_id,
      },
      randomUUID(),
      true
    )
    await client.query(
      `
        UPDATE recruitment.job_posts
        SET status = 'Closed', closed_on = current_date,
          updated_by_user_id = $1, updated_at = now(),
          row_version = row_version + 1
        WHERE id = $2 AND organization_id = $3
      `,
      [input.actorUserId ?? null, application.job_id, input.organizationId]
    )
  }
  await audit(client, {
    ...input,
    eventType: "recruitment.application.appointment_completed",
    metadata: {
      joiningDate: input.terms.joiningDate,
      willingToJoin: input.terms.willingToJoin,
    },
    targetId: application.id,
    targetTable: "applications",
  })
  return { id: application.id }
}

async function organizationIdForCode(pool: Pool, code: string) {
  const result = await pool.query<{ id: string }>(
    "SELECT id FROM core.organizations WHERE lower(code) = lower($1)",
    [required(code, "Organization code")]
  )
  if (!result.rows[0]) throw new Error("Organization was not found.")
  return result.rows[0].id
}

export function createRecruitmentRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)

  return {
    close,

    organizationIdForCode: (code: string) => organizationIdForCode(pool, code),

    async count(organizationId: string) {
      const result = await pool.query<{
        candidates: number
        interviews: number
        open_jobs: number
        posts: number
        templates: number
        vacant_posts: number
      }>(
        `
          SELECT
            (SELECT count(*)::int FROM recruitment.candidates
              WHERE organization_id = $1 AND status = 'Active') AS candidates,
            (SELECT count(*)::int FROM recruitment.interviews
              WHERE organization_id = $1) AS interviews,
            (SELECT count(*)::int FROM recruitment.job_posts
              WHERE organization_id = $1 AND status = 'Open') AS open_jobs,
            (SELECT count(*)::int FROM recruitment.posts
              WHERE organization_id = $1) AS posts,
            (SELECT count(*)::int FROM recruitment.requirement_templates
              WHERE organization_id = $1 AND active) AS templates,
            (
              SELECT count(*)::int
              FROM (
                SELECT post.id
                FROM recruitment.posts post
                WHERE post.organization_id = $1
                  AND NOT EXISTS (
                    SELECT 1
                    FROM recruitment.combined_roles combined
                    WHERE combined.id = post.combined_role_id
                      AND combined.organization_id = $1
                      AND combined.status = 'Active'
                  )
                  AND (
                    post.status = 'Resigned'
                    OR (
                      post.status <> 'Inactive'
                      AND NULLIF(BTRIM(post.employee_name), '') IS NULL
                      AND NULLIF(BTRIM(post.employee_code), '') IS NULL
                    )
                  )
                UNION ALL
                SELECT combined.id
                FROM recruitment.combined_roles combined
                JOIN recruitment.combined_role_posts link
                  ON link.combined_role_id = combined.id
                JOIN recruitment.posts post ON post.id = link.post_id
                WHERE combined.organization_id = $1
                  AND combined.status = 'Active'
                  AND post.organization_id = $1
                GROUP BY combined.id
                HAVING count(*) FILTER (
                    WHERE post.status <> 'Inactive'
                  ) > 0
                  AND count(*) FILTER (
                    WHERE post.status <> 'Inactive'
                      AND post.status <> 'Resigned'
                      AND (
                        NULLIF(BTRIM(post.employee_name), '') IS NOT NULL
                        OR NULLIF(BTRIM(post.employee_code), '') IS NOT NULL
                      )
                  ) = 0
              ) vacancy
            ) AS vacant_posts
        `,
        [organizationId]
      )
      const row = result.rows[0]!
      return {
        candidates: row.candidates,
        interviews: row.interviews,
        openJobs: row.open_jobs,
        posts: row.posts,
        templates: row.templates,
        vacantPosts: row.vacant_posts,
      }
    },

    async listMasters(
      organizationId: string
    ): Promise<RecruitmentMasterSnapshot> {
      const [departments, designations] = await Promise.all([
        pool.query<{ code: string; id: string; name: string }>(
          `
            SELECT id, code, name FROM recruitment.departments
            WHERE organization_id = $1 AND active
            ORDER BY name
          `,
          [organizationId]
        ),
        pool.query<{ code: string; id: string; name: string }>(
          `
            SELECT id, code, name FROM recruitment.designations
            WHERE organization_id = $1 AND active
            ORDER BY name
          `,
          [organizationId]
        ),
      ])
      return {
        departments: departments.rows,
        designations: designations.rows,
      }
    },

    async listTemplates(
      organizationId: string
    ): Promise<RecruitmentTemplateRow[]> {
      const result = await pool.query<{
        combined_role_id: string | null
        combined_role_name: string | null
        department: string | null
        department_code: string | null
        designation: string
        designation_code: string
        education: string | null
        experience_requirement: string | null
        gender: string | null
        id: string
        maximum_salary: string | null
        minimum_salary: string | null
        name: string
        role_responsibilities: string | null
        questions: string
        row_version: string
        shift_end_time: string | null
        shift_start_time: string | null
        shift_type: RecruitmentShiftType | null
        template_code: string
      }>(
        `
          SELECT template.id, template.template_code, template.name,
            combined.id AS combined_role_id,
            combined.name AS combined_role_name,
            department.name AS department, department.code AS department_code,
            designation.name AS designation,
            designation.code AS designation_code,
            template.gender, template.experience_requirement,
            template.education, template.minimum_salary,
            template.maximum_salary, template.role_responsibilities,
            template.questions, template.row_version,
            template.shift_type, template.shift_start_time::text,
            template.shift_end_time::text
          FROM recruitment.requirement_templates template
          LEFT JOIN recruitment.departments department
            ON department.id = template.department_id
          LEFT JOIN recruitment.combined_roles combined
            ON combined.id = template.combined_role_id
          JOIN recruitment.designations designation
            ON designation.id = template.designation_id
          WHERE template.organization_id = $1 AND template.active
          ORDER BY template.updated_at DESC, template.template_code
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        combinedRoleId: row.combined_role_id,
        combinedRoleName: row.combined_role_name,
        department: row.department,
        departmentCode: row.department_code,
        designation: row.designation,
        designationCode: row.designation_code,
        education: row.education,
        experienceRequirement: row.experience_requirement,
        gender: row.gender,
        id: row.id,
        maximumSalary:
          row.maximum_salary === null ? null : Number(row.maximum_salary),
        minimumSalary:
          row.minimum_salary === null ? null : Number(row.minimum_salary),
        name: row.name,
        roleResponsibilities: row.role_responsibilities,
        questions: row.questions,
        rowVersion: Number(row.row_version),
        shiftEndTime: row.shift_end_time?.slice(0, 5) ?? null,
        shiftStartTime: row.shift_start_time?.slice(0, 5) ?? null,
        shiftType: row.shift_type,
        templateCode: row.template_code,
      }))
    },

    async listPosts(organizationId: string): Promise<RecruitmentPostRow[]> {
      const result = await pool.query<{
        appointed_application_id: string | null
        replacement_appointments: ReplacementAppointment[]
        combined_role_id: string | null
        combined_role_name: string | null
        combined_vacancy_code: string | null
        department: string
        department_code: string | null
        designation: string
        employee_code: string | null
        employee_name: string | null
        current_date: string
        id: string
        is_primary_combined_post: boolean
        joining_date: string | null
        last_working_date: string | null
        post_code: string
        requirement_template_code: string | null
        status: string
        vacancy_code: string
        vacancy_number: string
      }>(
        `
          SELECT post.id, post.post_code, post.vacancy_code, post.appointed_application_id,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'id', replacement.id, 'applicationId', replacement.application_id,
              'employeeName', replacement.employee_name,
              'employeeCode', replacement.employee_code, 'status', replacement.status,
              'appointedAt', replacement.created_at::date::text,
              'joiningDate', (SELECT application.joining_date::text
                FROM recruitment.applications application
                WHERE application.id = replacement.application_id
                  AND application.organization_id = replacement.organization_id),
              'completedAt', replacement.completed_at::date::text,
              'outgoingEmployeeName', replacement.outgoing_assignment ->> 'employee_name',
              'outgoingEmployeeCode', replacement.outgoing_assignment ->> 'employee_code',
              'outgoingLastWorkingDate', replacement.outgoing_assignment ->> 'last_working_date',
              'outgoingJoiningDate', replacement.outgoing_assignment ->> 'joining_date',
              'outgoingStillEmployed', replacement.status = 'Joined'
                AND (replacement.outgoing_assignment ->> 'last_working_date')::date >= current_date
            ) ORDER BY replacement.created_at DESC, replacement.id)
            FROM recruitment.post_replacements replacement
            WHERE replacement.post_id = post.id AND replacement.organization_id = post.organization_id),
            '[]'::jsonb) AS replacement_appointments,
            post.vacancy_number, post.status, current_date::text,
            CASE WHEN post.status = 'Resigned'
                AND post.last_working_date < current_date
              THEN NULL ELSE post.employee_name END AS employee_name,
            CASE WHEN post.status = 'Resigned'
                AND post.last_working_date < current_date
              THEN NULL ELSE post.employee_code END AS employee_code,
            post.joining_date::text, post.last_working_date::text,
            combined.id AS combined_role_id,
            combined.name AS combined_role_name,
            combined.vacancy_code AS combined_vacancy_code,
            COALESCE(combined_link.is_primary, false)
              AS is_primary_combined_post,
            COALESCE(department.name, '') AS department,
            department.code AS department_code,
            designation.name AS designation,
            template.template_code AS requirement_template_code
          FROM recruitment.posts post
          LEFT JOIN recruitment.departments department
            ON department.id = post.department_id
          JOIN recruitment.designations designation ON designation.id = post.designation_id
          LEFT JOIN recruitment.requirement_templates template
            ON template.id = post.requirement_template_id
          LEFT JOIN recruitment.combined_roles combined
            ON combined.id = post.combined_role_id
           AND combined.status = 'Active'
          LEFT JOIN recruitment.combined_role_posts combined_link
            ON combined_link.combined_role_id = combined.id
           AND combined_link.post_id = post.id
          WHERE post.organization_id = $1
          ORDER BY COALESCE(department.name, ''), designation.name,
            post.vacancy_number
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        appointedApplicationId: row.appointed_application_id ?? null,
        replacementAppointments: row.replacement_appointments ?? [],
        combinedRoleId: row.combined_role_id,
        combinedRoleName: row.combined_role_name,
        combinedVacancyCode: row.combined_vacancy_code,
        department: row.department,
        departmentCode: row.department_code,
        designation: row.designation,
        employeeCode: row.employee_code,
        employeeName: row.employee_name,
        id: row.id,
        isPrimaryCombinedPost: row.is_primary_combined_post,
        joiningConfirmationDue:
          row.status === "Appointed" &&
          Boolean(row.joining_date) &&
          row.joining_date! <= row.current_date,
        joiningDate: row.joining_date,
        lastWorkingDate: row.last_working_date,
        postCode: row.post_code,
        requirementTemplateCode: row.requirement_template_code,
        status: deriveRecruitmentPostStatus({
          employeeCode: row.employee_code,
          employeeName: row.employee_name,
          currentDate: row.current_date,
          joiningDate: row.joining_date,
          storedStatus: row.status,
        }),
        vacancyCode: row.vacancy_code,
        vacancyNumber: row.vacancy_number,
      }))
    },

    async listCombinedRoles(
      organizationId: string
    ): Promise<RecruitmentCombinedRoleRow[]> {
      const result = await pool.query<{
        id: string
        name: string
        post_codes: string[] | null
        primary_post_code: string | null
        status: string
        vacancy_code: string | null
      }>(
        `
          SELECT combined.id, combined.name, combined.vacancy_code,
            combined.status,
            COALESCE(
              array_agg(post.post_code ORDER BY post.post_code)
                FILTER (WHERE post.id IS NOT NULL),
              '{}'
            ) AS post_codes,
            max(post.post_code) FILTER (WHERE link.is_primary)
              AS primary_post_code
          FROM recruitment.combined_roles combined
          LEFT JOIN recruitment.combined_role_posts link
            ON link.combined_role_id = combined.id
          LEFT JOIN recruitment.posts post ON post.id = link.post_id
          WHERE combined.organization_id = $1
          GROUP BY combined.id
          ORDER BY (combined.status = 'Active') DESC,
            combined.vacancy_code, combined.name
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        postCodes: row.post_codes ?? [],
        primaryPostCode: row.primary_post_code,
        status: row.status,
        vacancyCode: row.vacancy_code,
      }))
    },

    async listCandidates(
      organizationId: string
    ): Promise<RecruitmentCandidateRow[]> {
      const result = await pool.query<{
        active_application_job_ids: string[] | null
        application_count: number
        current_company: string | null
        departments: string[] | null
        email: string | null
        event_count: number
        experience: string | null
        has_resume: boolean
        id: string
        name: string
        offer_letter_count: number
        phone: string
        preferred_department_code: string | null
        preferred_designation: string | null
        preferred_designation_code: string | null
        resume_file_name: string | null
        source: string | null
        status: string
      }>(
        `
          SELECT candidate.id, candidate.name, candidate.phone, candidate.email,
            candidate.current_company, candidate.experience, candidate.source,
            candidate.status, resume.file_name AS resume_file_name,
            preferred_department.code AS preferred_department_code,
            preferred_designation.name AS preferred_designation,
            preferred_designation.code AS preferred_designation_code,
            (resume.id IS NOT NULL) AS has_resume,
            COALESCE(array_agg(DISTINCT department.name)
              FILTER (WHERE department.id IS NOT NULL), '{}') AS departments,
            COALESCE(array_agg(DISTINCT application.job_post_id)
              FILTER (WHERE application.status IN ('Assigned', 'Interview', 'Hold')),
              ARRAY[]::uuid[]) AS active_application_job_ids,
            count(DISTINCT application.id)::int AS application_count,
            count(DISTINCT event.id)::int AS event_count,
            count(DISTINCT offer_letter.id)::int AS offer_letter_count
          FROM recruitment.candidates candidate
          LEFT JOIN recruitment.candidate_departments candidate_department
            ON candidate_department.candidate_id = candidate.id
          LEFT JOIN recruitment.departments department
            ON department.id = candidate_department.department_id
          LEFT JOIN recruitment.departments preferred_department
            ON preferred_department.id = candidate.preferred_department_id
          LEFT JOIN recruitment.designations preferred_designation
            ON preferred_designation.id = candidate.preferred_designation_id
          LEFT JOIN recruitment.applications application
            ON application.candidate_id = candidate.id
          LEFT JOIN recruitment.employment_letters offer_letter
            ON offer_letter.application_id = application.id
            AND offer_letter.letter_type = 'offer'
            AND offer_letter.pdf_bytes IS NOT NULL
          LEFT JOIN recruitment.candidate_events event
            ON event.candidate_id = candidate.id
          LEFT JOIN LATERAL (
            SELECT file.id, file.file_name
            FROM core.file_links file_link
            JOIN core.files file ON file.id = file_link.file_id
            WHERE file_link.organization_id = candidate.organization_id
              AND file_link.target_schema = 'recruitment'
              AND file_link.target_table = 'candidates'
              AND file_link.target_id = candidate.id
              AND file_link.purpose = 'resume'
              AND file_link.is_current
            ORDER BY file.created_at DESC, file.id DESC
            LIMIT 1
          ) resume ON true
          WHERE candidate.organization_id = $1
          GROUP BY candidate.id, resume.id, resume.file_name,
            preferred_department.code, preferred_designation.name,
            preferred_designation.code
          ORDER BY candidate.updated_at DESC, candidate.name
          LIMIT 500
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        activeApplicationJobIds: row.active_application_job_ids ?? [],
        applicationCount: row.application_count,
        currentCompany: row.current_company,
        departments: row.departments ?? [],
        email: row.email,
        eventCount: row.event_count,
        experience: row.experience,
        hasResume: row.has_resume,
        id: row.id,
        name: row.name,
        offerLetterCount: row.offer_letter_count,
        phone: row.phone,
        preferredDepartmentCode: row.preferred_department_code,
        preferredDesignation: row.preferred_designation,
        preferredDesignationCode: row.preferred_designation_code,
        resumeFileName: row.resume_file_name,
        source: row.source,
        status: row.status,
      }))
    },

    async listCandidateEvents(
      organizationId: string,
      candidateId?: string
    ): Promise<RecruitmentCandidateEventRow[]> {
      const result = await pool.query<{
        candidate_id: string
        candidate_name: string
        candidate_phone: string
        department: string | null
        event_type: string
        id: string
        job_number: string | null
        notes: string | null
        occurred_at: string
        title: string
        interview_href: string | null
      }>(
        `
          WITH interview_history AS (
            SELECT interview.*, application.candidate_id, application.job_post_id
            FROM recruitment.interviews interview
            JOIN recruitment.applications application
              ON application.id = interview.application_id
              AND application.organization_id = interview.organization_id
            WHERE interview.organization_id = $1
              AND ($2::uuid IS NULL OR application.candidate_id = $2::uuid)
          ), interview_events AS (
            SELECT interview.id::text || ':schedule' AS id,
              interview.candidate_id, interview.job_post_id,
              'Interview Scheduled'::text AS event_type,
              interview.round_name AS title,
              'Scheduled for ' || to_char(COALESCE((SELECT scheduling.metadata->>'previousScheduledAt'
                FROM audit.events scheduling WHERE scheduling.organization_id = $1
                  AND scheduling.event_type = 'recruitment.interview.scheduled'
                  AND scheduling.metadata->>'interviewId' = interview.id::text
                ORDER BY scheduling.occurred_at, scheduling.id LIMIT 1), interview.scheduled_at::text)::timestamptz AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST' AS notes,
              interview.created_at AS occurred_at,
              '/hr/jobs/' || interview.job_post_id::text || '#interview-' || interview.id::text AS interview_href
            FROM interview_history interview
            WHERE interview.scheduled_at IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM audit.events scheduling
              WHERE scheduling.organization_id = $1
                AND scheduling.event_type = 'recruitment.interview.scheduled'
                AND scheduling.metadata->>'interviewId' = interview.id::text
                AND scheduling.metadata->>'rescheduled' = 'false'
            )
            UNION ALL
            SELECT scheduling.id::text, interview.candidate_id, interview.job_post_id,
              CASE WHEN scheduling.metadata->>'rescheduled' = 'true'
                THEN 'Interview Rescheduled' ELSE 'Interview Scheduled' END,
              interview.round_name,
              'Scheduled for ' || to_char((scheduling.metadata->>'scheduledAt')::timestamptz AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST',
              scheduling.occurred_at,
              '/hr/jobs/' || interview.job_post_id::text || '#interview-' || interview.id::text
            FROM interview_history interview
            JOIN audit.events scheduling ON scheduling.organization_id = interview.organization_id
              AND scheduling.event_type = 'recruitment.interview.scheduled'
              AND scheduling.metadata->>'interviewId' = interview.id::text
              AND (scheduling.metadata->>'previousScheduledAt')::timestamptz
                IS DISTINCT FROM (scheduling.metadata->>'scheduledAt')::timestamptz
            UNION ALL
            SELECT interview.id::text || ':outcome', interview.candidate_id, interview.job_post_id,
              'Interview Outcome', interview.round_name || ' — ' || interview.status,
              CASE WHEN interview.interviewer_name IS NOT NULL
                THEN 'Interviewer: ' || interview.interviewer_name ELSE NULL END,
              COALESCE((SELECT min(recorded.occurred_at) FROM audit.events recorded
                WHERE recorded.organization_id = $1 AND recorded.target_id = interview.id
                  AND recorded.event_type = 'recruitment.interview.recorded'), interview.updated_at),
              '/hr/jobs/' || interview.job_post_id::text || '#interview-' || interview.id::text
            FROM interview_history interview WHERE interview.status <> 'Scheduled'
            UNION ALL
            SELECT correction.id::text, interview.candidate_id, interview.job_post_id,
              'Interview Updated', interview.round_name,
              CASE WHEN correction.before_state->>'scheduled_at' IS DISTINCT FROM correction.after_state->>'scheduled_at'
                THEN 'Rescheduled for ' || to_char((correction.after_state->>'scheduled_at')::timestamptz AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST'
                ELSE 'Outcome updated: ' || (correction.after_state->>'status') END,
              correction.occurred_at,
              '/hr/jobs/' || interview.job_post_id::text || '#interview-' || interview.id::text
            FROM interview_history interview
            JOIN audit.events correction ON correction.organization_id = interview.organization_id
              AND correction.target_schema = 'recruitment' AND correction.target_table = 'interviews'
              AND correction.target_id = interview.id AND correction.event_type = 'recruitment.interview.updated'
            WHERE correction.before_state->>'scheduled_at' IS DISTINCT FROM correction.after_state->>'scheduled_at'
               OR correction.before_state->>'status' IS DISTINCT FROM correction.after_state->>'status'
          ), history AS (
            SELECT event.id::text, event.candidate_id, event.job_post_id, event.event_type,
              event.title, event.notes, event.occurred_at, NULL::text AS interview_href
            FROM recruitment.candidate_events event WHERE event.organization_id = $1
              AND ($2::uuid IS NULL OR event.candidate_id = $2::uuid)
            UNION ALL SELECT * FROM interview_events
          )
          SELECT event.id, event.candidate_id,
            candidate.name AS candidate_name,
            candidate.phone AS candidate_phone,
            department.name AS department,
            event.event_type, event.title, event.notes,
            event.occurred_at::text, job.job_number, event.interview_href
          FROM history event
          JOIN recruitment.candidates candidate
            ON candidate.id = event.candidate_id
          LEFT JOIN recruitment.departments department
            ON department.id = candidate.preferred_department_id
          LEFT JOIN recruitment.job_posts job ON job.id = event.job_post_id
          ORDER BY event.occurred_at DESC, event.id DESC
          LIMIT 1000
        `,
        [organizationId, candidateId ?? null]
      )
      return result.rows.map((row) => ({
        candidateId: row.candidate_id,
        candidateName: row.candidate_name,
        candidatePhone: row.candidate_phone,
        department: row.department,
        eventType: row.event_type,
        id: row.id,
        jobNumber: row.job_number,
        notes: row.notes,
        occurredAt: row.occurred_at,
        title: row.title,
        interviewHref: row.interview_href ?? null,
      }))
    },

    async getCandidateWorkspace(
      organizationId: string,
      candidateId: string
    ): Promise<RecruitmentCandidateWorkspace | null> {
      const [candidates, events, applications] = await Promise.all([
        this.listCandidates(organizationId),
        this.listCandidateEvents(organizationId, candidateId),
        pool.query<{
          application_id: string
          interview_count: number
          job_id: string
          job_number: string
          job_title: string
          status: string
        }>(
          `
            SELECT application.id AS application_id, job.id AS job_id,
              job.job_number, job.title AS job_title, application.status,
              count(interview.id)::int AS interview_count
            FROM recruitment.applications application
            JOIN recruitment.job_posts job ON job.id = application.job_post_id
            LEFT JOIN recruitment.interviews interview
              ON interview.application_id = application.id
            WHERE application.organization_id = $1
              AND application.candidate_id = $2
            GROUP BY application.id, job.id
            ORDER BY application.updated_at DESC
          `,
          [organizationId, required(candidateId, "Candidate")]
        ),
      ])
      const candidate = candidates.find((row) => row.id === candidateId)
      if (!candidate) return null
      return {
        applications: applications.rows.map((row) => ({
          applicationId: row.application_id,
          interviewCount: row.interview_count,
          jobId: row.job_id,
          jobNumber: row.job_number,
          jobTitle: row.job_title,
          status: row.status,
        })),
        candidate,
        events,
      }
    },

    async listJobs(organizationId: string): Promise<RecruitmentJobRow[]> {
      const result = await pool.query<{
        applicant_count: number
        id: string
        job_number: string
        post_code: string | null
        post_date: string
        requirement_template_code: string | null
        shift_type: RecruitmentShiftType | null
        start_time: string | null
        end_time: string | null
        status: string
        target_date: string | null
        title: string
        vacancy_code: string
      }>(
        `
          SELECT job.id, job.job_number, job.vacancy_code, job.title,
            job.post_date::text, job.target_date::text, job.status,
            job.shift_type, job.start_time::text, job.end_time::text,
            post.post_code, template.template_code AS requirement_template_code,
            count(application.id)::int AS applicant_count
          FROM recruitment.job_posts job
          LEFT JOIN recruitment.posts post ON post.id = job.post_id
          LEFT JOIN recruitment.requirement_templates template
            ON template.id = job.requirement_template_id
          LEFT JOIN recruitment.applications application
            ON application.job_post_id = job.id
          WHERE job.organization_id = $1
          GROUP BY job.id, post.post_code, template.template_code
          ORDER BY (job.status = 'Open') DESC, job.post_date DESC, job.title
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        applicantCount: row.applicant_count,
        id: row.id,
        jobNumber: row.job_number,
        postCode: row.post_code,
        postDate: row.post_date,
        requirementTemplateCode: row.requirement_template_code,
        shiftEndTime: row.end_time?.slice(0, 5) ?? null,
        shiftStartTime: row.start_time?.slice(0, 5) ?? null,
        shiftType: row.shift_type,
        status: row.status,
        targetDate: row.target_date,
        title: row.title,
        vacancyCode: row.vacancy_code,
      }))
    },

    async getJobPostDocument(organizationId: string, jobId: string) {
      const result = await pool.query<RecruitmentJobPostDocument>(
        `SELECT job.job_number AS "jobNumber", job.title,
          job.vacancy_code AS "vacancyCode", post.post_code AS "postCode",
          template.template_code AS "templateCode",
          job.post_date::text AS "postDate", job.target_date::text AS "targetDate",
          job.status, job.employee_count AS "employeeCount",
          job.minimum_salary::text AS "minimumSalary",
          job.maximum_salary::text AS "maximumSalary",
          job.shift_type AS "shiftType",
          to_char(job.start_time, 'HH24:MI') AS "shiftStartTime",
          to_char(job.end_time, 'HH24:MI') AS "shiftEndTime",
          job.gender, job.education, job.experience_requirement AS experience,
          job.description
        FROM recruitment.job_posts job
        LEFT JOIN recruitment.posts post ON post.id = job.post_id
        LEFT JOIN recruitment.requirement_templates template
          ON template.id = job.requirement_template_id
        WHERE job.organization_id = $1 AND job.id = $2`,
        [organizationId, jobId]
      )
      return result.rows[0] ?? null
    },

    async getJobWorkspace(
      organizationId: string,
      jobId: string
    ): Promise<RecruitmentJobWorkspace | null> {
      const [jobResult, applicationResult, interviewResult] = await Promise.all(
        [
          pool.query<{
            applicant_count: number
            id: string
            job_number: string
            post_code: string | null
            post_date: string
            requirement_template_code: string | null
            shift_type: RecruitmentShiftType | null
            start_time: string | null
            end_time: string | null
            status: string
            target_date: string | null
            title: string
            vacancy_code: string
          }>(
            `
              SELECT job.id, job.job_number, job.vacancy_code, job.title,
                job.post_date::text, job.target_date::text, job.status,
                job.shift_type, job.start_time::text, job.end_time::text,
                post.post_code, template.template_code AS requirement_template_code,
                count(application.id)::int AS applicant_count
              FROM recruitment.job_posts job
              LEFT JOIN recruitment.posts post ON post.id = job.post_id
              LEFT JOIN recruitment.requirement_templates template
                ON template.id = job.requirement_template_id
              LEFT JOIN recruitment.applications application
                ON application.job_post_id = job.id
              WHERE job.organization_id = $1 AND job.id = $2
              GROUP BY job.id, post.post_code, template.template_code
            `,
            [organizationId, jobId]
          ),
          pool.query<{
            candidate_email: string | null
            candidate_id: string
            candidate_name: string
            candidate_phone: string
            can_record_did_not_join: boolean
            did_not_join_on: string | null
            did_not_join_reason: string | null
            current_company: string | null
            experience: string | null
            has_resume: boolean
            id: string
            interview_at: string | null
            interview_count: number
            joining_date: string | null
            planned_round: string | null
            salary_after_probation_maximum: string | null
            salary_after_probation_minimum: string | null
            salary_before_probation: string | null
            status: string
            willing_to_join: boolean | null
          }>(
            `
              SELECT application.id, application.candidate_id,
                candidate.name AS candidate_name,
                candidate.phone AS candidate_phone,
                candidate.email AS candidate_email,
                candidate.current_company, candidate.experience,
                (candidate.resume_reference IS NOT NULL OR EXISTS (
                  SELECT 1 FROM core.file_links resume_link
                  WHERE resume_link.organization_id = candidate.organization_id
                    AND resume_link.target_schema = 'recruitment'
                    AND resume_link.target_table = 'candidates'
                    AND resume_link.target_id = candidate.id
                    AND resume_link.purpose = 'resume'
                    AND resume_link.is_current
                )) AS has_resume,
                application.status, application.interview_at::text,
                application.did_not_join_on::text, application.did_not_join_reason,
                (application.status = 'Approved' AND application.willing_to_join = true
                  AND ((EXISTS (SELECT 1 FROM recruitment.posts reserved
                    JOIN recruitment.job_posts opening ON opening.post_id = reserved.id
                    WHERE opening.id = application.job_post_id
                      AND reserved.organization_id = application.organization_id
                      AND reserved.appointed_application_id = application.id
                      AND reserved.status = 'Appointed')
                  AND NOT EXISTS (SELECT 1 FROM recruitment.posts assigned
                    WHERE assigned.appointed_application_id = application.id
                      AND assigned.organization_id = application.organization_id
                      AND (assigned.status <> 'Appointed' OR NULLIF(btrim(assigned.employee_code), '') IS NOT NULL)))
                    OR EXISTS (SELECT 1 FROM recruitment.post_replacements replacement
                      JOIN recruitment.job_posts opening ON opening.post_id = replacement.post_id
                      WHERE opening.id = application.job_post_id
                        AND replacement.organization_id = application.organization_id
                        AND replacement.application_id = application.id
                        AND replacement.status = 'Pending'))
                ) AS can_record_did_not_join,
                application.planned_round, application.joining_date::text,
                application.willing_to_join,
                application.salary_before_probation,
                application.salary_after_probation_minimum,
                application.salary_after_probation_maximum,
                count(interview.id)::int AS interview_count
              FROM recruitment.applications application
              JOIN recruitment.candidates candidate
                ON candidate.id = application.candidate_id
              LEFT JOIN recruitment.interviews interview
                ON interview.application_id = application.id
              WHERE application.organization_id = $1
                AND application.job_post_id = $2
              GROUP BY application.id, candidate.id
              ORDER BY application.updated_at DESC, candidate.name
              LIMIT 500
            `,
            [organizationId, jobId]
          ),
          pool.query<{
            application_id: string
            candidate_name: string
            comments: string | null
            created_at: string
            id: string
            interviewer_name: string | null
            joining_date: string | null
            question_scores: unknown
            round_name: string
            salary_after_probation_maximum: string | null
            salary_after_probation_minimum: string | null
            salary_before_probation: string | null
            scheduled_at: string | null
            score: string | null
            status: string
            updated_at: string
            willing_to_join: boolean | null
          }>(
            `
              SELECT interview.id, interview.application_id,
                candidate.name AS candidate_name, interview.round_name,
                interview.status, interview.scheduled_at::text,
                interview.interviewer_name,
                interview.scores ->> 'overall' AS score,
                interview.scores -> 'questions' AS question_scores,
                interview.comments, interview.joining_date::text,
                application.willing_to_join,
                application.salary_before_probation,
                application.salary_after_probation_minimum,
                application.salary_after_probation_maximum,
                interview.created_at::text, interview.updated_at::text
              FROM recruitment.interviews interview
              JOIN recruitment.applications application
                ON application.id = interview.application_id
              JOIN recruitment.candidates candidate
                ON candidate.id = application.candidate_id
              WHERE interview.organization_id = $1
                AND application.job_post_id = $2
              ORDER BY interview.scheduled_at DESC NULLS LAST,
                interview.updated_at DESC, candidate.name
              LIMIT 1000
            `,
            [organizationId, jobId]
          ),
        ]
      )

      const job = jobResult.rows[0]
      if (!job) return null
      const interviewProgress = new Map<
        string,
        Array<{ roundName: string; status: string }>
      >()
      for (const interview of interviewResult.rows) {
        const rows = interviewProgress.get(interview.application_id) ?? []
        rows.push({ roundName: interview.round_name, status: interview.status })
        interviewProgress.set(interview.application_id, rows)
      }
      return {
        applications: applicationResult.rows.map((row) => {
          const history = interviewProgress.get(row.id) ?? []
          const requiredRound = nextRecruitmentInterviewRound(history)
          const allRoundsApproved = requiredRound === null
          const nextRound = isActiveRecruitmentApplicationStatus(row.status)
            ? (requiredRound?.name ?? null)
            : null
          return {
            allRoundsApproved,
            canRecordDidNotJoin: row.can_record_did_not_join,
            didNotJoinOn: row.did_not_join_on,
            didNotJoinReason: row.did_not_join_reason,
            candidateEmail: row.candidate_email,
            candidateId: row.candidate_id,
            candidateName: row.candidate_name,
            candidatePhone: row.candidate_phone,
            currentCompany: row.current_company,
            experience: row.experience,
            hasResume: row.has_resume,
            id: row.id,
            interviewAt: row.interview_at,
            interviewCount: row.interview_count,
            joiningDate: row.joining_date,
            nextRound,
            plannedRound: row.planned_round,
            salaryAfterProbationMaximum:
              row.salary_after_probation_maximum === null
                ? null
                : Number(row.salary_after_probation_maximum),
            salaryAfterProbationMinimum:
              row.salary_after_probation_minimum === null
                ? null
                : Number(row.salary_after_probation_minimum),
            salaryBeforeProbation:
              row.salary_before_probation === null
                ? null
                : Number(row.salary_before_probation),
            scoreableRound:
              nextRound &&
              history.some(
                (interview) =>
                  canonicalRecruitmentInterviewRound(interview.roundName) ===
                    nextRound && interview.status === "Scheduled"
              )
                ? nextRound
                : null,
            status: row.status,
            willingToJoin: row.willing_to_join,
          }
        }),
        interviews: interviewResult.rows.map((row) => ({
          applicationId: row.application_id,
          candidateName: row.candidate_name,
          comments: row.comments,
          createdAt: row.created_at,
          id: row.id,
          interviewerName: row.interviewer_name,
          joiningDate: row.joining_date,
          questionScores: normalizedQuestionScores(row.question_scores),
          roundName: row.round_name,
          salaryAfterProbationMaximum:
            row.salary_after_probation_maximum === null
              ? null
              : Number(row.salary_after_probation_maximum),
          salaryAfterProbationMinimum:
            row.salary_after_probation_minimum === null
              ? null
              : Number(row.salary_after_probation_minimum),
          salaryBeforeProbation:
            row.salary_before_probation === null
              ? null
              : Number(row.salary_before_probation),
          scheduledAt: row.scheduled_at,
          score: row.score === null ? null : Number(row.score),
          status: row.status,
          updatedAt: row.updated_at,
          willingToJoin: row.willing_to_join,
        })),
        job: {
          applicantCount: job.applicant_count,
          id: job.id,
          jobNumber: job.job_number,
          postCode: job.post_code,
          postDate: job.post_date,
          requirementTemplateCode: job.requirement_template_code,
          shiftEndTime: job.end_time?.slice(0, 5) ?? null,
          shiftStartTime: job.start_time?.slice(0, 5) ?? null,
          shiftType: job.shift_type,
          status: job.status,
          targetDate: job.target_date,
          title: job.title,
          vacancyCode: job.vacancy_code,
        },
      }
    },

    async listInterviews(
      organizationId: string
    ): Promise<RecruitmentInterviewRow[]> {
      const result = await pool.query<{
        application_id: string
        approved_rounds: string[]
        candidate_email: string | null
        candidate_id: string
        candidate_name: string
        candidate_phone: string
        interview_at: string | null
        job_id: string
        job_number: string
        requirement_template_code: string | null
        job_title: string
        joining_date: string | null
        latest_round: string | null
        latest_status: string | null
        planned_round: string | null
        post_code: string | null
        scheduled_rounds: string[]
        status: string
      }>(
        `
          SELECT application.id AS application_id,
            candidate.id AS candidate_id, candidate.name AS candidate_name,
            candidate.phone AS candidate_phone, candidate.email AS candidate_email,
            job.title AS job_title,
            job.id AS job_id, job.job_number,
            template.template_code AS requirement_template_code, post.post_code,
            application.status, application.interview_at::text,
            application.planned_round, application.joining_date::text,
            latest.round_name AS latest_round, latest.status AS latest_status,
            progress.approved_rounds, progress.scheduled_rounds
          FROM recruitment.applications application
          JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
          JOIN recruitment.job_posts job ON job.id = application.job_post_id
          LEFT JOIN recruitment.requirement_templates template
            ON template.id = job.requirement_template_id
          LEFT JOIN recruitment.posts post ON post.id = job.post_id
          LEFT JOIN LATERAL (
            SELECT interview.round_name, interview.status
            FROM recruitment.interviews interview
            WHERE interview.application_id = application.id
            ORDER BY interview.updated_at DESC
            LIMIT 1
          ) latest ON true
          LEFT JOIN LATERAL (
            SELECT coalesce(
              array_agg(interview.round_name)
                FILTER (WHERE interview.status = 'Approved'),
              ARRAY[]::text[]
            ) AS approved_rounds,
            coalesce(
              array_agg(interview.round_name)
                FILTER (WHERE interview.status = 'Scheduled'
                  AND interview.scheduled_at IS NOT NULL),
              ARRAY[]::text[]
            ) AS scheduled_rounds
            FROM recruitment.interviews interview
            WHERE interview.application_id = application.id
          ) progress ON true
          WHERE application.organization_id = $1
          ORDER BY application.interview_at NULLS LAST, application.updated_at DESC
          LIMIT 500
        `,
        [organizationId]
      )
      return result.rows.map((row) => {
        const nextRound = isActiveRecruitmentApplicationStatus(row.status)
          ? (nextRecruitmentInterviewRound(
              (row.approved_rounds ?? []).map((roundName) => ({
                roundName,
                status: "Approved",
              }))
            )?.name ?? null)
          : null
        return {
          applicationId: row.application_id,
          candidateEmail: row.candidate_email,
          candidateId: row.candidate_id,
          candidateName: row.candidate_name,
          candidatePhone: row.candidate_phone,
          interviewAt: row.interview_at,
          jobId: row.job_id,
          jobNumber: row.job_number,
          requirementTemplateCode: row.requirement_template_code,
          joiningDate: row.joining_date,
          jobTitle: row.job_title,
          latestRound: row.latest_round,
          latestStatus: row.latest_status,
          nextRound,
          plannedRound: row.planned_round,
          postCode: row.post_code,
          scoreableRound:
            nextRound &&
            (row.scheduled_rounds ?? []).some(
              (roundName) =>
                canonicalRecruitmentInterviewRound(roundName) === nextRound
            )
              ? nextRound
              : null,
          status: row.status,
        }
      })
    },

    async listAwaitingOfferResponses(
      organizationId: string
    ): Promise<RecruitmentPendingOfferRow[]> {
      const result = await pool.query<RecruitmentPendingOfferRow>(
        `
          SELECT application.id AS "applicationId",
            candidate.id AS "candidateId", candidate.name AS "candidateName",
            candidate.phone AS "candidatePhone", job.id AS "jobId",
            job.job_number AS "jobNumber", job.title AS "jobTitle",
            hr.approved_at::text AS "hrApprovedAt"
          FROM recruitment.applications application
          JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
          JOIN recruitment.job_posts job ON job.id = application.job_post_id
          JOIN LATERAL (
            SELECT max(interview.updated_at) AS approved_at
            FROM recruitment.interviews interview
            WHERE interview.application_id = application.id
              AND interview.round_name IN ('HR Round', 'Final HR Round')
              AND interview.status = 'Approved'
          ) hr ON hr.approved_at IS NOT NULL
          WHERE application.organization_id = $1
            AND application.status = 'Approved'
            AND application.willing_to_join IS NULL
          ORDER BY hr.approved_at, candidate.name, application.id
        `,
        [organizationId]
      )
      return result.rows
    },

    async listInterviewRecords(
      organizationId: string
    ): Promise<RecruitmentInterviewRecordRow[]> {
      const result = await pool.query<{
        application_id: string
        candidate_name: string
        comments: string | null
        created_at: string
        id: string
        interviewer_name: string | null
        job_id: string
        job_number: string
        job_title: string
        joining_date: string | null
        question_scores: unknown
        round_name: string
        salary_after_probation_maximum: string | null
        salary_after_probation_minimum: string | null
        salary_before_probation: string | null
        scheduled_at: string | null
        score: string | null
        status: string
        updated_at: string
        willing_to_join: boolean | null
      }>(
        `
          SELECT interview.id, interview.application_id,
            candidate.name AS candidate_name, job.id AS job_id,
            job.job_number, job.title AS job_title, interview.round_name,
            interview.status, interview.scheduled_at::text,
            interview.interviewer_name,
            interview.scores ->> 'overall' AS score,
            interview.scores -> 'questions' AS question_scores,
            interview.comments, interview.joining_date::text,
            application.willing_to_join,
            application.salary_before_probation,
            application.salary_after_probation_minimum,
            application.salary_after_probation_maximum,
            interview.created_at::text, interview.updated_at::text
          FROM recruitment.interviews interview
          JOIN recruitment.applications application
            ON application.id = interview.application_id
          JOIN recruitment.candidates candidate
            ON candidate.id = application.candidate_id
          JOIN recruitment.job_posts job
            ON job.id = application.job_post_id
          WHERE interview.organization_id = $1
          ORDER BY interview.scheduled_at DESC NULLS LAST,
            interview.updated_at DESC, candidate.name
          LIMIT 2000
        `,
        [organizationId]
      )
      return result.rows.map((row) => ({
        applicationId: row.application_id,
        candidateName: row.candidate_name,
        comments: row.comments,
        createdAt: row.created_at,
        id: row.id,
        interviewerName: row.interviewer_name,
        jobId: row.job_id,
        jobNumber: row.job_number,
        jobTitle: row.job_title,
        joiningDate: row.joining_date,
        questionScores: normalizedQuestionScores(row.question_scores),
        roundName: row.round_name,
        salaryAfterProbationMaximum:
          row.salary_after_probation_maximum === null
            ? null
            : Number(row.salary_after_probation_maximum),
        salaryAfterProbationMinimum:
          row.salary_after_probation_minimum === null
            ? null
            : Number(row.salary_after_probation_minimum),
        salaryBeforeProbation:
          row.salary_before_probation === null
            ? null
            : Number(row.salary_before_probation),
        scheduledAt: row.scheduled_at,
        score: row.score === null ? null : Number(row.score),
        status: row.status,
        updatedAt: row.updated_at,
        willingToJoin: row.willing_to_join,
      }))
    },

    async upsertMaster(
      input: MutationContext & {
        kind: "department" | "designation"
        name: string
      }
    ) {
      const table = input.kind === "department" ? "departments" : "designations"
      return transaction(pool, async (client) => {
        const name = requiredProperCase(input.name, `${input.kind} name`)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`${input.organizationId}:${table}:master`]
        )
        const duplicate = await client.query<{ code: string; name: string }>(
          `
            SELECT code, name FROM recruitment.${table}
            WHERE organization_id = $1
              AND lower(btrim(name)) = lower(btrim($2))
            LIMIT 1
          `,
          [input.organizationId, name]
        )
        if (duplicate.rows[0]) {
          const label =
            input.kind === "department" ? "Department" : "Designation"
          throw new Error(
            `${label} name "${name}" is already used by ${duplicate.rows[0].code} - ${duplicate.rows[0].name}.`
          )
        }
        const existingCodes = await client.query<{ code: string }>(
          `
            SELECT code FROM recruitment.${table}
            WHERE organization_id = $1
          `,
          [input.organizationId]
        )
        const code = required(
          nextRecruitmentMasterCode(
            name,
            existingCodes.rows.map((row) => row.code)
          ),
          `${input.kind} code`
        )
        const result = await client.query<{ code: string; id: string }>(
          `
            INSERT INTO recruitment.${table} (
              organization_id, code, name, created_by_user_id,
              updated_by_user_id, source_system, source_table, source_id
            )
            VALUES ($1, upper($2), $3, $4, $4, 'mrm-dashboard', $5, $6)
            RETURNING id, code
          `,
          [
            input.organizationId,
            code,
            name,
            input.actorUserId ?? null,
            table,
            randomUUID(),
          ]
        )
        await audit(client, {
          ...input,
          afterState: { code, name },
          eventType: `recruitment.${input.kind}.saved`,
          targetId: result.rows[0]!.id,
          targetTable: table,
        })
        return result.rows[0]!
      })
    },

    async renameDepartmentMaster(
      input: MutationContext & {
        departmentId: string
        name: string
        referenceMode: "clear" | "propagate"
      }
    ) {
      return transaction(pool, async (client) => {
        const departmentId = required(input.departmentId, "Department")
        const name = requiredProperCase(input.name, "Department name")
        const result = await client.query<{
          cleared_candidate_count: number
          cleared_post_count: number
          cleared_template_count: number
          id: string
          previous_name: string
          updated_job_count: number
        }>(
          `
            SELECT *
            FROM recruitment.rename_department_master($1, $2, $3, $4, $5)
          `,
          [
            input.organizationId,
            departmentId,
            name,
            input.referenceMode === "clear",
            input.actorUserId ?? null,
          ]
        )
        const saved = result.rows[0]
        if (!saved) throw new Error("Department was not found.")
        const outcome = {
          clearedCandidateCount: Number(saved.cleared_candidate_count),
          clearedPostCount: Number(saved.cleared_post_count),
          clearedTemplateCount: Number(saved.cleared_template_count),
          id: saved.id,
          updatedJobCount: Number(saved.updated_job_count),
        }
        await audit(client, {
          ...input,
          afterState: { name },
          beforeState: { name: saved.previous_name },
          eventType: "recruitment.department.renamed",
          metadata: { ...outcome, referenceMode: input.referenceMode },
          targetId: saved.id,
          targetTable: "departments",
        })
        return outcome
      })
    },

    async renameDesignationMaster(
      input: MutationContext & {
        designationId: string
        name: string
      }
    ) {
      return transaction(pool, async (client) => {
        const designationId = required(input.designationId, "Designation")
        const name = requiredProperCase(input.name, "Designation name")
        const result = await client.query<{
          id: string
          previous_name: string
        }>(
          `UPDATE recruitment.designations
           SET name = $1, updated_by_user_id = $2, updated_at = now()
           WHERE id = $3 AND organization_id = $4
           RETURNING id, name AS previous_name`,
          [name, input.actorUserId ?? null, designationId, input.organizationId]
        )
        const saved = result.rows[0]
        if (!saved) throw new Error("Designation was not found.")
        await audit(client, {
          ...input,
          afterState: { name },
          eventType: "recruitment.designation.renamed",
          targetId: saved.id,
          targetTable: "designations",
        })
        return { id: saved.id }
      })
    },

    async upsertTemplate(
      input: MutationContext & {
        applyToApprovedPosts?: boolean
        rejectDuplicates?: boolean
        combinedRoleId?: string | null
        designationCode: string
        education?: string | null
        experienceRequirement?: string | null
        gender?: string | null
        maximumSalary?: string | number | null
        minimumSalary?: string | number | null
        name: string
        roleResponsibilities?: string | null
        questions?: string | null
        expectedVersion?: number
        shiftEndTime?: string | null
        shiftStartTime?: string | null
        shiftType?: string | null
        templateCode: string
        templateId?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const templateId = optional(input.templateId)
        const previous = await client.query<
          Record<string, unknown> & { id: string; row_version: string }
        >(
          `SELECT * FROM recruitment.requirement_templates WHERE organization_id=$1 AND lower(template_code)=lower($2) AND active FOR UPDATE`,
          [input.organizationId, input.templateCode]
        )
        const before = previous.rows[0] ?? null
        if (templateId && before?.id !== templateId)
          throw new Error("Job description template was not found.")
        if (
          before &&
          input.expectedVersion !== undefined &&
          Number(before.row_version) !== input.expectedVersion
        )
          throw new Error("The job template changed. Refresh before saving.")
        await assertMasterAvailable(
          client,
          input,
          "recruitment.requirement_templates",
          "(lower(template_code) = lower($2) OR lower(btrim(name)) = lower(btrim($3))) AND ($4::uuid IS NULL OR id <> $4::uuid)",
          [input.templateCode.trim(), input.name, templateId]
        )
        const combinedRoleId = optional(input.combinedRoleId)
        const shiftType = requiredShiftType(input.shiftType)
        const shiftStartTime = requiredShiftTime(input.shiftStartTime, "Shift Start Time")
        const shiftEndTime = requiredShiftTime(input.shiftEndTime, "Shift End Time")
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.requirement_templates (
              organization_id, template_code, name,
              combined_role_id, designation_id, gender,
              experience_requirement, education,
              minimum_salary, maximum_salary, role_responsibilities,
              shift_type, shift_start_time, shift_end_time, questions,
              created_by_user_id, updated_by_user_id, source_system,
              source_table, source_id
            )
            SELECT $1, upper($2), $3, combined.id,
              designation.id, $4, $5, $6, $7, $8, $9,
              $14, $15::time, $16::time, COALESCE($17::text, ''), $10, $10,
              'mrm-dashboard', 'requirementTemplates', $11
            FROM recruitment.designations designation
            LEFT JOIN recruitment.combined_roles combined
              ON combined.organization_id = $1
             AND combined.id = nullif($13, '')::uuid
             AND combined.status = 'Active'
            WHERE designation.organization_id = $1
              AND lower(designation.code) = lower($12)
              AND ($13 = '' OR combined.id IS NOT NULL)
            ON CONFLICT (organization_id, lower(template_code)) DO UPDATE SET
              name = EXCLUDED.name,
              combined_role_id = EXCLUDED.combined_role_id,
              designation_id = EXCLUDED.designation_id,
              gender = EXCLUDED.gender,
              experience_requirement = EXCLUDED.experience_requirement,
              education = EXCLUDED.education,
              minimum_salary = EXCLUDED.minimum_salary,
              maximum_salary = EXCLUDED.maximum_salary,
              role_responsibilities = EXCLUDED.role_responsibilities,
              questions = CASE WHEN $17::text IS NULL THEN recruitment.requirement_templates.questions ELSE EXCLUDED.questions END,
              shift_type = EXCLUDED.shift_type,
              shift_start_time = EXCLUDED.shift_start_time,
              shift_end_time = EXCLUDED.shift_end_time,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              updated_at = now(),
              row_version = recruitment.requirement_templates.row_version + 1
            RETURNING id
          `,
          [
            input.organizationId,
            required(input.templateCode, "Template code"),
            requiredProperCase(input.name, "Template name"),
            optional(input.gender),
            optional(input.experienceRequirement),
            optional(input.education),
            money(input.minimumSalary),
            money(input.maximumSalary),
            optional(input.roleResponsibilities),
            input.actorUserId ?? null,
            randomUUID(),
            required(input.designationCode, "Designation"),
            combinedRoleId ?? "",
            shiftType,
            shiftStartTime,
            shiftEndTime,
            input.questions === undefined
              ? null
              : input.questions?.trim() ?? "",
          ]
        )
        if (!result.rows[0]) {
          throw new Error(
            "Combined job or designation was not found."
          )
        }
        let updatedPostCount = 0
        let linkedJobCount = 0
        if (templateId && input.applyToApprovedPosts) {
          const updatedPosts = await client.query(
            `UPDATE recruitment.posts post SET
               requirement_template_id = template.id,
               gender = template.gender,
               education = template.education,
               experience_requirement = template.experience_requirement,
               salary_range = nullif(concat_ws(' - ', template.minimum_salary, template.maximum_salary), ''),
               role_responsibilities = template.role_responsibilities,
               updated_by_user_id = $3,
               updated_at = now(),
               row_version = post.row_version + 1
             FROM recruitment.requirement_templates template
             WHERE template.id = $1 AND template.organization_id = $2
               AND post.organization_id = $2
               AND (post.requirement_template_id = template.id OR
                 (post.requirement_template_id IS NULL AND
                   template.combined_role_id IS NOT NULL
                   AND post.combined_role_id = template.combined_role_id))`,
            [result.rows[0].id, input.organizationId, input.actorUserId ?? null]
          )
          updatedPostCount = updatedPosts.rowCount ?? 0
          linkedJobCount = await syncJobsWithTemplate(
            client, input, result.rows[0].id, true
          )
        }
        await audit(client, {
          ...input,
          eventType: "recruitment.template.saved",
          beforeState: before,
          afterState: (
            await client.query<Record<string, unknown>>(
              "SELECT * FROM recruitment.requirement_templates WHERE organization_id=$1 AND id=$2",
              [input.organizationId, result.rows[0].id]
            )
          ).rows[0],
          metadata: {
            applyToApprovedPosts: !!input.applyToApprovedPosts,
            linkedJobCount,
            updatedPostCount,
          },
          targetId: result.rows[0].id,
          targetTable: "requirement_templates",
        })
        return result.rows[0]
      })
    },

    async upsertPost(
      input: MutationContext & {
        departmentCode: string
        designationCode: string
        requirementTemplateCode?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const departmentCode = required(input.departmentCode, "Department")
        const designationCode = required(input.designationCode, "Designation")
        await client.query(
          `
            SELECT pg_advisory_xact_lock(
              hashtextextended($1::text, 0)
            )
          `,
          [
            recruitmentAdvisoryLockKey([
              input.organizationId,
              departmentCode,
              designationCode,
            ]),
          ]
        )
        const existingPosts = await client.query<{ post_code: string }>(
          `
            SELECT post.post_code
            FROM recruitment.posts post
            JOIN recruitment.departments department
              ON department.id = post.department_id
            JOIN recruitment.designations designation
              ON designation.id = post.designation_id
            WHERE post.organization_id = $1
              AND lower(department.code) = lower($2)
              AND lower(designation.code) = lower($3)
          `,
          [input.organizationId, departmentCode, designationCode]
        )
        const identity = nextRecruitmentPostIdentity({
          departmentCode,
          designationCode,
          existingPostCodes: existingPosts.rows.map((row) => row.post_code),
        })!
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.posts (
              organization_id, department_id, designation_id,
              requirement_template_id, vacancy_number, post_code,
              vacancy_code, created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id
            )
            SELECT $1, department.id, designation.id, template.id,
              $2, upper($3), upper($4), $5, $5, 'mrm-dashboard',
              'postMasters', $6
            FROM recruitment.departments department
            JOIN recruitment.designations designation
              ON designation.organization_id = $1
             AND lower(designation.code) = lower($7)
            LEFT JOIN recruitment.requirement_templates template
              ON template.organization_id = $1
             AND lower(template.template_code) = lower($8)
            WHERE department.organization_id = $1
              AND lower(department.code) = lower($9)
            ON CONFLICT (organization_id, lower(post_code)) DO UPDATE SET
              department_id = EXCLUDED.department_id,
              requirement_template_id = EXCLUDED.requirement_template_id,
              vacancy_code = EXCLUDED.vacancy_code,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              updated_at = now(),
              row_version = recruitment.posts.row_version + 1
            RETURNING id
          `,
          [
            input.organizationId,
            identity.vacancyNumber,
            identity.postCode,
            identity.vacancyCode,
            input.actorUserId ?? null,
            randomUUID(),
            designationCode,
            optional(input.requirementTemplateCode) ?? "",
            departmentCode,
          ]
        )
        if (!result.rows[0]) {
          throw new Error("Department or designation was not found.")
        }
        await audit(client, {
          ...input,
          eventType: "recruitment.post.saved",
          metadata: identity,
          targetId: result.rows[0].id,
          targetTable: "posts",
        })
        return result.rows[0]
      })
    },

    async updatePost(
      input: MutationContext & {
        postId: string
        requirementTemplateCode?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const postId = required(input.postId, "Approved post")
        const templateCode = optional(input.requirementTemplateCode)
        const existing = await client.query<Record<string, unknown>>(
          `
            SELECT post.*
            FROM recruitment.posts post
            WHERE post.id = $1 AND post.organization_id = $2
            FOR UPDATE
          `,
          [postId, input.organizationId]
        )
        if (!existing.rows[0]) throw new Error("Approved post was not found.")

        let templateId: string | null = null
        if (templateCode) {
          const template = await client.query<{ id: string }>(
            `
              SELECT id
              FROM recruitment.requirement_templates
              WHERE organization_id = $1 AND active
                AND lower(template_code) = lower($2)
            `,
            [input.organizationId, templateCode]
          )
          if (!template.rows[0]) throw new Error("Job description template was not found.")
          templateId = template.rows[0].id
        }

        const updated = await client.query<
          Record<string, unknown> & { id: string }
        >(
          `
            UPDATE recruitment.posts
            SET requirement_template_id = $1, updated_by_user_id = $2,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $3 AND organization_id = $4
            RETURNING *
          `,
          [templateId, input.actorUserId ?? null, postId, input.organizationId]
        )
        const linkedJobCount = templateId
          ? await syncJobsWithTemplate(client, input, templateId)
          : 0
        await audit(client, {
          ...input,
          afterState: updated.rows[0],
          beforeState: existing.rows[0],
          eventType: "recruitment.post.updated",
          metadata: { linkedJobCount, requirementTemplateCode: templateCode },
          targetId: postId,
          targetTable: "posts",
        })
        return updated.rows[0]!
      })
    },

    async deletePost(input: MutationContext & { postId: string }) {
      return transaction(pool, async (client) => {
        const postId = required(input.postId, "Approved post")
        const existing = await client.query<
          Record<string, unknown> & {
            combined_role_links: number
            employee_code: string | null
            employee_name: string | null
            id: string
            non_closed_job_post_links: number
            post_code: string
          }
        >(
          `
            SELECT post.*,
              (SELECT count(*)::int
                FROM recruitment.combined_role_posts link
                WHERE link.post_id = post.id) AS combined_role_links,
              (SELECT count(*)::int
                FROM recruitment.job_posts job
                WHERE job.post_id = post.id AND job.status <> 'Closed') AS non_closed_job_post_links
            FROM recruitment.posts post
            WHERE post.id = $1 AND post.organization_id = $2
            FOR UPDATE OF post
          `,
          [postId, input.organizationId]
        )
        const post = existing.rows[0]
        if (!post) throw new Error("Approved post was not found.")
        const blocker = recruitmentPostDeletionBlocker({
          combinedRoleLinks: post.combined_role_links,
          employeeCode: post.employee_code,
          employeeName: post.employee_name,
          nonClosedJobPostLinks: post.non_closed_job_post_links,
        })
        if (blocker) throw new Error(blocker)

        await client.query(
          `SELECT recruitment.delete_approved_post($1, $2, $3)`,
          [input.organizationId, postId, input.actorUserId ?? null]
        )
        return { id: post.id, postCode: post.post_code }
      })
    },

    async deleteCombinedRole(
      input: MutationContext & { combinedRoleId: string }
    ) {
      return transaction(pool, async (client) => {
        const combinedRoleId = required(input.combinedRoleId, "Combined role")
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
          [recruitmentAdvisoryLockKey([input.organizationId, "combined-roles"])]
        )
        await client.query(
          `SELECT recruitment.delete_combined_role($1, $2, $3)`,
          [input.organizationId, combinedRoleId, input.actorUserId ?? null]
        )
        return { id: combinedRoleId }
      })
    },

    async updateCombinedRole(
      input: MutationContext & {
        combinedRoleId: string
        name?: string | null
        postIds: string[]
        primaryPostId: string
        requirementTemplateCode?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const combinedRoleId = required(input.combinedRoleId, "Combined role")
        const postIds = [
          ...new Set(
            input.postIds.map((postId) => postId.trim()).filter(Boolean)
          ),
        ]
        if (postIds.length < 2) {
          throw new Error("Select at least two approved posts to combine.")
        }
        const primaryPostId = required(input.primaryPostId, "Primary post")
        if (!postIds.includes(primaryPostId)) {
          throw new Error("The primary post must be one of the selected posts.")
        }

        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
          [recruitmentAdvisoryLockKey([input.organizationId, "combined-roles"])]
        )
        const roleResult = await client.query<
          Record<string, unknown> & {
            id: string
            name: string
            status: string
            vacancy_code: string | null
          }
        >(
          `
            SELECT * FROM recruitment.combined_roles
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [combinedRoleId, input.organizationId]
        )
        const role = roleResult.rows[0]
        if (!role) throw new Error("Combined role was not found.")
        if (role.status !== "Active") {
          throw new Error("Only an active combined role can be edited.")
        }
        const vacancyCode = required(role.vacancy_code, "Combined vacancy code")
        const templateCode = optional(input.requirementTemplateCode)
        let templateId: string | null = null
        if (templateCode) {
          const template = await client.query<{ id: string }>(
            `
              SELECT id FROM recruitment.requirement_templates
              WHERE organization_id = $1 AND active
                AND lower(template_code) = lower($2)
            `,
            [input.organizationId, templateCode]
          )
          if (!template.rows[0]) throw new Error("Job description template was not found.")
          templateId = template.rows[0].id
        }

        const selectedPosts = await client.query<{
          appointedApplicationId: string | null
          employeeCode: string | null
          employeeName: string | null
          id: string
          joiningDate: string | null
          lastWorkingDate: string | null
          post_code: string
          status: string
        }>(
          `
            SELECT id, post_code, status,
              appointed_application_id::text AS "appointedApplicationId",
              employee_code AS "employeeCode",
              employee_name AS "employeeName",
              joining_date::text AS "joiningDate",
              last_working_date::text AS "lastWorkingDate"
            FROM recruitment.posts
            WHERE organization_id = $1 AND id = ANY($2::uuid[])
            ORDER BY post_code
            FOR UPDATE
          `,
          [input.organizationId, postIds]
        )
        if (selectedPosts.rows.length !== postIds.length) {
          throw new Error("One or more selected approved posts were not found.")
        }
        if (selectedPosts.rows.some((post) => post.status === "Inactive")) {
          throw new Error("Inactive approved posts cannot be combined.")
        }
        const combinedAssignment = deriveCombinedPostAssignment(
          selectedPosts.rows
        )

        const conflictingMembership = await client.query<{ post_code: string }>(
          `
            SELECT DISTINCT post.post_code
            FROM recruitment.combined_role_posts link
            JOIN recruitment.combined_roles combined
              ON combined.id = link.combined_role_id
            JOIN recruitment.posts post ON post.id = link.post_id
            WHERE link.post_id = ANY($1::uuid[])
              AND combined.id <> $2
              AND combined.status = 'Active'
          `,
          [postIds, combinedRoleId]
        )
        if (conflictingMembership.rows[0]) {
          throw new Error(
            `${conflictingMembership.rows[0].post_code} already belongs to another active combined role.`
          )
        }

        const existingMembers = await client.query<{ post_id: string }>(
          `SELECT post_id FROM recruitment.combined_role_posts WHERE combined_role_id = $1`,
          [combinedRoleId]
        )
        const existingPostIds = new Set(
          existingMembers.rows.map((member) => member.post_id)
        )
        const changedPostIds = [
          ...postIds.filter((postId) => !existingPostIds.has(postId)),
          ...[...existingPostIds].filter((postId) => !postIds.includes(postId)),
        ]
        if (changedPostIds.length > 0) {
          const linkedJobs = await client.query<{ post_code: string }>(
            `
              SELECT DISTINCT post.post_code
              FROM recruitment.job_posts job
              JOIN recruitment.posts post ON post.id = job.post_id
              WHERE job.post_id = ANY($1::uuid[])
            `,
            [changedPostIds]
          )
          if (linkedJobs.rows[0]) {
            throw new Error(
              `Combined-role membership cannot change because ${linkedJobs.rows[0].post_code} has a linked job post.`
            )
          }
        }

        const removedPostIds = [...existingPostIds].filter(
          (postId) => !postIds.includes(postId)
        )
        let releasedPostCodes: string[] = []
        if (removedPostIds.length > 0) {
          // One person holds one job: a post taken out of an occupied combined job
          // becomes vacant, and its history line closes as Role Changed.
          if (combinedAssignment?.employeeCode) {
            await setEmployeeLifecycleContext(client, {
              ...input,
              employeeEvent: "Role Changed",
              exitNote: `Taken out of combined job ${vacancyCode}`,
              lastWorkingDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
              postId: removedPostIds[0]!,
            })
            const released = await client.query<{ post_code: string }>(
              `UPDATE recruitment.posts
               SET employee_name = NULL, employee_code = NULL, joining_date = NULL,
                 appointed_application_id = NULL, last_working_date = NULL, status = 'Vacant'
               WHERE organization_id = $1 AND combined_role_id = $2 AND id = ANY($3::uuid[])
                 AND status IN ('Appointed', 'Occupied') AND employee_code = $4
               RETURNING post_code`,
              [input.organizationId, combinedRoleId, removedPostIds, combinedAssignment.employeeCode]
            )
            releasedPostCodes = released.rows.map((post) => post.post_code)
          }
          await client.query(
            `
              UPDATE recruitment.posts
              SET combined_role_id = NULL, vacancy_code = post_code,
                updated_by_user_id = $1, updated_at = now(),
                row_version = row_version + 1
              WHERE organization_id = $2
                AND combined_role_id = $3
                AND id = ANY($4::uuid[])
            `,
            [
              input.actorUserId ?? null,
              input.organizationId,
              combinedRoleId,
              removedPostIds,
            ]
          )
        }

        await client.query(
          `SELECT recruitment.clear_combined_role_members($1, $2)`,
          [input.organizationId, combinedRoleId]
        )
        await client.query(
          `
            INSERT INTO recruitment.combined_role_posts (
              combined_role_id, post_id, is_primary
            )
            SELECT $1, selected.id, selected.id = $3
            FROM unnest($2::uuid[]) AS selected(id)
          `,
          [combinedRoleId, postIds, primaryPostId]
        )
        await client.query(
          `
            UPDATE recruitment.posts
            SET combined_role_id = $1, vacancy_code = $2,
              requirement_template_id = $3,
              employee_name = CASE WHEN $4::boolean THEN $5 ELSE employee_name END,
              employee_code = CASE WHEN $4::boolean THEN $6 ELSE employee_code END,
              status = CASE WHEN $4::boolean THEN $7 ELSE status END,
              joining_date = CASE
                WHEN $4::boolean THEN migration.try_date($8)
                ELSE joining_date
              END,
              last_working_date = CASE
                WHEN $4::boolean THEN migration.try_date($9)
                ELSE last_working_date
              END,
              appointed_application_id = CASE
                WHEN $4::boolean THEN nullif($10, '')::uuid
                ELSE appointed_application_id
              END,
              updated_by_user_id = $11,
              updated_at = now(),
              row_version = row_version + 1
            WHERE organization_id = $12 AND id = ANY($13::uuid[])
          `,
          [
            combinedRoleId,
            vacancyCode,
            templateId,
            Boolean(combinedAssignment),
            combinedAssignment?.employeeName ?? null,
            combinedAssignment?.employeeCode ?? null,
            combinedAssignment?.status ?? null,
            combinedAssignment?.joiningDate ?? null,
            combinedAssignment?.lastWorkingDate ?? null,
            combinedAssignment?.appointedApplicationId ?? null,
            input.actorUserId ?? null,
            input.organizationId,
            postIds,
          ]
        )
        const updatedRole = await client.query<
          Record<string, unknown> & { id: string }
        >(
          `
            UPDATE recruitment.combined_roles
            SET name = $1, updated_by_user_id = $2, updated_at = now(),
              row_version = row_version + 1
            WHERE id = $3 AND organization_id = $4
            RETURNING *
          `,
          [
            optionalProperCase(input.name) ?? role.name,
            input.actorUserId ?? null,
            combinedRoleId,
            input.organizationId,
          ]
        )
        await audit(client, {
          ...input,
          afterState: updatedRole.rows[0],
          beforeState: role,
          eventType: "recruitment.combined_role.updated",
          metadata: {
            postCodes: selectedPosts.rows.map((post) => post.post_code),
            primaryPostCode: selectedPosts.rows.find(
              (post) => post.id === primaryPostId
            )?.post_code,
            requirementTemplateCode: templateCode,
            releasedPostCodes,
          },
          targetId: combinedRoleId,
          targetTable: "combined_roles",
        })
        return updatedRole.rows[0]!
      })
    },

    async createCombinedRole(
      input: MutationContext & {
        name?: string | null
        postIds: string[]
        primaryPostId: string
      }
    ) {
      return transaction(pool, async (client) => {
        const postIds = [
          ...new Set(
            input.postIds.map((postId) => postId.trim()).filter(Boolean)
          ),
        ]
        if (postIds.length < 2) {
          throw new Error("Select at least two approved posts to combine.")
        }
        const primaryPostId = required(input.primaryPostId, "Primary post")
        if (!postIds.includes(primaryPostId)) {
          throw new Error("The primary post must be one of the selected posts.")
        }

        await client.query(
          `
            SELECT pg_advisory_xact_lock(
              hashtextextended($1::text, 0)
            )
          `,
          [recruitmentAdvisoryLockKey([input.organizationId, "combined-roles"])]
        )
        const selectedPosts = await client.query<{
          belongs_to_active_combined_role: boolean
          appointedApplicationId: string | null
          employeeCode: string | null
          employeeName: string | null
          id: string
          joiningDate: string | null
          lastWorkingDate: string | null
          post_code: string
          status: string
        }>(
          `
            SELECT post.id, post.post_code, post.status,
              post.appointed_application_id::text AS "appointedApplicationId",
              post.employee_code AS "employeeCode",
              post.employee_name AS "employeeName",
              post.joining_date::text AS "joiningDate",
              post.last_working_date::text AS "lastWorkingDate",
              EXISTS (
                SELECT 1
                FROM recruitment.combined_role_posts active_link
                JOIN recruitment.combined_roles active_combined
                  ON active_combined.id = active_link.combined_role_id
                 AND active_combined.status = 'Active'
                WHERE active_link.post_id = post.id
              ) AS belongs_to_active_combined_role
            FROM recruitment.posts post
            WHERE post.organization_id = $1
              AND post.id = ANY($2::uuid[])
              AND post.status <> 'Inactive'
            FOR UPDATE OF post
          `,
          [input.organizationId, postIds]
        )
        if (selectedPosts.rows.length !== postIds.length) {
          throw new Error("One or more selected approved posts were not found.")
        }
        if (
          selectedPosts.rows.some(
            (post) => post.belongs_to_active_combined_role
          )
        ) {
          throw new Error(
            "One or more selected posts already belong to an active combined role."
          )
        }

        const combinedAssignment = deriveCombinedPostAssignment(
          selectedPosts.rows
        )
        const existingCodes = await client.query<{
          vacancy_code: string | null
        }>(
          `
            SELECT vacancy_code FROM recruitment.combined_roles
            WHERE organization_id = $1
          `,
          [input.organizationId]
        )
        const identity = nextRecruitmentCombinedRoleIdentity(
          existingCodes.rows.flatMap((row) =>
            row.vacancy_code ? [row.vacancy_code] : []
          )
        )
        const combinedRole = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.combined_roles (
              organization_id, name, vacancy_code, status,
              created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id
            )
            VALUES ($1, $2, $3, 'Active', $4, $4,
              'mrm-dashboard', 'combined_roles', $5)
            RETURNING id
          `,
          [
            input.organizationId,
            optionalProperCase(input.name) ?? identity.defaultName,
            identity.vacancyCode,
            input.actorUserId ?? null,
            randomUUID(),
          ]
        )
        const combinedRoleId = combinedRole.rows[0]!.id
        await client.query(
          `
            INSERT INTO recruitment.combined_role_posts (
              combined_role_id, post_id, is_primary
            )
            SELECT $1, selected.post_id, selected.post_id = $3::uuid
            FROM unnest($2::uuid[]) AS selected(post_id)
          `,
          [combinedRoleId, postIds, primaryPostId]
        )
        await client.query(
          `
            UPDATE recruitment.posts
            SET combined_role_id = $1, vacancy_code = $2,
              employee_name = CASE WHEN $3::boolean THEN $4 ELSE employee_name END,
              employee_code = CASE WHEN $3::boolean THEN $5 ELSE employee_code END,
              status = CASE WHEN $3::boolean THEN $6 ELSE status END,
              joining_date = CASE
                WHEN $3::boolean THEN migration.try_date($7)
                ELSE joining_date
              END,
              last_working_date = CASE
                WHEN $3::boolean THEN migration.try_date($8)
                ELSE last_working_date
              END,
              appointed_application_id = CASE
                WHEN $3::boolean THEN nullif($9, '')::uuid
                ELSE appointed_application_id
              END,
              updated_by_user_id = $10, updated_at = now(),
              row_version = row_version + 1
            WHERE organization_id = $11 AND id = ANY($12::uuid[])
          `,
          [
            combinedRoleId,
            identity.vacancyCode,
            Boolean(combinedAssignment),
            combinedAssignment?.employeeName ?? null,
            combinedAssignment?.employeeCode ?? null,
            combinedAssignment?.status ?? null,
            combinedAssignment?.joiningDate ?? null,
            combinedAssignment?.lastWorkingDate ?? null,
            combinedAssignment?.appointedApplicationId ?? null,
            input.actorUserId ?? null,
            input.organizationId,
            postIds,
          ]
        )
        await audit(client, {
          ...input,
          eventType: "recruitment.combined_role.created",
          metadata: {
            postCodes: selectedPosts.rows.map((post) => post.post_code),
            primaryPostCode: selectedPosts.rows.find(
              (post) => post.id === primaryPostId
            )?.post_code,
            vacancyCode: identity.vacancyCode,
          },
          targetId: combinedRoleId,
          targetTable: "combined_roles",
        })
        return { id: combinedRoleId }
      })
    },

    async listOfferOutcomes(
      organizationId: string
    ): Promise<RecruitmentOfferOutcomeRow[]> {
      const result = await pool.query<{
        application_id: string
        candidate_id: string
        candidate_name: string
        candidate_phone: string
        job_id: string
        job_number: string
        job_title: string
        offer_id: string | null
        offer_reference: string | null
        offer_issued_on: string | null
        offer_file_available: boolean
        planned_joining_on: string | null
        joined_on: string | null
        did_not_join_on: string | null
        application_status: string
        willing_to_join: boolean | null
      }>(
        `SELECT application.id AS application_id, candidate.id AS candidate_id,
           candidate.name AS candidate_name, candidate.phone AS candidate_phone, job.id AS job_id,
           job.job_number, job.title AS job_title,
           offer.id AS offer_id, offer.reference_number AS offer_reference,
           offer.issued_on::text AS offer_issued_on,
           COALESCE(offer.file_available, false) AS offer_file_available,
           application.joining_date::text AS planned_joining_on,
           joined.joined_on::text, application.did_not_join_on::text,
           application.status AS application_status, application.willing_to_join
         FROM recruitment.applications application
         JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
         JOIN recruitment.job_posts job ON job.id = application.job_post_id
         LEFT JOIN LATERAL (
           SELECT letter.id, letter.reference_number, letter.issued_on,
             (letter.pdf_bytes IS NOT NULL) AS file_available
           FROM recruitment.employment_letters letter
           WHERE letter.organization_id = application.organization_id
             AND letter.application_id = application.id AND letter.letter_type = 'offer'
           ORDER BY letter.created_at DESC LIMIT 1
         ) offer ON true
         LEFT JOIN LATERAL (
           SELECT min(coalesce(assignment.joined_on, assignment.created_at::date)) AS joined_on
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.organization_id = application.organization_id
             AND assignment.application_id = application.id
         ) joined ON true
         WHERE application.organization_id = $1
           AND (offer.id IS NOT NULL OR EXISTS (
             SELECT 1 FROM recruitment.interviews interview
             WHERE interview.organization_id = application.organization_id
               AND interview.application_id = application.id
               AND interview.round_name IN ('HR Round', 'Final HR Round')
               AND interview.status = 'Approved'
           ))
         ORDER BY application.updated_at DESC, application.id DESC`,
        [organizationId]
      )
      return result.rows.map((row) => ({
        applicationId: row.application_id,
        candidateId: row.candidate_id,
        candidateName: row.candidate_name,
        candidatePhone: row.candidate_phone,
        jobId: row.job_id,
        jobNumber: row.job_number,
        jobTitle: row.job_title,
        offerId: row.offer_id,
        offerReference: row.offer_reference,
        offerIssuedOn: row.offer_issued_on,
        offerFileAvailable: row.offer_file_available,
        plannedJoiningOn: row.planned_joining_on,
        joinedOn: row.joined_on,
        didNotJoinOn: row.did_not_join_on,
        outcome: row.joined_on
          ? "Joined"
          : row.application_status === "Did Not Join"
            ? "Did Not Join"
            : row.willing_to_join === false
              ? "Declined"
              : row.application_status === "Withdrawn"
                ? "Withdrawn"
                : row.application_status === "Rejected"
                  ? "Rejected"
                  : row.willing_to_join === true
                    ? "Awaiting Joining"
                    : "Awaiting Response",
      }))
    },

    listHrVacancies: (organizationId: string) => readHrVacancies(pool, organizationId),

    listVacantPosts: (organizationId: string) => readVacantPosts(pool, organizationId),

    listPostsWithoutHiring: (organizationId: string) => readPostsWithoutHiring(pool, organizationId),

    listSelectedNotJoined: (organizationId: string) => readSelectedNotJoined(pool, organizationId),

    listEmployeeGenders: (organizationId: string) => readEmployeeGenders(pool, organizationId),

    listSalaryTotals: (organizationId: string) => readSalaryTotals(pool, organizationId),

    async listEmployeeAssignments(
      organizationId: string
    ): Promise<RecruitmentEmployeeAssignmentRow[]> {
      const result = await pool.query<{
        id: string
        combined_vacancy_code: string | null
        personal_details_saved: boolean
        term_details_saved: boolean
        gender: string | null
        post_code: string
        department: string | null
        designation: string | null
        employee_name: string
        employee_code: string | null
        employee_phone: string | null
        offer_letter_id: string | null
        offer_letter_reference: string | null
        joined_on: string | null
        post_changed_on: string | null
        probation_started_on: string | null
        probation_due_on: string | null
        probation_remark: string | null
        legacy_probation_completed: boolean
        legacy_probation_recorded_on: string | null
        planned_end_on: string | null
        ended_on: string | null
        exit_type: string | null
        exit_note: string | null
        appointment_letter_issued_on: string | null
        resignation_history: NonNullable<RecruitmentEmployeeAssignmentRow["resignationHistory"]>
        probation_history: NonNullable<RecruitmentEmployeeAssignmentRow["probationHistory"]>
        designation_history: NonNullable<RecruitmentEmployeeAssignmentRow["designationHistory"]>
      }>(
        `SELECT assignment.id, assignment.post_code,
           combined.vacancy_code AS combined_vacancy_code,
           ${personalDetailsSaved} AS personal_details_saved,
           nullif(btrim(profile.details->>'gender'), '') AS gender,
           term.assignment_id IS NOT NULL AS term_details_saved,
           COALESCE(department.name, assignment.past_department) AS department,
           COALESCE(designation.name, assignment.past_designation) AS designation,
           assignment.employee_name,
           CASE WHEN ${personalDetailsSaved}
             THEN nullif(btrim(profile.details->>'contactNo'), '')
             ELSE nullif(btrim(candidate.phone), '')
           END AS employee_phone,
           assignment.employee_code, assignment.joined_on::text,
           offer.id AS offer_letter_id, offer.reference_number AS offer_letter_reference,
           assignment.post_changed_on::text, assignment.probation_started_on::text,
           assignment.probation_due_on::text, remark_event.reason AS probation_remark,
           legacy.id IS NOT NULL AS legacy_probation_completed,
           legacy.recorded_on AS legacy_probation_recorded_on,
           assignment.planned_end_on::text,
           assignment.ended_on::text, assignment.exit_type, assignment.exit_note,
           letter.issued_on::text AS appointment_letter_issued_on,
           COALESCE(resignation_events.history, '[]'::json) AS resignation_history,
           COALESCE(probation_events.history, '[]'::json) AS probation_history,
           COALESCE(designation_events.history, '[]'::json) AS designation_history
         FROM recruitment.employee_post_assignments assignment
         LEFT JOIN recruitment.employee_profiles profile
           ON profile.organization_id = assignment.organization_id
             AND profile.employee_code = btrim(assignment.employee_code)
         LEFT JOIN recruitment.applications application
           ON application.id = assignment.application_id
             AND application.organization_id = assignment.organization_id
         LEFT JOIN recruitment.candidates candidate
           ON candidate.id = application.candidate_id
             AND candidate.organization_id = assignment.organization_id
         LEFT JOIN recruitment.employee_term_details term
           ON term.organization_id = assignment.organization_id
             AND term.assignment_id = assignment.id
         LEFT JOIN recruitment.posts post ON post.id = assignment.post_id
         LEFT JOIN recruitment.combined_roles combined
           ON combined.id = post.combined_role_id
             AND combined.organization_id = assignment.organization_id
         LEFT JOIN recruitment.departments department ON department.id = post.department_id
         LEFT JOIN recruitment.designations designation ON designation.id = post.designation_id
         LEFT JOIN LATERAL (
           SELECT letter.id, letter.reference_number
           FROM recruitment.employment_letters letter
           WHERE letter.organization_id = assignment.organization_id
             AND letter.application_id = assignment.application_id
             AND letter.letter_type = 'offer'
             AND letter.pdf_bytes IS NOT NULL
           ORDER BY letter.created_at DESC, letter.id DESC LIMIT 1
         ) offer ON true
         -- Legacy completion belongs to the employee, so later posts (added role,
         -- department move) inherit it, like the Appointment Letter does,
         -- unless a new probation started on a post change.
         LEFT JOIN LATERAL (
           SELECT legacy.id, (
             SELECT event.occurred_at::date::text
             FROM audit.events event
             WHERE event.target_schema = 'recruitment'
               AND event.target_table = 'employee_post_assignments'
               AND event.target_id = legacy.id
               AND event.event_type = 'recruitment.employee.legacy_probation_imported'
             ORDER BY event.occurred_at DESC LIMIT 1
           ) AS recorded_on
           FROM recruitment.employee_post_assignments legacy
           WHERE legacy.organization_id = assignment.organization_id
             AND legacy.legacy_probation_completed
             AND assignment.probation_started_on IS NULL
             AND (legacy.id = assignment.id OR legacy.employee_code = assignment.employee_code)
           ORDER BY legacy.id = assignment.id DESC, legacy.created_at LIMIT 1
         ) legacy ON true
         LEFT JOIN LATERAL (
           SELECT event.reason
           FROM audit.events event
           WHERE event.target_schema = 'recruitment'
             AND event.target_table = 'employee_post_assignments'
             AND event.target_id = assignment.id
             AND event.event_type IN ('recruitment.employee.probation_date_updated',
               'recruitment.employee.probation_extended')
             AND nullif(trim(event.reason), '') IS NOT NULL
           ORDER BY event.occurred_at DESC, event.id DESC LIMIT 1
         ) remark_event ON true
         LEFT JOIN LATERAL (
           SELECT issued_on FROM recruitment.employment_letters letter
           WHERE letter.organization_id = assignment.organization_id
             AND letter.letter_type = 'appointment'
             AND letter.employee_code = assignment.employee_code
             AND letter.pdf_bytes IS NOT NULL
             AND letter.issued_on >= COALESCE(assignment.probation_started_on, '-infinity'::date)
             AND NOT EXISTS (
               SELECT 1 FROM recruitment.employment_letters revision
               WHERE revision.organization_id = letter.organization_id
                 AND revision.supersedes_letter_id = letter.id
             )
           ORDER BY letter.created_at DESC, letter.id DESC LIMIT 1
         ) letter ON true
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'type', CASE WHEN event.event_type <> 'recruitment.employee.resigned'
               THEN 'Resignation Withdrawn'
               WHEN event.metadata->>'exitType' = 'Probation Not Confirmed'
               THEN 'Probation Not Confirmed' ELSE 'Resigned' END,
             'recordedAt', event.occurred_at::text,
             'lastWorkingDate', CASE WHEN event.event_type = 'recruitment.employee.resigned'
               THEN event.metadata->>'lastWorkingDate'
               ELSE event.before_state->>'lastWorkingDate' END,
             'note', event.reason
           ) ORDER BY event.occurred_at, event.id) AS history
           FROM audit.events event
           WHERE event.organization_id = assignment.organization_id
             AND event.target_schema = 'recruitment'
             AND ((event.target_table = 'employee_post_assignments'
                 AND event.target_id = assignment.id
                 AND event.event_type = 'recruitment.employee.resignation_withdrawn')
               OR (event.target_table = 'posts' AND event.target_id = assignment.post_id
                 AND event.event_type = 'recruitment.employee.resigned'
                 AND event.occurred_at >= assignment.created_at
                 AND (assignment.ended_on IS NULL OR event.occurred_at <= assignment.updated_at)
                 AND NOT EXISTS (
                   SELECT 1 FROM recruitment.employee_post_assignments later
                   WHERE later.organization_id = assignment.organization_id
                     AND later.post_id = assignment.post_id
                     AND later.created_at > assignment.created_at
                     AND later.created_at <= event.occurred_at)))
         ) resignation_events ON true
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'recordedAt', event.occurred_at::text,
             'previousDueOn', event.before_state->>'probation_due_on',
             'nextDueOn', event.after_state->>'probation_due_on',
             'note', event.reason
           ) ORDER BY event.occurred_at, event.id) AS history
           FROM audit.events event
           WHERE event.organization_id = assignment.organization_id
             AND event.target_schema = 'recruitment'
             AND event.target_table = 'employee_post_assignments'
             AND event.target_id = assignment.id
             AND event.event_type = 'recruitment.employee.probation_extended'
         ) probation_events ON true
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'type', CASE WHEN event.event_type = 'recruitment.employee.transferred'
               THEN 'Transferred' ELSE 'Designation Corrected' END,
             'recordedAt', event.occurred_at::text,
             'previousPostCode', event.before_state->>'post_code',
             'postCode', event.after_state->>'post_code',
             'previousDesignation', event.before_state->>'designation',
             'designation', event.after_state->>'designation',
             'note', event.reason
           ) ORDER BY event.occurred_at, event.id) AS history
           FROM audit.events event
           WHERE event.organization_id = assignment.organization_id
             AND event.target_schema = 'recruitment'
             AND event.target_table = 'employee_post_assignments'
             AND event.target_id = assignment.id
             AND event.event_type IN ('recruitment.employee.designation_corrected',
               'recruitment.employee.transferred')
         ) designation_events ON true
         WHERE assignment.organization_id = $1
         ORDER BY assignment.created_at DESC, assignment.id DESC`,
        [organizationId]
      )
      return result.rows.map((row) => ({
        id: row.id,
        combinedVacancyCode: row.combined_vacancy_code,
        personalDetailsSaved: row.personal_details_saved,
        termDetailsSaved: row.term_details_saved,
        gender: row.gender,
        postCode: row.post_code,
        department: row.department,
        designation: row.designation,
        employeeName: row.employee_name,
        employeeCode: row.employee_code,
        employeePhone: row.employee_phone,
        offerLetterId: row.offer_letter_id,
        offerLetterReference: row.offer_letter_reference,
        joinedOn: row.joined_on,
        postChangedOn: row.post_changed_on,
        probationStartedOn: row.probation_started_on,
        probationDueOn: row.probation_due_on,
        probationRemark: row.probation_remark,
        legacyProbationCompleted: row.legacy_probation_completed,
        legacyProbationRecordedOn: row.legacy_probation_recorded_on,
        plannedEndOn: row.planned_end_on,
        endedOn: row.ended_on,
        exitType: row.exit_type,
        exitNote: row.exit_note,
        appointmentLetterIssuedOn: row.appointment_letter_issued_on,
        resignationHistory: row.resignation_history ?? [],
        probationHistory: row.probation_history ?? [],
        designationHistory: row.designation_history ?? [],
      }))
    },

    async updateEmployeeProbation(
      input: MutationContext & {
        assignmentId: string
        probationDueOn: string | null
        remark?: string | null
        extend?: boolean
      }
    ) {
      if (input.probationDueOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.probationDueOn)) {
        throw new Error("Enter a valid probation end date.")
      }
      const remark = input.remark?.trim() || null
      if (input.extend && !input.probationDueOn) {
        throw new Error("Enter the next probation end date.")
      }
      if (input.extend && !remark) {
        throw new Error("Add a review comment before extending probation.")
      }
      if (remark && remark.length > 1000) {
        throw new Error("Keep the probation remark within 1,000 characters.")
      }
      return transaction(pool, async (client) => {
        const before = await client.query<{
          id: string
          probation_due_on: string | null
          ended_on: string | null
          legacy_probation_completed: boolean
          has_appointment_letter: boolean
        }>(
          `SELECT assignment.id, assignment.probation_due_on::text,
             assignment.ended_on::text,
             EXISTS (
               SELECT 1 FROM recruitment.employee_post_assignments legacy
               WHERE legacy.organization_id = assignment.organization_id
                 AND legacy.legacy_probation_completed
                 AND assignment.probation_started_on IS NULL
                 AND (legacy.id = assignment.id OR legacy.employee_code = assignment.employee_code)
             ) AS legacy_probation_completed,
             EXISTS (
               SELECT 1 FROM recruitment.employment_letters letter
               WHERE letter.organization_id = assignment.organization_id
                 AND letter.employee_code = assignment.employee_code
                 AND letter.letter_type = 'appointment' AND letter.pdf_bytes IS NOT NULL
                 AND letter.issued_on >= COALESCE(assignment.probation_started_on, '-infinity'::date)
                 AND NOT EXISTS (
                   SELECT 1 FROM recruitment.employment_letters revision
                   WHERE revision.organization_id = letter.organization_id
                     AND revision.supersedes_letter_id = letter.id
                 )
             ) AS has_appointment_letter
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.id = $1 AND assignment.organization_id = $2 FOR UPDATE`,
          [required(input.assignmentId, "Employee assignment"), input.organizationId]
        )
        if (!before.rows[0]) throw new Error("Employee assignment was not found.")
        const assignment = before.rows[0]
        if (input.extend) {
          if (assignment.ended_on || assignment.legacy_probation_completed || assignment.has_appointment_letter) {
            throw new Error("Only an active assignment with pending probation can be extended.")
          }
          if (!assignment.probation_due_on) {
            throw new Error("Save the current probation end date before extending it.")
          }
          if (input.probationDueOn && input.probationDueOn <= assignment.probation_due_on) {
            throw new Error("The next probation end date must be later than the current end date.")
          }
        }
        const after = await client.query(
          `UPDATE recruitment.employee_post_assignments
           SET probation_due_on = $1::date, updated_at = now()
           WHERE id = $2 AND organization_id = $3
           RETURNING probation_due_on::text`,
          [input.probationDueOn, input.assignmentId, input.organizationId]
        )
        await audit(client, {
          ...input,
          eventType: input.extend
            ? "recruitment.employee.probation_extended"
            : "recruitment.employee.probation_date_updated",
          reason: remark,
          beforeState: before.rows[0],
          afterState: after.rows[0],
          targetId: input.assignmentId,
          targetTable: "employee_post_assignments",
        })
        return { id: input.assignmentId }
      })
    },

    // Ends an unconfirmed probation like a resignation, so the post frees up after the last day.
    async relieveEmployeeOnProbation(input: MutationContext & {
      assignmentId: string
      lastWorkingDate: string
      reason: string
    }) {
      const commandId = randomUUID()
      const assignmentId = required(input.assignmentId, "Employee assignment")
      return transaction(pool, async (client) => {
        const found = await client.query<{
          post_id: string | null
          employee_code: string | null
          ended: boolean
          exit_type: string | null
          probation_completed: boolean
        }>(
          `SELECT assignment.post_id, assignment.employee_code, assignment.exit_type,
             assignment.ended_on IS NOT NULL AS ended,
             EXISTS (
               SELECT 1 FROM recruitment.employee_post_assignments legacy
               WHERE legacy.organization_id = assignment.organization_id
                 AND legacy.legacy_probation_completed
                 AND assignment.probation_started_on IS NULL
                 AND (legacy.id = assignment.id OR legacy.employee_code = assignment.employee_code)
             ) OR EXISTS (
               SELECT 1 FROM recruitment.employment_letters letter
               WHERE letter.organization_id = assignment.organization_id
                 AND letter.employee_code = assignment.employee_code
                 AND letter.letter_type = 'appointment' AND letter.pdf_bytes IS NOT NULL
                 AND letter.issued_on >= COALESCE(assignment.probation_started_on, '-infinity'::date)
             ) AS probation_completed
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.id = $1 AND assignment.organization_id = $2
           FOR UPDATE OF assignment`,
          [assignmentId, input.organizationId]
        )
        const assignment = found.rows[0]
        // Already relieved (even if the post has since been released): only the letter is retried.
        if (assignment?.exit_type === "Probation Not Confirmed") return { assignmentId }
        if (!assignment?.post_id || !assignment.employee_code || assignment.ended) {
          throw new Error("Only a current employee with an Employee ID can be relieved.")
        }
        if (assignment.probation_completed) {
          throw new Error("Probation is already completed for this employee.")
        }
        if (assignment.exit_type) {
          throw new Error("This employee already has a recorded exit.")
        }
        const reason = required(input.reason, "Reason for relieving")
        if (reason.length > 1000) throw new Error("Keep the reason within 1,000 characters.")
        await assignEmployeeInTransaction(client, {
          ...input,
          employeeEvent: "Probation Not Confirmed",
          exitNote: reason,
          lastWorkingDate: required(input.lastWorkingDate, "Last working date"),
          postId: assignment.post_id,
        }, commandId)
        return { assignmentId }
      })
    },

    // A resigned employee holds the post only until the last working day. After that the
    // post is vacant; the assignment history keeps the departure and its letters.
    // A pending replacement keeps the post until it joins or is cancelled.
    async releasePastDueResignedPosts(organizationId: string) {
      const result = await pool.query<{ id: string }>(
        `WITH due AS (
           SELECT post.id, post.post_code, post.employee_name, post.employee_code,
             post.last_working_date
           FROM recruitment.posts post
           WHERE post.organization_id = $1 AND post.status = 'Resigned'
             AND post.last_working_date < current_date
             AND NOT EXISTS (
               SELECT 1 FROM recruitment.post_replacements replacement
               WHERE replacement.post_id = post.id AND replacement.status = 'Pending'
             )
           FOR UPDATE OF post SKIP LOCKED
         ), released AS (
           UPDATE recruitment.posts post
           SET status = 'Vacant', employee_name = NULL, employee_code = NULL,
             joining_date = NULL, last_working_date = NULL, appointed_application_id = NULL,
             updated_at = now(), row_version = post.row_version + 1
           FROM due WHERE post.id = due.id
           RETURNING post.id
         )
         INSERT INTO audit.events (
           organization_id, event_type, target_schema, target_table, target_id,
           reason, before_state, metadata, source_system, source_table, source_id
         )
         SELECT $1, 'recruitment.post.released', 'recruitment', 'posts', due.id,
           'Last working date passed',
           jsonb_build_object('status', 'Resigned', 'employeeName', due.employee_name,
             'employeeCode', due.employee_code, 'lastWorkingDate', due.last_working_date),
           jsonb_build_object('postCode', due.post_code),
           'mrm-dashboard', 'posts', due.id || ':released:' || due.last_working_date
         FROM due JOIN released ON released.id = due.id
         ON CONFLICT (source_system, source_table, source_id) DO NOTHING
         RETURNING target_id AS id`,
        [organizationId]
      )
      return result.rows.length
    },

    async correctEmployeeDesignation(input: MutationContext & {
      postId: string
      destinationPostId: string
      expectedEmployeeCode: string
      reason: string
    }) {
      const postId = required(input.postId, "Current approved post")
      const destinationPostId = required(input.destinationPostId, "Correct approved post")
      const employeeCode = required(input.expectedEmployeeCode, "Employee ID")
      const reason = required(input.reason, "Designation correction reason")
      if (postId === destinationPostId) throw new Error("Choose a different approved post.")
      if (reason.length > 1000) throw new Error("Keep the correction reason within 1,000 characters.")
      return transaction(pool, async (client) => {
        const posts = await client.query<{
          id: string; post_code: string; department_id: string; designation_id: string
          designation: string; status: string; combined_role_id: string | null
          employee_code: string | null; employee_name: string | null
          appointed_application_id: string | null
        }>(
          `SELECT post.id, post.post_code, post.department_id, post.designation_id,
             designation.name AS designation, post.status, post.combined_role_id,
             post.employee_code, post.employee_name, post.appointed_application_id
           FROM recruitment.posts post
           JOIN recruitment.designations designation ON designation.id = post.designation_id
           WHERE post.organization_id = $1 AND post.id = ANY($2::uuid[])
           ORDER BY post.id FOR UPDATE OF post`,
          [input.organizationId, [postId, destinationPostId]]
        )
        const source = posts.rows.find((post) => post.id === postId)
        const destination = posts.rows.find((post) => post.id === destinationPostId)
        if (!source || source.status !== "Occupied" || source.combined_role_id ||
            source.employee_code !== employeeCode) {
          throw new Error("Refresh and select this employee's occupied standalone post.")
        }
        if (!destination || destination.status !== "Vacant" || destination.combined_role_id ||
            destination.employee_code || destination.employee_name || destination.appointed_application_id ||
            destination.department_id !== source.department_id || destination.designation_id === source.designation_id) {
          throw new Error("Choose a vacant standalone post with the correct designation in the same department.")
        }
        const replacements = await client.query(
          `SELECT id FROM recruitment.post_replacements
           WHERE organization_id = $1 AND post_id = ANY($2::uuid[]) AND status = 'Pending'
           FOR UPDATE`, [input.organizationId, [postId, destinationPostId]]
        )
        if (replacements.rows.length) throw new Error("Cancel the pending replacement before correcting this designation.")
        const assignments = await client.query<{
          id: string; joined_on: string | null; application_id: string | null
          snapshot: Record<string, unknown>
        }>(
          `SELECT assignment.id, assignment.joined_on::text, assignment.application_id,
             to_jsonb(assignment) AS snapshot
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.organization_id = $1 AND assignment.post_id = $2
             AND assignment.employee_code = $3 AND assignment.ended_on IS NULL FOR UPDATE`,
          [input.organizationId, postId, employeeCode]
        )
        const assignment = assignments.rows[0]
        if (assignments.rows.length !== 1 || !assignment) throw new Error("A single current joined assignment is required for designation correction.")
        await client.query("SELECT set_config('mrm.designation_correction', 'true', true)")
        const corrected = await client.query<{ snapshot: Record<string, unknown> }>(
          `UPDATE recruitment.employee_post_assignments assignment
           SET post_id = $1, post_code = $2, updated_at = now()
           WHERE id = $3 AND organization_id = $4
           RETURNING to_jsonb(assignment) AS snapshot`,
          [destinationPostId, destination.post_code, assignment.id, input.organizationId]
        )
        await client.query(
          `UPDATE recruitment.posts
           SET employee_name = $1, employee_code = $2, joining_date = $3::date,
             appointed_application_id = $4, status = 'Occupied', last_working_date = NULL,
             updated_by_user_id = $5, updated_at = now(), row_version = row_version + 1
           WHERE id = $6 AND organization_id = $7`,
          [source.employee_name, employeeCode, assignment.joined_on,
            source.appointed_application_id ?? assignment.application_id,
            input.actorUserId ?? null, destinationPostId, input.organizationId]
        )
        await client.query(
          `UPDATE recruitment.posts
           SET employee_name = NULL, employee_code = NULL, joining_date = NULL,
             appointed_application_id = NULL, status = 'Vacant', last_working_date = NULL,
             updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
           WHERE id = $2 AND organization_id = $3`,
          [input.actorUserId ?? null, postId, input.organizationId]
        )
        await client.query("SELECT set_config('mrm.designation_correction', 'false', true)")
        await closeOpenJobsForManualAssignment(client, { ...input, employeeEvent: "Designation Corrected" }, [destinationPostId])
        await audit(client, {
          ...input, eventType: "recruitment.employee.designation_corrected", reason,
          beforeState: { ...assignment.snapshot, designation: source.designation },
          afterState: { ...corrected.rows[0]!.snapshot, designation: destination.designation },
          metadata: { sourcePostId: postId, destinationPostId },
          targetId: assignment.id, targetTable: "employee_post_assignments",
        })
        return { id: destinationPostId }
      })
    },

    async transferEmployee(input: MutationContext & {
      postId: string
      destinationPostId: string
      expectedEmployeeCode: string
      reason: string
      postChangedOn: string
      /** When set, a new probation starts on postChangedOn and ends on this date. */
      newProbationDueOn?: string | null
    }) {
      const postId = required(input.postId, "Current approved post")
      const destinationPostId = required(input.destinationPostId, "Destination approved post")
      const employeeCode = required(input.expectedEmployeeCode, "Employee ID")
      const reason = required(input.reason, "Transfer reason")
      const { postChangedOn, newProbationDueOn } = postChangeDates(input)
      if (postId === destinationPostId) throw new Error("Choose a different approved post.")
      if (reason.length > 1000) throw new Error("Keep the transfer reason within 1,000 characters.")
      const actor = input.actorUserId ?? null

      return transaction(pool, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`,
          [recruitmentAdvisoryLockKey([input.organizationId, "combined-roles"])])
        const { rows: posts } = await client.query<{
          id: string; post_code: string; designation: string; vacancy_code: string
          status: string; combined_role_id: string | null; active_role_member: boolean; is_primary: boolean
          employee_code: string | null; employee_name: string | null; appointed_application_id: string | null
          last_working_date: string | null
        }>(
          `SELECT post.id, post.post_code, designation.name AS designation,
             post.vacancy_code, post.status, post.combined_role_id,
             (member.post_id IS NOT NULL) AS active_role_member,
             COALESCE(member.is_primary, false) AS is_primary,
             post.employee_code, post.employee_name, post.appointed_application_id,
             post.last_working_date::text
           FROM recruitment.posts post
           JOIN recruitment.posts requested ON requested.organization_id = $1 AND requested.id = $3
           JOIN recruitment.designations designation ON designation.id = post.designation_id
           LEFT JOIN recruitment.combined_roles role ON role.id = requested.combined_role_id
             AND role.organization_id = $1 AND role.status = 'Active'
           LEFT JOIN recruitment.combined_role_posts member ON member.combined_role_id = role.id
             AND member.post_id = post.id
           WHERE post.organization_id = $1 AND (post.id IN ($2, $3) OR member.post_id IS NOT NULL
             OR post.combined_role_id = (SELECT combined_role_id FROM recruitment.posts
               WHERE organization_id = $1 AND id = $2))
           ORDER BY post.id FOR UPDATE OF post`,
          [input.organizationId, postId, destinationPostId]
        )
        const source = posts.find((post) => post.id === postId)
        const destination = posts.find((post) => post.id === destinationPostId)
        // Leaving a combined job frees every post in it; the combined job itself stays for the next person.
        const sources = posts.filter((post) => post.id === postId ||
          (source?.combined_role_id && post.combined_role_id === source.combined_role_id))
        if (!source || sources.some((post) => post.status !== "Occupied" || post.employee_code !== employeeCode)) {
          throw new Error("Refresh and select this employee's occupied post.")
        }
        if (!destination || (destination.combined_role_id && !destination.is_primary)) {
          throw new Error("Choose an approved post or the primary post of an active combined job.")
        }
        if (sources.includes(destination)) throw new Error("Choose a post outside this employee's combined job.")
        const destinations = posts.filter((post) => !sources.includes(post))
        if (destinations.some((post) =>
          post.combined_role_id !== destination.combined_role_id ||
          (destination.combined_role_id && !post.active_role_member) ||
          !(post.status === "Vacant" && !post.employee_code && !post.employee_name && !post.appointed_application_id ||
            post.status === "Resigned" && post.last_working_date && post.employee_code !== employeeCode &&
            (post.employee_code || post.employee_name))
        )) {
          throw new Error("Every destination post must be vacant or held by a resigning employee with a last working date.")
        }
        const destinationIds = destinations.map((post) => post.id)
        const replacements = await client.query(
          `SELECT id FROM recruitment.post_replacements
           WHERE organization_id = $1 AND post_id = ANY($2::uuid[]) AND status = 'Pending'
           ORDER BY post_id FOR UPDATE`, [input.organizationId, [...sources.map((post) => post.id), ...destinationIds]]
        )
        if (replacements.rows.length) throw new Error("Resolve the pending replacement before transferring this employee.")

        const { rows: assignments } = await client.query<{
          id: string; employee_name: string; joined_on: string | null; application_id: string | null
          snapshot: Record<string, unknown>
        }>(
          `SELECT assignment.id, assignment.employee_name, assignment.joined_on::text,
             assignment.application_id, to_jsonb(assignment) AS snapshot
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.organization_id = $1 AND assignment.post_id = $2
             AND assignment.employee_code = $3 AND assignment.ended_on IS NULL FOR UPDATE`,
          [input.organizationId, postId, employeeCode]
        )
        const assignment = assignments[0]
        if (assignments.length !== 1 || !assignment) throw new Error("A single current joined assignment is required for transfer.")
        if (assignment.joined_on && postChangedOn < assignment.joined_on) {
          throw new Error("The post change date cannot be before the joining date.")
        }

        const employeeName = source.employee_name ?? assignment.employee_name
        const resignedIds = destinations.filter((post) => post.status === "Resigned").map((post) => post.id)
        if (resignedIds.length) {
          await recordJoinedReplacements(client, { ...input, employeeName, employeeCode }, resignedIds)
        }
        const transferred = await client.query<{ snapshot: Record<string, unknown> }>(
          `UPDATE recruitment.employee_post_assignments assignment
           SET post_id = $1, post_code = $2, post_changed_on = $5::date,
             probation_started_on = CASE WHEN $6::date IS NULL THEN probation_started_on ELSE $5::date END,
             probation_due_on = COALESCE($6::date, probation_due_on), updated_at = now()
           WHERE id = $3 AND organization_id = $4
           RETURNING to_jsonb(assignment) AS snapshot`,
          [destination.id, destination.post_code, assignment.id, input.organizationId,
            postChangedOn, newProbationDueOn]
        )
        const secondaryIds = destinationIds.filter((id) => id !== destination.id)
        if (secondaryIds.length) {
          await client.query(
            `INSERT INTO recruitment.employee_post_assignments
               (organization_id, post_id, post_code, application_id, employee_name,
                 employee_code, joined_on, probation_due_on, legacy_probation_completed,
                 post_changed_on, probation_started_on)
             SELECT assignment.organization_id, post.id, post.post_code, assignment.application_id,
               assignment.employee_name, assignment.employee_code, assignment.joined_on,
               assignment.probation_due_on, assignment.legacy_probation_completed,
               assignment.post_changed_on, assignment.probation_started_on
             FROM recruitment.employee_post_assignments assignment
             JOIN recruitment.posts post ON post.organization_id = assignment.organization_id
             WHERE assignment.id = $1 AND post.id = ANY($2::uuid[])`,
            [assignment.id, secondaryIds]
          )
        }
        await client.query(
          `UPDATE recruitment.posts SET employee_name = $1, employee_code = $2, joining_date = $3::date,
             appointed_application_id = $4, status = 'Occupied', last_working_date = NULL,
             updated_by_user_id = $5, updated_at = now(), row_version = row_version + 1
           WHERE id = ANY($6::uuid[]) AND organization_id = $7`,
          [employeeName, employeeCode, assignment.joined_on,
            source.appointed_application_id ?? assignment.application_id, actor, destinationIds, input.organizationId]
        )
        // The source's current assignment already moved. Skip recreating it as an exit.
        await client.query("SELECT set_config('mrm.designation_correction', 'true', true)")
        await client.query(
          `UPDATE recruitment.posts SET employee_name = NULL, employee_code = NULL, joining_date = NULL,
             appointed_application_id = NULL, status = 'Vacant', last_working_date = NULL,
             updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
           WHERE id = $2 AND organization_id = $3`,
          [actor, postId, input.organizationId]
        )
        await client.query("SELECT set_config('mrm.designation_correction', 'false', true)")
        // The other posts of a combined job each close their own history line.
        const releasedIds = sources.filter((post) => post.id !== postId).map((post) => post.id)
        if (releasedIds.length) {
          await setEmployeeLifecycleContext(client, {
            ...input, employeeEvent: "Role Changed", exitNote: reason, lastWorkingDate: postChangedOn,
          })
          await client.query(
            `UPDATE recruitment.posts SET employee_name = NULL, employee_code = NULL, joining_date = NULL,
               appointed_application_id = NULL, status = 'Vacant', last_working_date = NULL,
               updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
             WHERE id = ANY($2::uuid[]) AND organization_id = $3`,
            [actor, releasedIds, input.organizationId]
          )
        }
        await closeOpenJobsForManualAssignment(client, { ...input, employeeEvent: "Transferred" }, destinationIds)
        await audit(client, {
          ...input, eventType: "recruitment.employee.transferred", reason,
          beforeState: { ...assignment.snapshot, designation: source.designation },
          afterState: { ...transferred.rows[0]!.snapshot, designation: destination.designation },
          metadata: { sourcePostId: postId, releasedPostIds: releasedIds, destinationPostIds: destinationIds, vacancyCode: destination.vacancy_code },
          targetId: assignment.id, targetTable: "employee_post_assignments",
        })
        return { id: destination.id }
      })
    },

    // Corrects the post change date of a transfer already saved, and may start a new probation.
    async updateEmployeePostChange(input: MutationContext & {
      assignmentId: string
      postChangedOn: string
      newProbationDueOn?: string | null
      reason: string
    }) {
      const { postChangedOn, newProbationDueOn } = postChangeDates(input)
      const reason = required(input.reason, "Reason")
      if (reason.length > 1000) throw new Error("Keep the reason within 1,000 characters.")
      return transaction(pool, async (client) => {
        const before = await client.query<{
          id: string; employee_code: string | null; joined_on: string | null
          post_changed_on: string; snapshot: Record<string, unknown>
        }>(
          `SELECT assignment.id, assignment.employee_code, assignment.joined_on::text,
             assignment.post_changed_on::text, to_jsonb(assignment) AS snapshot
           FROM recruitment.employee_post_assignments assignment
           WHERE assignment.id = $1 AND assignment.organization_id = $2
             AND assignment.ended_on IS NULL AND assignment.post_changed_on IS NOT NULL
           FOR UPDATE`,
          [required(input.assignmentId, "Employee assignment"), input.organizationId]
        )
        const assignment = before.rows[0]
        if (!assignment) throw new Error("Only a current transferred employee can be updated here.")
        if (assignment.joined_on && postChangedOn < assignment.joined_on) {
          throw new Error("The post change date cannot be before the joining date.")
        }
        // Combined-job transfers copy the assignment to each member post; keep them together.
        const after = await client.query<{ id: string; snapshot: Record<string, unknown> }>(
          `UPDATE recruitment.employee_post_assignments assignment
           SET post_changed_on = $1::date,
             probation_started_on = CASE WHEN $2::date IS NULL THEN NULL ELSE $1::date END,
             probation_due_on = COALESCE($2::date, probation_due_on), updated_at = now()
           WHERE assignment.organization_id = $3 AND assignment.ended_on IS NULL
             AND (assignment.id = $4 OR (assignment.employee_code = $5
               AND assignment.post_changed_on = $6::date))
           RETURNING assignment.id, to_jsonb(assignment) AS snapshot`,
          [postChangedOn, newProbationDueOn, input.organizationId, assignment.id,
            assignment.employee_code, assignment.post_changed_on]
        )
        await audit(client, {
          ...input, eventType: "recruitment.employee.post_change_updated", reason,
          beforeState: assignment.snapshot,
          afterState: after.rows.find((row) => row.id === assignment.id)?.snapshot,
          targetId: assignment.id, targetTable: "employee_post_assignments",
        })
        return { id: assignment.id }
      })
    },

    async assignEmployee(input: EmployeeAssignmentInput) {
      const commandId = randomUUID()
      return transaction(pool, async (client) => {
        const result = await assignEmployeeInTransaction(
          client,
          input,
          commandId,
          true
        )
        const gender = optional(input.gender)
        const employeeCode = optional(input.employeeCode)
        if (gender && employeeCode && /Joined$/.test(input.employeeEvent ?? "")) {
          if (gender !== "Male" && gender !== "Female") throw new Error("Select Male or Female.")
          const saved = await client.query(
            `INSERT INTO recruitment.employee_profiles AS profile (organization_id, employee_code, details)
             VALUES ($1, $2, jsonb_build_object('gender', $3::text))
             ON CONFLICT (organization_id, employee_code) DO UPDATE
               SET details = profile.details || EXCLUDED.details, updated_at = now()
               WHERE profile.details->>'gender' IS DISTINCT FROM $3
             RETURNING employee_code`,
            [input.organizationId, employeeCode, gender]
          )
          if (saved.rowCount) await auditMany(client, [{
            ...input,
            eventType: "recruitment.employee.gender_saved",
            metadata: { employeeCode, gender },
            targetId: result.selectedPost.id,
            targetTable: "posts",
          }])
        }
        return result.selectedPost
      })
    },

    async bulkAssignEmployees(
      input: MutationContext & {
        assignments: Array<{
          employeeCode?: string | null
          employeeEvent: string
          employeeName?: string | null
          joiningDate?: string | null
          lastWorkingDate?: string | null
          rowNumber: number
          targetCode: string
          targetType: "combined" | "individual"
        }>
        requireVacantTargets?: boolean
      }
    ) {
      if (!input.assignments.length) {
        throw new Error("At least one employee assignment is required.")
      }
      if (input.assignments.length > recruitmentAssignmentCommandLimit) {
        throw new Error(
          `At most ${recruitmentAssignmentCommandLimit} employee assignments are allowed.`
        )
      }
      const orderedAssignments = input.assignments
        .map((assignment, inputOrdinal) => ({
          ...assignment,
          inputOrdinal,
        }))
        .sort(
          (left, right) =>
            left.rowNumber - right.rowNumber ||
            (left.targetType === right.targetType
              ? left.inputOrdinal - right.inputOrdinal
              : left.targetType === "combined"
                ? -1
                : 1)
        )
      const seenWorkbookRows = new Set<string>()
      for (const assignment of orderedAssignments) {
        const rowKey = `${assignment.targetType}:${assignment.rowNumber}`
        if (seenWorkbookRows.has(rowKey)) {
          const sheet =
            assignment.targetType === "combined"
              ? "Combined Jobs"
              : "Individual Posts"
          throw new Error(
            `${sheet} row ${assignment.rowNumber} appears more than once.`
          )
        }
        seenWorkbookRows.add(rowKey)
      }
      const commandId = randomUUID()
      return transaction(pool, async (client) => {
        type TargetPost = {
          appointed_application_id: string | null
          combined_role_id: string | null
          employee_code: string | null
          employee_name: string | null
          is_primary: boolean
          post_code: string
          post_id: string
          post_status: string
          target_code: string
          target_type: "combined" | "individual"
        }
        const combinedCodes = [
          ...new Set(
            orderedAssignments
              .filter((row) => row.targetType === "combined")
              .map((row) => row.targetCode.toLowerCase())
          ),
        ]
        const individualCodes = [
          ...new Set(
            orderedAssignments
              .filter((row) => row.targetType === "individual")
              .map((row) => row.targetCode.toLowerCase())
          ),
        ]
        const combinedTargets = combinedCodes.length
          ? await client.query<TargetPost>(
              `
                  SELECT lower(combined.vacancy_code) AS target_code,
                  'combined'::text AS target_type,
                  combined.id AS combined_role_id, post.id AS post_id,
                  link.is_primary, post.post_code, post.status AS post_status,
                  post.employee_name, post.employee_code, post.appointed_application_id
                FROM recruitment.combined_roles combined
                JOIN recruitment.combined_role_posts link
                  ON link.combined_role_id = combined.id
                JOIN recruitment.posts post ON post.id = link.post_id
                WHERE combined.organization_id = $1
                  AND combined.status = 'Active'
                  AND lower(combined.vacancy_code) = ANY($2::text[])
                  AND post.status <> 'Inactive'
                  AND EXISTS (
                    SELECT 1
                    FROM recruitment.combined_role_posts primary_link
                    JOIN recruitment.posts primary_post
                      ON primary_post.id = primary_link.post_id
                    WHERE primary_link.combined_role_id = combined.id
                      AND primary_link.is_primary
                      AND primary_post.organization_id = $1
                      AND primary_post.status <> 'Inactive'
                  )
                ORDER BY lower(combined.vacancy_code),
                  link.is_primary DESC, post.post_code, post.id
                FOR UPDATE OF post
              `,
              [input.organizationId, combinedCodes]
            )
          : { rows: [] }
        const individualTargets = individualCodes.length
          ? await client.query<TargetPost>(
              `
                SELECT post.id AS post_id,
                  lower(post.post_code) AS target_code,
                  'individual'::text AS target_type,
                  post.combined_role_id, false AS is_primary, post.post_code,
                  post.status AS post_status,
                  post.employee_name, post.employee_code, post.appointed_application_id
                FROM recruitment.posts post
                WHERE post.organization_id = $1
                  AND post.status <> 'Inactive'
                  AND post.combined_role_id IS NULL
                  AND lower(post.post_code) = ANY($2::text[])
                ORDER BY lower(post.post_code), post.id
                FOR UPDATE OF post
              `,
              [input.organizationId, individualCodes]
            )
          : { rows: [] }
        const targetsByCode = new Map<string, TargetPost[]>()
        for (const target of [
          ...combinedTargets.rows,
          ...individualTargets.rows,
        ]) {
          const key = `${target.target_type}:${target.target_code}`
          const targets = targetsByCode.get(key) ?? []
          targets.push(target)
          targetsByCode.set(key, targets)
        }
        for (const targets of targetsByCode.values()) {
          targets.sort(
            (left, right) =>
              Number(right.is_primary) - Number(left.is_primary) ||
              compareText(left.post_code, right.post_code) ||
              compareText(left.post_id, right.post_id)
          )
        }
        for (const row of orderedAssignments) {
          const key = `${row.targetType}:${row.targetCode.toLowerCase()}`
          if (!targetsByCode.get(key)?.length) {
            const sheet =
              row.targetType === "combined"
                ? "Combined Jobs"
                : "Individual Posts"
            throw new Error(
              `${sheet} row ${row.rowNumber}: ${row.targetCode} is not an available ${
                row.targetType === "combined"
                  ? "combined job"
                  : "individual post"
              }.`
            )
          }
        }

        if (input.requireVacantTargets) {
          for (const row of orderedAssignments) {
            const key = `${row.targetType}:${row.targetCode.toLowerCase()}`
            const occupied = targetsByCode
              .get(key)!
              .some(
                (target) =>
                  target.post_status !== "Vacant" ||
                  optional(target.employee_name) ||
                  optional(target.employee_code)
              )
            if (occupied) {
              const sheet =
                row.targetType === "combined"
                  ? "Combined Jobs"
                  : "Individual Posts"
              throw new Error(
                `${sheet} row ${row.rowNumber}: ${row.targetCode} is occupied. Vacate it manually before bulk assignment.`
              )
            }
          }
        }

        const currentByPostId = new Map(
          [...combinedTargets.rows, ...individualTargets.rows].map((post) => [
            post.post_id,
            {
              employeeCode: post.employee_code,
              employeeName: post.employee_name,
              status: post.post_status,
              appointedApplicationId: post.appointed_application_id,
            },
          ])
        )
        const updatesByPostId = new Map<
          string,
          {
            actorUserId: string | null
            employeeCode: string | null
            employeeName: string | null
            id: string
            joiningDate: string | null
            lastWorkingDate: string | null
            status: string
            updateCount: number
          }
        >()
        const auditEvents: AuditInput[] = []
        let updatedPostCount = 0
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())
        for (const row of orderedAssignments) {
          const joiningDate = optional(row.joiningDate)
          if (joiningDate && row.employeeEvent === "Joined" && joiningDate > today) {
            throw new Error(`Row ${row.rowNumber}: Joining Date cannot be in the future for ${row.targetCode}.`)
          }
          const key = `${row.targetType}:${row.targetCode.toLowerCase()}`
          const targets = targetsByCode.get(key)!
          for (const target of targets) {
            assertEmployeeAssignmentTransition(currentByPostId.get(target.post_id)!, row.employeeEvent)
          }
          const current =
            targets
              .map((target) => currentByPostId.get(target.post_id)!)
              .find(
                (post) =>
                  optional(post.employeeName) || optional(post.employeeCode)
              ) ?? currentByPostId.get(targets[0]!.post_id)!
          const assignment = deriveRecruitmentEmployeeAssignment({
            currentEmployeeCode: current.employeeCode,
            currentEmployeeName: current.employeeName,
            employeeCode: row.employeeCode,
            employeeEvent: row.employeeEvent,
            employeeName: optionalProperCase(row.employeeName),
            lastWorkingDate: row.lastWorkingDate,
          })
          for (const target of targets) {
            currentByPostId.set(target.post_id, {
              ...currentByPostId.get(target.post_id)!,
              employeeCode: assignment.employeeCode,
              employeeName: assignment.employeeName,
              status: assignment.status,
            })
            const previousUpdate = updatesByPostId.get(target.post_id)
            updatesByPostId.set(target.post_id, {
              actorUserId: input.actorUserId ?? null,
              employeeCode: assignment.employeeCode,
              employeeName: assignment.employeeName,
              id: target.post_id,
              joiningDate: assignment.status === "Appointed" || assignment.status === "Occupied" ? joiningDate : null,
              lastWorkingDate: assignment.lastWorkingDate,
              status: assignment.status,
              updateCount: (previousUpdate?.updateCount ?? 0) + 1,
            })
            const commandOrdinal = auditEvents.length
            auditEvents.push(
              recruitmentAssignmentAudit(
                {
                  actorUserId: input.actorUserId,
                  eventType: `recruitment.employee.${assignment.status.toLowerCase()}`,
                  metadata: {
                    assignmentScope: target.combined_role_id
                      ? "combined-role"
                      : "approved-post",
                    combinedRoleId: target.combined_role_id,
                    postId: target.post_id,
                    rowNumber: row.rowNumber,
                    status: assignment.status,
                    joiningDate,
                    lastWorkingDate: assignment.lastWorkingDate,
                    targetCode: row.targetCode,
                    targetType: row.targetType,
                  },
                  organizationId: input.organizationId,
                  targetId: target.post_id,
                  targetTable: "posts",
                },
                commandId,
                commandOrdinal
              )
            )
          }
          updatedPostCount += targets.length
        }
        const updates = [...updatesByPostId.values()]
        const updated = await client.query<{ id: string }>(
          `
            WITH updates AS (
              SELECT
                (value->>'id')::uuid AS id,
                value->>'employeeName' AS employee_name,
                value->>'employeeCode' AS employee_code,
                value->>'status' AS status,
                migration.try_date(value->>'joiningDate') AS joining_date,
                migration.try_date(value->>'lastWorkingDate') AS last_working_date,
                nullif(value->>'actorUserId', '')::uuid AS actor_user_id,
                (value->>'updateCount')::bigint AS update_count
              FROM jsonb_array_elements($1::jsonb) AS entry(value)
            )
            UPDATE recruitment.posts post
            SET employee_name = updates.employee_name,
              employee_code = updates.employee_code,
              status = updates.status,
              joining_date = COALESCE(updates.joining_date, post.joining_date),
              last_working_date = updates.last_working_date,
              updated_by_user_id = updates.actor_user_id,
              updated_at = now(),
              row_version = post.row_version + updates.update_count
            FROM updates
            WHERE post.id = updates.id AND post.organization_id = $2
            RETURNING post.id
          `,
          [JSON.stringify(updates), input.organizationId]
        )
        if (updated.rows.length !== updates.length) {
          throw new Error(
            "Not every approved post in the assignment was updated."
          )
        }
        const joinedUpdates = updates.filter((update) => update.joiningDate && update.status === "Occupied")
        if (joinedUpdates.length) {
          // An employee already on the post keeps the same assignment, so correct its joining date too.
          await client.query(
            `UPDATE recruitment.employee_post_assignments assignment
             SET joined_on = post.joining_date, updated_at = now()
             FROM recruitment.posts post
             WHERE post.id = ANY($1::uuid[]) AND post.organization_id = $2
               AND assignment.organization_id = $2 AND assignment.post_id = post.id
               AND assignment.ended_on IS NULL
               AND assignment.employee_code IS NOT DISTINCT FROM post.employee_code
               AND assignment.joined_on IS DISTINCT FROM post.joining_date`,
            [joinedUpdates.map((update) => update.id), input.organizationId]
          )
        }
        await auditMany(client, auditEvents)
        return {
          assignmentCount: orderedAssignments.length,
          updatedPostCount,
        }
      })
    },

    async createJobFromPost(
      input: MutationContext & {
        postId: string
        targetDate?: string | null
        requirementTemplateCode?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const target = await client.query<{
          combined_role_id: string | null
          has_pending_replacement: boolean
          post_id: string
          vacancy_code: string
        }>(
          `
            SELECT selected.combined_role_id,
              EXISTS (
                SELECT 1 FROM recruitment.post_replacements replacement
                JOIN recruitment.posts member ON member.id = replacement.post_id
                WHERE replacement.organization_id = selected.organization_id
                  AND replacement.status = 'Pending'
                  AND (member.id = selected.id OR
                    (combined.id IS NOT NULL AND member.combined_role_id = combined.id))
              ) AS has_pending_replacement,
              COALESCE(primary_post.id, selected.id) AS post_id,
              COALESCE(combined.vacancy_code, primary_post.vacancy_code,
                selected.vacancy_code) AS vacancy_code
            FROM recruitment.posts selected
            LEFT JOIN recruitment.combined_roles combined
              ON combined.id = selected.combined_role_id
             AND combined.status = 'Active'
            LEFT JOIN recruitment.combined_role_posts primary_link
              ON primary_link.combined_role_id = combined.id
             AND primary_link.is_primary
            LEFT JOIN recruitment.posts primary_post
              ON primary_post.id = primary_link.post_id
            WHERE selected.organization_id = $1 AND selected.id = $2
            FOR UPDATE OF selected
          `,
          [input.organizationId, required(input.postId, "Approved post")]
        )
        const targetPost = target.rows[0]
        if (!targetPost) throw new Error("Approved post was not found.")
        if (targetPost.has_pending_replacement) {
          throw new Error(
            "This post already has an appointed replacement. Record Did Not Join if the candidate does not join; the existing job will reopen."
          )
        }
        const existing = await client.query(
          `
            SELECT 1
            FROM recruitment.job_posts job
            JOIN recruitment.posts job_post ON job_post.id = job.post_id
            WHERE job.organization_id = $1 AND job.status = 'Open'
              AND (
                job.post_id = $2
                OR ($3::uuid IS NOT NULL
                  AND job_post.combined_role_id = $3::uuid)
              )
          `,
          [input.organizationId, input.postId, targetPost.combined_role_id]
        )
        if (existing.rowCount) {
          throw new Error(
            "This approved post or combined job already has an open job."
          )
        }
        const templateCode = optional(input.requirementTemplateCode)
        if (templateCode) {
          const template = await client.query(
            `SELECT id FROM recruitment.requirement_templates
             WHERE organization_id = $1 AND template_code = $2 AND active
               AND (combined_role_id IS NULL OR combined_role_id = $3::uuid)
             FOR SHARE`,
            [input.organizationId, templateCode, targetPost.combined_role_id]
          )
          if (!template.rows[0]) {
            throw new Error("Select an active job description template for this post.")
          }
        }
        const vacancyCode = required(targetPost.vacancy_code, "Vacancy code")
        const historicalNumbers = await client.query<{ job_number: string }>(
          `SELECT job_number FROM recruitment.job_posts
           WHERE organization_id = $1
             AND (lower(job_number) = lower($2::text)
               OR left(lower(job_number), length($2::text) + 1) =
                 lower($2::text) || '-')`,
          [input.organizationId, vacancyCode]
        )
        const usedNumbers = new Set(
          historicalNumbers.rows.map((job) => job.job_number.toLowerCase())
        )
        let jobNumber = vacancyCode
        for (let sequence = 2; usedNumbers.has(jobNumber.toLowerCase()); sequence++) {
          jobNumber = `${vacancyCode}-${sequence}`
        }
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.job_posts (
              organization_id, post_id, requirement_template_id, job_number,
              vacancy_code, title, target_date, minimum_salary,
              maximum_salary, gender, education, experience_requirement,
              description, shift_type, start_time, end_time,
              created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id
            )
            SELECT selected.organization_id, post.id, template.id,
              $8,
              COALESCE(combined.vacancy_code, post.vacancy_code),
              COALESCE(combined.name,
                designation.name || ' / ' || department.name),
              migration.try_date($1), template.minimum_salary,
              template.maximum_salary,
              COALESCE(template.gender, post.gender),
              COALESCE(template.education, post.education),
              COALESCE(template.experience_requirement, post.experience_requirement),
              COALESCE(template.role_responsibilities, post.role_responsibilities),
              template.shift_type, template.shift_start_time,
              template.shift_end_time,
              $2, $2, 'mrm-dashboard', 'jobs', $3
            FROM recruitment.posts selected
            LEFT JOIN recruitment.combined_roles combined
              ON combined.id = selected.combined_role_id
             AND combined.status = 'Active'
            LEFT JOIN recruitment.combined_role_posts primary_link
              ON primary_link.combined_role_id = combined.id
             AND primary_link.is_primary
            LEFT JOIN recruitment.posts primary_post
              ON primary_post.id = primary_link.post_id
            JOIN recruitment.posts post
              ON post.id = COALESCE(primary_post.id, selected.id)
            JOIN recruitment.departments department ON department.id = post.department_id
            JOIN recruitment.designations designation ON designation.id = post.designation_id
            LEFT JOIN LATERAL (
              SELECT candidate.*
              FROM recruitment.requirement_templates candidate
              WHERE candidate.organization_id = selected.organization_id
                AND candidate.active
                AND (
                  ($6::boolean AND candidate.template_code = $7)
                  OR (NOT $6::boolean AND (
                    candidate.id = post.requirement_template_id
                    OR (combined.id IS NOT NULL
                      AND candidate.combined_role_id = combined.id)
                  ))
                )
              ORDER BY
                (candidate.id = post.requirement_template_id) DESC NULLS LAST,
                (candidate.combined_role_id = combined.id) DESC NULLS LAST,
                candidate.updated_at DESC, candidate.id
              LIMIT 1
            ) template ON true
            WHERE selected.id = $4 AND selected.organization_id = $5
              AND (
                selected.status = 'Resigned'
                OR (
                  selected.status <> 'Inactive'
                  AND NULLIF(BTRIM(selected.employee_name), '') IS NULL
                  AND NULLIF(BTRIM(selected.employee_code), '') IS NULL
                )
              )
            RETURNING id
          `,
          [
            optional(input.targetDate),
            input.actorUserId ?? null,
            randomUUID(),
            targetPost.post_id,
            input.organizationId,
            input.requirementTemplateCode !== undefined,
            templateCode,
            jobNumber,
          ]
        )
        if (!result.rows[0]) throw new Error("Approved post was not found.")
        await audit(client, {
          ...input,
          eventType: "recruitment.job.created",
          targetId: result.rows[0].id,
          targetTable: "job_posts",
        })
        return result.rows[0]
      })
    },

    async closeJob(input: MutationContext & { jobId: string }) {
      return transaction(pool, async (client) => {
        const jobId = required(input.jobId, "Recruitment opening")
        const existing = await client.query<
          Record<string, unknown> & { id: string; status: string }
        >(
          `
            SELECT * FROM recruitment.job_posts
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [jobId, input.organizationId]
        )
        const job = existing.rows[0]
        if (!job) throw new Error("Recruitment opening was not found.")
        if (job.status !== "Open") {
          throw new Error("Only an open recruitment job can be closed.")
        }
        const updated = await client.query<
          Record<string, unknown> & { id: string; status: string }
        >(
          `
            UPDATE recruitment.job_posts
            SET status = 'Closed', closed_on = current_date,
              updated_by_user_id = $1, updated_at = now(),
              row_version = row_version + 1
            WHERE id = $2 AND organization_id = $3
            RETURNING *
          `,
          [input.actorUserId ?? null, jobId, input.organizationId]
        )
        await audit(client, {
          ...input,
          afterState: updated.rows[0],
          beforeState: job,
          eventType: "recruitment.job.closed",
          targetId: jobId,
          targetTable: "job_posts",
        })
        return updated.rows[0]!
      })
    },

    async deleteJob(input: MutationContext & { jobId: string }) {
      return transaction(pool, async (client) => {
        const jobId = required(input.jobId, "Recruitment opening")
        const deleted = await client.query<{
          deleted_job: Record<string, unknown> & { id: string }
        }>(
          `
            SELECT recruitment.delete_job_post($1, $2) AS deleted_job
          `,
          [input.organizationId, jobId]
        )
        const deletedJob = deleted.rows[0]?.deleted_job
        if (!deletedJob) {
          throw new Error("Recruitment opening was not found.")
        }
        await audit(client, {
          ...input,
          beforeState: deletedJob,
          eventType: "recruitment.job.deleted",
          targetId: jobId,
          targetTable: "job_posts",
        })
        return { id: jobId }
      })
    },

    async upsertCandidate(
      input: MutationContext & {
        candidateId?: string | null
        currentCompany?: string | null
        departmentCode?: string | null
        designationCode?: string | null
        email?: string | null
        experience?: string | null
        name: string
        notes?: string | null
        phone: string
        source?: string | null
      }
    ) {
      return transaction(pool, async (client) => {
        const candidateId = optional(input.candidateId)
        const departmentCode = optional(input.departmentCode)
        const designationCode = optional(input.designationCode)
        let departmentId: string | null = null
        let designationId: string | null = null
        if (departmentCode) {
          const department = await client.query<{ id: string }>(
            `
              SELECT id FROM recruitment.departments
              WHERE organization_id = $1 AND lower(code) = lower($2)
            `,
            [input.organizationId, departmentCode]
          )
          if (!department.rows[0]) {
            throw new Error("Preferred department was not found in the master.")
          }
          departmentId = department.rows[0].id
        }
        if (designationCode) {
          const designation = await client.query<{ id: string }>(
            `
              SELECT id FROM recruitment.designations
              WHERE organization_id = $1 AND lower(code) = lower($2)
            `,
            [input.organizationId, designationCode]
          )
          if (!designation.rows[0]) {
            throw new Error(
              "Preferred designation was not found in the master."
            )
          }
          designationId = designation.rows[0].id
        }
        const parameters = [
          input.organizationId,
          requiredProperCase(input.name, "Candidate name"),
          required(input.phone, "Candidate phone"),
          optional(input.email),
          optionalProperCase(input.currentCompany),
          optional(input.experience),
          optional(input.source),
          departmentId,
          designationId,
          input.actorUserId ?? null,
        ]
        if (candidateId) {
          const duplicatePhone = await client.query<{ id: string }>(
            `
              SELECT id FROM recruitment.candidates
              WHERE organization_id = $1 AND phone = $2 AND id <> $3
              LIMIT 1
            `,
            [input.organizationId, parameters[2], candidateId]
          )
          if (duplicatePhone.rows[0]) {
            throw new Error("Another candidate already uses this phone number.")
          }
        }
        const result = candidateId
          ? await client.query<{ id: string }>(
              `
                UPDATE recruitment.candidates
                SET name = $2, phone = $3, email = $4, current_company = $5,
                  experience = $6, source = $7, preferred_department_id = $8,
                  preferred_designation_id = $9, updated_by_user_id = $10,
                  updated_at = now(),
                  row_version = row_version + 1
                WHERE organization_id = $1 AND id = $11
                RETURNING id
              `,
              [...parameters, candidateId]
            )
          : await client.query<{ id: string }>(
              `
                INSERT INTO recruitment.candidates (
                  organization_id, name, phone, email, current_company,
                  experience, source, preferred_department_id,
                  preferred_designation_id, created_by_user_id,
                  updated_by_user_id, source_system,
                  source_table, source_id
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10,
                  'mrm-dashboard', 'candidates', $11)
                ON CONFLICT (organization_id, phone) DO UPDATE SET
                  name = EXCLUDED.name, email = EXCLUDED.email,
                  current_company = EXCLUDED.current_company,
                  experience = EXCLUDED.experience, source = EXCLUDED.source,
                  preferred_department_id = EXCLUDED.preferred_department_id,
                  preferred_designation_id = EXCLUDED.preferred_designation_id,
                  updated_by_user_id = EXCLUDED.updated_by_user_id,
                  updated_at = now(),
                  row_version = recruitment.candidates.row_version + 1
                RETURNING id
              `,
              [...parameters, randomUUID()]
            )
        if (!result.rows[0]) throw new Error("Candidate was not found.")
        const savedCandidateId = result.rows[0].id
        await client.query(
          `SELECT recruitment.replace_candidate_department($1, $2, $3)`,
          [input.organizationId, savedCandidateId, departmentId]
        )
        if (optional(input.notes)) {
          await client.query(
            `
              INSERT INTO recruitment.candidate_events (
                organization_id, candidate_id, event_type, title, notes,
                actor_user_id, source_system, source_table, source_id
              )
              VALUES ($1, $2, 'Profile', 'Candidate profile saved', $3, $4,
                'mrm-dashboard', 'events', $5)
            `,
            [
              input.organizationId,
              savedCandidateId,
              optional(input.notes),
              input.actorUserId ?? null,
              randomUUID(),
            ]
          )
        }
        await audit(client, {
          ...input,
          eventType: "recruitment.candidate.saved",
          targetId: savedCandidateId,
          targetTable: "candidates",
        })
        return { id: savedCandidateId }
      })
    },

    async recordCandidateResume(
      input: MutationContext & {
        byteSize: number
        candidateId: string
        fileName: string
        mediaType: string
        sha256: string
        sourceId: string
        storageKey: string
      }
    ) {
      const storageKey = required(input.storageKey, "Resume storage key")
      if (
        storageKey.startsWith("/") ||
        storageKey.includes("..") ||
        storageKey.includes("\\")
      ) {
        throw new Error("Resume storage key is invalid.")
      }
      return transaction(pool, async (client) => {
        const candidate = await client.query<{ id: string }>(
          `
            SELECT id FROM recruitment.candidates
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [required(input.candidateId, "Candidate"), input.organizationId]
        )
        if (!candidate.rows[0]) throw new Error("Candidate was not found.")
        const file = await client.query<{ id: string }>(
          `
            INSERT INTO core.files (
              organization_id, file_name, media_type, byte_size, sha256,
              storage_key, created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id, source_payload
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $7,
              'mrm-dashboard', 'candidate_resumes', $8, $9)
            RETURNING id
          `,
          [
            input.organizationId,
            required(input.fileName, "Resume file name"),
            input.mediaType,
            input.byteSize,
            input.sha256,
            storageKey,
            input.actorUserId ?? null,
            input.sourceId,
            input,
          ]
        )
        await client.query(
          `
            INSERT INTO core.file_links (
              organization_id, file_id, target_schema, target_table,
              target_id, purpose, created_by_user_id, updated_by_user_id
            )
            VALUES ($1, $2, 'recruitment', 'candidates', $3, 'resume', $4, $4)
          `,
          [
            input.organizationId,
            file.rows[0]!.id,
            input.candidateId,
            input.actorUserId ?? null,
          ]
        )
        await client.query(
          `
            UPDATE recruitment.candidates
            SET resume_reference = $1, updated_by_user_id = $2,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $3 AND organization_id = $4
          `,
          [
            file.rows[0]!.id,
            input.actorUserId ?? null,
            input.candidateId,
            input.organizationId,
          ]
        )
        await audit(client, {
          ...input,
          eventType: "recruitment.candidate.resume_recorded",
          metadata: { fileId: file.rows[0]!.id, fileName: input.fileName },
          targetId: input.candidateId,
          targetTable: "candidates",
        })
        return { id: file.rows[0]!.id }
      })
    },

    async getCandidateResume(organizationId: string, candidateId: string) {
      const result = await pool.query<{
        byte_size: string | null
        file_name: string
        lifecycle_state: string
        media_type: string | null
        object_lifecycle_state: string | null
        physical_object_id: string | null
        provider: ArtifactStorageProviderIdentifier | null
        provider_key: string | null
        sha256: string | null
        storage_key: string | null
      }>(
        `
          SELECT CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.file_name ELSE legacy.file_name END AS file_name,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.media_type ELSE legacy.media_type END AS media_type,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.byte_size
              ELSE coalesce(legacy_object.byte_size, legacy.byte_size)
              END::text AS byte_size,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN coalesce(artifact.object_sha256, artifact.sha256)
              ELSE coalesce(legacy_object.sha256, legacy.sha256) END AS sha256,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.storage_key ELSE legacy.storage_key END AS storage_key,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.physical_object_id ELSE legacy.physical_object_id
              END AS physical_object_id,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.provider ELSE legacy_object.provider END AS provider,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.provider_key ELSE legacy_object.provider_key
              END AS provider_key,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.lifecycle_state ELSE 'current' END AS lifecycle_state,
            CASE WHEN artifact.selected_file_id IS NOT NULL
              THEN artifact.object_lifecycle_state
              ELSE legacy_object.lifecycle_state END AS object_lifecycle_state
          FROM recruitment.candidates candidate
          LEFT JOIN LATERAL (
            SELECT file.id AS selected_file_id, file.file_name,
              file.media_type, coalesce(object.byte_size, file.byte_size) AS byte_size,
              file.sha256, file.storage_key, file.lifecycle_state,
              file.physical_object_id, object.provider, object.provider_key,
              object.sha256 AS object_sha256,
              object.lifecycle_state AS object_lifecycle_state
            FROM core.file_links link
            JOIN core.files file ON file.id = link.file_id
            LEFT JOIN core.file_objects object
              ON object.id = file.physical_object_id
            WHERE link.organization_id = candidate.organization_id
              AND link.target_schema = 'recruitment'
              AND link.target_table = 'candidates'
              AND link.target_id = candidate.id
              AND link.purpose = 'resume' AND link.is_current
            LIMIT 1
          ) artifact ON true
          LEFT JOIN core.files legacy ON legacy.id::text = candidate.resume_reference
          LEFT JOIN core.file_objects legacy_object
            ON legacy_object.id = legacy.physical_object_id
          WHERE candidate.organization_id = $1 AND candidate.id = $2
        `,
        [organizationId, required(candidateId, "Candidate")]
      )
      const file = result.rows[0]
      if (!file?.file_name) throw new Error("Candidate resume was not found.")
      if (
        file.lifecycle_state === "deleted" ||
        file.object_lifecycle_state === "deleted"
      ) {
        throw new Error("Candidate resume is deleted or unavailable.")
      }
      return {
        byteSize: file.byte_size === null ? null : Number(file.byte_size),
        fileName: file.file_name,
        mediaType: file.media_type,
        physicalObjectId: file.physical_object_id,
        provider: file.provider,
        providerKey: file.provider_key,
        sha256: file.sha256,
        storageKey: file.storage_key,
      }
    },

    async assignCandidate(
      input: MutationContext & { candidateId: string; jobId: string }
    ) {
      const candidateId = required(input.candidateId, "Candidate")
      const jobId = required(input.jobId, "Recruitment opening")
      const commandId = randomUUID()
      const applications = await transaction(pool, (client) =>
        assignCandidatesInTransaction(client, {
          ...input,
          candidateIds: [candidateId],
          commandId,
          jobId,
        })
      )
      return { id: applications[0]!.id }
    },

    async assignCandidates(input: CandidateAssignmentInput) {
      const candidateIds = normalizedCandidateAssignmentIds(input.candidateIds)
      assertCandidateAssignmentCount(candidateIds)
      const jobId = required(input.jobId, "Recruitment opening")
      const commandId = randomUUID()
      return transaction(pool, (client) =>
        assignCandidatesInTransaction(client, {
          ...input,
          candidateIds,
          commandId,
          jobId,
        })
      )
    },

    async completeCandidateAppointment(
      input: MutationContext &
        CandidateAppointmentTermsInput & { applicationId: string }
    ) {
      const terms = candidateAppointmentTerms(input)
      return transaction(pool, (client) =>
        completeCandidateAppointmentInTransaction(client, {
          ...input,
          applicationId: required(input.applicationId, "Candidate application"),
          terms,
        })
      )
    },

    async reviseCandidateAppointment(
      input: MutationContext & CandidateAppointmentTermsInput & {
        applicationId: string
        joiningDate: string
        previousLetterId: string
        issuedOn: string
        details: Omit<OfferLetterDetails, "salaryAfterProbationMinimum" | "salaryAfterProbationMaximum">
        renderPdf: (letter: PreparedEmploymentLetter) => Promise<Uint8Array>
        previousJoiningDate: string
        reason: string
      }
    ) {
      const terms = candidateAppointmentTerms({ ...input, willingToJoin: true })
      const joiningDate = required(input.joiningDate, "Joining date")
      const reason = required(input.reason, "Reason for correction")
      const date = new Date(`${joiningDate}T00:00:00Z`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== joiningDate) {
        throw new Error("Enter a valid joining date.")
      }
      return transaction(pool, async (client) => {
        const result = await client.query<{
          id: string; candidate_id: string; job_id: string; post_id: string | null;
          status: string; willing_to_join: boolean | null; joining_date: string | null;
          salary_before_probation: string | null; salary_after_probation_minimum: string | null; salary_after_probation_maximum: string | null;
        }>(
          `SELECT application.id, application.candidate_id, application.status,
             application.willing_to_join, application.joining_date::text,
             application.salary_before_probation, application.salary_after_probation_minimum,
             application.salary_after_probation_maximum,
             job.id AS job_id, job.post_id
           FROM recruitment.applications application
           JOIN recruitment.job_posts job ON job.id = application.job_post_id
           WHERE application.id = $1 AND application.organization_id = $2
             AND job.organization_id = $2
           FOR UPDATE OF application, job`,
          [required(input.applicationId, "Candidate application"), input.organizationId]
        )
        const application = result.rows[0]
        if (!application) throw new Error("Candidate application was not found.")
        if (application.status !== "Approved" || application.willing_to_join !== true || !application.joining_date) {
          throw new Error("Only an accepted pending appointment can be corrected.")
        }
        if (application.joining_date !== input.previousJoiningDate) {
          throw new Error("The joining date has changed. Refresh and try again.")
        }
        const posts = await client.query<{
          id: string; status: string; employee_code: string | null; appointed_application_id: string | null;
        }>(
          `SELECT post.id, post.status, post.employee_code, post.appointed_application_id
           FROM recruitment.posts post WHERE post.organization_id = $2 AND (
             post.appointed_application_id = $1 OR post.id = $3::uuid OR post.id IN (
               SELECT link.post_id FROM recruitment.combined_role_posts link
               JOIN recruitment.posts primary_post ON primary_post.combined_role_id = link.combined_role_id
               WHERE primary_post.id = $3::uuid AND primary_post.organization_id = $2
             )
           ) ORDER BY post.id FOR UPDATE OF post`,
          [application.id, input.organizationId, application.post_id]
        )
        const reservations = await client.query<{ post_id: string; application_id: string | null }>(
          `SELECT post_id, application_id FROM recruitment.post_replacements
           WHERE organization_id = $1 AND status = 'Pending'
             AND (application_id = $2 OR post_id = ANY($3::uuid[]))
           ORDER BY post_id FOR UPDATE`,
          [input.organizationId, application.id, posts.rows.map((post) => post.id)]
        )
        const pendingReplacement = reservations.rows.length > 0
        if (!posts.rows.length || !posts.rows.some((post) => post.id === application.post_id) ||
          (pendingReplacement ? (
            reservations.rows.length !== posts.rows.length ||
            reservations.rows.some((row) => row.application_id !== application.id ||
              !posts.rows.some((post) => post.id === row.post_id && post.status === "Resigned"))
          ) : posts.rows.some((post) => post.status !== "Appointed" ||
            optional(post.employee_code) || post.appointed_application_id !== application.id))) {
          throw new Error("The employee has joined or the original appointment is no longer reserved. No appointment details were changed.")
        }
        const revisedOffer = await insertOfferRevision(client, {
          ...input, joiningDate, reason,
          salary: terms.salaryBeforeProbation!,
          details: { ...input.details,
            salaryAfterProbationMinimum: terms.salaryAfterProbationMinimum!,
            salaryAfterProbationMaximum: terms.salaryAfterProbationMaximum! },
        })
        await client.query(
          `UPDATE recruitment.applications SET joining_date = $1::date,
             salary_before_probation = $5, salary_after_probation_minimum = $6,
             salary_after_probation_maximum = $7,
             updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
           WHERE id = $3 AND organization_id = $4`,
          [joiningDate, input.actorUserId ?? null, application.id, input.organizationId,
            terms.salaryBeforeProbation, terms.salaryAfterProbationMinimum, terms.salaryAfterProbationMaximum]
        )
        if (!pendingReplacement) await client.query(
          `UPDATE recruitment.posts SET joining_date = $1::date,
             updated_by_user_id = $2, updated_at = now(), row_version = row_version + 1
           WHERE id = ANY($3::uuid[]) AND organization_id = $4`,
          [joiningDate, input.actorUserId ?? null, posts.rows.map((post) => post.id), input.organizationId]
        )
        await client.query(
          `INSERT INTO recruitment.candidate_events (
             organization_id, candidate_id, job_post_id, application_id, event_type,
             title, notes, occurred_at, actor_user_id, source_system, source_table, source_id
           ) VALUES ($1,$2,$3,$4,'Appointment Corrected',
             'Appointment and offer corrected',$5,now(),$6,'mrm-dashboard','appointment-correction',$7)`,
          [input.organizationId, application.candidate_id, application.job_id, application.id,
            `${application.joining_date} to ${joiningDate}. Offer ${revisedOffer.reference} replaces ${revisedOffer.previousReference}. ${reason}`, input.actorUserId ?? null, randomUUID()]
        )
        await audit(client, {
          ...input, eventType: "recruitment.application.appointment_corrected",
          beforeState: { joiningDate: application.joining_date,
            salaryBeforeProbation: application.salary_before_probation,
            salaryAfterProbationMinimum: application.salary_after_probation_minimum,
            salaryAfterProbationMaximum: application.salary_after_probation_maximum,
            letterId: input.previousLetterId },
          afterState: { ...terms, letterId: revisedOffer.id },
          metadata: { reason, postIds: posts.rows.map((post) => post.id), pendingReplacement },
          targetId: application.id, targetTable: "applications",
        })
        return { id: application.id, jobId: application.job_id, letterId: revisedOffer.id }
      })
    },

    async recordCandidateDidNotJoin(
      input: MutationContext & { applicationId: string; didNotJoinOn: string; reason: string }
    ) {
      const reason = required(input.reason, "Non-joining reason")
      const didNotJoinOn = required(input.didNotJoinOn, "Non-joining date")
      const date = new Date(`${didNotJoinOn}T00:00:00Z`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(didNotJoinOn) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== didNotJoinOn) {
        throw new Error("Enter a valid non-joining date.")
      }
      return transaction(pool, async (client) => {
        const applicationResult = await client.query<{
          id: string; candidate_id: string; candidate_name: string; job_id: string;
          post_id: string | null; status: string; willing_to_join: boolean | null;
          joining_date: string | null; job_status: string; today: string;
        }>(
          `SELECT application.id, application.candidate_id, candidate.name AS candidate_name,
             application.status, application.willing_to_join, application.joining_date::text,
             job.id AS job_id, job.post_id, job.status AS job_status,
             to_char(current_timestamp AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS today
           FROM recruitment.applications application
           JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
           JOIN recruitment.job_posts job ON job.id = application.job_post_id
           WHERE application.id = $1 AND application.organization_id = $2
             AND job.organization_id = $2
           FOR UPDATE OF application, job`,
          [required(input.applicationId, "Candidate application"), input.organizationId]
        )
        const application = applicationResult.rows[0]
        if (!application) throw new Error("Candidate application was not found.")
        if (application.status === "Did Not Join") throw new Error("Non-joining was already recorded for this application.")
        if (application.status !== "Approved" || application.willing_to_join !== true || !application.joining_date) {
          throw new Error("Only an accepted pending appointment can be marked Did Not Join.")
        }
        if (didNotJoinOn < application.joining_date) throw new Error("Non-joining date cannot precede the agreed joining date.")
        if (didNotJoinOn > application.today) throw new Error("Non-joining date cannot be in the future.")
        const posts = await client.query<{
          id: string; status: string; employee_name: string | null; employee_code: string | null;
          joining_date: string | null; appointed_application_id: string | null;
        }>(
          `SELECT post.id, post.status, post.employee_name, post.employee_code,
             post.joining_date::text, post.appointed_application_id
           FROM recruitment.posts post WHERE post.organization_id = $2 AND (
             post.appointed_application_id = $1 OR post.id = $3::uuid OR post.id IN (
               SELECT link.post_id FROM recruitment.combined_role_posts link
               JOIN recruitment.posts primary_post ON primary_post.combined_role_id = link.combined_role_id
               WHERE primary_post.id = $3::uuid AND primary_post.organization_id = $2
             )
           ) ORDER BY post.id FOR UPDATE OF post`, [application.id, input.organizationId, application.post_id]
        )
        const reservations = await client.query<{ post_id: string; application_id: string | null }>(
          `SELECT post_id, application_id FROM recruitment.post_replacements
           WHERE organization_id = $1 AND status = 'Pending'
             AND (application_id = $2 OR post_id = ANY($3::uuid[]))
           ORDER BY post_id FOR UPDATE`,
          [input.organizationId, application.id, posts.rows.map((post) => post.id)]
        )
        const pendingReplacement = reservations.rows.length > 0
        if (pendingReplacement && (
          !posts.rows.length || !posts.rows.some((post) => post.id === application.post_id) ||
          reservations.rows.length !== posts.rows.length ||
          reservations.rows.some((row) => row.application_id !== application.id ||
            !posts.rows.some((post) => post.id === row.post_id && post.status === "Resigned"))
        )) {
          throw new Error("The original replacement is no longer reserved for this application. No posts were changed.")
        }
        if (!pendingReplacement && posts.rows.some((post) => post.status === "Occupied" || optional(post.employee_code))) {
          throw new Error("This employee has already joined; use the employee departure workflow.")
        }
        if (!pendingReplacement && (!posts.rows.length || !posts.rows.some((post) => post.id === application.post_id) || posts.rows.some((post) => post.status !== "Appointed" || post.appointed_application_id !== application.id))) {
          throw new Error("The original appointment is no longer reserved for this application. No posts were changed.")
        }
        const postIds = posts.rows.map((post) => post.id)
        if (pendingReplacement) {
          await client.query(
            `UPDATE recruitment.post_replacements SET status = 'Cancelled',
               completed_at = now(), updated_by_user_id = $3
             WHERE organization_id = $1 AND application_id = $2 AND status = 'Pending'`,
            [input.organizationId, application.id, input.actorUserId ?? null]
          )
        } else await client.query(
          `UPDATE recruitment.posts SET status = 'Vacant', employee_name = NULL, employee_code = NULL,
             joining_date = NULL, last_working_date = NULL, appointed_application_id = NULL,
             updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
           WHERE id = ANY($2::uuid[]) AND organization_id = $3`,
          [input.actorUserId ?? null, postIds, input.organizationId]
        )
        await client.query(
          `UPDATE recruitment.applications SET status = 'Did Not Join', did_not_join_on = $1::date,
             did_not_join_reason = $2, interview_at = NULL, planned_round = NULL,
             updated_by_user_id = $3, updated_at = now(), row_version = row_version + 1
           WHERE id = $4 AND organization_id = $5`,
          [didNotJoinOn, reason, input.actorUserId ?? null, application.id, input.organizationId]
        )
        await client.query(
          `UPDATE recruitment.job_posts SET status = 'Open', closed_on = NULL,
             updated_by_user_id = $1, updated_at = now(), row_version = row_version + 1
           WHERE id = $2 AND organization_id = $3`,
          [input.actorUserId ?? null, application.job_id, input.organizationId]
        )
        await client.query(
          `INSERT INTO recruitment.candidate_events (
             organization_id, candidate_id, job_post_id, application_id, event_type, title,
             notes, occurred_at, actor_user_id, source_system, source_table, source_id
           ) VALUES ($1,$2,$3,$4,'Did Not Join',$5,$6,
             ($7::date::timestamp AT TIME ZONE 'Asia/Kolkata'),$8,'mrm-dashboard','application-non-joining',$9)`,
          [input.organizationId, application.candidate_id, application.job_id, application.id,
            `${application.candidate_name} did not join; job reopened`, reason, didNotJoinOn,
            input.actorUserId ?? null, randomUUID()]
        )
        await audit(client, {
          ...input, eventType: "recruitment.application.did_not_join",
          beforeState: { application, posts: posts.rows },
          afterState: { status: "Did Not Join", didNotJoinOn, reason, releasedPostIds: postIds, jobStatus: "Open" },
          targetId: application.id, targetTable: "applications",
        })
        await audit(client, {
          ...input, eventType: "recruitment.job.reopened",
          beforeState: { status: application.job_status }, afterState: { status: "Open" },
          metadata: { applicationId: application.id, didNotJoinOn, reason, releasedPostIds: postIds },
          targetId: application.job_id, targetTable: "job_posts",
        })
        return { id: application.id, jobId: application.job_id, releasedPostCount: postIds.length }
      })
    },

    async reappointCandidateAppointment(
      input: MutationContext & CandidateAppointmentTermsInput & {
        applicationId: string
        joiningDate: string
        previousJoiningDate: string
        reason: string
      } & ({ previousLetterId: null } | {
        previousLetterId: string
        issuedOn: string
        details: Omit<OfferLetterDetails, "salaryAfterProbationMinimum" | "salaryAfterProbationMaximum">
        renderPdf: (letter: PreparedEmploymentLetter) => Promise<Uint8Array>
      })
    ) {
      const terms = candidateAppointmentTerms({ ...input, willingToJoin: true })
      const reason = required(input.reason, "Reason for reappointment")
      const joiningDate = required(input.joiningDate, "New joining date")
      const date = new Date(`${joiningDate}T00:00:00Z`)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== joiningDate) {
        throw new Error("Enter a valid new joining date.")
      }
      return transaction(pool, async (client) => {
        const result = await client.query<{
          id: string; candidate_id: string; job_id: string; post_id: string | null;
          status: string; joining_date: string | null; did_not_join_on: string | null;
          did_not_join_reason: string | null; job_status: string; today: string;
          salary_before_probation: string | null; salary_after_probation_minimum: string | null;
          salary_after_probation_maximum: string | null;
        }>(
          `SELECT application.id, application.candidate_id, application.status,
             application.joining_date::text, application.did_not_join_on::text,
             application.did_not_join_reason, application.salary_before_probation,
             application.salary_after_probation_minimum, application.salary_after_probation_maximum,
             job.id AS job_id, job.post_id, job.status AS job_status,
             to_char(current_timestamp AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS today
           FROM recruitment.applications application
           JOIN recruitment.job_posts job ON job.id = application.job_post_id
           WHERE application.id = $1 AND application.organization_id = $2
             AND job.organization_id = $2 FOR UPDATE OF application, job`,
          [required(input.applicationId, "Candidate application"), input.organizationId]
        )
        const application = result.rows[0]
        if (!application) throw new Error("Candidate application was not found.")
        if (application.status !== "Did Not Join" || !application.joining_date || !application.did_not_join_on) {
          throw new Error("Only an application recorded as Did Not Join can be reappointed.")
        }
        if (application.joining_date !== input.previousJoiningDate) {
          throw new Error("The previous joining date has changed. Refresh and try again.")
        }
        if (joiningDate < application.today || joiningDate <= application.did_not_join_on) {
          throw new Error("New joining date must be today or later and after the recorded non-joining date.")
        }
        if (application.job_status !== "Open" || !application.post_id) {
          throw new Error("The original job must be open with an available approved post before reappointment.")
        }
        const posts = await client.query<{
          id: string; status: string; employee_name: string | null; employee_code: string | null;
          appointed_application_id: string | null; last_working_date: string | null;
        }>(
          `SELECT post.id, post.status, post.employee_name, post.employee_code,
             post.appointed_application_id, post.last_working_date::text
           FROM recruitment.posts post WHERE post.organization_id = $1
             AND post.status <> 'Inactive' AND (post.id = $2::uuid OR post.id IN (
               SELECT link.post_id FROM recruitment.combined_role_posts link
               JOIN recruitment.posts primary_post ON primary_post.combined_role_id = link.combined_role_id
               WHERE primary_post.id = $2::uuid AND primary_post.organization_id = $1
             )) ORDER BY post.id FOR UPDATE OF post`,
          [input.organizationId, application.post_id]
        )
        const postIds = posts.rows.map((post) => post.id)
        const vacant = posts.rows.every((post) => post.status === "Vacant" &&
          !optional(post.employee_name) && !optional(post.employee_code) && !post.appointed_application_id)
        const outgoing = posts.rows[0]
        const resigned = posts.rows.every((post) => post.status === "Resigned" &&
          post.last_working_date && (optional(post.employee_name) || optional(post.employee_code)) &&
          post.employee_code === outgoing?.employee_code && post.employee_name === outgoing?.employee_name)
        if (!postIds.includes(application.post_id) || (!vacant && !resigned)) {
          throw new Error("The original vacancy is no longer available. No appointment details were changed.")
        }
        const reservations = await client.query(
          `SELECT id FROM recruitment.post_replacements WHERE organization_id = $1
             AND status = 'Pending' AND (application_id = $2 OR post_id = ANY($3::uuid[]))
           ORDER BY post_id FOR UPDATE`,
          [input.organizationId, application.id, postIds]
        )
        const joined = await client.query(
          `SELECT id FROM recruitment.employee_post_assignments
           WHERE organization_id = $1 AND application_id = $2
           UNION ALL SELECT id FROM recruitment.post_replacements
           WHERE organization_id = $1 AND application_id = $2 AND status = 'Joined' LIMIT 1`,
          [input.organizationId, application.id]
        )
        const otherAppointments = await client.query(
          `SELECT id FROM recruitment.applications
           WHERE organization_id = $1 AND job_post_id = $2 AND id <> $3
             AND ((candidate_id = $4 AND status IN ('Assigned', 'Hold', 'Interview'))
               OR (status = 'Approved' AND willing_to_join = true))
           ORDER BY id FOR UPDATE`,
          [input.organizationId, application.job_id, application.id, application.candidate_id]
        )
        if (reservations.rows.length || joined.rows.length || otherAppointments.rows.length) {
          throw new Error("The candidate has already joined or the vacancy is reserved by another appointment. No appointment details were changed.")
        }
        if (input.previousLetterId === null) {
          const existingOffer = await client.query(
            `SELECT id FROM recruitment.employment_letters
             WHERE organization_id = $1 AND application_id = $2 AND letter_type = 'offer'
             ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
            [input.organizationId, application.id]
          )
          if (existingOffer.rows.length) throw new Error("An Offer Letter now exists. Refresh and reopen reappointment.")
        }
        await client.query(
          `UPDATE recruitment.applications SET status = 'Approved', willing_to_join = NULL,
             did_not_join_on = NULL, did_not_join_reason = NULL
           WHERE id = $1 AND organization_id = $2`,
          [application.id, input.organizationId]
        )
        await completeCandidateAppointmentInTransaction(client, {
          ...input, applicationId: application.id, terms,
        })
        const revisedOffer = input.previousLetterId !== null ? await insertOfferRevision(client, {
          ...input, joiningDate, reason,
          salary: terms.salaryBeforeProbation!,
          details: { ...input.details, salaryAfterProbationMinimum: terms.salaryAfterProbationMinimum!,
            salaryAfterProbationMaximum: terms.salaryAfterProbationMaximum! },
        }) : null
        await client.query(
          `INSERT INTO recruitment.candidate_events (
             organization_id, candidate_id, job_post_id, application_id, event_type, title,
             notes, occurred_at, actor_user_id, source_system, source_table, source_id
           ) VALUES ($1,$2,$3,$4,'Reappointed','Candidate reappointed after non-joining',
             $5,now(),$6,'mrm-dashboard','application-reappointment',$7)`,
          [input.organizationId, application.candidate_id, application.job_id, application.id,
            `Did Not Join on ${application.did_not_join_on}: ${application.did_not_join_reason ?? "No reason recorded"}. New joining date ${joiningDate}. ${revisedOffer ? `Offer ${revisedOffer.reference} replaces ${revisedOffer.previousReference}. ` : ""}${reason}`,
            input.actorUserId ?? null, randomUUID()]
        )
        await audit(client, {
          ...input, eventType: "recruitment.application.reappointed", reason,
          beforeState: application,
          afterState: { ...terms, status: "Approved", didNotJoinOn: null,
            didNotJoinReason: null, letterId: revisedOffer?.id ?? null },
          metadata: { postIds, previousLetterId: input.previousLetterId },
          targetId: application.id, targetTable: "applications",
        })
        return { id: application.id, jobId: application.job_id, letterId: revisedOffer?.id ?? null }
      })
    },

    async withdrawCandidateApplication(
      input: MutationContext & { applicationId: string; reason: string }
    ) {
      return transaction(pool, async (client) => {
        const applicationId = required(
          input.applicationId,
          "Candidate application"
        )
        const reason = required(input.reason, "Withdrawal reason")
        const beforeResult = await client.query<{
          candidate_id: string
          candidate_name: string
          id: string
          job_id: string
          job_title: string
          status: string
        }>(
          `
            SELECT application.id, application.status,
              candidate.id AS candidate_id,
              candidate.name AS candidate_name,
              job.id AS job_id, job.title AS job_title
            FROM recruitment.applications application
            JOIN recruitment.candidates candidate
              ON candidate.id = application.candidate_id
            JOIN recruitment.job_posts job
              ON job.id = application.job_post_id
            WHERE application.id = $1
              AND application.organization_id = $2
            FOR UPDATE OF application
          `,
          [applicationId, input.organizationId]
        )
        const before = beforeResult.rows[0]
        if (!before) throw new Error("Candidate application was not found.")
        if (!isActiveRecruitmentApplicationStatus(before.status)) {
          throw new Error(
            "Only an active candidate application can be withdrawn."
          )
        }
        const afterResult = await client.query<{
          id: string
          status: string
        }>(
          `
            UPDATE recruitment.applications
            SET status = 'Withdrawn', interview_at = NULL,
              planned_round = NULL, updated_by_user_id = $1,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $2 AND organization_id = $3
            RETURNING id, status
          `,
          [input.actorUserId ?? null, applicationId, input.organizationId]
        )
        const candidateEvent = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.candidate_events (
              organization_id, candidate_id, job_post_id, application_id,
              event_type, title, notes, actor_user_id, source_system,
              source_table, source_id
            )
            VALUES ($1, $2, $3, $4, 'Candidate Withdrawal', $5, $6, $7,
              'mrm-dashboard', 'application-withdrawals', $8)
            RETURNING id
          `,
          [
            input.organizationId,
            before.candidate_id,
            before.job_id,
            applicationId,
            `Withdrew from ${before.job_title}`,
            reason,
            input.actorUserId ?? null,
            randomUUID(),
          ]
        )
        await audit(client, {
          ...input,
          afterState: afterResult.rows[0],
          beforeState: { id: before.id, status: before.status },
          eventType: "recruitment.application.withdrawn",
          metadata: {
            candidateEventId: candidateEvent.rows[0]!.id,
            candidateId: before.candidate_id,
            candidateName: before.candidate_name,
            jobId: before.job_id,
          },
          reason,
          targetId: applicationId,
          targetTable: "applications",
        })
        return afterResult.rows[0]!
      })
    },

    async logCandidateEvent(
      input: MutationContext & {
        candidateId: string
        eventType?: string | null
        notes?: string | null
        title: string
      }
    ) {
      return transaction(pool, async (client) => {
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.candidate_events (
              organization_id, candidate_id, event_type, title, notes,
              actor_user_id, source_system, source_table, source_id
            )
            SELECT $1, id, $2, $3, $4, $5,
              'mrm-dashboard', 'events', $6
            FROM recruitment.candidates
            WHERE id = $7 AND organization_id = $1
            RETURNING id
          `,
          [
            input.organizationId,
            optional(input.eventType) ?? "Conversation",
            required(input.title, "Conversation title"),
            optional(input.notes),
            input.actorUserId ?? null,
            randomUUID(),
            required(input.candidateId, "Candidate"),
          ]
        )
        if (!result.rows[0]) throw new Error("Candidate was not found.")
        await audit(client, {
          ...input,
          eventType: "recruitment.candidate_event.logged",
          targetId: result.rows[0].id,
          targetTable: "candidate_events",
        })
        return result.rows[0]
      })
    },

    async updateCandidateEvent(
      input: MutationContext & {
        eventId: string
        eventType?: string | null
        notes?: string | null
        title: string
      }
    ) {
      return transaction(pool, async (client) => {
        const eventId = required(input.eventId, "Conversation log")
        const before = await client.query<
          Record<string, unknown> & { id: string }
        >(
          `
            SELECT * FROM recruitment.candidate_events
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [eventId, input.organizationId]
        )
        if (!before.rows[0]) {
          throw new Error("Conversation log was not found.")
        }
        const after = await client.query<
          Record<string, unknown> & { id: string }
        >(
          `
            UPDATE recruitment.candidate_events
            SET event_type = $1, title = $2, notes = $3
            WHERE id = $4 AND organization_id = $5
            RETURNING *
          `,
          [
            optional(input.eventType) ?? "Conversation",
            required(input.title, "Conversation title"),
            optional(input.notes),
            eventId,
            input.organizationId,
          ]
        )
        await audit(client, {
          ...input,
          afterState: after.rows[0],
          beforeState: before.rows[0],
          eventType: "recruitment.candidate_event.updated",
          targetId: eventId,
          targetTable: "candidate_events",
        })
        return after.rows[0]!
      })
    },

    async deleteCandidateEvent(input: MutationContext & { eventId: string }) {
      return transaction(pool, async (client) => {
        const eventId = required(input.eventId, "Conversation log")
        const deleted = await client.query<{
          deleted_event: Record<string, unknown> & { id: string }
        }>(
          `
            SELECT recruitment.delete_candidate_event($1, $2)
              AS deleted_event
          `,
          [input.organizationId, eventId]
        )
        const deletedEvent = deleted.rows[0]?.deleted_event
        if (!deletedEvent) {
          throw new Error("Conversation log was not found.")
        }
        await audit(client, {
          ...input,
          beforeState: deletedEvent,
          eventType: "recruitment.candidate_event.deleted",
          targetId: eventId,
          targetTable: "candidate_events",
        })
        return { id: eventId }
      })
    },

    async scheduleInterview(
      input: MutationContext & {
        applicationId: string
        interviewAt: string
        roundName: string
      }
    ) {
      return transaction(pool, async (client) => {
        const applicationResult = await client.query<{
          id: string
          status: string
        }>(
          `
            SELECT id, status
            FROM recruitment.applications
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [
            required(input.applicationId, "Candidate application"),
            input.organizationId,
          ]
        )
        const application = applicationResult.rows[0]
        if (!application) {
          throw new Error("Candidate application was not found.")
        }
        if (!isActiveRecruitmentApplicationStatus(application.status)) {
          throw new Error(
            "This candidate application is closed. Create a new application before scheduling another interview."
          )
        }
        const historyResult = await client.query<{
          round_name: string
          scheduled_at: string | null
          status: string
        }>(
          `
            SELECT round_name, status, scheduled_at::text
            FROM recruitment.interviews
            WHERE application_id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [application.id, input.organizationId]
        )
        const nextRound = nextRecruitmentInterviewRound(
          historyResult.rows.map((row) => ({
            roundName: row.round_name,
            status: row.status,
          }))
        )
        if (!nextRound) {
          throw new Error("All three interview rounds are already approved.")
        }
        const selectedRound = required(input.roundName, "Interview round")
        if (
          canonicalRecruitmentInterviewRound(selectedRound) !== nextRound.name
        ) {
          throw new Error(`The next required round is ${nextRound.name}.`)
        }
        const interviewAt = required(
          input.interviewAt,
          "Interview date and time"
        )
        const result = await client.query<{ id: string }>(
          `
            UPDATE recruitment.applications
            SET interview_at = $1::timestamptz, planned_round = $2,
              status = 'Interview', updated_by_user_id = $3,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $4 AND organization_id = $5
            RETURNING id
          `,
          [
            interviewAt,
            nextRound.name,
            input.actorUserId ?? null,
            application.id,
            input.organizationId,
          ]
        )
        const updatedApplication = result.rows[0]!
        const scheduledInterview = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.interviews (
              organization_id, application_id, round_name, status,
              scheduled_at, created_by_user_id, updated_by_user_id,
              source_system, source_table, source_id
            )
            VALUES ($1, $2, $3, 'Scheduled', $4::timestamptz, $5, $5,
              'mrm-dashboard', 'interview-schedules', $6)
            ON CONFLICT (application_id, round_name) DO UPDATE SET
              scheduled_at = EXCLUDED.scheduled_at,
              -- Rescheduling a held round reopens it; otherwise it hides from the schedule.
              status = 'Scheduled',
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              updated_at = now(),
              row_version = recruitment.interviews.row_version + 1
            RETURNING id
          `,
          [
            input.organizationId,
            updatedApplication.id,
            nextRound.name,
            interviewAt,
            input.actorUserId ?? null,
            randomUUID(),
          ]
        )
        await audit(client, {
          ...input,
          eventType: "recruitment.interview.scheduled",
          metadata: {
            interviewId: scheduledInterview.rows[0]?.id,
            scheduledAt: interviewAt,
            previousScheduledAt:
              historyResult.rows.find(
                (row) =>
                  canonicalRecruitmentInterviewRound(row.round_name) ===
                  nextRound.name
              )?.scheduled_at ?? null,
            rescheduled: historyResult.rows.some(
              (row) =>
                canonicalRecruitmentInterviewRound(row.round_name) ===
                nextRound.name
            ),
          },
          targetId: updatedApplication.id,
          targetTable: "applications",
        })
        return updatedApplication
      })
    },

    async recordInterview(
      input: MutationContext & {
        applicationId: string
        comments?: string | null
        interviewerName?: string | null
        questionScores: Record<string, unknown>
        roundName: string
        status: "Approved" | "Hold" | "Rejected"
      }
    ) {
      return transaction(pool, async (client) => {
        const applicationResult = await client.query<{
          id: string
          status: string
        }>(
          `
            SELECT id, status
            FROM recruitment.applications
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [
            required(input.applicationId, "Candidate application"),
            input.organizationId,
          ]
        )
        const application = applicationResult.rows[0]
        if (!application) {
          throw new Error("Candidate application was not found.")
        }
        if (!isActiveRecruitmentApplicationStatus(application.status)) {
          throw new Error(
            "This candidate application is closed. Create a new application before recording another interview."
          )
        }
        const historyResult = await client.query<{
          round_name: string
          scheduled_at: string | null
          status: string
        }>(
          `
            SELECT round_name, status, scheduled_at::text
            FROM recruitment.interviews
            WHERE application_id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [application.id, input.organizationId]
        )
        const nextRound = nextRecruitmentInterviewRound(
          historyResult.rows.map((row) => ({
            roundName: row.round_name,
            status: row.status,
          }))
        )
        if (!nextRound) {
          throw new Error("All three interview rounds are already approved.")
        }
        if (required(input.roundName, "Interview round") !== nextRound.name) {
          throw new Error(`The next required round is ${nextRound.name}.`)
        }
        const scheduledInterview = historyResult.rows.find(
          (interview) =>
            interview.round_name === nextRound.name &&
            interview.status === "Scheduled" &&
            interview.scheduled_at !== null
        )
        if (!scheduledInterview) {
          throw new Error(
            `${nextRound.name} must be scheduled before scoring is allowed.`
          )
        }
        const assessment = scoreRecruitmentInterview(
          nextRound.name,
          input.questionScores
        )
        const finalApproval =
          input.status === "Approved" && nextRound.name === "HR Round"
        const result = await client.query<{ id: string }>(
          `
            INSERT INTO recruitment.interviews (
              organization_id, application_id, round_name, status,
              interviewer_name, scores, comments, joining_date,
              created_by_user_id, updated_by_user_id, source_system,
              source_table, source_id
            )
            VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7,
              migration.try_date($8), $9, $9, 'mrm-dashboard',
              'interviews', $10)
            ON CONFLICT (application_id, round_name) DO UPDATE SET
              status = EXCLUDED.status,
              interviewer_name = EXCLUDED.interviewer_name,
              scores = EXCLUDED.scores, comments = EXCLUDED.comments,
              joining_date = EXCLUDED.joining_date,
              updated_by_user_id = EXCLUDED.updated_by_user_id,
              updated_at = now(),
              row_version = recruitment.interviews.row_version + 1
            RETURNING id
          `,
          [
            input.organizationId,
            application.id,
            nextRound.name,
            input.status,
            optionalProperCase(input.interviewerName),
            JSON.stringify({
              overall: assessment.overall,
              questions: assessment.questionScores,
            }),
            optional(input.comments),
            null,
            input.actorUserId ?? null,
            randomUUID(),
          ]
        )
        const recordedInterview = result.rows[0]!
        await client.query(
          `
            UPDATE recruitment.applications
            SET status = $1, updated_by_user_id = $2,
              updated_at = now(), row_version = row_version + 1
            WHERE id = $3 AND organization_id = $4
          `,
          [
            finalApproval
              ? "Approved"
              : input.status === "Approved"
                ? "Interview"
                : input.status,
            input.actorUserId ?? null,
            input.applicationId,
            input.organizationId,
          ]
        )
        await audit(client, {
          ...input,
          eventType: "recruitment.interview.recorded",
          metadata: { finalApproval },
          targetId: recordedInterview.id,
          targetTable: "interviews",
        })
        return recordedInterview
      })
    },

    async updateInterviewRound(
      input: MutationContext & {
        comments?: string | null
        interviewAt: string
        interviewId: string
        interviewerName: string
        questionScores: Record<string, unknown>
        status?: "Approved" | "Hold" | "Rejected"
      }
    ) {
      return transaction(pool, async (client) => {
        const interviewId = required(input.interviewId, "Interview round")
        const before = await client.query<
          Record<string, unknown> & {
            application_id: string
            id: string
            round_name: string
            status: string
          }
        >(
          `
            SELECT *
            FROM recruitment.interviews
            WHERE id = $1 AND organization_id = $2
            FOR UPDATE
          `,
          [interviewId, input.organizationId]
        )
        const interview = before.rows[0]
        if (!interview) throw new Error("Interview round was not found.")
        if (interview.status === "Scheduled") {
          throw new Error(
            "Record the interview outcome before editing its assessment."
          )
        }
        const assessment = scoreRecruitmentInterview(
          interview.round_name,
          input.questionScores
        )
        const nextStatus = input.status ?? interview.status
        if (!["Approved", "Hold", "Rejected"].includes(nextStatus)) {
          throw new Error("Interview decision is invalid.")
        }
        const decisionChanged = nextStatus !== interview.status
        if (decisionChanged) {
          const application = await client.query<{
            willing_to_join: boolean | null
          }>(
            `
              SELECT willing_to_join
              FROM recruitment.applications
              WHERE id = $1 AND organization_id = $2
              FOR UPDATE
            `,
            [interview.application_id, input.organizationId]
          )
          const currentApplication = application.rows[0]
          if (!currentApplication) {
            throw new Error("Candidate application was not found.")
          }
          if (currentApplication.willing_to_join !== null) {
            throw new Error(
              "Interview decision cannot change after appointment details are completed."
            )
          }
          const targetRound = canonicalRecruitmentInterviewRound(
            interview.round_name
          )
          const targetRoundIndex = recruitmentInterviewRounds.findIndex(
            (round) => round.name === targetRound
          )
          const otherRounds = await client.query<{
            id: string
            round_name: string
          }>(
            `
              SELECT id, round_name
              FROM recruitment.interviews
              WHERE application_id = $1 AND organization_id = $2
                AND id <> $3
              FOR UPDATE
            `,
            [interview.application_id, input.organizationId, interviewId]
          )
          const hasLaterRound = otherRounds.rows.some((round) => {
            const canonical = canonicalRecruitmentInterviewRound(
              round.round_name
            )
            return (
              targetRoundIndex >= 0 &&
              recruitmentInterviewRounds.findIndex(
                (definition) => definition.name === canonical
              ) > targetRoundIndex
            )
          })
          if (hasLaterRound) {
            throw new Error(
              "Only the latest interview round decision can be changed."
            )
          }
        }
        const after = await client.query<
          Record<string, unknown> & { id: string }
        >(
          `
            UPDATE recruitment.interviews
            SET scheduled_at = $1::timestamptz,
              interviewer_name = $2, scores = $3::jsonb, comments = $4,
              status = $5, updated_by_user_id = $6, updated_at = now(),
              row_version = row_version + 1
            WHERE id = $7 AND organization_id = $8
            RETURNING *
          `,
          [
            required(input.interviewAt, "Interview date and time"),
            requiredProperCase(input.interviewerName, "Interviewer"),
            JSON.stringify({
              overall: assessment.overall,
              questions: assessment.questionScores,
            }),
            optional(input.comments),
            nextStatus,
            input.actorUserId ?? null,
            interviewId,
            input.organizationId,
          ]
        )
        if (decisionChanged) {
          const applicationStatus =
            nextStatus === "Approved"
              ? canonicalRecruitmentInterviewRound(interview.round_name) ===
                "HR Round"
                ? "Approved"
                : "Interview"
              : nextStatus
          await client.query(
            `
              UPDATE recruitment.applications
              SET status = $1, updated_by_user_id = $2,
                updated_at = now(), row_version = row_version + 1
              WHERE id = $3 AND organization_id = $4
            `,
            [
              applicationStatus,
              input.actorUserId ?? null,
              interview.application_id,
              input.organizationId,
            ]
          )
        }
        await audit(client, {
          ...input,
          afterState: after.rows[0],
          beforeState: interview,
          eventType: "recruitment.interview.updated",
          metadata: { decisionChanged },
          targetId: interviewId,
          targetTable: "interviews",
        })
        return after.rows[0]!
      })
    },
  }
}
