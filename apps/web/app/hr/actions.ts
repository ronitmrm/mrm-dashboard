"use server"

import { createHash } from "node:crypto"

import {
  authorizeRecruitmentCandidateArtifactTarget,
  createArtifactService,
  createMasterDataLifecycleRepository,
  createRecruitmentEmploymentLetterRepository,
  createRecruitmentRepository,
  type AppointmentLetterDetails,
  type MasterDataKind,
  type OfferLetterDetails,
  type PreparedEmploymentLetterRecord,
  recruitmentInterviewRound,
} from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import * as XLSX from "xlsx"

import { parseEmployeeAssignmentWorkbook } from "@/app/hr/employee-assignment-workbook"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { masterCapability } from "@/lib/auth/master-capabilities"
import { hrTaskCapabilities } from "@/lib/auth/task-capabilities"
import { hrReturnPath } from "@/lib/hr-return-path"
import { buildEmploymentLetterPdf } from "@/lib/hr/employment-letter-pdf"
import { istDateTimeInputToIso } from "@/lib/date-time"
import { createArtifactStorage } from "@/lib/artifact-storage-providers"
import {
  consumePendingArtifactUpload,
  pendingUploadAuthorizationForUser,
  pendingUploadId,
  preparePendingArtifactUploadForFinalAction,
} from "@/lib/pending-artifact-upload-server"

const hrPath = "/hr"

async function storeEmploymentLetter(
  repository: ReturnType<typeof createRecruitmentEmploymentLetterRepository>,
  record: PreparedEmploymentLetterRecord,
  input: { actorUserId: string; organizationId: string }
) {
  const bytes = Buffer.from(await buildEmploymentLetterPdf(record.letter))
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  await repository.storePdf({
    ...input,
    bytes,
    fileName: `${record.letter.reference}-${record.letter.type}-letter.pdf`,
    letterId: record.id,
    sha256,
  })
}

function value(formData: FormData, key: string) {
  return formData.get(key)?.toString().trim() ?? ""
}

function values(formData: FormData, key: string) {
  return formData
    .getAll(key)
    .map((entry) => entry.toString().trim())
    .filter(Boolean)
}

function appointmentLetterDetails(formData: FormData): AppointmentLetterDetails {
  const probationUnit = value(formData, "probation_unit")
  if (probationUnit !== "days" && probationUnit !== "months") {
    throw new Error("Probation unit must be days or months.")
  }
  return {
    confirmationEffectiveDate: value(formData, "confirmation_effective_date"),
    dutyStartTime: value(formData, "duty_start_time"),
    dutyEndTime: value(formData, "duty_end_time"),
    grossMonthlySalary: Number(value(formData, "gross_monthly_salary")),
    minimumWeeklyHours: Number(value(formData, "minimum_weekly_hours")),
    postalAddress: value(formData, "postal_address"),
    probationCompletedOn: value(formData, "probation_completed_on"),
    probationLength: Number(value(formData, "probation_length")),
    probationUnit,
    reportsTo: value(formData, "reports_to"),
    signatoryDesignation: value(formData, "letter_signatory_designation"),
    signatoryName: value(formData, "letter_signatory_name"),
    workLocation: value(formData, "work_location"),
  }
}

function interviewAtValue(formData: FormData) {
  const date = value(formData, "interview_date")
  const time = value(formData, "interview_time")
  return date && time
    ? istDateTimeInputToIso(`${date}T${time}`)
    : value(formData, "interview_at")
}

async function mutate(
  formData: FormData,
  capability: string,
  operation: (
    repository: ReturnType<typeof createRecruitmentRepository>,
    context: { actorUserId: string; organizationId: string }
  ) => Promise<unknown>,
  successMessage = "Saved successfully.",
  successParams?: Record<string, string>
) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(capability, path)
  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    await operation(repository, {
      actorUserId: session.user.id,
      organizationId,
    })
    outcome = { success: successMessage }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error ? error.message : "The HR record was not saved.",
    }
  } finally {
    await repository.close()
  }
  revalidatePath(hrPath)
  if (path !== hrPath) revalidatePath(path)
  const feedback = new URLSearchParams(outcome)
  if (outcome.success && successParams) {
    for (const [key, value] of Object.entries(successParams)) {
      feedback.set(key, value)
    }
  }
  redirect(`${path}${path.includes("?") ? "&" : "?"}${feedback}`)
}

export async function saveMasterAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability(value(formData, "kind") === "designation" ? "designation" : "department", "save"),
    (repository, context) =>
      repository.upsertMaster({
        ...context,
        kind:
          value(formData, "kind") === "designation"
            ? "designation"
            : "department",
        name: value(formData, "name"),
      })
  )
}

export async function renameRecruitmentMasterAction(formData: FormData) {
  const kind =
    value(formData, "master_kind") === "designation"
      ? "designation"
      : "department"
  await mutate(
    formData,
    masterCapability(kind, "rename"),
    (repository, context) =>
      kind === "designation"
        ? repository.renameDesignationMaster({
            ...context,
            designationId: value(formData, "master_id"),
            name: value(formData, "name"),
          })
        : repository.renameDepartmentMaster({
            ...context,
            departmentId: value(formData, "master_id"),
            name: value(formData, "name"),
            referenceMode: "propagate",
          }),
    `${kind === "designation" ? "Designation" : "Department"} renamed everywhere.`
  )
}

export async function deleteRecruitmentMasterAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability(value(formData, "master_kind") === "designation" ? "designation" : value(formData, "master_kind") === "job_template" ? "job_templates" : "department", "delete"),
    path
  )
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const lifecycle = createMasterDataLifecycleRepository({ connectionString })
  const kind: MasterDataKind =
    value(formData, "master_kind") === "designation"
      ? "hr_designation"
      : value(formData, "master_kind") === "job_template"
        ? "hr_job_template"
        : "hr_department"
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    await lifecycle.deleteMaster({
      actorUserId: session.user.id,
      kind,
      organizationId,
      reason: value(formData, "deletion_reason"),
      recordId: value(formData, "master_id"),
      replacementRecordId: value(formData, "replacement_master_id") || null,
    })
    outcome = { success: "Master deleted successfully." }
  } catch (error) {
    outcome = {
      error: error instanceof Error ? error.message : "Master deletion failed.",
    }
  } finally {
    await lifecycle.close()
    await recruitment.close()
  }
  revalidatePath(hrPath)
  redirect(
    `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams(outcome)}`
  )
}

export async function saveTemplateAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("job_templates", "save"),
    (repository, context) =>
      repository.upsertTemplate({
        rejectDuplicates: true,
        ...context,
        applyToApprovedPosts: value(formData, "apply_to_approved_posts") === "yes",
        combinedRoleId: value(formData, "combined_role_id"),
        designationCode: value(formData, "designation_code"),
        education: value(formData, "education"),
        experienceRequirement: value(formData, "experience_requirement"),
        gender: value(formData, "gender"),
        maximumSalary: value(formData, "maximum_salary"),
        minimumSalary: value(formData, "minimum_salary"),
        name: value(formData, "name"),
        roleResponsibilities: value(formData, "role_responsibilities"),
        questions: value(formData, "questions"),
        expectedVersion: formData.has("template_version")
          ? Number(value(formData, "template_version"))
          : undefined,
        shiftEndTime: value(formData, "shift_end_time"),
        shiftStartTime: value(formData, "shift_start_time"),
        shiftType: value(formData, "shift_type"),
        templateCode: value(formData, "template_code"),
        templateId: value(formData, "template_id"),
      })
  )
}

export async function savePostAction(formData: FormData) {
  await mutate(formData, masterCapability("approved_posts", "create"), (repository, context) =>
    repository.upsertPost({
      ...context,
      departmentCode: value(formData, "department_code"),
      designationCode: value(formData, "designation_code"),
      requirementTemplateCode: value(formData, "requirement_template_code"),
    })
  )
}

export async function updatePostAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("approved_posts", "update"),
    (repository, context) =>
      repository.updatePost({
        ...context,
        postId: value(formData, "post_id"),
        requirementTemplateCode: value(formData, "requirement_template_code"),
      }),
    "Approved post updated."
  )
}

export async function deletePostAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("approved_posts", "delete"),
    (repository, context) =>
      repository.deletePost({
        ...context,
        postId: value(formData, "post_id"),
      }),
    "Approved post deleted."
  )
}

export async function createCombinedRoleAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("combined_approved_posts", "create"),
    (repository, context) =>
      repository.createCombinedRole({
        ...context,
        name: value(formData, "name"),
        postIds: values(formData, "post_ids"),
        primaryPostId: value(formData, "primary_post_id"),
      })
  )
}

export async function deleteCombinedRoleAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("combined_approved_posts", "delete"),
    (repository, context) =>
      repository.deleteCombinedRole({
        ...context,
        combinedRoleId: value(formData, "combined_role_id"),
      }),
    "Combined role deleted. Individual approved posts retained."
  )
}

export async function updateCombinedRoleAction(formData: FormData) {
  await mutate(
    formData,
    masterCapability("combined_approved_posts", "update"),
    (repository, context) =>
      repository.updateCombinedRole({
        ...context,
        combinedRoleId: value(formData, "combined_role_id"),
        name: value(formData, "name"),
        postIds: values(formData, "post_ids"),
        primaryPostId: value(formData, "primary_post_id"),
        requirementTemplateCode: value(formData, "requirement_template_code"),
      }),
    "Combined role updated."
  )
}

export async function assignEmployeeAction(formData: FormData) {
  const employeeEvent = value(formData, "employee_event")
  const postChangeFields = (form: FormData) => {
    const newProbation = value(form, "new_probation") === "on"
    const newProbationDueOn = value(form, "new_probation_due_on")
    if (newProbation && !newProbationDueOn) throw new Error("Enter the new probation end date.")
    return { postChangedOn: value(form, "post_changed_on"), newProbationDueOn: newProbation ? newProbationDueOn : null }
  }
  await mutate(
    formData,
    masterCapability("employee_assignments", "save"),
    (repository, context) => {
      if (employeeEvent === "Designation Corrected" || employeeEvent === "Transferred") {
        const input = {
          ...context,
          postId: value(formData, "post_id"),
          destinationPostId: value(formData, "destination_post_id"),
          expectedEmployeeCode: value(formData, "employee_code"),
          reason: value(formData, "exit_note"),
        }
        return employeeEvent === "Transferred"
          ? repository.transferEmployee({ ...input, ...postChangeFields(formData) })
          : repository.correctEmployeeDesignation(input)
      }
      if (employeeEvent === "Post Change Updated") {
        return repository.updateEmployeePostChange({
          ...context,
          ...postChangeFields(formData),
          assignmentId: value(formData, "assignment_id"),
          reason: value(formData, "exit_note"),
        })
      }
      return repository.assignEmployee({
        ...context,
        employeeCode: value(formData, "employee_code"),
        employeeEvent,
        employeeName: value(formData, "employee_name"),
        exitNote: value(formData, "exit_note"),
        exitType:
          value(formData, "exit_type") === "Resigned"
            ? "Resigned"
            : value(formData, "exit_type") === "Left Without Process"
              ? "Left Without Process"
              : null,
        gender: value(formData, "gender"),
        identityCorrection: value(formData, "identity_correction") === "true",
        joiningDate: value(formData, "joining_date"),
        lastWorkingDate: value(formData, "last_working_date"),
        postId: value(formData, "post_id"),
        probationDueOn: value(formData, "probation_due_on"),
      })
    }
  )
}

export async function bulkAssignEmployeesAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability("employee_assignments", "import"),
    path
  )
  const file = formData.get("employee_assignments_file")
  if (!(file instanceof File) || file.size === 0) {
    redirect(
      `${path}&error=${encodeURIComponent("Select an employee assignment workbook.")}`
    )
  }
  if (!/\.(xlsx|xls)$/i.test(file.name)) {
    redirect(
      `${path}&error=${encodeURIComponent("Only XLSX or XLS files are accepted.")}`
    )
  }
  if (file.size > 5 * 1024 * 1024) {
    redirect(
      `${path}&error=${encodeURIComponent("The workbook must be 5 MB or smaller.")}`
    )
  }

  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const workbook = XLSX.read(Buffer.from(await file.arrayBuffer()), {
      type: "buffer",
    })
    const result = await repository.bulkAssignEmployees({
      actorUserId: session.user.id,
      assignments: parseEmployeeAssignmentWorkbook(workbook),
      organizationId,
    })
    outcome = {
      success: `Uploaded ${result.assignmentCount} assignments across ${result.updatedPostCount} approved posts.`,
    }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error
          ? error.message
          : "The employee assignment workbook was not uploaded.",
    }
  } finally {
    await repository.close()
  }
  revalidatePath(hrPath)
  redirect(`${path}&${new URLSearchParams(outcome)}`)
}

export async function createJobAction(formData: FormData) {
  await mutate(formData, hrTaskCapabilities.createJob, (repository, context) =>
    repository.createJobFromPost({
      ...context,
      postId: value(formData, "post_id"),
      targetDate: value(formData, "target_date"),
      requirementTemplateCode: formData.has("requirement_template_code")
        ? value(formData, "requirement_template_code")
        : undefined,
    })
  )
}

export async function closeJobAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.closeJob,
    (repository, context) =>
      repository.closeJob({
        ...context,
        jobId: value(formData, "job_id"),
      }),
    "Job closed. Candidate history was retained."
  )
}

export async function deleteJobAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.deleteJob,
    (repository, context) =>
      repository.deleteJob({
        ...context,
        jobId: value(formData, "job_id"),
      }),
    "Job post deleted."
  )
}

export async function saveCandidateAction(formData: FormData) {
  const returnTo = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability("candidates", "save"),
    returnTo
  )
  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const resumeUploadId = pendingUploadId(formData, "resume")
    const candidateId = value(formData, "candidate_id")
    const resumeIntent = {
      ...(candidateId ? { candidateId } : {}),
      kind: "recruitment-candidate-resume" as const,
    }
    const pendingAuthorization = resumeUploadId
      ? await pendingUploadAuthorizationForUser(session.user.id)
      : null
    if (resumeUploadId && pendingAuthorization) {
      await preparePendingArtifactUploadForFinalAction({
        ...(candidateId
          ? {
              allowFinalizedBinding: {
                purpose: "resume",
                target: {
                  id: candidateId,
                  schema: "recruitment",
                  table: "candidates",
                },
              },
            }
          : {}),
        authorization: pendingAuthorization,
        expectedIntent: resumeIntent,
        uploadId: resumeUploadId,
      })
    }
    const candidate = await repository.upsertCandidate({
      actorUserId: session.user.id,
      candidateId,
      currentCompany: value(formData, "current_company"),
      departmentCode: value(formData, "department_code"),
      designationCode: value(formData, "designation_code"),
      email: value(formData, "email"),
      experience: value(formData, "experience"),
      name: value(formData, "name"),
      notes: value(formData, "notes"),
      organizationId,
      phone: value(formData, "phone"),
      source: value(formData, "source"),
    })
    if (resumeUploadId && pendingAuthorization) {
      const retain = async (source: {
        bytes: Buffer
        fileName: string
        mediaType: string
        pendingUploadId?: string
      }) => {
        const sha256 = createHash("sha256").update(source.bytes).digest("hex")
        const artifacts = createArtifactService({
          connectionString: readAuthEnvironment().connectionString,
          provider: createArtifactStorage(),
        })
        try {
          return await artifacts.store({
            actorUserId: session.user.id,
            authorizeTarget: (client) =>
              authorizeRecruitmentCandidateArtifactTarget(client, {
                candidateId: candidate.id,
                organizationId,
              }),
            bytes: source.bytes,
            fileName: source.fileName,
            idempotencyKey: [
              "candidate-resume",
              candidate.id,
              source.fileName,
              sha256,
            ].join(":"),
            mediaType: source.mediaType,
            organizationId,
            origin: "uploaded",
            pendingUploadId: source.pendingUploadId,
            purpose: "resume",
            target: {
              id: candidate.id,
              schema: "recruitment",
              table: "candidates",
            },
          })
        } finally {
          await artifacts.close()
        }
      }
      await consumePendingArtifactUpload({
        authorization: pendingAuthorization,
        expectedIntent: resumeIntent,
        finalize: async (source) => {
          const artifact = await retain(source)
          return {
            binding: {
              artifactId: artifact.id,
              purpose: "resume",
              target: {
                id: candidate.id,
                schema: "recruitment",
                table: "candidates",
              },
            },
            value: undefined,
          }
        },
        recover: () => undefined,
        uploadId: resumeUploadId,
      })
    }
    outcome = { success: "Candidate saved successfully." }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error ? error.message : "The candidate was not saved.",
    }
  } finally {
    await repository.close()
  }
  revalidatePath(hrPath)
  const feedback = new URLSearchParams(outcome)
  redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}${feedback}`)
}

export async function assignCandidateAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.assignCandidate,
    (repository, context) =>
      repository.assignCandidates({
        ...context,
        candidateIds: [
          ...values(formData, "candidate_ids"),
          ...values(formData, "candidate_id"),
        ],
        jobId: value(formData, "job_id"),
      }),
    "Selected candidates assigned to the job."
  )
}

export async function completeCandidateAppointmentAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const applicationId = value(formData, "application_id")
  const session = await requireCapability(
    hrTaskCapabilities.completeCandidateAppointment,
    path
  )
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const letters = createRecruitmentEmploymentLetterRepository({
    connectionString,
  })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const context = { actorUserId: session.user.id, organizationId }
    const willingToJoin = value(formData, "willing_to_join")
    const dutyStartTime = value(formData, "offer_duty_start_time")
    const dutyEndTime = value(formData, "offer_duty_end_time")
    if (
      willingToJoin === "yes" &&
      ![dutyStartTime, dutyEndTime].every((time) =>
        /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      )
    ) {
      throw new Error("Enter valid duty start and end times.")
    }
    await recruitment.completeCandidateAppointment({
      ...context,
      applicationId,
      joiningDate: value(formData, "joining_date"),
      salaryAfterProbationMaximum: value(
        formData,
        "salary_after_probation_maximum"
      ),
      salaryAfterProbationMinimum: value(
        formData,
        "salary_after_probation_minimum"
      ),
      salaryBeforeProbation: value(formData, "salary_before_probation"),
      willingToJoin,
    })
    if (willingToJoin === "yes") {
      const record = await letters.issue({
        ...context,
        applicationId,
        details: {
          dutyStartTime,
          dutyEndTime,
          payPeriod:
            value(formData, "offer_pay_period") === "day" ? "day" : "month",
          postalAddress: value(formData, "offer_postal_address"),
          probationLength: Number(value(formData, "offer_probation_length")),
          probationUnit:
            value(formData, "offer_probation_unit") === "days"
              ? "days"
              : "months",
          signatoryDesignation: value(formData, "offer_signatory_designation"),
          signatoryName: value(formData, "offer_signatory_name"),
        },
        issuedOn: value(formData, "offer_issued_on"),
        type: "offer",
      })
      await storeEmploymentLetter(letters, record, context)
      outcome = { success: "Appointment confirmed and Offer Letter generated." }
    } else {
      outcome = {
        success: "Candidate decision recorded without an Offer Letter.",
      }
    }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error
          ? error.message
          : "The appointment and Offer Letter were not completed.",
    }
  } finally {
    await Promise.all([recruitment.close(), letters.close()])
  }
  revalidatePath(hrPath)
  if (path !== hrPath) revalidatePath(path)
  const feedback = new URLSearchParams(outcome)
  if (outcome.error) feedback.set("appointment", applicationId)
  redirect(`${path}${path.includes("?") ? "&" : "?"}${feedback}`)
}

export async function generateEmploymentLetterAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability("employee_assignments", "save"),
    path
  )
  const connectionString = readAuthEnvironment().connectionString
  const repository = createRecruitmentEmploymentLetterRepository({
    connectionString,
  })
  const recruitment = createRecruitmentRepository({
    connectionString,
  })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const context = { actorUserId: session.user.id, organizationId }
    const letterType = value(formData, "letter_type")
    const type =
      letterType === "experience" || letterType === "increment"
        ? letterType
        : "appointment"
    const issuedOn = value(formData, "letter_issued_on")
    const postId = value(formData, "post_id")
    const record =
      type === "increment"
        ? await repository.issue({
            ...context,
            details: {
              annualIncrement:
                value(formData, "annual_increment_percent") || value(formData, "annual_increment_years")
                  ? {
                      percent: Number(value(formData, "annual_increment_percent")),
                      years: Number(value(formData, "annual_increment_years")),
                    }
                  : null,
              currentGrossMonthlySalary: Number(value(formData, "current_gross_monthly_salary")),
              effectiveYear: Number(value(formData, "increment_year")),
              postalAddress: value(formData, "postal_address"),
              revisedGrossMonthlySalary: Number(value(formData, "revised_gross_monthly_salary")),
              signatoryDesignation: value(formData, "letter_signatory_designation"),
              signatoryName: value(formData, "letter_signatory_name"),
            },
            issuedOn,
            postId,
            type,
          })
        : type === "appointment"
        ? await repository.issue({
            ...context,
            details: appointmentLetterDetails(formData),
            issuedOn,
            postId,
            type,
          })
        : await repository.issue({
            ...context,
            details: {
              keyResponsibilities: value(formData, "key_responsibilities"),
              pronouns:
                value(formData, "pronouns") === "he-him"
                  ? "he-him"
                  : value(formData, "pronouns") === "they-them"
                    ? "they-them"
                    : "she-her",
              signatoryDesignation: value(
                formData,
                "letter_signatory_designation"
              ),
              signatoryName: value(formData, "letter_signatory_name"),
              title:
                value(formData, "title") === "Mr."
                  ? "Mr."
                  : value(formData, "title") === "Mx."
                    ? "Mx."
                    : "Ms.",
              workLocation: value(formData, "work_location"),
            },
            issuedOn,
            assignmentId: value(formData, "assignment_id"),
            type,
          })
    await storeEmploymentLetter(repository, record, context)
    outcome = {
      success: `${type[0]!.toUpperCase()}${type.slice(1)} Letter generated.`,
    }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error
          ? error.message
          : "The Employment Letter was not generated.",
    }
  } finally {
    await Promise.all([recruitment.close(), repository.close()])
  }
  revalidatePath(hrPath)
  const feedback = new URLSearchParams(outcome)
  redirect(`${path}${path.includes("?") ? "&" : "?"}${feedback}`)
}

export async function reviseAppointmentLetterAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability("employee_assignments", "save"),
    path
  )
  const connectionString = readAuthEnvironment().connectionString
  const repository = createRecruitmentEmploymentLetterRepository({
    connectionString,
  })
  const recruitment = createRecruitmentRepository({ connectionString })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    await repository.reviseAppointment({
      actorUserId: session.user.id,
      organizationId,
      previousLetterId: value(formData, "previous_letter_id"),
      issuedOn: value(formData, "letter_issued_on"),
      details: appointmentLetterDetails(formData),
      reason: value(formData, "reason"),
      renderPdf: buildEmploymentLetterPdf,
    })
    outcome = {
      success:
        "Appointment Letter regenerated in the current format. Previous versions remain available.",
    }
  } catch (error) {
    outcome = {
      error:
        error instanceof Error
          ? error.message
          : "The Appointment Letter was not regenerated.",
    }
  } finally {
    await Promise.all([recruitment.close(), repository.close()])
  }
  revalidatePath(hrPath)
  const feedback = new URLSearchParams(outcome)
  redirect(`${path}${path.includes("?") ? "&" : "?"}${feedback}`)
}

export async function withdrawCandidateApplicationAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.withdrawCandidateApplication,
    (repository, context) =>
      repository.withdrawCandidateApplication({
        ...context,
        applicationId: value(formData, "application_id"),
        reason: value(formData, "reason"),
      }),
    "Candidate withdrawal recorded in conversation history."
  )
}

async function saveCandidateAppointmentRevision(formData: FormData, mode: "correct" | "reappoint") {
  await requireCapability("masters.universal.employee_assignments.read", hrReturnPath(formData))
  await mutate(
    formData,
    hrTaskCapabilities.completeCandidateAppointment,
    async (repository, context) => {
      const input = {
        ...context,
        applicationId: value(formData, "application_id"),
        joiningDate: value(formData, "joining_date"),
        previousJoiningDate: value(formData, "previous_joining_date"),
        salaryBeforeProbation: value(formData, "salary_before_probation"),
        salaryAfterProbationMinimum: value(formData, "salary_after_probation_minimum"),
        salaryAfterProbationMaximum: value(formData, "salary_after_probation_maximum"),
        reason: value(formData, "reason"),
      }
      const previousLetterId = value(formData, "previous_letter_id")
      const details = {
          dutyStartTime: value(formData, "offer_duty_start_time"),
          dutyEndTime: value(formData, "offer_duty_end_time"),
          payPeriod: value(formData, "offer_pay_period") === "day" ? "day" : "month",
          postalAddress: value(formData, "offer_postal_address"),
          probationLength: Number(value(formData, "offer_probation_length")),
          probationUnit: value(formData, "offer_probation_unit") === "days" ? "days" : "months",
          signatoryDesignation: value(formData, "offer_signatory_designation"),
          signatoryName: value(formData, "offer_signatory_name"),
        } satisfies Omit<OfferLetterDetails, "salaryAfterProbationMinimum" | "salaryAfterProbationMaximum">
      const offerInput = {
        ...input,
        previousLetterId,
        issuedOn: value(formData, "offer_issued_on"),
        details,
        renderPdf: buildEmploymentLetterPdf,
      }
      const result = mode === "reappoint"
        ? await repository.reappointCandidateAppointment(previousLetterId
          ? offerInput : { ...input, previousLetterId: null })
        : await repository.reviseCandidateAppointment(offerInput)
      revalidatePath(`/hr/jobs/${result.jobId}`)
      revalidatePath("/hr/candidates", "layout")
    },
    mode === "reappoint"
      ? value(formData, "previous_letter_id")
        ? "Candidate reappointed with a new joining date and updated Offer Letter. Earlier non-joining and offers remain in history."
        : "Candidate reappointed with a new joining date. Earlier non-joining remains in history."
      : "Appointment corrected and updated Offer Letter PDF generated. Previous offers remain in candidate history."
  )
}

export async function reviseCandidateAppointmentAction(formData: FormData) {
  await saveCandidateAppointmentRevision(formData, "correct")
}

export async function reappointCandidateAppointmentAction(formData: FormData) {
  await saveCandidateAppointmentRevision(formData, "reappoint")
}

export async function updateEmployeeProbationAction(formData: FormData) {
  const nextStep = value(formData, "next_step")
  await mutate(
    formData,
    masterCapability("employee_assignments", "save"),
    (repository, context) => repository.updateEmployeeProbation({
      ...context,
      assignmentId: value(formData, "assignment_id"),
      probationDueOn: value(formData, "probation_due_on") || null,
      remark: value(formData, "remark") || null,
      extend: nextStep === "extend",
    }),
    nextStep === "extend" ? "Probation extended. The review is due on the new end date." : "Probation update saved.",
    nextStep === "appointment"
      ? { probationAppointment: value(formData, "assignment_id") }
      : undefined
  )
}

export async function relieveEmployeeAction(formData: FormData) {
  const path = hrReturnPath(formData)
  const session = await requireCapability(
    masterCapability("employee_assignments", "save"),
    path
  )
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const letters = createRecruitmentEmploymentLetterRepository({ connectionString })
  let outcome: { error?: string; success?: string }
  let relieved = false
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const context = { actorUserId: session.user.id, organizationId }
    const { assignmentId } = await recruitment.relieveEmployeeOnProbation({
      ...context,
      assignmentId: value(formData, "assignment_id"),
      lastWorkingDate: value(formData, "last_working_date"),
      reason: value(formData, "reason"),
    })
    relieved = true
    const title = value(formData, "title")
    const record = await letters.issue({
      ...context,
      details: {
        signatoryDesignation: value(formData, "letter_signatory_designation"),
        signatoryName: value(formData, "letter_signatory_name"),
        title: title === "Mr." || title === "Mx." ? title : "Ms.",
      },
      issuedOn: value(formData, "letter_issued_on"),
      assignmentId,
      type: "relieving",
    })
    await storeEmploymentLetter(letters, record, context)
    outcome = { success: "Employee relieved and Relieving Letter generated." }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The employee was not relieved."
    outcome = {
      error: relieved
        ? `Employee relieved, but the Relieving Letter was not generated: ${message} Retry from the Completion Log.`
        : message,
    }
  } finally {
    await Promise.all([recruitment.close(), letters.close()])
  }
  revalidatePath(hrPath)
  const feedback = new URLSearchParams(outcome)
  redirect(`${path}${path.includes("?") ? "&" : "?"}${feedback}`)
}

export async function recordCandidateDidNotJoinAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.completeCandidateAppointment,
    async (repository, context) => {
      const applicationId = value(formData, "application_id")
      const result = await repository.recordCandidateDidNotJoin({
        ...context,
        applicationId,
        didNotJoinOn: value(formData, "did_not_join_on"),
        reason: value(formData, "reason"),
      })
      revalidatePath(`/hr/jobs/${result.jobId}`)
      revalidatePath("/hr/candidates", "layout")
    },
    "Did Not Join recorded. The reserved vacancy is available and the same job has reopened."
  )
}

export async function logCandidateEventAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.logCandidateEvent,
    (repository, context) =>
      repository.logCandidateEvent({
        ...context,
        candidateId: value(formData, "candidate_id"),
        eventType: value(formData, "event_type"),
        notes: value(formData, "notes"),
        title: value(formData, "title"),
      })
  )
}

export async function updateCandidateEventAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.updateCandidateEvent,
    (repository, context) =>
      repository.updateCandidateEvent({
        ...context,
        eventId: value(formData, "event_id"),
        eventType: value(formData, "event_type"),
        notes: value(formData, "notes"),
        title: value(formData, "title"),
      }),
    "Conversation log updated."
  )
}

export async function deleteCandidateEventAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.deleteCandidateEvent,
    (repository, context) =>
      repository.deleteCandidateEvent({
        ...context,
        eventId: value(formData, "event_id"),
      }),
    "Conversation log deleted."
  )
}

export async function scheduleInterviewAction(formData: FormData) {
  await mutate(
    formData,
    hrTaskCapabilities.scheduleInterview,
    (repository, context) =>
      repository.scheduleInterview({
        ...context,
        applicationId: value(formData, "application_id"),
        interviewAt: interviewAtValue(formData),
        roundName: value(formData, "round_name"),
      })
  )
}

export async function recordInterviewAction(formData: FormData) {
  const applicationId = value(formData, "application_id")
  const roundName = value(formData, "round_name")
  const round = recruitmentInterviewRound(roundName)
  const questionScores = Object.fromEntries(
    (round?.questions ?? []).map((question) => [
      question.id,
      value(formData, `question_${question.id}`),
    ])
  )
  const selectedStatus = value(formData, "status")
  const status =
    selectedStatus === "Rejected" || selectedStatus === "Hold"
      ? selectedStatus
      : "Approved"
  await mutate(
    formData,
    hrTaskCapabilities.recordInterview,
    (repository, context) =>
      repository.recordInterview({
        ...context,
        applicationId,
        comments: value(formData, "comments"),
        interviewerName: value(formData, "interviewer_name"),
        questionScores,
        roundName,
        status,
      }),
    "Interview outcome saved.",
    round?.name === "HR Round" && status === "Approved"
      ? { appointment: applicationId }
      : undefined
  )
}

export async function updateInterviewRoundAction(formData: FormData) {
  const round = recruitmentInterviewRound(value(formData, "round_name"))
  const selectedStatus = value(formData, "status")
  const status =
    selectedStatus === "Rejected" || selectedStatus === "Hold"
      ? selectedStatus
      : "Approved"
  const questionScores = Object.fromEntries(
    (round?.questions ?? []).map((question) => [
      question.id,
      value(formData, `question_${question.id}`),
    ])
  )
  await mutate(
    formData,
    hrTaskCapabilities.recordInterview,
    (repository, context) =>
      repository.updateInterviewRound({
        ...context,
        comments: value(formData, "comments"),
        interviewAt: interviewAtValue(formData),
        interviewId: value(formData, "interview_id"),
        interviewerName: value(formData, "interviewer_name"),
        questionScores,
        status,
      }),
    "Interview round updated."
  )
}
