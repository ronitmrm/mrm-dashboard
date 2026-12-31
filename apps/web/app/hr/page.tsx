import {
  createEmployeeDataRepository,
  createPayrollRepository,
  createRecruitmentEmploymentLetterRepository,
  createRecruitmentRepository,
  groupEmployeeTerms,
  type RecruitmentCandidateEventRow,
  type RecruitmentCandidateRow,
  type RecruitmentCombinedRoleRow,
  type RecruitmentEmployeeAssignmentRow,
  type RecruitmentInterviewRow,
  type RecruitmentPendingOfferRow,
  type RecruitmentInterviewRecordRow,
  type RecruitmentJobRow,
  type RecruitmentMasterSnapshot,
  type RecruitmentEmploymentLetterRow,
  type RecruitmentPostRow,
  type RecruitmentTemplateRow,
} from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { redirect } from "next/navigation"
import { PinDashboardMetricButton } from "@/components/dashboard/pin-dashboard-metric-button"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { importEmployeeDataCsvAction, importPastEmploymentCsvAction } from "./employees/actions"

import { RecruitmentPanel } from "@/components/hr/recruitment-panel"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { hrMasterForPanel, masterCapability, masterComponentActions, masterPermissionOptions, previousMasterCapabilities, scopedMasters, supportedMasterActions } from "@/lib/auth/master-capabilities"
import { requireHrPage } from "@/lib/auth/require-hr-page"
import { hrTaskCapabilities } from "@/lib/auth/task-capabilities"
import { hrMasterNavigation, hrNavigation } from "@/lib/unified-navigation"
import { normalizeRecruitmentMasterKind } from "@/lib/recruitment-master-navigation"
import type { PfEsicTaskData } from "@/components/hr/pf-esic-tasks"
import { istDateValue } from "@/lib/date-time"
import { pfEsicTasks } from "@/lib/hr/pf-esic"
import { hrMasterControls } from "./master-access"

export const dynamic = "force-dynamic"

export default async function HrRecruitmentPage({
  searchParams,
}: {
  searchParams: Promise<{
    appointment?: string
    error?: string
    job?: string
    kind?: string
    masterView?: string
    panel?: string
    probationAppointment?: string
    returnJob?: string
    success?: string
    taskView?: string
    template?: string
  }>
}) {
  const feedback = await searchParams
  const routeNavigation = [...hrMasterNavigation, ...hrNavigation]
  const requestedItem = routeNavigation.find(
    (item) => item.panelId === feedback.panel
  )
  const activeItem = requestedItem ?? hrNavigation[0]
  if (!activeItem) redirect("/unauthorized")

  const selectedMaster = hrMasterForPanel(activeItem.panelId, feedback.kind)
  const session = selectedMaster ? await requireCapability(masterCapability(selectedMaster, "read"), activeItem.href) : await requireHrPage(
    activeItem.requiredCapability,
    activeItem.href
  )
  const rawGrants = await listGrantedCapabilities(
    session.user.id,
    ["hr.payroll.read", ...Object.values(hrTaskCapabilities), ...masterPermissionOptions.map(({ key }) => key)]
  )
  const replacedActions = new Set(scopedMasters.filter(({ main }) => main === "hr_masters").flatMap((master) => supportedMasterActions(master).filter((action) => action !== "read").flatMap((action) => previousMasterCapabilities(master, action))))
  const grants = [...rawGrants.filter((key) => !replacedActions.has(key) && !key.startsWith("masters.")), ...(selectedMaster ? masterComponentActions(selectedMaster, rawGrants) : [])]
  const masterControls = hrMasterControls(selectedMaster, rawGrants)
  const canEditTemplate = rawGrants.includes(masterCapability("job_templates", "save"))
  const canManageEmployees = masterControls.assign
  const canWrite = selectedMaster ? masterControls.create : grants.some(
    (capability) =>
      capability !== hrTaskCapabilities.assignEmployee &&
      capability !== hrTaskCapabilities.bulkAssignEmployees
  )

  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const letterRepository = createRecruitmentEmploymentLetterRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  let candidates: RecruitmentCandidateRow[] = []
  let candidateEvents: RecruitmentCandidateEventRow[] = []
  let combinedRoles: RecruitmentCombinedRoleRow[] = []
  let employmentLetters: RecruitmentEmploymentLetterRow[] = []
  let employeeAssignments: RecruitmentEmployeeAssignmentRow[] = []
  let interviews: RecruitmentInterviewRow[] = []
  let pendingOffers: RecruitmentPendingOfferRow[] = []
  let interviewRecords: RecruitmentInterviewRecordRow[] = []
  let jobs: RecruitmentJobRow[] = []
  let posts: RecruitmentPostRow[] = []
  let templates: RecruitmentTemplateRow[] = []
  let masters: RecruitmentMasterSnapshot = {
    departments: [],
    designations: [],
  }
  let pfEsic: PfEsicTaskData | undefined
  let stats
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const panelId = activeItem.panelId
    // Free posts whose resigned employee is past the last working day before anything reads them.
    await repository.releasePastDueResignedPosts(organizationId)
    const needsMasters = [
      "mastersPanel",
      "postMasterPanel",
      "approvedPostPanel",
      "candidatesPanel",
    ].includes(panelId) || (canEditTemplate && ["combinedRolesPanel", "employeeMasterPanel", "jobsPanel"].includes(panelId))
    const needsTemplates = [
      "postMasterPanel",
      "approvedPostPanel",
      "combinedRolesPanel",
      "employeeMasterPanel",
      "jobsPanel",
      "interviewsPanel",
    ].includes(panelId)
    const needsPosts = [
      "approvedPostPanel",
      "combinedRolesPanel",
      "employeeMasterPanel",
      "interviewsPanel",
      "jobsPanel",
    ].includes(panelId) || (panelId === "probationRemindersPanel" && canManageEmployees)
    const needsCombinedRoles = [
      "postMasterPanel",
      "approvedPostPanel",
      "combinedRolesPanel",
      "employeeMasterPanel",
      "jobsPanel",
    ].includes(panelId)
    const needsCandidates = [
      "candidatesPanel",
      "candidateSearchPanel",
    ].includes(panelId)
    const needsJobs = [
      "approvedPostPanel",
      "jobsPanel",
      "candidateSearchPanel",
      "employeeMasterPanel",
    ].includes(panelId)

    const [
      loadedStats,
      loadedMasters,
      loadedTemplates,
      loadedPosts,
      loadedCombinedRoles,
      loadedCandidates,
      loadedJobs,
      loadedInterviews,
      loadedInterviewRecords,
      loadedPendingOffers,
      loadedCandidateEvents,
      loadedEmploymentLetters,
      loadedEmployeeAssignments,
    ] = await Promise.all([
      repository.count(organizationId),
      needsMasters
        ? repository.listMasters(organizationId)
        : Promise.resolve(masters),
      needsTemplates
        ? repository.listTemplates(organizationId)
        : Promise.resolve(templates),
      needsPosts
        ? repository.listPosts(organizationId)
        : Promise.resolve(posts),
      needsCombinedRoles
        ? repository.listCombinedRoles(organizationId)
        : Promise.resolve(combinedRoles),
      needsCandidates
        ? repository.listCandidates(organizationId)
        : Promise.resolve(candidates),
      needsJobs ? repository.listJobs(organizationId) : Promise.resolve(jobs),
      ["interviewsPanel", "interviewWorkspacePanel"].includes(panelId)
        ? repository.listInterviews(organizationId)
        : Promise.resolve(interviews),
      panelId === "interviewWorkspacePanel"
        ? repository.listInterviewRecords(organizationId)
        : Promise.resolve(interviewRecords),
      panelId === "interviewWorkspacePanel"
        ? repository.listAwaitingOfferResponses(organizationId)
        : Promise.resolve(pendingOffers),
      panelId === "conversationLogsPanel"
        ? repository.listCandidateEvents(organizationId)
        : Promise.resolve(candidateEvents),
      ["employeeMasterPanel", "probationRemindersPanel", "employeeAssignmentHistoryPanel"].includes(panelId)
        ? letterRepository.list(organizationId)
        : Promise.resolve(employmentLetters),
      ["employeeMasterPanel", "employeeDataPanel", "probationRemindersPanel", "employeeAssignmentHistoryPanel"].includes(panelId)
        ? repository.listEmployeeAssignments(organizationId)
        : Promise.resolve(employeeAssignments),
    ])
    stats = loadedStats
    masters = loadedMasters
    templates = loadedTemplates
    posts = loadedPosts
    combinedRoles = loadedCombinedRoles
    candidates = loadedCandidates
    jobs = loadedJobs
    interviews = loadedInterviews
    interviewRecords = loadedInterviewRecords
    pendingOffers = loadedPendingOffers
    candidateEvents = loadedCandidateEvents
    employmentLetters = loadedEmploymentLetters
    employeeAssignments = loadedEmployeeAssignments
    if (panelId === "probationRemindersPanel") {
      const connectionString = readAuthEnvironment().connectionString
      const employeeData = createEmployeeDataRepository({ connectionString })
      const payroll = createPayrollRepository({ connectionString })
      try {
        const today = istDateValue()
        const terms = groupEmployeeTerms(employeeAssignments).filter((term) => !term.endedOn || term.endedOn >= today)
        const [checks, salaries, details] = await Promise.all([
          employeeData.listPfEsicChecks(organizationId),
          payroll.listLatestSalaries(organizationId),
          employeeData.listDetails(organizationId, terms.map((term) => term.anchorId)),
        ])
        pfEsic = pfEsicTasks({ terms, checks, salaries, today, details: new Map(details.map((record) => [record.assignmentId, record.term])) })
        // Salary amounts leave the server only for people who may see Salary.
        if (!rawGrants.includes("hr.payroll.read")) for (const row of [...pfEsic.pending, ...pfEsic.rest]) row.salary = null
      } finally {
        await Promise.all([employeeData.close(), payroll.close()])
      }
    }
  } finally {
    await Promise.all([repository.close(), letterRepository.close()])
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="HR Recruitment"
        actions={
          activeItem.panelId === "employeeDataPanel" ? (
            <>
              <DataDownloadButton
                href="/hr/employees/export.csv"
                label="Download CSV"
              />
              {masterControls.import ? (
                <MasterDataCsvImportButton action={importEmployeeDataCsvAction} />
              ) : null}
            </>
          ) : activeItem.panelId === "employeeAssignmentHistoryPanel" ? (
            <>
              <DataDownloadButton
                href="/hr/employees/past.csv"
                label="Download Past Employment"
              />
              {masterControls.import ? (
                <MasterDataCsvImportButton
                  action={importPastEmploymentCsvAction}
                  label="Upload Past Employment"
                />
              ) : null}
            </>
          ) : null
        }
      />

      {feedback.error ? (
        <Alert variant="destructive">
          <AlertDescription>{feedback.error}</AlertDescription>
        </Alert>
      ) : null}
      {feedback.success ? (
        <Alert>
          <AlertDescription>{feedback.success}</AlertDescription>
        </Alert>
      ) : null}

      {activeItem.panelId !== "mastersPanel" &&
      activeItem.panelId !== "postMasterPanel" &&
      activeItem.panelId !== "approvedPostPanel" &&
      activeItem.panelId !== "combinedRolesPanel" &&
      activeItem.panelId !== "candidatesPanel" &&
      activeItem.panelId !== "employeeMasterPanel" &&
      activeItem.panelId !== "employeeDataPanel" &&
      activeItem.panelId !== "probationRemindersPanel" &&
      activeItem.panelId !== "employeeAssignmentHistoryPanel" &&
      activeItem.panelId !== "interviewsPanel" &&
      activeItem.panelId !== "interviewWorkspacePanel" ? (
        <MetricSummary
          scope="HR overview · all records, before table filters"
          items={(
            [
              {
                label: "Approved Posts",
                metricId: "hr.approved-posts",
                value: stats.posts,
                tone: "information",
              },
              {
                label: "Vacant Posts",
                metricId: "hr.vacant-posts",
                value: stats.vacantPosts,
                tone: "warning",
              },
              {
                label: "Templates",
                metricId: "hr.templates",
                value: stats.templates,
                tone: "brand",
              },
              {
                label: "Open Jobs",
                metricId: "hr.open-jobs",
                value: stats.openJobs,
                tone: "accent",
              },
              {
                label: "Candidates",
                metricId: "hr.candidates",
                value: stats.candidates,
                tone: "information",
              },
              {
                label: "Interviews",
                metricId: "hr.interviews",
                value: stats.interviews,
                tone: "brand",
              },
            ] as const
          ).map(({ label, metricId, value, tone }) => ({
            action: <PinDashboardMetricButton metricId={metricId} />,
            label,
            tone,
            value,
          }))}
        />
      ) : null}

      <RecruitmentPanel
        masterControls={masterControls}
        canCreateJob={grants.includes(hrTaskCapabilities.createJob)}
        canLogCandidateEvent={grants.includes(hrTaskCapabilities.logCandidateEvent)}
        canEditTemplate={canEditTemplate}
        canManageEmployees={canManageEmployees}
        canRecordDidNotJoin={rawGrants.includes(hrTaskCapabilities.completeCandidateAppointment)}
        canScheduleInterview={grants.includes(hrTaskCapabilities.scheduleInterview)}
        canWithdrawCandidate={grants.includes(hrTaskCapabilities.withdrawCandidateApplication)}
        canWrite={canWrite}
        candidates={candidates}
        candidateEvents={candidateEvents}
        combinedRoles={combinedRoles}
        employmentLetters={employmentLetters}
        employeeAssignments={employeeAssignments}
        interviews={interviews}
        interviewRecords={interviewRecords}
        pendingOffers={pendingOffers}
        canViewOfferLetters={rawGrants.includes(masterCapability("employee_assignments", "read"))}
        jobs={jobs}
        masters={masters}
        masterKind={normalizeRecruitmentMasterKind(feedback.kind)}
        masterView={
          selectedMaster && !canWrite && !masterControls.import ? "masterTables" : feedback.masterView === "dataEntry" ||
          feedback.masterView === "masterTables"
            ? feedback.masterView
            : undefined
        }
        panelId={activeItem.panelId}
        pfEsic={pfEsic}
        pfEsicFirst={feedback.taskView === "pfEsic"}
        showSalary={rawGrants.includes("hr.payroll.read")}
        posts={posts}
        returnJobId={feedback.returnJob}
        selectedAppointmentApplicationId={
          grants.includes(hrTaskCapabilities.completeCandidateAppointment)
            ? feedback.appointment
            : undefined
        }
        selectedProbationAppointmentAssignmentId={feedback.probationAppointment}
        selectedJobId={feedback.job}
        selectedTemplateCode={feedback.template}
        templates={templates}
      />
    </div>
  )
}
