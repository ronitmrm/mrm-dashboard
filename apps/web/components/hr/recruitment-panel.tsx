import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { PendingRetainedUploadForm } from "@/components/pending-retained-upload-form"
import type { RetainedUploadRegistration } from "@/lib/pending-retained-upload-client"
import Link from "next/link"
import { Download } from "lucide-react"
import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import type { hrMasterControls } from "@/app/hr/master-access"

import {
  nextRecruitmentTemplateCode,
  type RecruitmentCandidateEventRow,
  type RecruitmentCandidateRow,
  type RecruitmentCombinedRoleRow,
  type RecruitmentEmploymentLetterRow,
  type RecruitmentEmployeeAssignmentRow,
  type RecruitmentInterviewRow,
  type RecruitmentPendingOfferRow,
  type RecruitmentInterviewRecordRow,
  type RecruitmentJobRow,
  type RecruitmentMasterSnapshot,
  type RecruitmentPostRow,
  type RecruitmentTemplateRow,
} from "@workspace/db"
import { listRecruitableApprovedPosts } from "@workspace/db/recruitment-domain"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { MetricSummary } from "@/components/ui/golden-patterns"
import {
 SectionCard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { TimeInput } from "@workspace/ui/components/time-input"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import {
 OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { Textarea } from "@workspace/ui/components/textarea"

import {
  createJobAction,
  saveCandidateAction,
  saveMasterAction,
  savePostAction,
  saveTemplateAction,
} from "@/app/hr/actions"
import {
  importApprovedPostsCsvAction,
  importCandidatesCsvAction,
  importCombinedRolesCsvAction,
  importEmployeeAssignmentsCsvAction,
  importJobTemplatesCsvAction,
  importRecruitmentMastersCsvAction,
} from "@/app/hr/master-transfer-actions"
import { ApprovedPostFields } from "@/components/hr/approved-post-fields"
import { ApprovedPostsTable } from "@/components/hr/approved-posts-table"
import {
  CandidateAssignmentPanel,
  CandidatesTable,
} from "@/components/hr/candidate-assignment-panel"
import { CombinedRoleForm } from "@/components/hr/combined-role-form"
import { CombinedRolesTable as EditableCombinedRolesTable } from "@/components/hr/combined-roles-table"
import { CompanyWideMasterScope } from "@/components/company-wide-master-scope"
import { DataDownloadButton } from "@/components/data-download-button"
import { ConversationLogsTable } from "@/components/hr/conversation-logs-table"
import { EmployeeAssignmentUpload } from "@/components/hr/employee-assignment-upload"
import { EmployeeDataRegister } from "@/components/hr/employee-data-register"
import { EmployeeAssignmentHistory, ProbationEndReminders } from "@/components/hr/employee-lifecycle-registers"
import type { PfEsicTaskData } from "@/components/hr/pf-esic-tasks"
import {
  InterviewResultsWorkspace,
  InterviewScheduleBoard,
} from "@/components/hr/interview-workspace"
import { InterviewScheduleForm } from "@/components/hr/interview-schedule-form"
import { JobTemplatesTable } from "@/components/hr/job-templates-table"
import { JobTemplatePreviewLink, JobTemplatePreviewProvider } from "@/components/hr/job-template-preview"
import { MasterDataViewTabs } from "@/components/master-data-view-tabs"
import {
  MasterDataCsvDownloadButton,
  MasterDataCsvImportButton,
} from "@/components/master-data-csv-import-button"
import { MasterTables } from "@/components/hr/master-tables"
import { RecruitablePostFields } from "@/components/hr/recruitable-post-fields"
import { TemplateScopeFields } from "@/components/hr/template-scope-fields"
import { candidateSourceOptions } from "@/lib/recruitment-candidate-sources"
import {
  recruitmentMasterHref,
  type RecruitmentMasterKind,
} from "@/lib/recruitment-master-navigation"

type RecruitmentPanelProps = {
  masterControls: ReturnType<typeof hrMasterControls>
  canCreateJob: boolean
  canLogCandidateEvent: boolean
  canEditTemplate: boolean
  canManageEmployees: boolean
  canRecordDidNotJoin: boolean
  canScheduleInterview: boolean
  canWithdrawCandidate: boolean
  canViewOfferLetters: boolean
  canWrite: boolean
  candidateEvents: RecruitmentCandidateEventRow[]
  candidates: RecruitmentCandidateRow[]
  combinedRoles: RecruitmentCombinedRoleRow[]
  employmentLetters: RecruitmentEmploymentLetterRow[]
  employeeAssignments: RecruitmentEmployeeAssignmentRow[]
  interviews: RecruitmentInterviewRow[]
  interviewRecords: RecruitmentInterviewRecordRow[]
  pendingOffers: RecruitmentPendingOfferRow[]
  jobs: RecruitmentJobRow[]
  masters: RecruitmentMasterSnapshot
  masterView?: "dataEntry" | "masterTables"
  masterKind?: RecruitmentMasterKind
  panelId: string
  posts: RecruitmentPostRow[]
  returnJobId?: string
  selectedAppointmentApplicationId?: string
  selectedProbationAppointmentAssignmentId?: string
  pfEsic?: PfEsicTaskData
  pfEsicFirst: boolean
  showSalary: boolean
  selectedJobId?: string
  selectedTemplateCode?: string
  templates: RecruitmentTemplateRow[]
}

function PanelForm({
  action,
  children,
  description,
  panelId,
  masterView,
  title,
  uploads,
}: {
  action: (formData: FormData) => Promise<void>
  children: React.ReactNode
  description: string
  panelId: string
  masterView?: "dataEntry" | "masterTables"
  title: string
  uploads?: readonly RetainedUploadRegistration[]
}) {
  const fields = (
    <>
      <input name="panel" type="hidden" value={panelId} />
      {masterView ? (
        <input name="master_view" type="hidden" value={masterView} />
      ) : null}
      <FieldGroup className={panelId === "mastersPanel" ? "grid gap-4 [&>*]:col-span-full [&>button]:w-fit" : "grid gap-4 md:grid-cols-2 xl:grid-cols-3 [&>button]:w-fit"}>
        {children}
      </FieldGroup>
    </>
  )
  return (
    <SectionCard width={panelId === "mastersPanel" ? "compact" : "wide"}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        {uploads ? (
          <PendingRetainedUploadForm action={action} uploads={uploads}>
            {fields}
          </PendingRetainedUploadForm>
        ) : (
          <form action={action}>{fields}</form>
        )}
      </CardContent>
    </SectionCard>
  )
}

function TextField({
  defaultValue,
  label,
  name,
  readOnly,
  required,
  type = "text",
}: {
  defaultValue?: string
  label: string
  name: string
  readOnly?: boolean
  required?: boolean
  type?: React.HTMLInputTypeAttribute
}) {
  const inputProps = { defaultValue, id: name, name, readOnly, required }
  return (
    <Field>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      {type === "time" ? <TimeInput {...inputProps} /> : <Input {...inputProps} type={type} />}
    </Field>
  )
}

function EmptyRow({ columns, label }: { columns: number; label: string }) {
  return (
    <TableRow>
      <TableCell
        className="py-10 text-center text-muted-foreground"
        colSpan={columns}
      >
        {label}
      </TableCell>
    </TableRow>
  )
}

function MastersPanel({
  canWrite,
  masterControls,
  masterKind = "department",
  masterView,
  masters,
}: Pick<
  RecruitmentPanelProps,
  "canWrite" | "masterControls" | "masterKind" | "masterView" | "masters"
>) {
  const activeMasterKind =
    masterKind === "designation" ? "designation" : "department"
  const activeView = masterView ?? "dataEntry"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"
  return (
    <>
      <MasterDataViewTabs
        activeView={activeView}
        allMastersHref="/?tab=dataEntryTab"
        csvDownloadAction={
          <MasterDataCsvDownloadButton
            columns={["name"]}
            fileName={`${masterKind}-master-template.csv`}
          />
        }
        csvImportAction={
          canWrite ? (
            <MasterDataCsvImportButton
              action={importRecruitmentMastersCsvAction}
              fields={{ master_kind: masterKind }}
            />
          ) : null
        }
        dataEntryHref={recruitmentMasterHref("dataEntry", masterKind)}
        exportAction={
          <DataDownloadButton
            href={`/hr/masters/export.csv?kind=${masterKind}`}
            label="Download CSV"
          />
        }
        masterTablesHref={recruitmentMasterHref("masterTables", masterKind)}
      />
      {canWrite && showDataEntry ? (
        <PanelForm
          action={saveMasterAction}
          description="The Code Is Generated Automatically From The Department Or Designation Name."
          panelId="mastersPanel"
          masterView={activeView}
          title={`Add A ${activeMasterKind === "department" ? "Department" : "Designation"}`}
        >
          <CompanyWideMasterScope />
          <input name="kind" type="hidden" value={activeMasterKind} />
          <TextField label="Name" name="name" required />
          <Button className="md:col-span-2 xl:col-span-3" type="submit">
            Save Master
          </Button>
        </PanelForm>
      ) : null}
      {showMasterTables ? (
        <MetricSummary
          scope="Selected HR master · before table filters"
          items={[
            {
              label:
                activeMasterKind === "department"
                  ? "Departments"
                  : "Designations",
              value:
                activeMasterKind === "department"
                  ? masters.departments.length
                  : masters.designations.length,
              tone: "information",
            },
          ]}
        />
      ) : null}
      {showMasterTables ? (
        <MasterTables
          canWrite={masterControls.update}
          canDelete={masterControls.delete}
          kind={activeMasterKind}
          masterView={activeView}
          masters={masters}
        />
      ) : null}
    </>
  )
}

function TemplatePanel({
  canWrite,
  masterControls,
  combinedRoles,
  masterView,
  masters,
  selectedTemplateCode,
  templates,
}: Pick<
  RecruitmentPanelProps,
  | "canWrite"
  | "masterControls"
  | "combinedRoles"
  | "masterView"
  | "masters"
  | "selectedTemplateCode"
  | "templates"
>) {
  const templateCode = nextRecruitmentTemplateCode(
    templates.map((template) => template.templateCode)
  )
  const activeView = masterView ?? "dataEntry"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"
  const templateParam = selectedTemplateCode
    ? `&template=${encodeURIComponent(selectedTemplateCode)}`
    : ""

  return (
    <>
      <MasterDataViewTabs
        activeView={activeView}
        allMastersHref="/?tab=dataEntryTab"
        csvDownloadAction={
          <MasterDataCsvDownloadButton
            columns={[
              "template_code",
              "name",
              "designation_code",
              "combined_role_id",
              "education",
              "experience_requirement",
              "gender",
              "minimum_salary",
              "maximum_salary",
              "shift_type",
              "shift_start_time",
              "shift_end_time",
              "job_description",
              "questions",
            ]}
            fileName="job-description-template-master-template.csv"
          />
        }
        csvImportAction={
          canWrite ? (
            <MasterDataCsvImportButton action={importJobTemplatesCsvAction} />
          ) : null
        }
        dataEntryHref={`/hr?panel=postMasterPanel&masterView=dataEntry${templateParam}`}
        exportAction={
          <DataDownloadButton
            href="/hr/masters/export.csv?kind=job_template"
            label="Download CSV"
          />
        }
        masterTablesHref={`/hr?panel=postMasterPanel&masterView=masterTables${templateParam}`}
      />
      {canWrite && showDataEntry ? (
        <PanelForm
          action={saveTemplateAction}
          description="Enter the job description and interview questions in separate text areas."
          panelId="postMasterPanel"
          masterView={activeView}
          title="Job Description Template"
        >
          <CompanyWideMasterScope />
          <TextField
            defaultValue={templateCode}
            label="Template Code (Auto-Generated)"
            name="template_code"
            readOnly
            required
          />
          <TextField label="Template Name" name="name" required />
          <TemplateScopeFields
            combinedRoles={combinedRoles}
            masters={masters}
            prefix="template"
          />
          <TextField label="Gender" name="gender" />
          <TextField label="Education" name="education" />
          <TextField
            label="Experience Requirement"
            name="experience_requirement"
          />
          <TextField
            label="Minimum Salary"
            name="minimum_salary"
            type="number"
          />
          <TextField
            label="Maximum Salary"
            name="maximum_salary"
            type="number"
          />
          <Field>
            <FieldLabel htmlFor="template-shift-type">Shift Type</FieldLabel>
            <NativeSelect id="template-shift-type" name="shift_type" required>
              <NativeSelectOption disabled value="">Select Shift Type</NativeSelectOption>
              <NativeSelectOption value="Day">Day</NativeSelectOption>
              <NativeSelectOption value="Night">Night</NativeSelectOption>
              <NativeSelectOption value="Rotation">Rotation</NativeSelectOption>
            </NativeSelect>
          </Field>
          <TextField label="Shift Start Time" name="shift_start_time" required type="time" />
          <TextField label="Shift End Time" name="shift_end_time" required type="time" />
          <Field className="md:col-span-2 xl:col-span-3">
            <FieldLabel htmlFor="template-responsibilities">
              Job Description
            </FieldLabel>
            <Textarea
              id="template-responsibilities"
              name="role_responsibilities"
              rows={8}
            />
          </Field>
          <Field className="col-span-full">
            <FieldLabel htmlFor="template-questions">Questions</FieldLabel>
            <Textarea id="template-questions" name="questions" rows={8} />
          </Field>
          <Button className="md:col-span-2 xl:col-span-3" type="submit">
            Save Template
          </Button>
        </PanelForm>
      ) : null}
      {showMasterTables ? (
        <MetricSummary
          scope="Loaded requirement templates · before table filters"
          items={[
            {
              label: "Templates",
              value: templates.length,
              tone: "information",
            },
            {
              label: "Combined Role",
              value: templates.filter((row) => row.combinedRoleId).length,
              description: "Templates for combined posts",
              tone: "brand",
            },
          ]}
        />
      ) : null}
      {showMasterTables ? (
        <JobTemplatesTable
          canWrite={masterControls.update}
          canDelete={masterControls.delete}
          combinedRoles={combinedRoles}
          initialTemplateCode={selectedTemplateCode}
          masterView={activeView}
          masters={masters}
          templates={templates}
        />
      ) : null}
    </>
  )
}

function ApprovedPostPanel({
  canWrite,
  masterControls,
  canCreateJob,
  jobs,
  masters,
  masterView,
  posts,
  templates,
}: Pick<
  RecruitmentPanelProps,
  | "canWrite"
  | "masterControls"
  | "canCreateJob"
  | "jobs"
  | "masters"
  | "masterView"
  | "posts"
  | "templates"
>) {
  const activeView = masterView ?? "dataEntry"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"

  return (
    <>
      <MasterDataViewTabs
        activeView={activeView}
        allMastersHref="/?tab=dataEntryTab"
        csvDownloadAction={
          <MasterDataCsvDownloadButton
            columns={[
              "department_code",
              "designation_code",
              "requirement_template_code",
            ]}
            fileName="approved-posts-template.csv"
          />
        }
        csvImportAction={
          canWrite ? (
            <MasterDataCsvImportButton
              action={importApprovedPostsCsvAction}
              fields={{
                masterMain: "hr_masters",
                masterSub: "approved_posts",
                masterUnit: "universal",
              }}
            />
          ) : null
        }
        dataEntryHref="/hr?panel=approvedPostPanel&masterView=dataEntry"
        exportAction={<DataDownloadButton href="/hr/approved-posts/export" />}
        masterTablesHref="/hr?panel=approvedPostPanel&masterView=masterTables"
      />
      {canWrite && showDataEntry ? (
        <PanelForm
          action={savePostAction}
          description="Register A Sanctioned Post And Connect It To Its Requirement Template."
          masterView={activeView}
          panelId="approvedPostPanel"
          title="Approved Post Form"
        >
          <ApprovedPostFields
            departments={masters.departments}
            designations={masters.designations}
            existingPostCodes={posts.map((post) => post.postCode)}
            templates={templates.map(({ id, name, templateCode }) => ({
              id,
              name,
              templateCode,
            }))}
          />
          <Button className="md:col-span-2 xl:col-span-3" type="submit">
            Save Approved Post
          </Button>
        </PanelForm>
      ) : null}
      {showMasterTables ? (
        <ApprovedPostsTable
          canWrite={masterControls.update}
          canDelete={masterControls.delete}
          canCreateJob={canCreateJob}
          jobs={jobs}
          masterView={activeView}
          posts={posts}
          templates={templates}
        />
      ) : null}
    </>
  )
}

function CombinedRolePanel({
  canWrite,
  masterControls,
  combinedRoles,
  masterView,
  posts,
  templates,
}: Pick<
  RecruitmentPanelProps,
  | "canWrite"
  | "masterControls"
  | "combinedRoles"
  | "masterView"
  | "posts"
  | "templates"
>) {
  const activeCombinedPostCodes = new Set(
    combinedRoles
      .filter((role) => role.status === "Active")
      .flatMap((role) => role.postCodes)
  )
  const availableCombinedPosts = posts.filter(
    (post) =>
      post.status !== "Inactive" && !activeCombinedPostCodes.has(post.postCode)
  )
  const activeView = masterView ?? "dataEntry"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"

  return (
    <>
      <MasterDataViewTabs
        activeView={activeView}
        csvDownloadAction={
          <MasterDataCsvDownloadButton
            columns={["combined_role_name", "post_codes", "primary_post_code"]}
            fileName="combined-approved-posts-template.csv"
          />
        }
        csvImportAction={
          canWrite ? (
            <MasterDataCsvImportButton
              action={importCombinedRolesCsvAction}
              fields={{
                masterMain: "hr_masters",
                masterSub: "combined_approved_posts",
                masterUnit: "universal",
              }}
            />
          ) : null
        }
        dataEntryHref="/hr?panel=combinedRolesPanel&masterView=dataEntry"
        masterTablesHref="/hr?panel=combinedRolesPanel&masterView=masterTables"
      />
      {canWrite && showDataEntry ? (
        <CombinedRoleForm
          existingVacancyCodes={combinedRoles.flatMap((role) =>
            role.vacancyCode ? [role.vacancyCode] : []
          )}
          masterView={activeView}
          posts={availableCombinedPosts.map(
            ({ department, designation, id, postCode, status }) => ({
              department,
              designation,
              id,
              postCode,
              status,
            })
          )}
        />
      ) : null}
      {showMasterTables ? (
        <MetricSummary
          scope="Combined approved posts · before table filters"
          items={[
            {
              label: "Combined Roles",
              value: combinedRoles.length,
              tone: "information",
            },
            {
              label: "Active",
              value: combinedRoles.filter((row) => row.status === "Active")
                .length,
              tone: "positive",
            },
          ]}
        />
      ) : null}
      {showMasterTables ? (
        <EditableCombinedRolesTable
          canDelete={masterControls.delete}
          canWrite={masterControls.update}
          combinedRoles={combinedRoles}
          masterView={activeView}
          posts={posts}
          templates={templates}
        />
      ) : null}
    </>
  )
}

function EmployeePanel({
  canCreateJob,
  canManageEmployees,
  canRecordDidNotJoin,
  masterControls,
  combinedRoles,
  employeeAssignments,
  employmentLetters,
  jobs,
  masterView,
  posts,
  templates,
}: Pick<
  RecruitmentPanelProps,
  | "canCreateJob"
  | "canManageEmployees"
  | "canRecordDidNotJoin"
  | "masterControls"
  | "combinedRoles"
  | "employeeAssignments"
  | "employmentLetters"
  | "jobs"
  | "masterView"
  | "posts"
  | "templates"
>) {
  const standalone = masterView === undefined
  const activeView = masterView ?? "masterTables"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"

  return (
    <>
      {standalone ? null : (
        <MasterDataViewTabs
          activeView={activeView}
          allMastersHref="/?tab=dataEntryTab"
          csvDownloadAction={
            <MasterDataCsvDownloadButton href="/hr/employee-assignments/template.csv" />
          }
          csvImportAction={
            masterControls.import ? (
              <MasterDataCsvImportButton
                action={importEmployeeAssignmentsCsvAction}
                fields={{
                  masterMain: "hr_masters",
                  masterSub: "employee_assignments",
                  masterUnit: "universal",
                }}
              />
            ) : null
          }
          dataEntryHref={recruitmentMasterHref(
            "dataEntry",
            "employee-assignment"
          )}
          exportAction={<DataDownloadButton href="/hr/employee-assignments/template" />}
          masterTablesHref={recruitmentMasterHref(
            "masterTables",
            "employee-assignment"
          )}
        />
      )}
      {showDataEntry && masterControls.import ? (
 <SectionCard width="standard">
          <CardHeader>
            <CardTitle>Bulk Employee Assignment</CardTitle>
          </CardHeader>
          <CardContent>
            <EmployeeAssignmentUpload />
          </CardContent>
 </SectionCard>
      ) : null}
      {showMasterTables ? (
        <ApprovedPostsTable
          employeeView
          canCreateJob={canCreateJob}
          canRecordDidNotJoin={canRecordDidNotJoin}
          combinedRoles={combinedRoles}
          employeeAssignments={employeeAssignments}
          employeeManagement={canManageEmployees}
          employmentLetters={employmentLetters}
          jobs={jobs}
          masterView={masterView}
          posts={posts}
          templates={templates}
        />
      ) : null}
    </>
  )
}

function JobsPanel({
  canWrite,
  combinedRoles,
  jobs,
  posts,
}: Pick<
  RecruitmentPanelProps,
  "canWrite" | "combinedRoles" | "jobs" | "posts"
>) {
  const recruitablePosts = listRecruitableApprovedPosts(posts, jobs)
  const combinedRoleById = new Map(combinedRoles.map((role) => [role.id, role]))
  const recruitablePostOptions = recruitablePosts.map((post) => ({
    combinedPostCodes: post.combinedRoleId
      ? (combinedRoleById.get(post.combinedRoleId)?.postCodes ?? [])
      : [],
    combinedRoleId: post.combinedRoleId,
    combinedRoleName: post.combinedRoleName,
    combinedVacancyCode: post.combinedVacancyCode,
    department: post.department,
    designation: post.designation,
    id: post.id,
    postCode: post.postCode,
    status: post.status,
    vacancyCode: post.vacancyCode,
  }))

  return (
    <>
      {canWrite ? (
        <PanelForm
          action={createJobAction}
          description="Create One Active Recruitment Opening From A Vacant Or Resigned Approved Post."
          panelId="jobsPanel"
          title="Create Job Post"
        >
          <RecruitablePostFields posts={recruitablePostOptions} />
          <TextField label="Target Date" name="target_date" type="date" />
          <Button className="md:col-span-2 xl:col-span-3" type="submit">
            Create Recruitment Opening
          </Button>
        </PanelForm>
      ) : null}
 <SectionCard>
        <CardHeader>
          <CardTitle>Job Posts</CardTitle>
          <CardDescription>{jobs.length} Recruitment Openings</CardDescription>
        </CardHeader>
        <CardContent>
 <OperationalTable>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>Vacancy</TableHead>
                <TableHead>Post</TableHead>
                <TableHead>Job Description Template</TableHead>
                <TableHead>Shift</TableHead>
                <TableHead>Posted</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Applicants</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.length ? (
                jobs.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {row.title}
                      <div className="font-mono text-xs text-muted-foreground">
                        {row.jobNumber}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono">
                      {row.vacancyCode}
                    </TableCell>
                    <TableCell className="font-mono">
                      {row.postCode ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono" data-filter-value={row.requirementTemplateCode ?? "—"}>
                      <JobTemplatePreviewLink code={row.requirementTemplateCode} />
                    </TableCell>
                    <TableCell>
                      {row.shiftType
                        ? `${row.shiftType}${row.shiftStartTime && row.shiftEndTime ? ` · ${row.shiftStartTime}–${row.shiftEndTime}` : ""}`
                        : "—"}
                    </TableCell>
                    <TableCell>{formatCalendarDate(row.postDate)}</TableCell>
                    <TableCell>{formatCalendarDate(row.targetDate ?? "—")}</TableCell>
                    <TableCell>{row.applicantCount}</TableCell>
                    <TableCell>
                      <StatusBadge value={row.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button asChild size="sm" variant="outline">
                          <AttachmentViewerLink
                            fileName={`${row.jobNumber}-job-post.pdf`}
                            href={`/hr/jobs/${row.id}/download`}
                            mediaType="application/pdf"
                          >
                            <Download data-icon="inline-start" />
                            Download Job Post
                          </AttachmentViewerLink>
                        </Button>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/hr/jobs/${row.id}`}>Open Job</Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <EmptyRow columns={10} label="No Job Posts Found." />
              )}
            </TableBody>
 </OperationalTable>
        </CardContent>
 </SectionCard>
    </>
  )
}

function LogCandidatePanel({
  canWrite,
  canLogCandidateEvent,
  candidates,
  masterControls,
  masters,
  masterView,
}: Pick<
  RecruitmentPanelProps,
  "canWrite" | "canLogCandidateEvent" | "candidates" | "masterControls" | "masters" | "masterView"
>) {
  const activeView = masterView ?? "dataEntry"
  const showDataEntry = activeView === "dataEntry"
  const showMasterTables = activeView === "masterTables"

  return (
    <>
      <MasterDataViewTabs
        activeView={activeView}
        csvDownloadAction={
          <MasterDataCsvDownloadButton
            columns={[
              "candidate_name",
              "phone",
              "email",
              "current_company",
              "experience",
              "source",
              "department_code",
              "designation_code",
              "initial_notes",
            ]}
            fileName="candidate-master-template.csv"
          />
        }
        csvImportAction={
          canWrite ? (
            <MasterDataCsvImportButton
              action={importCandidatesCsvAction}
              fields={{
                masterMain: "hr_masters",
                masterSub: "candidates",
                masterUnit: "universal",
              }}
            />
          ) : null
        }
        dataEntryHref="/hr?panel=candidatesPanel&masterView=dataEntry"
        masterTablesHref="/hr?panel=candidatesPanel&masterView=masterTables"
      />
      {canWrite && showDataEntry ? (
        <PanelForm
          action={saveCandidateAction}
          uploads={[
            { field: "resume", intent: { kind: "recruitment-candidate-resume" } },
          ]}
          description="Phone Number Is The Duplicate-Safe Candidate Identity."
          masterView={activeView}
          panelId="candidatesPanel"
          title="Log Candidate"
        >
          <TextField label="Candidate Name" name="name" required />
          <TextField label="Phone" name="phone" required />
          <TextField label="Email" name="email" type="email" />
          <TextField label="Current Company" name="current_company" />
          <TextField label="Experience" name="experience" />
          <Field>
            <FieldLabel htmlFor="candidate-source">Source</FieldLabel>
            <NativeSelect
              className="w-full"
              id="candidate-source"
              name="source"
            >
              <NativeSelectOption value="">Not Selected</NativeSelectOption>
              {candidateSourceOptions.map((source) => (
                <NativeSelectOption key={source} value={source}>
                  {source}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="candidate-department">
              Preferred Department
            </FieldLabel>
            <NativeSelect
              className="w-full"
              id="candidate-department"
              name="department_code"
            >
              <NativeSelectOption value="">Not Selected</NativeSelectOption>
              {masters.departments.map((row) => (
                <NativeSelectOption key={row.id} value={row.code}>
                  {row.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="candidate-designation">Designation</FieldLabel>
            <NativeSelect
              className="w-full"
              id="candidate-designation"
              name="designation_code"
            >
              <NativeSelectOption value="">Not Selected</NativeSelectOption>
              {masters.designations.map((row) => (
                <NativeSelectOption key={row.id} value={row.code}>
                  {row.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="candidate-resume">Resume (Pdf)</FieldLabel>
            <Input
              accept="application/pdf,.pdf"
              id="candidate-resume"
              name="resume"
              type="file"
            />
            <p className="text-xs text-muted-foreground">
              Optional. Maximum 10 Mb.
            </p>
          </Field>
          <Field className="md:col-span-2 xl:col-span-3">
            <FieldLabel htmlFor="candidate-notes">Initial Notes</FieldLabel>
            <Textarea id="candidate-notes" name="notes" />
          </Field>
          <Button className="md:col-span-2 xl:col-span-3" type="submit">
            Save Candidate
          </Button>
        </PanelForm>
      ) : null}
      {showMasterTables ? (
        <MetricSummary
          scope="Loaded candidate register · before table filters"
          items={[
            {
              label: "Candidates",
              value: candidates.length,
              tone: "information",
            },
            {
              label: "With Resume",
              value: candidates.filter((row) => row.hasResume).length,
              tone: "positive",
            },
            {
              label: "Without Resume",
              value: candidates.filter((row) => !row.hasResume).length,
              tone: "warning",
            },
          ]}
        />
      ) : null}
      {showMasterTables ? (
        <CandidatesTable
          canEditCandidate={masterControls.update}
          canWrite={canLogCandidateEvent}
          candidates={candidates}
          masterView={activeView}
        />
      ) : null}
    </>
  )
}

function CandidateSearchPanel({
  canWrite,
  candidates,
  jobs,
  returnJobId,
  selectedJobId,
}: Pick<
  RecruitmentPanelProps,
  "canWrite" | "candidates" | "jobs" | "returnJobId" | "selectedJobId"
>) {
  return (
    <CandidateAssignmentPanel
      canWrite={canWrite}
      candidates={candidates}
      initialJobId={selectedJobId}
      jobs={jobs}
      returnJobId={returnJobId}
    />
  )
}

function InterviewsPanel({
  canScheduleInterview,
  canWithdrawCandidate,
  canWrite,
  interviews,
  selectedAppointmentApplicationId,
}: Pick<
  RecruitmentPanelProps,
  "canScheduleInterview" | "canWithdrawCandidate" | "canWrite" | "interviews" | "selectedAppointmentApplicationId"
>) {
  return (
    <>
      <InterviewScheduleBoard
        appointmentApplicationId={selectedAppointmentApplicationId}
        canSchedule={canScheduleInterview}
        canWithdraw={canWithdrawCandidate}
        canWrite={canWrite}
        interviews={interviews}
      />
      {canWrite ? <InterviewScheduleForm interviews={interviews} /> : null}
    </>
  )
}

function RecruitmentPanelContent(props: RecruitmentPanelProps) {
  switch (props.panelId) {
    case "postMasterPanel":
      return (
        <TemplatePanel
          masterControls={props.masterControls}
          canWrite={props.canWrite}
          combinedRoles={props.combinedRoles}
          masterView={props.masterView}
          masters={props.masters}
          selectedTemplateCode={props.selectedTemplateCode}
          templates={props.templates}
        />
      )
    case "approvedPostPanel":
      return (
        <ApprovedPostPanel
          masterControls={props.masterControls}
          canCreateJob={props.canCreateJob}
          canWrite={props.canWrite}
          jobs={props.jobs}
          masters={props.masters}
          masterView={props.masterView}
          posts={props.posts}
          templates={props.templates}
        />
      )
    case "combinedRolesPanel":
      return (
        <CombinedRolePanel
          masterControls={props.masterControls}
          canWrite={props.canWrite}
          combinedRoles={props.combinedRoles}
          masterView={props.masterView}
          posts={props.posts}
          templates={props.templates}
        />
      )
    case "employeeMasterPanel":
      return (
        <EmployeePanel
          canCreateJob={props.canCreateJob}
          canManageEmployees={props.canManageEmployees}
          canRecordDidNotJoin={props.canRecordDidNotJoin}
          masterControls={props.masterControls}
          combinedRoles={props.combinedRoles}
          employeeAssignments={props.employeeAssignments}
          employmentLetters={props.employmentLetters}
          jobs={props.jobs}
          masterView={props.masterView}
          posts={props.posts}
          templates={props.templates}
        />
      )
    case "employeeDataPanel":
      return (
        <EmployeeDataRegister
          assignments={props.employeeAssignments}
          canManage={props.canManageEmployees}
        />
      )
    case "jobsPanel":
      return (
        <JobsPanel
          canWrite={props.canWrite}
          combinedRoles={props.combinedRoles}
          jobs={props.jobs}
          posts={props.posts}
        />
      )
    case "candidatesPanel":
      return (
        <LogCandidatePanel
          canWrite={props.canWrite}
          canLogCandidateEvent={props.canLogCandidateEvent}
          candidates={props.candidates}
          masterControls={props.masterControls}
          masters={props.masters}
          masterView={props.masterView}
        />
      )
    case "candidateSearchPanel":
      return (
        <CandidateSearchPanel
          canWrite={props.canWrite}
          candidates={props.candidates}
          jobs={props.jobs}
          returnJobId={props.returnJobId}
          selectedJobId={props.selectedJobId}
        />
      )
    case "interviewsPanel":
      return (
        <InterviewsPanel
          canScheduleInterview={props.canScheduleInterview}
          canWithdrawCandidate={props.canWithdrawCandidate}
          canWrite={props.canWrite}
          interviews={props.interviews}
          selectedAppointmentApplicationId={
            props.selectedAppointmentApplicationId
          }
        />
      )
    case "interviewWorkspacePanel":
      return (
        <InterviewResultsWorkspace
          records={props.interviewRecords}
          pendingOffers={props.pendingOffers}
        />
      )
    case "probationRemindersPanel":
      return (
        <ProbationEndReminders
          assignments={props.employeeAssignments}
          employmentLetters={props.employmentLetters}
          posts={props.posts}
          canManageEmployees={props.canManageEmployees}
          canViewOfferLetters={props.canViewOfferLetters}
          appointmentAssignmentId={
            props.selectedProbationAppointmentAssignmentId
          }
          pfEsic={props.pfEsic}
          pfEsicFirst={props.pfEsicFirst}
          showSalary={props.showSalary}
        />
      )
    case "employeeAssignmentHistoryPanel":
      return (
        <EmployeeAssignmentHistory
          assignments={props.employeeAssignments}
          canManageEmployees={props.canManageEmployees}
          employmentLetters={props.employmentLetters}
        />
      )
    case "conversationLogsPanel":
      return (
        <ConversationLogsTable
          canWrite={props.canWrite}
          events={props.candidateEvents}
        />
      )
    default:
      return (
        <MastersPanel
          masterControls={props.masterControls}
          canWrite={props.canWrite}
          masterKind={props.masterKind}
          masterView={props.masterView}
          masters={props.masters}
        />
      )
  }
}

export function RecruitmentPanel(props: RecruitmentPanelProps) {
  const linkedCodes = new Set(
    props.panelId === "jobsPanel"
      ? props.jobs.map((row) => row.requirementTemplateCode)
      : props.panelId === "interviewsPanel"
        ? props.interviews.map((row) => row.requirementTemplateCode)
        : props.posts.map((row) => row.requirementTemplateCode)
  )
  return (
    <JobTemplatePreviewProvider
      edit={props.canEditTemplate && props.panelId !== "interviewsPanel"
        ? {
            combinedRoles: props.combinedRoles,
            masterView: props.masterView,
            masters: props.masters,
            panelId: props.panelId,
          }
        : undefined}
      templates={props.templates.filter((row) => linkedCodes.has(row.templateCode))}
    >
      <RecruitmentPanelContent {...props} />
    </JobTemplatePreviewProvider>
  )
}
