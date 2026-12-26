import type { PoolClient } from "pg"
import { createHash, randomUUID } from "node:crypto"

import {
  prepareEmploymentLetter,
  type AppointmentLetterDetails,
  type EmploymentLetterRequest,
  type EmploymentLetterType,
  type ExperienceLetterDetails,
  type OfferLetterDetails,
  type RelievingLetterDetails,
  type IncrementLetterDetails,
  type PreparedEmploymentLetter,
} from "./recruitment-employment-letters"
import {
  repositoryPool,
  withTransaction,
  type RepositoryPoolOptions,
} from "./postgres-runtime"

export type RecruitmentEmploymentLetterRow = {
  applicationId: string | null
  department: string
  designation: string
  details: Record<string, unknown>
  employeeCode: string | null
  employeeName: string
  fileAvailable: boolean
  id: string
  issuedOn: string
  joiningDate: string
  lastWorkingDate: string | null
  letterType: EmploymentLetterType
  postCode: string | null
  postId: string | null
  referenceNumber: string
  supersedesLetterId: string | null
}

type Context = {
  actorUserId?: string | null
  organizationId: string
}

async function combinedEmploymentIdentity(
  client: PoolClient,
  organizationId: string,
  scope: { applicationId: string } | {
    postId: string
    employeeCode?: string
    joiningDate?: string
  }
) {
  const scopeFilter =
    "applicationId" in scope
      ? `EXISTS (
         SELECT 1 FROM recruitment.applications application
         JOIN recruitment.job_posts job ON job.id = application.job_post_id
           AND job.organization_id = application.organization_id
         WHERE application.id = $1 AND application.organization_id = post.organization_id
           AND job.post_id = post.id AND job.vacancy_code = combined.vacancy_code
       )`
      : `post.id = $1 AND post.status = 'Occupied' AND member.status = 'Occupied'
       AND lower(btrim(member.employee_code)) = lower(btrim(post.employee_code))
       AND ($3::text IS NULL OR lower(btrim(post.employee_code)) = lower(btrim($3)))
       AND ($4::date IS NULL OR post.joining_date = $4::date)`
  const result = await client.query<{
    designation: string
    department: string
  }>(
    `SELECT designation.name AS designation,
       coalesce(department.name, '') AS department
     FROM recruitment.posts post
     JOIN recruitment.combined_roles combined ON combined.id = post.combined_role_id
       AND combined.organization_id = post.organization_id
       AND combined.status = 'Active'
     JOIN recruitment.combined_role_posts link ON link.combined_role_id = combined.id
     JOIN recruitment.posts member ON member.id = link.post_id
       AND member.organization_id = post.organization_id
       AND member.status <> 'Inactive'
     JOIN recruitment.designations designation ON designation.id = member.designation_id
     LEFT JOIN recruitment.departments department ON department.id = member.department_id
     WHERE post.organization_id = $2 AND ${scopeFilter}
     ORDER BY link.is_primary DESC, member.post_code, member.id`,
    "applicationId" in scope
      ? [scope.applicationId, organizationId]
      : [scope.postId, organizationId, scope.employeeCode ?? null, scope.joiningDate ?? null]
  )
  if (!result.rows.length) return null
  return {
    combinedPosts: true as const,
    designation: result.rows
      .map(({ designation, department }) =>
        department ? `${designation} (${department})` : designation
      )
      .join(" & "),
    department: [...new Set(result.rows.map((row) => row.department))]
      .filter(Boolean)
      .join(" & "),
  }
}

export async function insertOfferRevision(
  client: PoolClient,
  input: Context & {
    applicationId: string
    previousLetterId: string
    joiningDate: string
    salary: number
    details: OfferLetterDetails
    issuedOn: string
    reason: string
    renderPdf: (letter: PreparedEmploymentLetter) => Promise<Uint8Array>
  }
) {
  const result = await client.query<{
    id: string
    post_id: string | null
    employee_name: string
    department: string
    designation: string
    reference_number: string
  }>(
    `SELECT id, post_id, employee_name, department, designation, reference_number
     FROM recruitment.employment_letters
     WHERE organization_id = $1 AND application_id = $2 AND letter_type = 'offer'
     ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
    [input.organizationId, input.applicationId]
  )
  const previous = result.rows[0]
  if (!previous || previous.id !== input.previousLetterId) {
    throw new Error(
      "The offer has changed. Refresh and reopen Edit Appointment & Offer."
    )
  }
  const combinedIdentity = await combinedEmploymentIdentity(
    client,
    input.organizationId,
    { applicationId: input.applicationId }
  )
  const sequence = await client.query<{ value: string }>(
    "SELECT nextval('recruitment.employment_letter_reference_seq')::text AS value"
  )
  const letter = prepareEmploymentLetter({
    type: "offer",
    applicationStatus: "Approved",
    willingToJoin: true,
    identity: {
      combinedPosts: combinedIdentity?.combinedPosts,
      employeeName: previous.employee_name,
      employeeCode: null,
      department: combinedIdentity?.department ?? previous.department,
      designation: combinedIdentity?.designation ?? previous.designation,
      joiningDate: input.joiningDate,
    },
    details: input.details,
    issuedOn: input.issuedOn,
    ordinal: Number(sequence.rows[0]!.value),
    salary: input.salary,
  })
  const bytes = Buffer.from(await input.renderPdf(letter))
  if (!bytes.length)
    throw new Error("The revised Offer Letter PDF could not be generated.")
  const stored = await client.query<{ id: string }>(
    `INSERT INTO recruitment.employment_letters (
       organization_id, letter_type, application_id, post_id, employee_name,
       employee_code, designation, department, joining_date, reference_number,
       issued_on, details, pdf_bytes, pdf_file_name, pdf_sha256, generated_at,
       created_by_user_id, updated_by_user_id, source_system, source_table, source_id,
       supersedes_letter_id
     ) VALUES ($1,'offer',$2,$3,$4,NULL,$5,$6,$7::date,$8,$9::date,$10,
       $11,$12,$13,now(),$14,$14,'mrm-dashboard','employment_letters',$15,$16)
     RETURNING id`,
    [
      input.organizationId,
      input.applicationId,
      previous.post_id,
      letter.identity.employeeName,
      letter.identity.designation,
      letter.identity.department,
      letter.identity.joiningDate,
      letter.reference,
      letter.issuedOn,
      JSON.stringify({
        ...letter.details,
        salaryBeforeProbation: letter.salary,
        supersedesLetterId: previous.id,
        supersedesReference: previous.reference_number,
        correctionReason: input.reason,
      }),
      bytes,
      `${letter.reference}-offer-letter.pdf`,
      createHash("sha256").update(bytes).digest("hex"),
      input.actorUserId ?? null,
      `${input.organizationId}:offer:${input.applicationId}:revision:${previous.id}`,
      previous.id,
    ]
  )
  return {
    id: stored.rows[0]!.id,
    reference: letter.reference,
    previousReference: previous.reference_number,
  }
}

export type IssueEmploymentLetterInput =
  | (Context & {
      applicationId: string
      details: Omit<
        OfferLetterDetails,
        "salaryAfterProbationMinimum" | "salaryAfterProbationMaximum"
      >
      issuedOn: string
      type: "offer"
    })
  | (Context & {
      details: AppointmentLetterDetails
      issuedOn: string
      postId: string
      type: "appointment"
    })
  | (Context & {
      assignmentId: string
      details: ExperienceLetterDetails
      issuedOn: string
      type: "experience"
    })
  | (Context & {
      assignmentId: string
      details: Omit<RelievingLetterDetails, "probationEndedOn">
      issuedOn: string
      type: "relieving"
    })
  | (Context & {
      details: IncrementLetterDetails
      issuedOn: string
      postId: string
      type: "increment"
    })

export type PreparedEmploymentLetterRecord = {
  applicationId: string | null
  id: string
  letter: PreparedEmploymentLetter
  postId: string | null
}

function required(value: string, label: string) {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}

function ordinal(reference: string) {
  const value = Number(reference.split("-").at(-1))
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("Employment Letter reference is invalid.")
  }
  return value
}

// An offer belongs to its candidate application, not the post's outgoing employee.
const registerEmployeeCode = `CASE WHEN letter.letter_type = 'offer' THEN
  coalesce(
    (SELECT replacement.employee_code FROM recruitment.post_replacements replacement
     WHERE replacement.organization_id = letter.organization_id
       AND replacement.application_id = letter.application_id
       AND replacement.status = 'Joined'
     ORDER BY replacement.completed_at DESC, replacement.id LIMIT 1),
    (SELECT assigned.employee_code FROM recruitment.posts assigned
     WHERE assigned.organization_id = letter.organization_id
       AND assigned.appointed_application_id = letter.application_id
       AND assigned.status IN ('Occupied', 'Resigned')
     ORDER BY assigned.post_code LIMIT 1)
  ) ELSE letter.employee_code END`

export function createRecruitmentEmploymentLetterRepository(
  options: RepositoryPoolOptions
) {
  const { close, pool } = repositoryPool(options)

  async function nextOrdinal(client: PoolClient) {
    const result = await client.query<{ value: string }>(
      "SELECT nextval('recruitment.employment_letter_reference_seq')::text AS value"
    )
    return Number(result.rows[0]!.value)
  }

  async function existingReference(client: PoolClient, sourceId: string) {
    const result = await client.query<{ reference_number: string }>(
      `SELECT reference_number FROM recruitment.employment_letters
       WHERE source_system = 'mrm-dashboard'
         AND source_table = 'employment_letters' AND source_id = $1
       FOR UPDATE`,
      [sourceId]
    )
    return result.rows[0]?.reference_number ?? null
  }

  async function listOffers(
    organizationId: string,
    scope: { column: "candidate_id" | "job_post_id"; id: string }
  ): Promise<RecruitmentEmploymentLetterRow[]> {
    const result = await pool.query<{
      application_id: string
      department: string
      designation: string
      details: unknown
      employee_code: string | null
      employee_name: string
      file_available: boolean
      id: string
      issued_on: string
      joining_date: string
      last_working_date: string | null
      letter_type: "offer"
      post_code: string | null
      post_id: string | null
      reference_number: string
      supersedes_letter_id: string | null
    }>(
      `SELECT letter.id, letter.letter_type, letter.application_id,
           letter.post_id, letter.employee_name, ${registerEmployeeCode} AS employee_code,
           letter.designation, letter.department, letter.joining_date::text,
           letter.last_working_date::text, letter.reference_number,
           letter.issued_on::text, letter.details, letter.supersedes_letter_id, post.post_code,
           (letter.pdf_bytes IS NOT NULL) AS file_available
         FROM recruitment.employment_letters letter
         JOIN recruitment.applications application
           ON application.id = letter.application_id
          AND application.organization_id = letter.organization_id
         LEFT JOIN recruitment.posts post ON post.id = letter.post_id
         WHERE letter.organization_id = $1
           AND application.${scope.column} = $2
           AND letter.letter_type = 'offer'
         ORDER BY letter.created_at DESC, letter.id DESC`,
      [organizationId, required(scope.id, "Offer Letter Scope")]
    )
    return result.rows.map((row) => ({
      applicationId: row.application_id,
      department: row.department,
      designation: row.designation,
      details:
        row.details && typeof row.details === "object"
          ? (row.details as Record<string, unknown>)
          : {},
      employeeCode: row.employee_code,
      employeeName: row.employee_name,
      fileAvailable: row.file_available,
      id: row.id,
      issuedOn: row.issued_on,
      joiningDate: row.joining_date,
      lastWorkingDate: row.last_working_date,
      letterType: row.letter_type,
      postCode: row.post_code,
      postId: row.post_id,
      referenceNumber: row.reference_number,
      supersedesLetterId: row.supersedes_letter_id ?? null,
    }))
  }

  return {
    close,

    async get(letterId: string, organizationId: string) {
      const result = await pool.query<{
        id: string
        letter_type: EmploymentLetterType
      }>(
        `SELECT id, letter_type FROM recruitment.employment_letters
         WHERE id = $1 AND organization_id = $2`,
        [required(letterId, "Employment Letter"), organizationId]
      )
      const row = result.rows[0]
      return row ? { id: row.id, letterType: row.letter_type } : null
    },

    async getPdf(letterId: string, organizationId: string) {
      const result = await pool.query<{
        file_name: string
        pdf_bytes: Buffer
      }>(
        `SELECT pdf_file_name AS file_name, pdf_bytes
         FROM recruitment.employment_letters
         WHERE id = $1 AND organization_id = $2 AND pdf_bytes IS NOT NULL`,
        [required(letterId, "Employment Letter"), organizationId]
      )
      const row = result.rows[0]
      if (!row) throw new Error("Employment Letter PDF was not found.")
      return { bytes: row.pdf_bytes, fileName: row.file_name }
    },

    async list(
      organizationId: string
    ): Promise<RecruitmentEmploymentLetterRow[]> {
      const result = await pool.query<{
        application_id: string | null
        department: string
        designation: string
        details: unknown
        employee_code: string | null
        employee_name: string
        file_available: boolean
        id: string
        issued_on: string
        joining_date: string
        last_working_date: string | null
        letter_type: EmploymentLetterType
        post_code: string | null
        post_id: string | null
        reference_number: string
        supersedes_letter_id: string | null
      }>(
        `SELECT letter.id, letter.letter_type, letter.application_id,
           letter.post_id, letter.employee_name, ${registerEmployeeCode} AS employee_code,
           letter.designation, letter.department, letter.joining_date::text,
           letter.last_working_date::text, letter.reference_number,
           letter.issued_on::text, letter.details, letter.supersedes_letter_id, post.post_code,
           (letter.pdf_bytes IS NOT NULL) AS file_available
         FROM recruitment.employment_letters letter
         LEFT JOIN recruitment.posts post ON post.id = letter.post_id
         WHERE letter.organization_id = $1
         ORDER BY letter.created_at DESC, letter.id DESC
         LIMIT 2000`,
        [organizationId]
      )
      return result.rows.map((row) => ({
        applicationId: row.application_id,
        department: row.department,
        designation: row.designation,
        details:
          row.details && typeof row.details === "object"
            ? (row.details as Record<string, unknown>)
            : {},
        employeeCode: row.employee_code,
        employeeName: row.employee_name,
        fileAvailable: row.file_available,
        id: row.id,
        issuedOn: row.issued_on,
        joiningDate: row.joining_date,
        lastWorkingDate: row.last_working_date,
        letterType: row.letter_type,
        postCode: row.post_code,
        postId: row.post_id,
        referenceNumber: row.reference_number,
        supersedesLetterId: row.supersedes_letter_id ?? null,
      }))
    },

    listForCandidate(organizationId: string, candidateId: string) {
      return listOffers(organizationId, {
        column: "candidate_id",
        id: candidateId,
      })
    },

    listForJob(organizationId: string, jobId: string) {
      return listOffers(organizationId, { column: "job_post_id", id: jobId })
    },

    async reviseAppointment(
      input: Context & {
        previousLetterId: string
        details: AppointmentLetterDetails
        issuedOn: string
        reason: string
        renderPdf: (letter: PreparedEmploymentLetter) => Promise<Uint8Array>
      }
    ) {
      const reason = required(input.reason, "Correction reason")
      return withTransaction(pool, async (client) => {
        const result = await client.query<{
          id: string
          post_id: string | null
          employee_name: string
          employee_code: string
          department: string
          designation: string
          joining_date: string
          last_working_date: string | null
          reference_number: string
          details: Record<string, unknown>
          file_available: boolean
        }>(
          `SELECT id, post_id, employee_name, employee_code, department, designation,
             joining_date::text, last_working_date::text, reference_number, details,
             (pdf_bytes IS NOT NULL) AS file_available
           FROM recruitment.employment_letters
           WHERE id = $1 AND organization_id = $2 AND letter_type = 'appointment'
           FOR UPDATE`,
          [required(input.previousLetterId, "Appointment Letter"), input.organizationId]
        )
        const previous = result.rows[0]
        if (!previous?.file_available) {
          throw new Error("The issued Appointment Letter was not found.")
        }
        const successor = await client.query<{ id: string }>(
          `SELECT id FROM recruitment.employment_letters
           WHERE supersedes_letter_id = $1 AND organization_id = $2`,
          [previous.id, input.organizationId]
        )
        if (successor.rows[0]) {
          throw new Error("The Appointment Letter has changed. Refresh and reopen Edit Appointment Letter.")
        }

        // The original employee owns this letter even after the post is reassigned.
        const combinedIdentity = previous.post_id
          ? await combinedEmploymentIdentity(client, input.organizationId, {
              postId: previous.post_id,
              employeeCode: previous.employee_code,
              joiningDate: previous.joining_date,
            })
          : null
        const letter = prepareEmploymentLetter({
          type: "appointment",
          // Revising the historical joined letter does not depend on today's employment status.
          postStatus: "Occupied",
          identity: {
            combinedPosts: combinedIdentity?.combinedPosts ??
              (previous.details.combinedPosts === true ? true : undefined),
            employeeName: previous.employee_name,
            employeeCode: previous.employee_code,
            department: combinedIdentity?.department ?? previous.department,
            designation: combinedIdentity?.designation ?? previous.designation,
            joiningDate: previous.joining_date,
            lastWorkingDate: previous.last_working_date,
          },
          details: input.details,
          issuedOn: input.issuedOn,
          ordinal: await nextOrdinal(client),
        })
        const bytes = Buffer.from(await input.renderPdf(letter))
        if (!bytes.length) {
          throw new Error("The revised Appointment Letter PDF could not be generated.")
        }
        const sourceId = `${input.organizationId}:appointment:revision:${previous.id}`
        const stored = await client.query<{ id: string }>(
          `INSERT INTO recruitment.employment_letters (
             organization_id, letter_type, post_id, employee_name, employee_code,
             designation, department, joining_date, last_working_date, reference_number,
             issued_on, details, pdf_bytes, pdf_file_name, pdf_sha256, generated_at,
             created_by_user_id, updated_by_user_id, source_system, source_table,
             source_id, supersedes_letter_id
           ) VALUES ($1,'appointment',$2,$3,$4,$5,$6,$7::date,$8::date,$9,$10::date,$11,
             $12,$13,$14,now(),$15,$15,'mrm-dashboard','employment_letters',$16,$17)
           RETURNING id`,
          [
            input.organizationId,
            previous.post_id,
            letter.identity.employeeName,
            letter.identity.employeeCode,
            letter.identity.designation,
            letter.identity.department,
            letter.identity.joiningDate,
            letter.identity.lastWorkingDate,
            letter.reference,
            letter.issuedOn,
            JSON.stringify({
              ...letter.details,
              ...(letter.identity.combinedPosts ? { combinedPosts: true } : {}),
              supersedesLetterId: previous.id,
              supersedesReference: previous.reference_number,
              correctionReason: reason,
            }),
            bytes,
            `${letter.reference}-appointment-letter.pdf`,
            createHash("sha256").update(bytes).digest("hex"),
            input.actorUserId ?? null,
            sourceId,
            previous.id,
          ]
        )
        const id = stored.rows[0]!.id
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, reason, metadata, source_system, source_table, source_id
           ) VALUES ($1, 'recruitment.employment_letter.appointment.revised',
             'recruitment', 'employment_letters', $2, $3, $4, $5,
             'mrm-dashboard', 'employment_letters', $6)`,
          [
            input.organizationId,
            id,
            input.actorUserId ?? null,
            reason,
            JSON.stringify({ reference: letter.reference, previousLetterId: previous.id,
              previousReference: previous.reference_number }),
            `${sourceId}:revised`,
          ]
        )
        return { id, reference: letter.reference, previousReference: previous.reference_number }
      })
    },

    async storePdf(
      input: Context & {
        bytes: Buffer
        fileName: string
        letterId: string
        sha256: string
      }
    ) {
      if (!input.bytes.byteLength)
        throw new Error("Employment Letter PDF is required.")
      if (!/^[a-zA-Z0-9._-]+$/.test(input.fileName)) {
        throw new Error("Employment Letter filename is invalid.")
      }
      if (!/^[a-f0-9]{64}$/.test(input.sha256)) {
        throw new Error("Employment Letter PDF fingerprint is invalid.")
      }
      const result = await pool.query<{ id: string }>(
        `UPDATE recruitment.employment_letters
         SET pdf_bytes = $1, pdf_file_name = $2, pdf_sha256 = $3,
           generated_at = now(), updated_by_user_id = $4,
           updated_at = now(), row_version = row_version + 1
         WHERE id = $5 AND organization_id = $6
         RETURNING id`,
        [
          input.bytes,
          input.fileName,
          input.sha256,
          input.actorUserId ?? null,
          required(input.letterId, "Employment Letter"),
          input.organizationId,
        ]
      )
      if (!result.rows[0]) throw new Error("Employment Letter was not found.")
      return { id: result.rows[0].id }
    },

    async issue(input: IssueEmploymentLetterInput) {
      return withTransaction(pool, async (client) => {
        let applicationId: string | null = null
        let postId: string | null = null
        let request: EmploymentLetterRequest
        let sourceId: string

        if (input.type === "offer") {
          const result = await client.query<{
            application_status: string
            candidate_name: string
            department: string
            designation: string
            joining_date: string | null
            post_id: string | null
            salary_before_probation: string | null
            salary_after_probation_minimum: string | null
            salary_after_probation_maximum: string | null
            willing_to_join: boolean | null
          }>(
            `SELECT application.status AS application_status,
               application.willing_to_join,
               application.joining_date::text,
               application.salary_before_probation,
               application.salary_after_probation_minimum,
               application.salary_after_probation_maximum,
               candidate.name AS candidate_name, job.post_id,
               designation.name AS designation,
               coalesce(department.name, '') AS department
             FROM recruitment.applications application
             JOIN recruitment.candidates candidate ON candidate.id = application.candidate_id
             JOIN recruitment.job_posts job ON job.id = application.job_post_id
             LEFT JOIN recruitment.posts post ON post.id = job.post_id
             LEFT JOIN recruitment.departments department ON department.id = post.department_id
             LEFT JOIN recruitment.designations designation ON designation.id = post.designation_id
             WHERE application.id = $1 AND application.organization_id = $2
             FOR UPDATE OF application`,
            [
              required(input.applicationId, "Candidate application"),
              input.organizationId,
            ]
          )
          const row = result.rows[0]
          if (
            !row?.post_id ||
            !row.joining_date ||
            !row.salary_before_probation
          ) {
            throw new Error(
              "Completed candidate appointment details are required before issuing an Offer Letter."
            )
          }
          applicationId = input.applicationId
          postId = row.post_id
          sourceId = `${input.organizationId}:offer:${applicationId}`
          const currentReference = await existingReference(client, sourceId)
          const combinedIdentity = await combinedEmploymentIdentity(
            client,
            input.organizationId,
            { applicationId }
          )
          request = {
            applicationStatus: row.application_status,
            details: {
              ...input.details,
              salaryAfterProbationMinimum: Number(
                row.salary_after_probation_minimum
              ),
              salaryAfterProbationMaximum: Number(
                row.salary_after_probation_maximum
              ),
            },
            identity: {
              combinedPosts: combinedIdentity?.combinedPosts,
              department: combinedIdentity?.department ?? row.department,
              designation: combinedIdentity?.designation ?? row.designation,
              employeeCode: null,
              employeeName: row.candidate_name,
              joiningDate: row.joining_date,
            },
            issuedOn: input.issuedOn,
            ordinal: currentReference
              ? ordinal(currentReference)
              : await nextOrdinal(client),
            salary: Number(row.salary_before_probation),
            type: "offer",
            willingToJoin: row.willing_to_join === true,
          }
        } else if (input.type === "experience" || input.type === "relieving") {
          // Departure letters read the assignment: a resigned post is released after the last working day.
          const result = await client.query<{
            department: string
            designation: string | null
            employee_code: string | null
            employee_name: string
            exit_type: string | null
            joining_date: string | null
            last_working_date: string | null
            post_id: string | null
            probation_due_on: string | null
          }>(
            `SELECT assignment.post_id, assignment.employee_name, assignment.employee_code,
               assignment.exit_type, assignment.joined_on::text AS joining_date,
               coalesce(assignment.ended_on, assignment.planned_end_on)::text AS last_working_date,
               assignment.probation_due_on::text,
               coalesce(designation.name, assignment.past_designation) AS designation,
               coalesce(department.name, assignment.past_department, '') AS department
             FROM recruitment.employee_post_assignments assignment
             LEFT JOIN recruitment.posts post ON post.id = assignment.post_id
             LEFT JOIN recruitment.designations designation ON designation.id = post.designation_id
             LEFT JOIN recruitment.departments department ON department.id = post.department_id
             WHERE assignment.id = $1 AND assignment.organization_id = $2
             FOR UPDATE OF assignment`,
            [required(input.assignmentId, "Employee assignment"), input.organizationId]
          )
          const row = result.rows[0]
          if (!row?.employee_code || !row.joining_date) {
            throw new Error(
              "A joined Employee Master record is required before issuing this letter."
            )
          }
          if (!row.designation) {
            throw new Error(
              "This employment period has no designation on record, so the letter cannot show it."
            )
          }
          postId = row.post_id
          sourceId = `${input.organizationId}:${input.type}:${row.employee_code.toLowerCase()}`
          const currentReference = await existingReference(client, sourceId)
          const common = {
            exitType: row.exit_type,
            identity: {
              department: row.department,
              designation: row.designation,
              employeeCode: row.employee_code,
              employeeName: row.employee_name,
              joiningDate: row.joining_date,
              lastWorkingDate: row.last_working_date,
            },
            issuedOn: input.issuedOn,
            ordinal: currentReference
              ? ordinal(currentReference)
              : await nextOrdinal(client),
          }
          request = input.type === "relieving"
            ? {
                ...common,
                details: { ...input.details, probationEndedOn: row.probation_due_on ?? "" },
                type: "relieving",
              }
            : { ...common, details: input.details, type: "experience" }
        } else {
          const result = await client.query<{
            department: string
            designation: string
            employee_code: string | null
            employee_name: string | null
            joining_date: string | null
            last_working_date: string | null
            probation_started_on: string | null
            status: string
          }>(
            // Recording a departure clears the post's joining date; the assignment keeps it.
            `SELECT post.employee_name, post.employee_code, post.status,
               coalesce(post.joining_date, assignment.joined_on)::text AS joining_date,
               post.last_working_date::text,
               assignment.probation_started_on::text,
               designation.name AS designation,
               coalesce(department.name, '') AS department
             FROM recruitment.posts post
             LEFT JOIN recruitment.departments department ON department.id = post.department_id
             JOIN recruitment.designations designation ON designation.id = post.designation_id
             LEFT JOIN LATERAL (
               SELECT joined_on, probation_started_on
               FROM recruitment.employee_post_assignments assignment
               WHERE assignment.organization_id = post.organization_id
                 AND assignment.post_id = post.id
                 AND assignment.employee_code = post.employee_code
                 AND assignment.ended_on IS NULL
               ORDER BY assignment.created_at DESC LIMIT 1
             ) assignment ON true
             WHERE post.id = $1 AND post.organization_id = $2
             FOR UPDATE OF post`,
            [required(input.postId, "Approved post"), input.organizationId]
          )
          const row = result.rows[0]
          if (!row?.employee_name || !row.employee_code || !row.joining_date) {
            throw new Error(
              "A joined Employee Master record is required before issuing this letter."
            )
          }
          postId = input.postId
          // An employee can receive many Increment Letters (one per April, or a corrected reissue),
          // and a new Appointment Letter for a probation restarted on a post change.
          const suffix = input.type === "increment" ? `:${randomUUID()}`
            : input.type === "appointment" && row.probation_started_on ? `:${row.probation_started_on}` : ""
          sourceId = `${input.organizationId}:${input.type}:${row.employee_code.toLowerCase()}${suffix}`
          const currentReference = await existingReference(client, sourceId)
          const combinedIdentity =
            input.type === "appointment"
              ? await combinedEmploymentIdentity(client, input.organizationId, {
                  postId,
                })
              : null
          const common = {
            details: input.details,
            identity: {
              combinedPosts: combinedIdentity?.combinedPosts,
              department: combinedIdentity?.department ?? row.department,
              designation: combinedIdentity?.designation ?? row.designation,
              employeeCode: row.employee_code,
              employeeName: row.employee_name,
              joiningDate: row.joining_date,
              lastWorkingDate: row.last_working_date,
            },
            issuedOn: input.issuedOn,
            ordinal: currentReference
              ? ordinal(currentReference)
              : await nextOrdinal(client),
            postStatus: row.status,
          }
          request = input.type === "increment"
            ? { ...common, details: input.details, type: "increment" }
            : { ...common, details: input.details, type: "appointment" }
        }

        const letter = prepareEmploymentLetter(request)
        const stored = await client.query<{ id: string }>(
          `INSERT INTO recruitment.employment_letters (
             organization_id, letter_type, application_id, post_id,
             employee_name, employee_code, designation, department,
             joining_date, last_working_date, reference_number, issued_on,
             details, created_by_user_id, updated_by_user_id,
             source_system, source_table, source_id, source_payload
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8,
             migration.try_date($9), migration.try_date($10), $11,
             migration.try_date($12), $13, $14, $14,
             'mrm-dashboard', 'employment_letters', $15, '{}'::jsonb
           )
           ON CONFLICT (source_system, source_table, source_id) DO UPDATE
           SET post_id = EXCLUDED.post_id,
             employee_name = EXCLUDED.employee_name,
             employee_code = EXCLUDED.employee_code,
             designation = EXCLUDED.designation,
             department = EXCLUDED.department,
             joining_date = EXCLUDED.joining_date,
             last_working_date = EXCLUDED.last_working_date,
             issued_on = EXCLUDED.issued_on,
             details = EXCLUDED.details,
             updated_by_user_id = EXCLUDED.updated_by_user_id,
             updated_at = now(), row_version = recruitment.employment_letters.row_version + 1
           WHERE recruitment.employment_letters.pdf_bytes IS NULL
           RETURNING id`,
          [
            input.organizationId,
            letter.type,
            applicationId,
            postId,
            letter.identity.employeeName,
            letter.identity.employeeCode,
            letter.identity.designation,
            letter.identity.department,
            letter.identity.joiningDate,
            letter.identity.lastWorkingDate,
            letter.reference,
            letter.issuedOn,
            JSON.stringify({
              ...letter.details,
              ...(letter.identity.combinedPosts ? { combinedPosts: true } : {}),
            }),
            input.actorUserId ?? null,
            sourceId,
          ]
        )
        const storedLetter = stored.rows[0]
        if (!storedLetter) {
          throw new Error(
            "This Employment Letter has already been generated and cannot be replaced."
          )
        }
        const id = storedLetter.id
        await client.query(
          `INSERT INTO audit.events (
             organization_id, event_type, target_schema, target_table,
             target_id, actor_user_id, metadata,
             source_system, source_table, source_id
           ) VALUES ($1, $2, 'recruitment', 'employment_letters', $3, $4, $5,
             'mrm-dashboard', 'employment_letters', $6)
           ON CONFLICT (source_system, source_table, source_id) DO NOTHING`,
          [
            input.organizationId,
            `recruitment.employment_letter.${letter.type}.prepared`,
            id,
            input.actorUserId ?? null,
            JSON.stringify({ reference: letter.reference }),
            `${sourceId}:prepared`,
          ]
        )
        return {
          applicationId,
          id,
          letter,
          postId,
        } satisfies PreparedEmploymentLetterRecord
      })
    },
  }
}
