"use client"

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type FormEvent,
  type ReactNode,
  type SetStateAction,
} from "react"
import { ReworkRouteEditor } from "@/components/rework-route-editor"
import { ParallelMachineReadinessReview } from "@/components/parallel-machine-readiness-review"
import type { ParallelMachineReview, ParallelWipDecision } from "@workspace/db"
import Image from "next/image"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { isProductionFloorTab } from "@/lib/auth/production-floor-capabilities"
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Eye,
  FileText,
  Gauge,
  LayoutDashboard,
  ListChecks,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Route,
  Search,
  Sun,
  Trash2,
  Undo2,
  Wrench,
} from "lucide-react"

import { Badge, StatusBadge } from "@workspace/ui/components/badge"
import type { MaintenanceRequestRow } from "@workspace/db"
import type { MaintenanceFollowUp, MaintenanceWorkPhotoTarget } from "@workspace/db"
import { MaintenanceFollowUpCell } from "@/components/maintenance/maintenance-follow-up-cell"
import { rawMaterialRejectionBalance } from "@workspace/db/rejection-domain"
import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  type MetricCardTone,
} from "@workspace/ui/components/card"
import { Empty } from "@workspace/ui/components/empty"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"
import { Separator } from "@workspace/ui/components/separator"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@workspace/ui/components/sidebar"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  DashboardErrorState,
  DashboardLoadingSkeleton,
  PageHeader,
  DashboardSection,
  DataTableCard,
} from "@/components/dashboard/dashboard-components"

import { MasterDataViewTabs } from "@/components/master-data-view-tabs"
import {
  PageActionsTarget,
  useShellPageActions,
} from "@/components/ui/page-actions"
import { PlanningControlReview } from "@/components/planning-control-review"
import { ReleaseSetupPlannerForm } from "@/components/release-setup-planner-form"
import { plannerWorkflowResolutionPayload } from "@/lib/planner-workflow-resolution"
import { DataDownloadButton } from "@/components/data-download-button"
import {
  MasterDataCsvClientImportButton,
  MasterDataCsvDownloadButton,
  MasterDataCsvImportButton,
} from "@/components/master-data-csv-import-button"
import { importStoreMasterCsvAction } from "@/app/store/master-transfer-action"

import {
  dashboardCoverageNotice,
  dashboardDeliveryNotice,
} from "@/lib/dashboard-delivery-client"
import { useDashboardDelivery } from "@/hooks/use-dashboard-delivery"
import { useConditionalRecords } from "@/hooks/use-conditional-records"
import {
  dashboardPayloadFromState,
  dashboardPayloadForProductionFloor,
  dashboardRefreshStatusFromState,
  dateSortValue,
  defaultProductionFloorCode,
  formatNumber,
  normalizeProductionFloorCode,
  productionFloors,
  toDashboardViewModel,
  universalProductionDashboardRows,
  type ProductionFloorCode,
} from "@/lib/dashboard-view-model"
import {
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  istDateTimeInputToIso,
  istDateTimeInputValue,
  istDateValue,
} from "@/lib/date-time"
import {
  checklistWorkspaceEntryTypes,
  columnsForProductionMaster,
  dataEntryRowsForProductionMaster,
  productionMasterTableEntryTypes,
  productionMasterRowSources,
  qualityWorkspaceEntryTypes,
  rowsForProductionMaster,
} from "@/lib/production-master-tables"
import {
  isCompanyWideMasterEntryType,
  masterDataDashboardHref,
} from "@/lib/master-data-navigation"
import { masterSelectionFromContext } from "@/lib/master-module"
import {
  useMasterAccess,
  useMasterStateUrl,
  useQualityParameterControlAccess,
} from "@/components/master-access-provider"
import {
  useOperationalEntryAccess,
  useOperationalEntryStateUrl,
} from "@/components/operational-entry-access-provider"
import {
  immutableMasterFields,
  masterDataEntryTypes,
  masterEditDefaults,
  operationalDataEntryTypes,
  operationalEntryRows,
} from "@/lib/master-data-workspaces"
import {
  externalOperationalEntryOptions,
  operationalDataDashboardHref,
  type ExternalOperationalEntryOption,
} from "@/lib/operational-entry-navigation"
import { operationalEntrySelectionFromContext } from "@/lib/operational-entry-module"
import { formatRmInwardDate } from "@/lib/rm-inward-date"
import { productionWeighingTotals } from "@workspace/db/production-session-domain"
import { WeighingsField } from "@/components/weighings-field"
import { emptyWeighingsDraft, weighingsFromDraft, type WeighingsDraft } from "@/lib/production-session-entry"
import { formatCsvDate, isCsvDateColumn } from "@/lib/csv-date"
import { formatCalendarDate, parseCalendarDateInput } from "@workspace/ui/lib/calendar-date"
import { FormGrid, StandardDialogContent } from "@/components/ui/golden-patterns"
import { isBlastingMachine } from "@workspace/db/production-cycle"
import { MachineChecklistAssignments } from "@/components/machine-checklist-assignments"
import {
  refreshLockFromStatus,
  refreshLockHasSettled,
  type PlanningRefreshLock,
} from "@/lib/dashboard-live-state"
import {
  readFirstPieceInspectionDraft as readFirstPieceInspectionDraftFromStorage,
  removeFirstPieceInspectionDraft as removeFirstPieceInspectionDraftFromStorage,
  writeFirstPieceInspectionDraft as writeFirstPieceInspectionDraftToStorage,
  type FirstPieceInspectionDraft,
} from "@/lib/first-piece-inspection-draft"
import {
  firstPieceTaskReportId,
  firstPieceReportView,
  qualityDowntimeRestartTasks,
  type FirstPieceReportView,
} from "@/lib/quality-control-workspace"
import {
  compatibleDestinationMachineOptions,
  machineConstraintAffectedRows,
  machineConstraintQueueReview,
  type MachineConstraintQueueReviewGroup,
} from "@/lib/machine-constraint-review"
import { dispatchReadyJobCards } from "@/lib/job-card-action-planning"
import {
  maintenanceChecklistStepsForSchedule,
  type MaintenanceChecklistStep,
  maintenanceChecklistRowsForSchedule,
  maintenanceDowntimeReasonRows,
  maintenanceMasterRowsForMachineAssignment,
} from "@/lib/maintenance-schedule-options"
import { mechanicalWorkRowsForDate, plannedMaintenanceScheduleRows, unifiedMechanicalWorkRows } from "@/lib/maintenance-work-list"
import { MachineStoreAssets } from "@/components/machine-store-assets"
import { MetricSummary } from "@/components/ui/golden-patterns"
import {
  StoreMasterWorkspace,
  type StoreMasterData,
} from "@/app/store/masters/master-workspace"
import {
  planningRefreshStatusMessage,
  shouldQueuePlanningRefresh,
  shouldRefreshStalePlanningSnapshot,
  stalePlanningRefreshKey,
} from "@/lib/planning-refresh-policy"
import { plannerActionHistoryRows } from "@/lib/planner-action-history"
import {
  PlannerActionDetails,
  PlannerSetupDecision,
  PlannerQueuePosition,
  PlannerQueueTable,
  type PlannerQueueRow,
} from "@/components/planner-queue-review"
import { StandardState } from "@workspace/ui/components/standard-state"
import { cn } from "@workspace/ui/lib/utils"
import { ReopenSetupPlannerForm } from "@/components/reopen-setup-planner-form"
import {
  machineIssueNeedsReview,
  openMachineIssues,
  plannerPendingMachineIssueRows,
} from "@/lib/planner-pending-review"
import {
  duplicateQualityParameterCombination,
  hasNonNumericQualityTolerance,
  mergeQualityInspectionParameterRows,
  qualityInspectionParameterInputType as qualityParameterInputType,
  qualityInspectionReadingResult as qualityReadingResult,
} from "@/lib/quality-parameter-set"
import {
  activeEmployeeForCode,
  productionWorkerOptions,
  workerOptionLabel,
  type WorkerOption,
  type EmployeeOption,
} from "@/lib/shared-employee-master"
import {
  nextShopFloorStageId,
  normalizeShopFloorStage,
  openProductionSessionForShopFloorItem,
  productionSessionDetailHref,
  shopFloorNoPendingActionLabel,
  shopFloorRowIsExplicitlyStopped,
  shopFloorRowIsProducedHistory,
  shopFloorRowIsProductionCurrent,
  shopFloorStageIdsForMachine,
} from "@/lib/shop-floor-workflow"
import {
  priorityChangePlan,
  priorityPlanHeldBlockers,
  priorityPlanQueueBeforeSetups,
  priorityPlanStepPreviewState,
  priorityPlanStepWindows,
  type PriorityPlanStep,
} from "@/lib/priority-change-plan"
import type { PriorityPlanWindow } from "@/lib/priority-plan-scenarios"
import {
  applyShopFloorStatusPatches,
  retainUnconfirmedShopFloorStatusPatches,
  shopFloorStatusPatchFromAction,
  upsertShopFloorStatusPatch,
  type ShopFloorStatusPatch,
} from "@/lib/shop-floor-optimistic"
import { useTheme } from "@/components/theme-provider"
import { UnifiedSidebarNavigation } from "@/components/unified-sidebar-navigation"
import { OperationalWorkspaceTabs } from "@/components/operational-workspace-tabs"
import {
  MaintenanceWorkPhotos,
  type MaintenanceWorkPhotosHandle,
} from "@/components/maintenance/maintenance-work-photos"
import { UserAccountFooter } from "@/components/user-account-footer"
import { JobCardRegister } from "@/components/job-card-register"
import {
  ShiftIdleOperatorsQueue,
  useShiftIdleOperators,
} from "@/components/shift-idle-operators"
import { RouteChangeTargetPicker } from "@/components/route-change-target-picker"
import {
  PlannerDecisionWorkspace,
  type PlannerDecisionAction,
  type PlannerDecisionView,
} from "@/components/planner-decision-workspace"
import { UrgentDeliveryPlannerForm } from "@/components/urgent-delivery-planner-form"
import type { UnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import {
  externalMasterDataOptions,
  type ExternalMasterDataOption,
} from "@/lib/master-data-navigation"
import {
  dashboardNavigation as navItems,
  dashboardTabHref,
  dashboardNavigationDestination,
  legacyMasterEntryForDashboardTab,
  type DashboardTabId,
  jobCardWorkspaceHref,
} from "@/lib/unified-navigation"
import { normalizeUserEnteredPayload } from "@workspace/db/user-entry-text"
import {
  formatPlanningFinish,
  machineTypeForFamily,
} from "@workspace/db/planning-rules"
import {
  machineFamilyOptions,
  missingToolingLabels,
  planningMasterPayload,
  routeMasterLineKey,
  routeMasterLineOptions,
  setupNameOptions,
  toolingFields,
} from "@/lib/planning-master-contract"
import { toolingToMake } from "@workspace/db/tooling-requirement"

type DashboardPayload = Record<string, unknown>
type SubmitActionOptions = {
  throwOnError?: boolean
  onSuccess?: (result: DashboardApiResult) => void
}
type SubmitAction = (
  path: string,
  body: Record<string, unknown>,
  options?: SubmitActionOptions
) => Promise<void>

type ActionStatus = { tone: "default" | "destructive"; message: string } | null

type DashboardApiResult = {
  code?: string
  message: string
  queued?: boolean
  skipped?: boolean
}

type DataEntrySpec = {
  entryType: string
  title: string
  description: string
  fields: LegacyField[]
}
type QualityParameterDraft = {
  draftId: string
  persisted?: boolean
  parameterCode?: string
  sequence: string
  parameterName: string
  specification: string
  instrumentUsed: string
  tolerancePlus: string
  toleranceMinus: string
  inputType: string
  remark: string
}

type MaintenanceChecklistStepDraft = {
  draftId: string
  persisted?: boolean
  sequence: string
  stepDescription: string
  inputType: string
  remark: string
}

type SetupChecklistStepDraft = {
  draftId: string
  persisted?: boolean
  sequence: string
  checkPoint: string
  inputType: string
  required: string
  section: string
  remark: string
}

function productionFloorFromLocation(): ProductionFloorCode {
  if (typeof window === "undefined") return defaultProductionFloorCode
  return normalizeProductionFloorCode(
    new URLSearchParams(window.location.search).get("floor")
  )
}

function machineMasterQueryFromLocation() {
  if (typeof window === "undefined") return { machineNo: "" }
  return {
    machineNo: str(new URLSearchParams(window.location.search).get("machine")),
  }
}

function dashboardReturnHref(defaultTab: DashboardTabId) {
  if (typeof window === "undefined") {
    return dashboardTabHref(defaultTab, defaultProductionFloorCode)
  }
  const returnTab = new URLSearchParams(window.location.search).get(
    "returnTab"
  ) as DashboardTabId | null
  return dashboardTabHref(
    validDashboardTab(returnTab) ?? defaultTab,
    productionFloorFromLocation()
  )
}

function firstPieceInspectionHref(productionFloorCode: ProductionFloorCode) {
  return `/dashboard/first-piece-inspection?${new URLSearchParams({
    floor: productionFloorCode,
  }).toString()}`
}

function firstPieceReportsHref(productionFloorCode: ProductionFloorCode) {
  return `/dashboard/first-piece-inspection/reports?${new URLSearchParams({
    floor: productionFloorCode,
  }).toString()}`
}

function firstPieceReportHref(
  productionFloorCode: ProductionFloorCode,
  reportId: string
) {
  return `/dashboard/first-piece-inspection/report?${new URLSearchParams({
    floor: productionFloorCode,
    reportId,
  }).toString()}`
}

function hourlyQualityCheckHref(productionFloorCode: ProductionFloorCode) {
  return `/dashboard/hourly-quality-check?${new URLSearchParams({
    floor: productionFloorCode,
  }).toString()}`
}

function hourlyQualityRegisterHref(productionFloorCode: ProductionFloorCode) {
  return `/dashboard/hourly-quality-check/register?${new URLSearchParams({
    floor: productionFloorCode,
  }).toString()}`
}

function hourlyQualityReportHref(
  productionFloorCode: ProductionFloorCode,
  checkId: string
) {
  return `/dashboard/hourly-quality-check/report?${new URLSearchParams({
    checkId,
    floor: productionFloorCode,
  }).toString()}`
}

function validDashboardTab(tab: DashboardTabId | null) {
  return tab && navItems.some((item) => item.id === tab) ? tab : undefined
}

function dataEntryDestination(entryType: string): DashboardTabId {
  if ((operationalDataEntryTypes as readonly string[]).includes(entryType)) {
    return "operationalEntryTab"
  }
  return "dataEntryTab"
}

const storeMasterCsvColumns = {
  ASSET_NAME: ["asset_name", "asset_category", "asset_subcategory"],
  CATEGORY: ["asset_category_name"],
  ITEM_TYPE: [
    "asset_category",
    "asset_name",
    "asset_subcategory",
    "asset_type",
    "identification_name",
    "make_model",
    "minimum_stock",
    "model_number",
    "rated_load",
    "unit",
  ],
  LOCATION: ["location_code", "location_name", "location_type", "store_code"],
  MAKE_MODEL: ["make_model"],
  SUBCATEGORY: ["asset_category", "asset_subcategory_name"],
  SUPPLIER: [
    "supplier_name",
    "supplier_address",
    "supplier_email",
    "gst_number",
    "contact_details",
  ],
  SUPPLIER_PRICE: [
    "Store Item",
    "Supplier",
    "Unit Price",
    "Effective From",
    "Quote Reference",
  ],
  VENDOR: [
    "vendor_code",
    "vendor_name",
    "vendor_address",
    "gst_number",
    "contact_details",
  ],
} as const

function storeMasterCsvTemplate(selectedMaster: string | null) {
  const key =
    selectedMaster && Object.hasOwn(storeMasterCsvColumns, selectedMaster)
      ? (selectedMaster as keyof typeof storeMasterCsvColumns)
      : "ITEM_TYPE"
  return {
    columns: storeMasterCsvColumns[key],
    fileName: `${key.toLowerCase()}-master-template.csv`,
  }
}

function MasterDataTabs({
  activeView,
  csvImportAction,
  entryType,
  exportDisabled,
  onExport,
  productionFloorCode,
}: {
  activeView: "dataEntry" | "masterTables"
  csvImportAction?: ReactNode
  entryType: string
  exportDisabled?: boolean
  onExport?: () => void
  productionFloorCode: ProductionFloorCode
}) {
  const searchParams = useSearchParams()
  const canUseQualityControl = useQualityParameterControlAccess()
  const canDownload =
    entryType !== "quality_parameter_master" ||
    canUseQualityControl(productionFloorCode, "download")
  const selectedStoreMaster = searchParams.get("storeMaster")
  return (
    <MasterDataViewTabs
      activeView={activeView}
      csvDownloadAction={
        canDownload ? (
          entryType === "store_masters" ? (
            <MasterDataCsvDownloadButton
              {...storeMasterCsvTemplate(selectedStoreMaster)}
            />
          ) : (
            <MasterDataCsvDownloadButton
              href={`/api/data-template?${new URLSearchParams({ entryType, floor: productionFloorCode })}`}
            />
          )
        ) : null
      }
      csvImportAction={csvImportAction}
      dataEntryHref={masterDataDashboardHref(
        "dataEntry",
        productionFloorCode,
        entryType,
        selectedStoreMaster
      )}
      exportAction={
        entryType === "store_masters" ? (
          <DataDownloadButton
            href={`/store/masters/export.csv?storeMaster=${selectedStoreMaster ?? "ITEM_TYPE"}`}
            label="Download CSV"
          />
        ) : null
      }
      exportDisabled={exportDisabled}
      masterTablesHref={masterDataDashboardHref(
        "masterTables",
        productionFloorCode,
        entryType,
        selectedStoreMaster
      )}
      onExport={
        entryType === "store_masters" || !canDownload ? undefined : onExport
      }
    />
  )
}

const dataEntrySpecs: DataEntrySpec[] = [
  {
    entryType: "setup_name_master",
    title: "Setup Name Master",
    description: "Reusable Setup Names Selected By Route Master.",
    fields: [{ name: "setupName", label: "Setup Name", required: true }],
  },
  {
    entryType: "route",
    title: "Route Master",
    description: "Part Route, Option, Setup, And Route-Level Machine Family.",
    fields: [
      { name: "partNo", label: "Part No.", required: true },
      { name: "optionNumber", label: "Option No.", required: true },
      { name: "setupNo", label: "Setup No.", required: true },
      { name: "numberOfSetups", label: "No. Of Setup", type: "number" },
      { name: "setupName", label: "Setup Name", required: true },
      { name: "machineFamily", label: "Machine Family", required: true },
      { name: "machineType", label: "Machine Type" },
      {
        name: "stageWeight",
        label: "Stage Weight Gram",
        type: "number",
        step: "0.01",
      },
    ],
  },
  {
    entryType: "cycle",
    title: "Cycle Time",
    description: "Select A Route Master Line And Enter Its Machining, Loading, Unloading And Setup Time.",
    fields: [
      { name: "partNo", label: "Part No.", required: true },
      { name: "optionNumber", label: "Option No.", required: true },
      { name: "setupNo", label: "Setup No.", required: true },
      {
        name: "cycleTime",
        label: "Machining Time Sec",
        type: "number",
        step: "0.01",
        required: true,
      },
      { name: "loading", label: "Loading Time Sec", type: "number", step: "0.01" },
      { name: "unloading", label: "Unloading Time Sec", type: "number", step: "0.01" },
      { name: "totalTime", label: "Total Cycle Time Sec", type: "number", step: "0.01" },
      { name: "setupTimeMinutes", label: "Setup Time Min", type: "number", step: "0.01" },
      { name: "qualityApprovalMinutes", label: "Quality Approval Time Min", type: "number", step: "0.01" },
      { name: "batchWeightKg", label: "Batch Weight Kg", type: "number", step: "0.001" },
      { name: "batchTimeMinutes", label: "Batch Time Minutes", type: "number", step: "0.01" },
      { name: "setupName", label: "Setup Name" },
      { name: "machineFamily", label: "Machine Family" },
      { name: "machineType", label: "Machine Type" },
      { name: "stageWeight", label: "Stage Weight Gram" },
    ],
  },
  {
    entryType: "tooling",
    title: "Tooling",
    description:
      "Record Existing Store Asset Codes Used To Manufacture This Item. Leave Blank When Not Required. Write TO MAKE When Required But Not Available.",
    fields: [
      { name: "partNo", label: "Part No.", required: true },
      { name: "optionNumber", label: "Option No.", required: true },
      { name: "setupNo", label: "Setup No.", required: true },
      { name: "setupName", label: "Setup Name" },
      { name: "machineFamily", label: "Machine Family" },
      { name: "machineType", label: "Machine Type" },
      { name: "fixture", label: "Fixture" },
      { name: "tooling", label: "Tooling" },
      { name: "foamTool", label: "Foam Tool" },
      { name: "remarks", label: "Remarks" },
    ],
  },
  {
    entryType: "work_order",
    title: "Work Order",
    description: "Jc, Part, Po, And Order Quantities.",
    fields: [
      { name: "jcNo", label: "Jc No.", required: true },
      { name: "partCode", label: "Part Code", required: true },
      { name: "fgPoNo", label: "Fg Po No." },
      { name: "rmPoNo", label: "Rm Po No." },
      { name: "poDate", label: "Po Date", type: "date" },
      { name: "orderPcs", label: "Order Pcs", type: "number", required: true },
      { name: "orderKg", label: "Order Kg", type: "number", step: "0.01" },
      { name: "requiredRmKg", label: "Required RM (kg)", type: "number", min: "0.001", step: "0.001" },
      { name: "machiningLocation", label: "Machining Location", placeholder: "Where this part will be machined" },
    ],
  },
  {
    entryType: "rework_received",
    title: "Rework Received",
    description: "Create the next revision of the same Job Card. Weight-converted returns allow up to 5% above dispatched pieces. Return Reference is generated on save. Reworkable pieces = returned quantity minus replacement quantity. Replacement pieces require new RM; every revision requires manual route selection.",
    fields: [
      { name: "originalJobCardNumber", label: "Dispatched Job Card / Revision / Activity", required: true },
      { name: "quantity", label: "Returned Quantity (pieces)", type: "number", min: "1", step: "1", required: true },
      { name: "replacementQuantity", label: "Rejected Beyond Rework / Replacement (pieces)", type: "number", min: "0", step: "1" },
      { name: "replacementRequiredRmKg", label: "New RM Required for Replacement (kg)", type: "number", min: "0.001", step: "0.001" },
      { name: "replacementRmPoNo", label: "Replacement RM PO (blank uses original RM PO)" },
      { name: "receivedOn", label: "Receipt Date", type: "date", required: true },
      { name: "receiptReference", label: "Return Reference", readOnly: true, placeholder: "Generated on save" },
      { name: "reason", label: "Rework Reason", required: true },
    ],
  },
  {
    entryType: "rework_rejected",
    title: "Rework Rejected",
    description: "Close failed rework and create the next Replacement revision under the same Job Card. Close trial sessions first. The full undispatched batch is rejected; replacement requires fresh RM and manual route selection.",
    fields: [
      { name: "jobCardNumber", label: "Failed Rework Revision / Activity", required: true },
      { name: "quantity", label: "Full Rework Quantity (pieces)", type: "number", readOnly: true, required: true },
      { name: "rejectedOn", label: "Rejection Date", type: "date", required: true },
      { name: "reason", label: "Why Rework Failed", required: true },
      { name: "replacementRequiredRmKg", label: "New RM Required for Replacement (kg)", type: "number", min: "0.001", step: "0.001", required: true },
      { name: "replacementRmPoNo", label: "Replacement RM PO (blank uses original RM PO)" },
    ],
  },
  {
    entryType: "rm_inward",
    title: "Rm Inward",
    description:
      "Record Each Raw-Material Receipt Against The Job Card; Received Kilograms Accumulate.",
    fields: [
      { name: "jcNo", label: "Job Card / Revision / Activity", required: true },
      {
        name: "rmInwardDate",
        label: "Rm Inward Date",
        type: "date",
        required: true,
      },
      {
        name: "rmInwardKg",
        label: "Rm Inward Kg",
        type: "number",
        step: "0.01",
      },
      { name: "rmLocation", label: "RM Location", placeholder: "e.g. RM Store / Rack A3" },
    ],
  },
  {
    entryType: "machine_master",
    title: "Machine Master",
    description:
      "Machines For The Currently Selected Production Unit. Each Machine Is Kept Separate By Production Unit And Location.",
    fields: [
      { name: "machineNo", label: "Machine No.", required: true },
      {
        name: "productionFloorCode",
        label: "Production Unit",
        options: productionFloors.map((floor) => floor.code),
        required: true,
      },
      { name: "machineFamily", label: "Machine Family", required: true },
      { name: "machineType", label: "Machine Type", required: true },
      { name: "machineName", label: "Machine Size" },
      {
        name: "location",
        label: "Machine Location Within Unit",
        required: true,
      },
      { name: "machineModelNo", label: "Machine Model No." },
      { name: "machineMake", label: "Machine Make" },
      { name: "machineLoad", label: "Machine Load", placeholder: "e.g. 12 kW" },
      { name: "machineSerialNo", label: "Machine Serial No." },
      {
        name: "machineInstallationDate",
        label: "Machine Installation Date",
        type: "date",
      },
      { name: "machineStabiliserNo", label: "Machine Stabiliser No." },
      { name: "machineMcbNo", label: "Machine MCB No." },
      {
        name: "machineWarranty",
        label: "Machine Warranty",
        placeholder: "e.g. 12 months or 2027-09-20",
      },
      {
        name: "status",
        label: "Status",
        options: ["Active", "Maintenance"],
        defaultValue: "Active",
      },
      { name: "remarks", label: "Remarks" },
    ],
  },
  {
    entryType: "maintenance_master",
    title: "Maintenance Schedule Master",
    description:
      "Reusable Weekly, Monthly, Or Custom Maintenance Schedules. Machine Numbers Are Assigned Later From Machine Master.",
    fields: [
      { name: "maintenanceCode", label: "Maintenance Code", required: true },
      {
        name: "maintenanceTitle",
        label: "Maintenance Schedule Title",
        required: true,
      },
      {
        name: "frequencyDays",
        label: "Frequency Days",
        type: "number",
        min: "1",
        required: true,
      },
      {
        name: "frequencyBasis",
        label: "Frequency Basis",
        options: ["Calendar days", "Running days"],
        defaultValue: "Calendar days",
      },
      { name: "checklistCode", label: "Checklist Code" },
      {
        name: "estimatedMinutes",
        label: "Estimated Minutes",
        type: "number",
        min: "0",
      },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "maintenance_checklist_master",
    title: "Maintenance Checklist",
    description:
      "Reusable Maintenance Checklist Steps Assigned To Machine Maintenance Schedules.",
    fields: [
      { name: "checklistCode", label: "Checklist Code", required: true },
      { name: "checklistTitle", label: "Checklist Title", required: true },
      {
        name: "sequence",
        label: "Step No.",
        type: "number",
        min: "1",
        required: true,
      },
      { name: "stepDescription", label: "Step Description", required: true },
      {
        name: "inputType",
        label: "Input Type",
        options: ["checkbox", "text", "number"],
        defaultValue: "checkbox",
      },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "setup_checklist_master",
    title: "Setup Checklist",
    description:
      "Coded Machinist Checklists Used For Setting Completion.",
    fields: [
      {
        name: "checklistCode",
        label: "Checklist Code",
        required: true,
        readOnly: true,
      },
      { name: "checklistTitle", label: "Checklist Title", required: true },
      { name: "sequence", label: "Sequence", type: "number", required: true },
      { name: "checkPoint", label: "Check Point", required: true },
      {
        name: "inputType",
        label: "Input Type",
        options: ["checkbox", "text", "number"],
        defaultValue: "checkbox",
      },
      {
        name: "required",
        label: "Required",
        options: ["Yes", "No"],
        defaultValue: "Yes",
      },
      {
        name: "section",
        label: "Section",
        defaultValue: "Setting",
      },
      { name: "effectiveFrom", label: "Effective From", type: "date" },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "rejection_type_master",
    title: "Rejection Type Master",
    description: "Quality Rejection Type Codes Used In Qc Rejection Entry.",
    fields: [
      { name: "code", label: "Code", required: true, readOnly: true },
      { name: "typeOfRejection", label: "Type Of Rejection", required: true },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "rejection_remark_master",
    title: "Rejection Remark Master",
    description: "Quality Rejection Remark Codes Used In Qc Rejection Entry.",
    fields: [
      { name: "code", label: "Code", required: true, readOnly: true },
      { name: "rejectionRemark", label: "Rejection Remark", required: true },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "rejection_reason_master",
    title: "Defect / Downtime Reason Master",
    description:
      "Shared Defect And Downtime Reason Codes Used By Qc Rejection And Downtime Entries.",
    fields: [
      { name: "code", label: "Code", required: true, readOnly: true },
      {
        name: "rejectionReason",
        label: "Defect / Downtime Reason",
        required: true,
      },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "parameter_master",
    title: "Parameter Master",
    description:
      "Inspection parameter names shared across all production units.",
    fields: [
      { name: "name", label: "Parameter", required: true },
      {
        name: "status",
        label: "Status",
        options: ["Active", "Inactive"],
        defaultValue: "Active",
      },
    ],
  },
  {
    entryType: "measuring_instrument_master",
    title: "Measuring Instrument Master",
    description: "Measuring instruments shared across all production units.",
    fields: [
      { name: "name", label: "Measuring Instrument", required: true },
      {
        name: "status",
        label: "Status",
        options: ["Active", "Inactive"],
        defaultValue: "Active",
      },
    ],
  },
  {
    entryType: "quality_parameter_master",
    title: "Quality Inspection Parameter Master",
    description:
      "Shared Fpir And Hourly Quality Check Parameters By Item, Option, And Setup.",
    fields: [
      { name: "partNo", label: "Part No.", required: true },
      { name: "optionNumber", label: "Option No.", required: true },
      { name: "setupNo", label: "Setup No.", required: true },
      { name: "sequence", label: "Sequence", type: "number", min: "1" },
      { name: "parameterName", label: "Parameter Name", required: true },
      { name: "specification", label: "Specification", required: true },
      { name: "instrumentUsed", label: "Instrument Used" },
      {
        name: "tolerancePlus",
        label: "Tolerance +",
        type: "number",
        step: "0.001",
      },
      {
        name: "toleranceMinus",
        label: "Tolerance -",
        type: "number",
        step: "0.001",
      },
      {
        name: "inputType",
        label: "Input Type",
        options: ["number", "text", "pass_fail"],
        defaultValue: "number",
      },
      { name: "remark", label: "Remark" },
    ],
  },
  {
    entryType: "software_raw",
    title: "Software Production Output",
    description: "Daily Production Rows From The Shop-Floor Software.",
    fields: [
      {
        name: "prodDate",
        label: "Production Date",
        type: "date",
        required: true,
      },
      { name: "operatorId", label: "Operator Id", required: true },
      { name: "operatorName", label: "Operator Name" },
      { name: "machineType", label: "Machine Type" },
      { name: "machine", label: "Machine No.", required: true },
      { name: "partCode", label: "Part Code", required: true },
      { name: "jobCard", label: "Jc No." },
      { name: "setupNo", label: "Setup No." },
      {
        name: "outputQty",
        label: "Output Qty",
        type: "number",
        required: true,
      },
      { name: "actualQty", label: "Actual Qty", type: "number" },
      { name: "targetQty", label: "Target Qty", type: "number" },
      { name: "rejectQty", label: "Reject Qty", type: "number" },
      { name: "rejectionType", label: "Rejection Type" },
      { name: "rejectionRemark", label: "Rejection Remark" },
      { name: "downtimeMinutes", label: "Downtime Minutes", type: "number" },
      { name: "downtimeReason", label: "Downtime Reason" },
    ],
  },
  {
    entryType: "store_masters",
    title: "Store Masters",
    description:
      "Store Item Types, Classification, Locations, Suppliers, And Vendors.",
    fields: [],
  },
]
const maintenanceMasterEntryTypes = ["maintenance_master"] as const

function masterTableSpecs() {
  const allowed = new Set<string>([
    ...productionMasterTableEntryTypes,
    "store_masters",
  ])
  return dataEntrySpecs.filter((spec) => allowed.has(spec.entryType))
}
const subscribeToHydration = () => () => {}
const clientHydrationSnapshot = () => true
const serverHydrationSnapshot = () => false

function usePostgresOperationalPage(
  url: string | null,
  pollIntervalMs = 0,
  onData?: (data: DashboardPayload) => void,
  activePollIntervalMs = pollIntervalMs,
  reloadKey = 0
) {
  const [result, setResult] = useState<{
    data?: DashboardPayload
    error?: string
    url: string
  }>({ url: "" })
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    let nextLoad: number | undefined
    let loading = false
    const load = async () => {
      if (loading || document.visibilityState === "hidden") return
      loading = true
      let nextPollIntervalMs = pollIntervalMs
      try {
        const response = await fetch(url, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        })
        const body = asRecord(await response.json().catch(() => ({})))
        if (!response.ok) {
          throw new Error(
            str(body.error) || "Dashboard data could not be loaded."
          )
        }
        setResult({ data: body, url })
        onData?.(body)
        if (asRecord(body.status).isRefreshing === true) {
          nextPollIntervalMs = activePollIntervalMs
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) return
        setResult({
          error:
            error instanceof Error
              ? error.message
              : "Dashboard data could not be loaded.",
          url,
        })
      } finally {
        loading = false
        const nextDelay =
          nextPollIntervalMs > 0 && !document.hidden ? nextPollIntervalMs : null
        if (!controller.signal.aborted && nextDelay !== null) {
          nextLoad = window.setTimeout(load, nextDelay)
        }
      }
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        if (nextLoad !== undefined) window.clearTimeout(nextLoad)
        nextLoad = undefined
        return
      }
      void load()
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
    void load()
    return () => {
      controller.abort()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      if (nextLoad !== undefined) window.clearTimeout(nextLoad)
    }
  }, [activePollIntervalMs, onData, pollIntervalMs, reloadKey, url])

  return result.url === url ? result : { url: url ?? "" }
}

async function savePostgresDashboardEntry(
  entryType: string,
  payload: DashboardPayload
) {
  const productionFloorCode = productionFloorFromLocation()
  const normalizedPayload = normalizeUserEnteredPayload(payload)
  const response = await fetch("/api/data-entry", {
    body: JSON.stringify({
      entryType,
      productionFloorCode,
      payload: { ...normalizedPayload, productionFloorCode },
    }),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    method: "POST",
  })
  const body = asRecord(await response.json().catch(() => ({})))
  if (!response.ok) {
    throw new Error(str(body.error) || "Dashboard entry could not be saved.")
  }
  return body
}

export function MrmplDashboard({
  canAssignMaintenanceSchedules = false,
  canRecordMaintenanceWork = false,
  canDeleteMasters = false,
  canManageStoreMasters = false,
  initialDashboardTab = "productionControlTab",
  initialDataEntryType,
  initialProductionFloor = defaultProductionFloorCode,
  navigationAccess,
  storeMasterData,
  user,
}: {
  canAssignMaintenanceSchedules?: boolean
  canRecordMaintenanceWork?: boolean
  canDeleteMasters?: boolean
  canManageStoreMasters?: boolean
  initialDashboardTab?: DashboardTabId
  initialDataEntryType?: string
  initialProductionFloor?: ProductionFloorCode
  navigationAccess: UnifiedNavigationAccess
  storeMasterData?: StoreMasterData | null
  user: { email: string; name: string }
}) {
  return (
    <DashboardShell
      key={`${initialDashboardTab}|${initialDataEntryType ?? ""}|${initialProductionFloor}`}
      canAssignMaintenanceSchedules={canAssignMaintenanceSchedules}
      canRecordMaintenanceWork={canRecordMaintenanceWork}
      canDeleteMasters={canDeleteMasters}
      canManageStoreMasters={canManageStoreMasters}
      initialDashboardTab={initialDashboardTab}
      initialDataEntryType={initialDataEntryType}
      initialProductionFloor={initialProductionFloor}
      navigationAccess={navigationAccess}
      storeMasterData={storeMasterData}
      user={user}
    />
  )
}

export function HourlyQualityCheckPage({
  productionFloorCode = defaultProductionFloorCode,
}: {
  productionFloorCode?: ProductionFloorCode
}) {
  return (
    <HourlyQualityCheckShell
      page="entry"
      productionFloorCode={productionFloorCode}
    />
  )
}

export function HourlyQualityCheckRegisterPage({
  productionFloorCode = defaultProductionFloorCode,
}: {
  productionFloorCode?: ProductionFloorCode
}) {
  return (
    <HourlyQualityCheckShell
      page="register"
      productionFloorCode={productionFloorCode}
    />
  )
}

export function HourlyQualityCheckReportPage({
  checkId,
  productionFloorCode = defaultProductionFloorCode,
}: {
  checkId: string
  productionFloorCode?: ProductionFloorCode
}) {
  return (
    <HourlyQualityCheckShell
      checkId={checkId}
      page="report"
      productionFloorCode={productionFloorCode}
    />
  )
}

export function FirstPieceInspectionPage({
  productionFloorCode = defaultProductionFloorCode,
}: {
  productionFloorCode?: ProductionFloorCode
}) {
  return <FirstPieceInspectionShell productionFloorCode={productionFloorCode} />
}

export function FirstPieceInspectionReportsPage({
  productionFloorCode = defaultProductionFloorCode,
}: {
  productionFloorCode?: ProductionFloorCode
}) {
  return (
    <FirstPieceInspectionReportsShell
      productionFloorCode={productionFloorCode}
    />
  )
}

export function FirstPieceInspectionReportPage({
  productionFloorCode = defaultProductionFloorCode,
  reportId,
}: {
  productionFloorCode?: ProductionFloorCode
  reportId: string
}) {
  return (
    <FirstPieceInspectionReportShell
      productionFloorCode={productionFloorCode}
      reportId={reportId}
    />
  )
}

function FirstPieceInspectionShell({
  productionFloorCode,
}: {
  productionFloorCode: ProductionFloorCode
}) {
  const { state: dashboardDeliveryState } = useDashboardDelivery({
    floor: productionFloorCode,
  })
  const [completedTaskKeys, setCompletedTaskKeys] = useState<Set<string>>(
    () => new Set()
  )
  const [processingAction, setProcessingAction] = useState<string | null>(null)
  const [actionStatus, setActionStatus] = useState<ActionStatus>(null)
  const dashboardPayload = dashboardPayloadFromState(
    dashboardDeliveryState.data ?? undefined
  )
  const payload = useMemo(
    () =>
      dashboardDeliveryState.data === null
        ? ({} as DashboardPayload)
        : dashboardPayloadForProductionFloor(
            dashboardPayload,
            productionFloorCode
          ),
    [dashboardDeliveryState.data, dashboardPayload, productionFloorCode]
  )
  const productionControl = asRecord(payload.productionControl)
  const tasks = useMemo(
    () =>
      (dashboardDeliveryState.accessDenied
        ? []
        : pendingFirstPieceTasks(productionControl)
      ).filter((task) => !completedTaskKeys.has(shopFloorPlanKey(task))),
    [completedTaskKeys, productionControl, dashboardDeliveryState.accessDenied]
  )

  async function submitAction(path: string, body: Record<string, unknown>) {
    const normalizedBody = normalizeUserEnteredPayload(body)
    setProcessingAction(dashboardActionProcessingMessage(path, normalizedBody))
    setActionStatus(null)
    try {
      const result = await postDashboardApi(path, normalizedBody)
      setActionStatus({ tone: "default", message: result.message })
    } catch (error) {
      const actionError =
        error instanceof Error ? error : new Error("Inspection save failed.")
      setActionStatus({ tone: "destructive", message: actionError.message })
      throw actionError
    } finally {
      setProcessingAction(null)
    }
  }

  function completeTask(row: DashboardPayload) {
    const taskKey = shopFloorPlanKey(row)
    setCompletedTaskKeys((current) => new Set(current).add(taskKey))
  }

  const isLoading =
    dashboardDeliveryState.data === null &&
    dashboardDeliveryState.request !== "error"

  return (
    <section className="grid w-full min-w-0 gap-4 text-foreground">
      <PageHeader
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={firstPieceReportsHref(productionFloorCode)}>
                <FileText className="size-4" />
                Saved Reports
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link
                href={dashboardTabHref(
                  "qualityControlTasksTab",
                  productionFloorCode
                )}
              >
                <LayoutDashboard className="size-4" />
                Quality Control
              </Link>
            </Button>
          </>
        }
        description="Complete the open first-piece report for each quality approval."
        title="First Piece Inspection"
      />

      <MetricSummary
        items={[
          {
            label: "Pending Reports",
            tone: "warning",
            value: tasks.length,
          },
          {
            label: "Inspection Parameters",
            tone: "information",
            value:
              combinedQualityInspectionMasterRows(productionControl).length,
          },
          {
            label: "Required Readings",
            tone: "brand",
            value: "5 Per Dimension",
          },
        ]}
        scope="Current production-unit first-piece workload."
      />

      {processingAction ? (
        <ProcessingNotice message={processingAction} />
      ) : null}
      {actionStatus ? (
        <AlertMessage tone={actionStatus.tone}>
          {actionStatus.message}
        </AlertMessage>
      ) : null}
      {isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {dashboardDeliveryState.request === "error" ? (
        <AlertMessage tone="destructive">
          Inspection Tasks Could Not Be Loaded. Refresh And Try Again.
        </AlertMessage>
      ) : null}
      {!isLoading ? (
        <FirstPieceInspectionPanel
          tasks={tasks}
          productionControl={productionControl}
          submitAction={submitAction}
          openDataEntry={() =>
            window.location.assign(
              `${dashboardTabHref("dataEntryTab", productionFloorCode)}&entry=quality_parameter_master`
            )
          }
          onTaskComplete={completeTask}
        />
      ) : null}
    </section>
  )
}

function HourlyQualityCheckShell({
  checkId = "",
  page,
  productionFloorCode,
}: {
  checkId?: string
  page: "entry" | "register" | "report"
  productionFloorCode: ProductionFloorCode
}) {
  const hourlyQualityPage = usePostgresOperationalPage(
    `/api/hourly-quality?floor=${encodeURIComponent(productionFloorCode)}`
  )
  const hourlyQualityPageData = hourlyQualityPage.data
  const [prodDate, setProdDate] = useState(() => istDateValue())
  const [hourSlot, setHourSlot] = useState(() => currentHourSlot())
  const [selectedKey, setSelectedKey] = useState("")
  const [readings, setReadings] = useState<Record<string, string>>({})
  const [remarks, setRemarks] = useState<Record<string, string>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<ActionStatus>(null)

  const hourlyQualityPageRecord = asRecord(hourlyQualityPageData)
  const currentDashboardUserRecord = asRecord(
    hourlyQualityPageRecord.currentDashboardUser
  )
  const performerId = str(
    currentDashboardUserRecord.employeeCode || currentDashboardUserRecord.name
  )
  const performerDisplay = str(
    currentDashboardUserRecord.displayId ||
      currentDashboardUserRecord.name ||
      "Signed-in account required"
  )
  const runningRows = useMemo(
    () => asArray(hourlyQualityPageRecord.runningRows),
    [hourlyQualityPageRecord.runningRows]
  )
  const historyRows = useMemo(
    () => asArray(hourlyQualityPageRecord.historyRows),
    [hourlyQualityPageRecord.historyRows]
  )
  const selectedRow = useMemo(
    () => runningRows.find((row) => shopFloorPlanKey(row) === selectedKey),
    [runningRows, selectedKey]
  )
  const qualityParameterRows = useMemo(
    () => asArray(hourlyQualityPageRecord.qualityParameterMasterRows),
    [hourlyQualityPageRecord.qualityParameterMasterRows]
  )

  const currentParameters = useMemo(
    () =>
      selectedRow
        ? sortQualityParameterRows(
            qualityParameterRows.filter((row) =>
              qualityParameterMatchesSetup(row, selectedRow)
            )
          )
        : [],
    [qualityParameterRows, selectedRow]
  )
  // Retain the legacy key segment so existing saved checks remain discoverable.
  const shift = "Day"
  const selectedCheckKey =
    page === "report"
      ? checkId
      : page === "entry" && selectedRow
        ? hourlyQualityCheckId(selectedRow, prodDate, shift, hourSlot)
        : ""
  const existingCheckPage = usePostgresOperationalPage(
    selectedCheckKey
      ? `/api/hourly-quality?checkKey=${encodeURIComponent(selectedCheckKey)}&floor=${encodeURIComponent(productionFloorCode)}`
      : null
  )
  const existingCheck = selectedCheckKey
    ? (existingCheckPage.data?.existingCheck as
        | DashboardPayload
        | null
        | undefined)
    : undefined

  const parameters = existingCheck
    ? asArray(existingCheck.readings)
    : existingCheck === null
      ? currentParameters
      : []
  const formRow = existingCheck || selectedRow
  const completedCheck = Boolean(existingCheck)

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (!existingCheck) {
        setReadings({})
        setRemarks({})
        return
      }
      const nextReadings: Record<string, string> = {}
      const nextRemarks: Record<string, string> = {}
      for (const reading of asArray(existingCheck.readings)) {
        const code = qualityParameterCode(reading)
        if (!code) continue
        nextReadings[code] = normalizeQualityReadingInput(
          reading.actualReading ?? reading.value
        )
        nextRemarks[code] = str(reading.remark)
      }
      setReadings(nextReadings)
      setRemarks(nextRemarks)
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [existingCheck])

  async function saveHourlyCheck() {
    if (!selectedRow || !performerId || !parameters.length) return
    const payload = {
      ...hourlyQualityCheckPayload(selectedRow, parameters, readings, remarks, {
        prodDate,
        shift,
        hourSlot,
        checkedBy: performerId,
      }),
      productionFloorCode,
    }
    setIsSaving(true)
    setStatus(null)
    try {
      await savePostgresDashboardEntry("hourly_quality_check", payload)
      setStatus({ tone: "default", message: "Hourly quality check saved." })
      window.location.assign(dashboardReturnHref("qualityControlTasksTab"))
    } catch (err) {
      setStatus({
        tone: "destructive",
        message:
          err instanceof Error
            ? err.message
            : "Hourly quality check save failed.",
      })
    } finally {
      setIsSaving(false)
    }
  }

  const canSave = Boolean(
    selectedRow &&
    !completedCheck &&
    performerId &&
    parameters.length &&
    parameters.every((parameter) => {
      if (str(parameter.required).toLowerCase() === "no") return true
      return str(readings[qualityParameterCode(parameter)])
    })
  )

  return (
    <section
      className={`grid w-full gap-4 text-foreground ${
        page === "register"
          ? "min-h-[calc(100svh-var(--header-height)-3rem)] grid-rows-[auto_1fr]"
          : ""
      }`}
    >
      <PageHeader
        actions={
          <>
            {page !== "entry" ? (
              <Button asChild variant="outline">
                <Link href={hourlyQualityCheckHref(productionFloorCode)}>
                  <CheckCircle2 className="size-4" />
                  New Check
                </Link>
              </Button>
            ) : null}
            {page !== "register" ? (
              <Button asChild variant="outline">
                <Link href={hourlyQualityRegisterHref(productionFloorCode)}>
                  <ListChecks className="size-4" />
                  Check Register
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="outline">
              <Link
                href={dashboardTabHref(
                  "qualityControlTasksTab",
                  productionFloorCode
                )}
              >
                <LayoutDashboard className="size-4" />
                Quality Control
              </Link>
            </Button>
          </>
        }
        description={
          page === "register"
            ? "Review every completed hourly quality check."
            : page === "report"
              ? "Review or correct the selected hourly quality check."
              : "Record the scheduled quality readings for a running machine."
        }
        title={
          page === "register"
            ? "Hourly Check Register"
            : page === "report"
              ? "Hourly Quality Report"
              : "Hourly Quality Check"
        }
      />
      {page === "register" ? (
        <HourlyQualityCheckRegister
          error={hourlyQualityPage.error}
          loading={!hourlyQualityPage.data && !hourlyQualityPage.error}
          productionFloorCode={productionFloorCode}
          rows={historyRows}
        />
      ) : page === "report" ? (
        <HourlyQualityCheckReport
          check={existingCheck}
          error={existingCheckPage.error || hourlyQualityPage.error}
          loading={existingCheck === undefined && Boolean(selectedCheckKey)}
        />
      ) : (
        <div className="mx-auto grid w-full max-w-7xl gap-4">
          {isSaving ? (
            <ProcessingNotice message="Saving hourly quality check..." />
          ) : null}
          <fieldset
            aria-busy={isSaving}
            className="contents"
            disabled={isSaving}
          >
            <SectionCard>
              <CardContent className="grid gap-3 pt-4 md:grid-cols-4">
                <LabeledInput
                  label="Date"
                  value={prodDate}
                  onChange={setProdDate}
                  type="date"
                />
                <LabeledSelect
                  label="Machine No."
                  value={selectedKey}
                  onChange={setSelectedKey}
                  options={runningRows.map((row) => ({
                    value: shopFloorPlanKey(row),
                    label: `${displayValue(row.machine)} - ${itemCode(row)} / setup ${displayValue(row.setupNo)}`,
                  }))}
                  placeholder="Select Machine"
                />
                <LabeledSelect
                  label="Hour Slot"
                  value={hourSlot}
                  onChange={setHourSlot}
                  options={hourSlotOptions()}
                />
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                  Checked By
                  <Input
                    value={
                      str(existingCheck?.checkedBy) ||
                      performerDisplay ||
                      "Loading user..."
                    }
                    readOnly
                  />
                </label>
              </CardContent>
            </SectionCard>
            {formRow ? (
              <SectionCard>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">
                    {displayValue(formRow.machine)} Check Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2 text-sm md:grid-cols-5">
                  <TileField label="Item Code" value={itemCode(formRow)} />
                  <TileField label="Jc No." value={jobCardNumber(formRow)} />
                  <TileField label="Option" value={formRow.optionNumber} />
                  <TileField label="Setup No." value={formRow.setupNo} />
                  <TileField label="Setup Name" value={formRow.setupName} />
                </CardContent>
              </SectionCard>
            ) : null}
            <SectionCard>
              <CardHeader>
                <CardTitle>Inspection Readings</CardTitle>
                <CardDescription>
                  {existingCheck
                    ? "Completed check loaded. Open its report from the register to correct saved readings."
                    : "Readings Are Saved Against The Selected Date, Hour, Machine, Item, And Setup."}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                {existingCheck === undefined && selectedCheckKey ? (
                  <Skeleton className="h-24 w-full" />
                ) : formRow && parameters.length ? (
                  <div className="min-w-0 rounded-lg border">
                    <OperationalTable>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="min-w-24">Code</TableHead>
                          <TableHead className="min-w-56">Parameter</TableHead>
                          <TableHead className="min-w-36">
                            Specification
                          </TableHead>
                          <TableHead className="min-w-32">Tolerance</TableHead>
                          <TableHead className="min-w-40">Instrument</TableHead>
                          <TableHead className="min-w-44">
                            Actual Reading
                          </TableHead>
                          <TableHead className="min-w-24">Result</TableHead>
                          <TableHead className="min-w-56">Remark</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {parameters.map((parameter) => {
                          const code = qualityParameterCode(parameter)
                          const result = qualityReadingResult(
                            parameter,
                            readings[code]
                          )
                          const resultTone = qualityResultTone(result)
                          const readingClass = qualityReadingInputClass(result)
                          return (
                            <TableRow
                              key={code || qualityParameterName(parameter)}
                              className={
                                resultTone === "bad"
                                  ? "bg-[var(--color-danger-bg)]"
                                  : ""
                              }
                            >
                              <TableCell className="font-medium">
                                {code}
                              </TableCell>
                              <TableCell>
                                {qualityParameterName(parameter)}
                              </TableCell>
                              <TableCell>
                                {displayValue(parameter.specification)}
                              </TableCell>
                              <TableCell>
                                {qualityParameterTolerance(parameter)}
                              </TableCell>
                              <TableCell>
                                {displayValue(parameter.instrumentUsed)}
                              </TableCell>
                              <TableCell>
                                {qualityParameterInputType(parameter) ===
                                "pass_fail" ? (
                                  <SearchableSelect
                                    className={`h-9 w-full rounded-md border bg-background px-3 text-sm ${readingClass}`}
                                    disabled={completedCheck}
                                    value={readings[code] ?? ""}
                                    onChange={(event) =>
                                      setReadings((current) => ({
                                        ...current,
                                        [code]: event.target.value,
                                      }))
                                    }
                                  >
                                    <option value="">Select</option>
                                    <option value="OK">Ok</option>
                                    <option value="Not OK">Not Ok</option>
                                  </SearchableSelect>
                                ) : (
                                  <Input
                                    className={readingClass}
                                    disabled={completedCheck}
                                    value={readings[code] ?? ""}
                                    onChange={(event) =>
                                      setReadings((current) => ({
                                        ...current,
                                        [code]: event.target.value,
                                      }))
                                    }
                                    type={
                                      qualityParameterInputType(parameter) ===
                                      "number"
                                        ? "number"
                                        : "text"
                                    }
                                    step="0.001"
                                  />
                                )}
                              </TableCell>
                              <TableCell>
                                <StatusBadge
                                  tone={
                                    resultTone === "good"
                                      ? "positive"
                                      : resultTone === "bad"
                                        ? "danger"
                                        : "neutral"
                                  }
                                  value={result || "Pending"}
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  disabled={completedCheck}
                                  value={remarks[code] ?? ""}
                                  onChange={(event) =>
                                    setRemarks((current) => ({
                                      ...current,
                                      [code]: event.target.value,
                                    }))
                                  }
                                />
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </OperationalTable>
                  </div>
                ) : formRow ? (
                  <EmptyRowsMessage>
                    No Active Quality Parameter Master Rows Match This Item,
                    Option, And Setup.
                  </EmptyRowsMessage>
                ) : (
                  <EmptyRowsMessage>
                    Select A Machine To Start The Hourly Check.
                  </EmptyRowsMessage>
                )}
                {hourlyQualityPage.error || existingCheckPage.error ? (
                  <AlertMessage tone="destructive">
                    {hourlyQualityPage.error || existingCheckPage.error}
                  </AlertMessage>
                ) : null}
                {status ? (
                  <AlertMessage tone={status.tone}>
                    {status.message}
                  </AlertMessage>
                ) : null}
                <div className="flex justify-end">
                  <Button
                    type="button"
                    disabled={!canSave || isSaving}
                    onClick={saveHourlyCheck}
                  >
                    <CheckCircle2 className="size-4" />
                    {completedCheck
                      ? "Completed"
                      : isSaving
                        ? "Saving"
                        : "Save Hourly Check"}
                  </Button>
                </div>
              </CardContent>
            </SectionCard>
          </fieldset>
        </div>
      )}
    </section>
  )
}

function HourlyQualityCheckRegister({
  error,
  loading,
  productionFloorCode,
  rows,
}: {
  error?: string
  loading: boolean
  productionFloorCode: ProductionFloorCode
  rows: DashboardPayload[]
}) {
  if (loading) return <Skeleton className="h-[32rem] w-full" />
  if (error) return <AlertMessage tone="destructive">{error}</AlertMessage>

  return (
    <SectionCard className="h-full min-h-[32rem]">
      <CardHeader>
        <CardTitle>Hourly Check Register</CardTitle>
        <CardDescription>
          Review completed checks and open a report to correct its readings with
          a reason.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col">
        {rows.length ? (
          <OperationalTable
            containerClassName="min-h-[24rem] flex-1 rounded-md border max-h-none"
            filterStorageKey="hourly-quality-check-register"
          >
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Hour Slot</TableHead>
                <TableHead>Machine</TableHead>
                <TableHead>Job Card</TableHead>
                <TableHead>Part Number</TableHead>
                <TableHead>Checked By</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const result =
                  Number(row.ngCount) > 0 ||
                  qualityResultTone(row.status) === "bad"
                    ? "Not OK"
                    : "OK"
                return (
                  <TableRow key={str(row.checkId || row.id)}>
                    <TableCell className="whitespace-nowrap">
                      {displayValue(row.prodDate)}
                    </TableCell>
                    <TableCell>{displayValue(row.hourSlot)}</TableCell>
                    <TableCell className="font-medium">
                      {displayValue(row.machine)}
                    </TableCell>
                    <TableCell>{jobCardNumber(row)}</TableCell>
                    <TableCell>
                      {itemCode(row)}
                      <div className="text-xs text-muted-foreground">
                        Setup {displayValue(row.setupNo)}
                      </div>
                    </TableCell>
                    <TableCell>{displayValue(row.checkedBy)}</TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={result === "OK" ? "positive" : "danger"}
                        value={result}
                      />
                    </TableCell>
                    <TableCell>
                      <Button asChild className="h-9" variant="outline">
                        <Link
                          href={hourlyQualityReportHref(
                            productionFloorCode,
                            str(row.checkId)
                          )}
                        >
                          <Eye className="size-4" />
                          Review
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </OperationalTable>
        ) : (
          <EmptyRowsMessage>
            No Hourly Checks Have Been Saved Yet.
          </EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function HourlyQualityCheckReport({
  check,
  error,
  loading,
}: {
  check: DashboardPayload | null | undefined
  error?: string
  loading: boolean
}) {
  if (loading) return <Skeleton className="h-96 w-full" />
  if (error) {
    return <AlertMessage tone="destructive">{error}</AlertMessage>
  }
  if (!check) {
    return (
      <SectionCard>
        <CardContent>
          <EmptyRowsMessage>
            This Hourly Quality Report Could Not Be Found.
          </EmptyRowsMessage>
        </CardContent>
      </SectionCard>
    )
  }

  return <CompletedHourlyQualityReport check={check} />
}

function CompletedHourlyQualityReport({
  check: savedCheck,
}: {
  check: DashboardPayload
}) {
  const [localCheck, setLocalCheck] = useState<DashboardPayload | null>(null)
  const check = localCheck ?? savedCheck
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState(() =>
    asArray(savedCheck.readings).map((reading) =>
      normalizeQualityReadingInput(reading.actualReading ?? reading.value)
    )
  )
  const [remarks, setRemarks] = useState(() =>
    asArray(savedCheck.readings).map((reading) => str(reading.remark))
  )
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<ActionStatus>(null)
  const changed = asArray(check.readings).some(
    (reading, index) =>
      values[index] !==
        normalizeQualityReadingInput(reading.actualReading ?? reading.value) ||
      remarks[index] !== str(reading.remark)
  )
  const canSave = Boolean(
    reason.trim() &&
    changed &&
    values.length > 0 &&
    values.every((value) => value.trim())
  )

  async function saveCorrection() {
    if (!canSave || saving) return
    const payload = {
      ...check,
      correctionReason: reason.trim(),
      readings: asArray(check.readings).map((reading, index) => ({
        ...reading,
        actualReading: values[index],
        result: qualityReadingResult(reading, values[index]),
        remark: remarks[index],
      })),
    }
    setSaving(true)
    setStatus(null)
    try {
      await savePostgresDashboardEntry("hourly_quality_check", payload)
      setLocalCheck({
        ...payload,
        correctionHistory: [
          ...asArray(check.correctionHistory),
          { at: new Date().toISOString(), reason: reason.trim() },
        ],
      })
      setEditing(false)
      setReason("")
      setStatus({ tone: "default", message: "Hourly check correction saved." })
    } catch (error) {
      setStatus({
        tone: "destructive",
        message:
          error instanceof Error
            ? error.message
            : "Correction could not be saved.",
      })
    } finally {
      setSaving(false)
    }
  }

  const readings = asArray(check.readings)
  const history = asArray(check.correctionHistory)
  const overallResult = readings.some(
    (reading) => qualityResultTone(hourlyReportReadingResult(reading)) === "bad"
  )
    ? "Not OK"
    : "OK"

  return (
    <div className="grid min-w-0 gap-4">
      <SectionCard>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                {displayValue(check.machine)} · {itemCode(check)}
              </CardTitle>
              <CardDescription>
                Saved readings can be corrected with a recorded reason.
              </CardDescription>
            </div>
            <StatusBadge
              tone={overallResult === "OK" ? "positive" : "danger"}
              value={overallResult}
            />
            {!editing ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setValues(
                    readings.map((reading) =>
                      normalizeQualityReadingInput(
                        reading.actualReading ?? reading.value
                      )
                    )
                  )
                  setRemarks(readings.map((reading) => str(reading.remark)))
                  setStatus(null)
                  setEditing(true)
                }}
              >
                <Pencil className="size-4" /> Correct check
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <TileField label="Date" value={check.prodDate} />
          <TileField label="Hour Slot" value={check.hourSlot} />
          <TileField label="Job Card" value={jobCardNumber(check)} />
          <TileField label="Part Number" value={itemCode(check)} />
          <TileField label="Machine" value={check.machine} />
          <TileField label="Option" value={check.optionNumber} />
          <TileField label="Setup" value={check.setupNo} />
          <TileField label="Checked By" value={check.checkedBy} />
        </CardContent>
      </SectionCard>

      {editing ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Correction details</CardTitle>
            <CardDescription>
              Change the saved readings or remarks, then explain why.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <LabeledInput
              label="Reason for edit"
              value={reason}
              onChange={setReason}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={!canSave || saving}
                onClick={saveCorrection}
              >
                {saving ? "Saving…" : "Save correction"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </SectionCard>
      ) : null}
      {status ? (
        <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
      ) : null}

      <SectionCard>
        <CardHeader>
          <CardTitle>Inspection Results</CardTitle>
          <CardDescription>
            Green rows are within tolerance. Red rows require attention.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {readings.length ? (
            <OperationalTable
              containerClassName="rounded-md border"
              excelFilters={false}
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Parameter</TableHead>
                  <TableHead>Specification</TableHead>
                  <TableHead>Tolerance</TableHead>
                  <TableHead>Instrument</TableHead>
                  <TableHead>Actual Reading</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Remark</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {readings.map((reading, index) => {
                  const result = hourlyReportReadingResult(reading)
                  const resultTone = qualityResultTone(result)
                  const rowToneClass =
                    resultTone === "bad"
                      ? "bg-[var(--color-danger-bg)] hover:bg-[var(--color-danger-bg)]"
                      : resultTone === "good"
                        ? "bg-[var(--color-positive-bg)] hover:bg-[var(--color-positive-bg)]"
                        : ""
                  return (
                    <TableRow
                      className={rowToneClass}
                      key={`${qualityParameterCode(reading)}-${index}`}
                    >
                      <TableCell className="font-medium">
                        {qualityParameterCode(reading) || "-"}
                      </TableCell>
                      <TableCell>
                        {qualityParameterName(reading) || "-"}
                      </TableCell>
                      <TableCell>
                        {displayValue(reading.specification)}
                      </TableCell>
                      <TableCell>
                        {qualityParameterTolerance(reading)}
                      </TableCell>
                      <TableCell>
                        {displayValue(reading.instrumentUsed)}
                      </TableCell>
                      <TableCell className="text-right">
                        {editing ? (
                          qualityParameterInputType(reading) === "pass_fail" ? (
                            <SearchableSelect
                              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                              value={values[index] ?? ""}
                              onChange={(event) =>
                                setValues((current) =>
                                  current.map((value, row) =>
                                    row === index ? event.target.value : value
                                  )
                                )
                              }
                            >
                              <option value="">Select</option>
                              <option value="OK">Ok</option>
                              <option value="Not OK">Not Ok</option>
                            </SearchableSelect>
                          ) : (
                            <Input
                              type={
                                qualityParameterInputType(reading) === "number"
                                  ? "number"
                                  : "text"
                              }
                              step="0.001"
                              value={values[index] ?? ""}
                              onChange={(event) =>
                                setValues((current) =>
                                  current.map((value, row) =>
                                    row === index ? event.target.value : value
                                  )
                                )
                              }
                            />
                          )
                        ) : (
                          displayValue(reading.actualReading ?? reading.value)
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={
                            resultTone === "bad"
                              ? "danger"
                              : resultTone === "good"
                                ? "positive"
                                : "neutral"
                          }
                          value={result}
                        />
                      </TableCell>
                      <TableCell>
                        {editing ? (
                          <Input
                            value={remarks[index] ?? ""}
                            onChange={(event) =>
                              setRemarks((current) =>
                                current.map((value, row) =>
                                  row === index ? event.target.value : value
                                )
                              )
                            }
                          />
                        ) : (
                          displayValue(reading.remark)
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </OperationalTable>
          ) : (
            <EmptyRowsMessage>
              This Report Has No Saved Inspection Readings.
            </EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
      {history.length ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Correction history</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {history.map((entry, index) => (
              <div className="rounded-md border p-3" key={index}>
                {str(entry.at) ? `${formatIstDateTime(str(entry.at))} · ` : ""}
                {displayValue(entry.reason)}
              </div>
            ))}
          </CardContent>
        </SectionCard>
      ) : null}
    </div>
  )
}

function hourlyReportReadingResult(reading: DashboardPayload) {
  const calculatedResult = qualityReadingResult(
    reading,
    reading.actualReading ?? reading.value
  )
  return calculatedResult || str(reading.result) || "Recorded"
}

export function SetupChecklistPage({
  productionFloorCode = defaultProductionFloorCode,
}: {
  productionFloorCode?: ProductionFloorCode
}) {
  return <SetupChecklistShell productionFloorCode={productionFloorCode} />
}

function setupChecklistQueryFromLocation() {
  if (typeof window === "undefined")
    return {
      sessionId: "",
      selectedMachinist: "",
      row: {} as DashboardPayload,
    }
  const params = new URLSearchParams(window.location.search)
  return {
    sessionId: params.get("sessionId") ?? "",
    selectedMachinist: params.get("doneBy") ?? "",
    row: {
      jcNo: params.get("jcNo") ?? "",
      jobCard: params.get("jcNo") ?? "",
      partCode: params.get("partCode") ?? "",
      itemCode: params.get("partCode") ?? "",
      optionNumber: params.get("optionNumber") ?? "",
      setupNo: params.get("setupNo") ?? "",
      setupName: params.get("setupName") ?? "",
      machine: params.get("machine") ?? "",
      machineType: params.get("machineType") ?? "",
      productionFloorCode: params.get("floor") ?? "",
    } as DashboardPayload,
  }
}

function SetupChecklistShell({
  productionFloorCode,
}: {
  productionFloorCode: ProductionFloorCode
}) {
  const { signedInMachinist } = useProductionEmployeeDirectory(productionFloorCode)
  const isClientHydrated = useSyncExternalStore(
    subscribeToHydration,
    clientHydrationSnapshot,
    serverHydrationSnapshot
  )
  const { sessionId, row } = isClientHydrated
    ? setupChecklistQueryFromLocation()
    : {
        sessionId: "",
        row: {} as DashboardPayload,
      }
  const checklistPage = usePostgresOperationalPage(
    sessionId
      ? `/api/setup-checklist?${new URLSearchParams({
          sessionId,
          floor: productionFloorCode,
          jcNo: jobCardNumber(row),
          machine: displayValue(row.machine),
          setupNo: displayValue(row.setupNo),
        }).toString()}`
      : null
  )
  const checklistPageData = checklistPage.data
  const [localChecklistSession, setLocalChecklistSession] = useState<
    DashboardPayload | undefined
  >(undefined)
  const [loadedLocalChecklistKey, setLoadedLocalChecklistKey] = useState("")
  const effectiveDoneBy = signedInMachinist?.name ?? ""
  const [remark, setRemark] = useState("")
  const [values, setValues] = useState<Record<string, string>>({})
  const [itemRemarks, setItemRemarks] = useState<Record<string, string>>({})
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<ActionStatus>(null)
  const initializedChecklist = useRef("")

  const pageRecord = asRecord(checklistPageData)
  const resolvedSessionId = str(pageRecord.setupChecklistSessionKey) || sessionId
  const selectedChecklistCode = str(pageRecord.setupChecklistTemplateCode)
  const checklistBlocker = str(pageRecord.setupChecklistBlocker)
  const activeChecklistMasters = asArray(pageRecord.setupChecklistMasterRows)
  const snapshotChecklistSessionRecord = asRecord(
    pageRecord.setupChecklistSession
  )
  const snapshotChecklistSession = Object.keys(snapshotChecklistSessionRecord)
    .length
    ? snapshotChecklistSessionRecord
    : undefined
  const currentChecklistSession =
    snapshotChecklistSession ?? (
      str(localChecklistSession?.sessionId) === resolvedSessionId &&
      str(localChecklistSession?.checklistCode || localChecklistSession?.masterVersion) === selectedChecklistCode
        ? localChecklistSession : undefined
    )
  const savedChecklistItems = Array.isArray(currentChecklistSession?.items)
    ? (currentChecklistSession.items as DashboardPayload[])
    : setupChecklistItemsFromMaster(activeChecklistMasters)
  const checklistItems = savedChecklistItems.map((item) => ({
    ...item,
    section: "Setting",
  }))
  const canSave = Boolean(
    checklistPageData && !checklistPage.error && !checklistBlocker &&
    resolvedSessionId && selectedChecklistCode && effectiveDoneBy && checklistItems.length
  )
  const isComplete =
    canSave && setupChecklistValuesComplete(checklistItems, values)

  useEffect(() => {
    if (!isClientHydrated || !checklistPageData || !resolvedSessionId) return
    const timeout = window.setTimeout(() => {
      setLocalChecklistSession(readStoredSetupChecklistSession(resolvedSessionId))
      setLoadedLocalChecklistKey(resolvedSessionId)
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [isClientHydrated, checklistPageData, resolvedSessionId])

  useEffect(() => {
    if (!selectedChecklistCode || loadedLocalChecklistKey !== resolvedSessionId) return
    const contextKey = `${resolvedSessionId}|${selectedChecklistCode}`
    if (initializedChecklist.current === contextKey) return
    const timeout = window.setTimeout(() => {
      initializedChecklist.current = contextKey
      if (!currentChecklistSession) {
        setValues({})
        setItemRemarks({})
        setRemark("")
        return
      }
      const nextValues: Record<string, string> = {}
      const nextItemRemarks: Record<string, string> = {}
      for (const item of asArray(currentChecklistSession.items)) {
        const itemKey = setupChecklistItemKey(item)
        nextValues[itemKey] = setupChecklistExistingValue(item)
        nextItemRemarks[itemKey] = setupChecklistExistingItemRemark(item)
      }
      setValues(nextValues)
      setItemRemarks(nextItemRemarks)
      setRemark(str(currentChecklistSession.endRemark))
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [currentChecklistSession, loadedLocalChecklistKey, resolvedSessionId, selectedChecklistCode])

  function updateValue(item: DashboardPayload, value: string) {
    const itemKey = setupChecklistItemKey(item)
    setValues((currentValues) => ({ ...currentValues, [itemKey]: value }))
  }

  function updateItemRemark(item: DashboardPayload, value: string) {
    const itemKey = setupChecklistItemKey(item)
    setItemRemarks((currentRemarks) => ({
      ...currentRemarks,
      [itemKey]: value,
    }))
  }

  async function saveProgress() {
    if (!row || !canSave || isSaving) return
    const session = setupChecklistSessionForSetting({
      row: { ...row, setupChecklistSessionKey: resolvedSessionId },
      values,
      itemRemarks,
      items: checklistItems,
      masterRows: activeChecklistMasters,
      existingSession: currentChecklistSession,
      doneBy: effectiveDoneBy,
      remark,
      completedAt: new Date().toISOString(),
    })
    const payload = {
      ...setupChecklistSessionPayload(row, session),
      sessionId: resolvedSessionId,
      checklistCode: selectedChecklistCode,
      phase: "end",
    }
    setIsSaving(true)
    setStatus(null)
    try {
      await savePostgresDashboardEntry("setup_checklist_session", payload)
      setLocalChecklistSession(payload)
      writeStoredSetupChecklistSession(payload)
      setStatus({ tone: "default", message: "Checklist progress saved." })
      window.location.assign(dashboardReturnHref("machinistTasksTab"))
    } catch (err) {
      setStatus({
        tone: "destructive",
        message: err instanceof Error ? err.message : "Checklist save failed.",
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <section className="grid w-full gap-4 text-foreground">
      <div className="mx-auto grid w-full max-w-6xl gap-4">
        <PageHeader
          title="Setup Checklist"
          actions={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                window.location.assign(dashboardReturnHref("machinistTasksTab"))
              }}
            >
              <LayoutDashboard className="size-4" />
              Machinist
            </Button>
          }
        />
        {isSaving ? (
          <ProcessingNotice message="Saving checklist progress..." />
        ) : null}
        <fieldset aria-busy={isSaving} className="contents" disabled={isSaving}>
          {sessionId ? (
            <>
              <SectionCard>
                <CardHeader>
                  <CardTitle className="text-base">
                    Setting Completion
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3">
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
                    <TileField label="Item Code" value={itemCode(row)} />
                    <TileField label="Jc No." value={jobCardNumber(row)} />
                    <TileField label="Option" value={row.optionNumber} />
                    <TileField label="Setup No." value={row.setupNo} />
                    <TileField label="Machine" value={row.machine} />
                    <TileField label="Phase" value="Completion" />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                      Setting Done By
                      <Input
                        value={
                          signedInMachinist
                            ? [signedInMachinist.code, signedInMachinist.name].filter(Boolean).join(" - ")
                            : "Signed-in account required"
                        }
                        readOnly
                      />
                    </label>
                    <LabeledInput
                      label="Remark"
                      value={remark}
                      onChange={setRemark}
                    />
                  </div>
                </CardContent>
              </SectionCard>
              {checklistPageData === undefined && !checklistItems.length ? (
                <Skeleton className="h-56 w-full" />
              ) : (
                <SetupChecklistForm
                  row={row}
                  items={checklistItems}
                  session={currentChecklistSession}
                  values={values}
                  itemRemarks={itemRemarks}
                  onValueChange={updateValue}
                  onItemRemarkChange={updateItemRemark}
                />
              )}
              {checklistPage.error ? (
                <AlertMessage tone="destructive">
                  {checklistPage.error}
                </AlertMessage>
              ) : null}
              {checklistBlocker ? (
                <StandardState variant="error" title="Checklist assignment required" description={checklistBlocker} />
              ) : null}
              {status ? (
                <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <StatusBadge
                  value={
                    isComplete
                      ? "Checklist complete"
                      : "Incomplete — completion locked"
                  }
                />
                <Button
                  type="button"
                  disabled={!canSave || isSaving}
                  onClick={() => void saveProgress()}
                >
                  <CheckCircle2 className="size-4" />
                  {isSaving
                    ? "Saving"
                    : isComplete
                      ? "Save Completed Checklist"
                      : "Save Draft"}
                </Button>
              </div>
            </>
          ) : (
            <SectionCard>
              <CardContent className="pt-6">
                <EmptyRowsMessage>
                  Checklist Setup Was Not Found. Open This Page From A Machinist
                  Task Row.
                </EmptyRowsMessage>
              </CardContent>
            </SectionCard>
          )}
        </fieldset>
      </div>
    </section>
  )
}

function DashboardShell({
  canAssignMaintenanceSchedules,
  canRecordMaintenanceWork,
  canDeleteMasters,
  canManageStoreMasters,
  initialDashboardTab,
  initialDataEntryType,
  initialProductionFloor,
  navigationAccess,
  storeMasterData,
  user,
}: {
  canAssignMaintenanceSchedules: boolean
  canRecordMaintenanceWork: boolean
  canDeleteMasters: boolean
  canManageStoreMasters: boolean
  initialDashboardTab: DashboardTabId
  initialDataEntryType?: string
  initialProductionFloor: ProductionFloorCode
  navigationAccess: UnifiedNavigationAccess
  storeMasterData?: StoreMasterData | null
  user: { email: string; name: string }
}) {
  const router = useRouter()
  const urlTab = useSearchParams().get("tab")
  // Switching tabs only rewrites the URL, so Back can land here with a newer
  // tab in the URL than the one the server rendered.
  const [activeTab, setActiveTab] = useState<DashboardTabId>(
    () =>
      (navigationAccess.productionFloorTabIds?.[initialProductionFloor] ?? []).find(
        (tab) => tab === urlTab
      ) ??
      navigationAccess.productionTabIds?.find(
        (tab) => tab === urlTab && !isProductionFloorTab(tab)
      ) ??
      initialDashboardTab
  )
  const masterStateUrl = useMasterStateUrl()
  const operationalEntryStateUrl = useOperationalEntryStateUrl()
  const scopedStateUrl = operationalEntryStateUrl ?? masterStateUrl
  const [activeProductionFloor] = useState<ProductionFloorCode>(
    initialProductionFloor
  )
  const [preferredDataEntryType, setPreferredDataEntryType] = useState(
    initialDataEntryType ?? dataEntrySpecs[0]?.entryType ?? "route"
  )
  const [preferredDataEntryDefaults, setPreferredDataEntryDefaults] = useState<
    Record<string, unknown>
  >({})
  const [optimisticShopFloorStatuses, setOptimisticShopFloorStatuses] =
    useState<ShopFloorStatusPatch[]>([])
  const [
    optimisticSetupChecklistSessions,
    setOptimisticSetupChecklistSessions,
  ] = useState<DashboardPayload[]>([])
  const [optimisticProductionCards, setOptimisticProductionCards] = useState<
    DashboardPayload[]
  >([])
  const [planningRefreshLock, setPlanningRefreshLock] =
    useState<PlanningRefreshLock | null>(null)
  const lastStalePlanningRefreshKeyRef = useRef<string | undefined>(undefined)
  const lastSnapshotUpdatedAtRef = useRef<string | undefined>(undefined)
  const actionInFlightRef = useRef(false)
  const [actionStatus, setActionStatus] = useState<ActionStatus>(null)
  const [processingAction, setProcessingAction] = useState<string | null>(null)
  const [isRefreshingSnapshot, setIsRefreshingSnapshot] = useState(false)
  const [dashboardReloadKey, setDashboardReloadKey] = useState(0)
  const handleDashboardStateData = useCallback((state: DashboardPayload) => {
    const status = asRecord(state.status)
    setPlanningRefreshLock((current) =>
      current && refreshLockHasSettled(current, status) ? null : current
    )
  }, [])
  const {
    deliveryEnabled: dashboardDeliveryEnabled,
    refreshFailed: markDashboardRefreshFailed,
    refreshRequested: markDashboardRefreshRequested,
    retry: retryDashboardDelivery,
    state: dashboardDeliveryState,
  } = useDashboardDelivery({
    floor: activeProductionFloor,
    onData: handleDashboardStateData,
  })
  const correctionCandidatesPage = usePostgresOperationalPage(
    activeTab === "correctionsTab"
      ? "/api/correction-candidates?limit=200"
      : null,
    5_000,
    undefined,
    5_000,
    dashboardReloadKey
  )
  const dashboardPayload = dashboardPayloadFromState(
    dashboardDeliveryState.data ?? undefined
  )
  const dashboardRefreshStatus = dashboardRefreshStatusFromState(
    dashboardDeliveryState.data ?? undefined
  )
  const correctionCandidates = asArray(correctionCandidatesPage.data?.rows)
  const isPlanningRefreshLockActive = planningRefreshLock
    ? !refreshLockHasSettled(planningRefreshLock, dashboardRefreshStatus)
    : false

  useEffect(() => {
    if (scopedStateUrl) return
    const dashboardRecord = asRecord(dashboardPayload)
    if (!shouldRefreshStalePlanningSnapshot(dashboardRecord)) return
    if (isPlanningRefreshLockActive || dashboardRefreshStatus?.isRefreshing)
      return
    const staleRefreshKey = stalePlanningRefreshKey(dashboardRecord)
    if (lastStalePlanningRefreshKeyRef.current === staleRefreshKey) return
    lastStalePlanningRefreshKeyRef.current = staleRefreshKey
    void postDashboardApi("dashboard-refresh", {})
      .then(() => markDashboardRefreshRequested())
      .catch((error: unknown) =>
        markDashboardRefreshFailed(
          error instanceof Error
            ? error.message
            : "Planning recalculation could not be queued."
        )
      )
  }, [
    dashboardPayload,
    dashboardRefreshStatus?.isRefreshing,
    isPlanningRefreshLockActive,
    markDashboardRefreshFailed,
    markDashboardRefreshRequested,
    scopedStateUrl,
  ])

  async function refreshDashboardSnapshot(force = true) {
    setPlanningRefreshLock(refreshLockFromStatus(dashboardRefreshStatus))
    setIsRefreshingSnapshot(true)
    setActionStatus(null)
    try {
      const result = await postDashboardApi("dashboard-refresh", { force })
      setDashboardReloadKey((current) => current + 1)
      markDashboardRefreshRequested()
      setActionStatus({
        tone: "default",
        message: result.queued
          ? "Planning recalculation queued."
          : result.skipped
            ? "Planning is already up to date."
            : "Planning recalculated from latest data.",
      })
      if (!result.skipped) {
        setOptimisticShopFloorStatuses((current) =>
          retainUnconfirmedShopFloorStatusPatches(basePayload, current)
        )
        setOptimisticSetupChecklistSessions([])
        setOptimisticProductionCards([])
      }
      if (result.skipped) setPlanningRefreshLock(null)
    } catch (err) {
      setPlanningRefreshLock(null)
      markDashboardRefreshFailed(
        err instanceof Error ? err.message : "Snapshot refresh failed."
      )
      setActionStatus({
        tone: "destructive",
        message:
          err instanceof Error ? err.message : "Snapshot refresh failed.",
      })
    } finally {
      setIsRefreshingSnapshot(false)
    }
  }

  async function submitAction(
    path: string,
    body: Record<string, unknown>,
    options: SubmitActionOptions = {}
  ) {
    if (actionInFlightRef.current) return
    const normalizedBody = normalizeUserEnteredPayload(body)
    actionInFlightRef.current = true
    setProcessingAction(dashboardActionProcessingMessage(path, normalizedBody))
    setActionStatus(null)
    const queuePlanningRefresh = shouldQueuePlanningRefresh(
      path,
      normalizedBody
    )
    if (queuePlanningRefresh) {
      setPlanningRefreshLock(refreshLockFromStatus(dashboardRefreshStatus))
    }
    try {
      const apiResult = await postDashboardApi(path, normalizedBody)
      options.onSuccess?.(apiResult)
      const message = apiResult.message
      const shopFloorPatch = shopFloorStatusPatchFromAction(
        path,
        normalizedBody
      )
      if (shopFloorPatch) {
        setOptimisticShopFloorStatuses((current) =>
          upsertShopFloorStatusPatch(current, shopFloorPatch)
        )
      }
      const setupChecklistSessionPatch = setupChecklistSessionPatchFromAction(
        path,
        normalizedBody
      )
      if (setupChecklistSessionPatch) {
        setOptimisticSetupChecklistSessions((current) =>
          upsertSetupChecklistSessionPatch(current, setupChecklistSessionPatch)
        )
      }
      const productionCardPatch = productionCardPatchFromAction(
        path,
        normalizedBody
      )
      if (productionCardPatch) {
        setOptimisticProductionCards((current) =>
          upsertProductionCardPatch(current, productionCardPatch)
        )
      }
      setActionStatus({
        tone: "default",
        message: `${message} ${planningRefreshStatusMessage(queuePlanningRefresh, path, normalizedBody)}`,
      })
      if (queuePlanningRefresh) markDashboardRefreshRequested()
      else if (operationalEntryStateUrl) retryDashboardDelivery()
      const returnTab = str(normalizedBody.returnTab) as DashboardTabId
      if (returnTab && navItems.some((item) => item.id === returnTab)) {
        setActiveTab(returnTab)
      }
    } catch (err) {
      if (queuePlanningRefresh) setPlanningRefreshLock(null)
      const actionError =
        err instanceof Error ? err : new Error("Action failed.")
      setActionStatus({ tone: "destructive", message: actionError.message })
      if (options.throwOnError) throw actionError
    } finally {
      actionInFlightRef.current = false
      setProcessingAction(null)
    }
  }

  function openDataEntry(
    entryType: string,
    defaults: Record<string, unknown> = {}
  ) {
    if (dataEntryDestination(entryType) === "operationalEntryTab") {
      const params = new URLSearchParams(window.location.search)
      params.set("tab", "operationalEntryTab")
      params.set("entry", entryType)
      params.set("floor", activeProductionFloor)
      window.location.assign(`/?${params}`)
      return
    }
    if (!masterStateUrl && dataEntryDestination(entryType) === "dataEntryTab") {
      window.location.assign(
        `/?${new URLSearchParams({
          tab: "dataEntryTab",
          entry: entryType,
          floor: activeProductionFloor,
          ...routeLineParams(entryType, defaults),
        })}`
      )
      return
    }
    setPreferredDataEntryType(entryType)
    setPreferredDataEntryDefaults({
      productionFloorCode: activeProductionFloor,
      ...defaults,
    })
    setActiveTab(dataEntryDestination(entryType))
  }

  function openMasterReadiness() {
    if (scopedStateUrl) {
      window.location.assign(
        dashboardTabHref("masterGapsTab", activeProductionFloor)
      )
      return
    }
    setActiveTab("masterGapsTab")
  }

  function openFirstPieceInspection() {
    window.location.assign(
      `/dashboard/first-piece-inspection?${new URLSearchParams({ floor: activeProductionFloor }).toString()}`
    )
  }

  function selectDashboardDestination(
    tab: DashboardTabId,
    productionFloorCode: ProductionFloorCode
  ) {
    const destination = dashboardNavigationDestination(tab, productionFloorCode)
    if (destination.interaction === "route" && !scopedStateUrl) {
      router.push(destination.href)
      return
    }
    if (
      scopedStateUrl ||
      [
        "dataEntryTab",
        "masterTablesTab",
        "operationalEntryTab",
        "operationalTablesTab",
      ].includes(tab) ||
      legacyMasterEntryForDashboardTab(tab)
    ) {
      window.location.assign(destination.href)
      return
    }
    if (
      tab === "machineMasterTab" ||
      tab === "maintenanceTab" ||
      tab === "correctionsTab" ||
      tab === "productionDashboardTab"
    ) {
      setActiveTab(tab)
      window.history.replaceState({}, "", destination.href)
      return
    }
    if (productionFloorCode !== activeProductionFloor) {
      router.push(dashboardTabHref(tab, productionFloorCode))
      return
    }
    setActiveTab(tab)
    window.history.replaceState({}, "", destination.href)
  }

  const hasDashboardData = dashboardDeliveryState.data !== null
  const isDashboardLoading =
    dashboardDeliveryEnabled && !hasDashboardData && dashboardDeliveryState.request !== "error"
  const isDashboardUnavailable =
    dashboardDeliveryEnabled && !hasDashboardData && dashboardDeliveryState.request === "error"
  const basePayload = useMemo(
    () =>
      !hasDashboardData
        ? ({} as DashboardPayload)
        : dashboardPayloadForProductionFloor(
            dashboardPayload,
            activeProductionFloor
          ),
    [activeProductionFloor, dashboardPayload, hasDashboardData]
  )
  const snapshotUpdatedAt = str(basePayload.updatedAt)
  const planningRecalculatedAt =
    str(basePayload.snapshotCacheUpdatedAt) ||
    (typeof dashboardRefreshStatus?.completedAtMs === "number"
      ? new Date(dashboardRefreshStatus.completedAtMs).toISOString()
      : "")
  useEffect(() => {
    if (
      !snapshotUpdatedAt ||
      lastSnapshotUpdatedAtRef.current === snapshotUpdatedAt
    )
      return
    lastSnapshotUpdatedAtRef.current = snapshotUpdatedAt
    setOptimisticShopFloorStatuses((current) =>
      retainUnconfirmedShopFloorStatusPatches(basePayload, current)
    )
    setOptimisticSetupChecklistSessions((current) =>
      current.length ? [] : current
    )
    setOptimisticProductionCards((current) => (current.length ? [] : current))
  }, [basePayload, snapshotUpdatedAt])

  const payload = useMemo(
    () =>
      applyProductionCardPatches(
        applySetupChecklistSessionPatches(
          applyShopFloorStatusPatches(basePayload, optimisticShopFloorStatuses),
          optimisticSetupChecklistSessions
        ),
        optimisticProductionCards
      ),
    [
      basePayload,
      optimisticShopFloorStatuses,
      optimisticSetupChecklistSessions,
      optimisticProductionCards,
    ]
  )
  const selectedTab =
    navItems.find((item) => item.id === activeTab) ?? navItems[0]!
  const selectedProductionFloor =
    productionFloors.find((floor) => floor.code === activeProductionFloor) ??
    productionFloors[0]
  const isAllProductionUnitsTab =
    activeTab === "machineMasterTab" ||
    activeTab === "maintenanceTab" ||
    activeTab === "productionDashboardTab" ||
    ((activeTab === "dataEntryTab" || activeTab === "masterTablesTab") &&
      isCompanyWideMasterEntryType(preferredDataEntryType))
  const isSnapshotRefreshActive =
    isRefreshingSnapshot ||
    dashboardRefreshStatus?.isRefreshing === true ||
    isPlanningRefreshLockActive
  const dashboardStatusNotice = dashboardDeliveryNotice(dashboardDeliveryState)
  const dashboardPartialCoverageNotice =
    activeTab === "masterTablesTab"
      ? null
      : dashboardCoverageNotice(
          dashboardDeliveryState.data,
          selectedProductionFloor.shortLabel
        )

  const view = useMemo(() => toDashboardViewModel(payload), [payload])
  const { actionsTarget, setActionsTarget, headerHeight, headerRef } =
    useShellPageActions()

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "19rem",
          "--header-height": `${headerHeight}px`,
        } as React.CSSProperties
      }
    >
      <Sidebar variant="sidebar">
        <SidebarHeader className="border-b border-black/10 bg-[var(--color-logo-surface)] px-3 py-3">
          <Link
            className="flex items-center px-2 py-2"
            href={dashboardTabHref(
              "productionControlTab",
              activeProductionFloor
            )}
          >
            <Image
              src="/mrm-green.svg"
              alt="Mrmpl"
              width={792}
              height={176}
              priority
              className="h-8 w-auto max-w-full object-contain"
            />
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <UnifiedSidebarNavigation
            activeDashboardTab={activeTab}
            activeMasterEntryType={preferredDataEntryType}
            activeProductionFloor={activeProductionFloor}
            navigationAccess={navigationAccess}
            onDashboardTabSelect={selectDashboardDestination}
          />
        </SidebarContent>
        <SidebarFooter className="border-t border-sidebar-border p-3">
          <UserAccountFooter user={user} />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header
          ref={headerRef}
          className="sticky top-0 z-30 flex min-h-16 flex-wrap items-center gap-3 border-b bg-card/95 px-4 py-3 backdrop-blur lg:px-6"
        >
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-5" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold">
              {selectedTab.title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <p className="text-muted-foreground">
                <span>
                  {isAllProductionUnitsTab
                    ? "All Production Units"
                    : `${selectedProductionFloor.label} · ${planningRecalculatedAt ? `Planning recalculated ${formatDate(planningRecalculatedAt)}` : view.updatedAt ? `Workbook updated ${formatDate(view.updatedAt)}` : "PostgreSQL records"}`}
                </span>
                {planningRecalculatedAt && view.updatedAt ? (
                  <span> - Workbook Updated {formatDate(view.updatedAt)}</span>
                ) : null}
              </p>
              {dashboardStatusNotice || dashboardPartialCoverageNotice ? (
                <div
                  className="flex min-w-0 flex-wrap items-center gap-2"
                  role="status"
                  aria-atomic="true"
                  aria-live="polite"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    {dashboardStatusNotice ? <p>{dashboardStatusNotice}</p> : null}
                    {dashboardPartialCoverageNotice ? (
                      <p className="text-muted-foreground">
                        {dashboardPartialCoverageNotice}
                      </p>
                    ) : null}
                  </div>
                  {dashboardDeliveryState.lastError ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={retryDashboardDelivery}
                    >
                      Retry
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <fieldset className="contents" disabled={Boolean(processingAction)}>
            <div
              className="flex max-w-full min-w-0 flex-wrap items-center gap-2 empty:hidden max-sm:order-last max-sm:basis-full"
              data-slot="shell-page-actions"
              ref={setActionsTarget}
            />
          </fieldset>
          <HeaderActions
            showPlanningRefresh={!scopedStateUrl}
            canRefreshSnapshot={hasDashboardData}
            isRefreshingSnapshot={isSnapshotRefreshActive}
            onRefreshSnapshot={() => void refreshDashboardSnapshot(true)}
          />
        </header>
        <PageActionsTarget value={actionsTarget}>
          <main className="@container/main flex min-w-0 flex-1 flex-col gap-4 p-4 lg:gap-6 lg:p-6">
            {processingAction ? (
              <ProcessingNotice message={processingAction} />
            ) : actionStatus ? (
              <Badge
                variant={
                  actionStatus.tone === "destructive" ? "destructive" : "outline"
                }
                className="h-auto w-fit max-w-full shrink justify-start rounded-md py-1 text-left whitespace-normal"
              >
                {actionStatus.message}
              </Badge>
            ) : null}
            {isDashboardUnavailable ? (
              <DashboardErrorState
                action={
                  <Button type="button" onClick={retryDashboardDelivery}>
                    Retry Dashboard Load
                  </Button>
                }
                description={
                  dashboardDeliveryState.lastError ??
                  "Dashboard data could not be loaded."
                }
                title="Dashboard Unavailable"
              />
            ) : isDashboardLoading ? (
              <DashboardSkeleton />
            ) : (
              <fieldset
                aria-busy={Boolean(processingAction)}
                className="contents"
                disabled={Boolean(processingAction)}
              >
                <DashboardContent
                  activeTab={activeTab}
                  canAssignMaintenanceSchedules={canAssignMaintenanceSchedules}
                  canRecordMaintenanceWork={canRecordMaintenanceWork}
                  canDeleteMasters={canDeleteMasters}
                  canManageStoreMasters={canManageStoreMasters}
                  payload={payload}
                  submitAction={submitAction}
                  correctionCandidates={correctionCandidates}
                  openDataEntry={openDataEntry}
                  openMasterReadiness={openMasterReadiness}
                  openFirstPieceInspection={openFirstPieceInspection}
                  navigationAccess={navigationAccess}
                  onMasterEntryTypeChange={setPreferredDataEntryType}
                  preferredDataEntryType={preferredDataEntryType}
                  preferredDataEntryDefaults={preferredDataEntryDefaults}
                  productionFloorCode={activeProductionFloor}
                  storeMasterData={storeMasterData}
                  onProductionFloorChange={(floorCode) =>
                    selectDashboardDestination(activeTab, floorCode)
                  }
                />
              </fieldset>
            )}
          </main>
        </PageActionsTarget>
      </SidebarInset>
    </SidebarProvider>
  )
}

function setupChecklistSessionPatchFromAction(
  path: string,
  body: Record<string, unknown>
) {
  if (path !== "data-entry") return undefined
  if (str(body.entryType) !== "setup_checklist_session") return undefined
  const payload = asRecord(body.payload)
  return setupChecklistSessionPatchKey(payload) ? payload : undefined
}

function upsertSetupChecklistSessionPatch(
  current: DashboardPayload[],
  patch: DashboardPayload
) {
  const patchKey = setupChecklistSessionPatchKey(patch)
  return [
    ...current.filter(
      (item) => setupChecklistSessionPatchKey(item) !== patchKey
    ),
    patch,
  ]
}

function applySetupChecklistSessionPatches(
  payload: DashboardPayload,
  patches: DashboardPayload[]
) {
  if (!patches.length) return payload
  const productionControl = asRecord(payload.productionControl)
  if (!Object.keys(productionControl).length) return payload
  const rows = asArray(productionControl.setupChecklistSessionRows)
  const rowsByKey = new Map(
    rows.map((row) => [setupChecklistSessionPatchKey(row), row])
  )
  let changed = false
  for (const patch of patches) {
    const patchKey = setupChecklistSessionPatchKey(patch)
    if (!patchKey) continue
    rowsByKey.set(patchKey, patch)
    changed = true
  }
  if (!changed) return payload
  return {
    ...payload,
    productionControl: {
      ...productionControl,
      setupChecklistSessionRows: [...rowsByKey.values()],
    },
  }
}

function productionCardPatchFromAction(
  path: string,
  body: Record<string, unknown>
) {
  if (path !== "data-entry") return undefined
  if (str(body.entryType) !== "production_card") return undefined
  const payload = asRecord(body.payload)
  return productionCardPatchKey(payload) ? payload : undefined
}

function productionCardPatchKey(row: DashboardPayload) {
  return optionalText(row.cardId) || dataEntryKey("production_card", row)
}

function upsertProductionCardPatch(
  current: DashboardPayload[],
  patch: DashboardPayload
) {
  const patchKey = productionCardPatchKey(patch)
  return [
    ...current.filter((item) => productionCardPatchKey(item) !== patchKey),
    patch,
  ]
}

function applyProductionCardPatches(
  payload: DashboardPayload,
  patches: DashboardPayload[]
) {
  if (!patches.length) return payload
  const productionControl = asRecord(payload.productionControl)
  if (!Object.keys(productionControl).length) return payload
  const rows = asArray(productionControl.productionCardRows)
  const rowsByKey = new Map(
    rows.map((row) => [productionCardPatchKey(row), row])
  )
  let changed = false
  for (const patch of patches) {
    const patchKey = productionCardPatchKey(patch)
    if (!patchKey) continue
    rowsByKey.set(patchKey, { ...(rowsByKey.get(patchKey) ?? {}), ...patch })
    changed = true
  }
  if (!changed) return payload
  return {
    ...payload,
    productionControl: {
      ...productionControl,
      productionCardRows: [...rowsByKey.values()],
    },
  }
}
function setupChecklistSessionPatchKey(row: DashboardPayload) {
  const sessionId = str(row.sessionId)
  if (sessionId) return sessionId.toLowerCase()
  const parts = [
    row.jcNo || row.jobCard,
    row.partCode || row.partNo,
    row.optionNumber,
    row.setupNo,
    row.machine || row.machineNo,
  ]
    .map((value) => displayValue(value).toLowerCase())
    .filter((value) => value && value !== "-")
  return parts.length >= 5 ? parts.join("|") : ""
}
function HeaderActions({
  canRefreshSnapshot,
  isRefreshingSnapshot,
  onRefreshSnapshot,
  showPlanningRefresh = true,
}: {
  canRefreshSnapshot: boolean
  isRefreshingSnapshot: boolean
  onRefreshSnapshot: () => void
  showPlanningRefresh?: boolean
}) {
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    subscribeToHydration,
    clientHydrationSnapshot,
    serverHydrationSnapshot
  )
  const isDark = mounted && resolvedTheme === "dark"

  return (
    <div className="flex shrink-0 items-center gap-2">
      {showPlanningRefresh ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          disabled={!canRefreshSnapshot || isRefreshingSnapshot}
          onClick={onRefreshSnapshot}
        >
          <RefreshCw
            className={`size-4${isRefreshingSnapshot ? "animate-spin" : ""}`}
          />
          <span className="hidden sm:inline">
            {isRefreshingSnapshot ? "Recalculating" : "Recalculate Planning"}
          </span>
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={isDark ? "Switch To Light Mode" : "Switch To Dark Mode"}
        title={isDark ? "Switch To Light Mode" : "Switch To Dark Mode"}
        onClick={() => setTheme(isDark ? "light" : "dark")}
      >
        {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </Button>
    </div>
  )
}

function DashboardContent({
  activeTab,
  canAssignMaintenanceSchedules,
  canRecordMaintenanceWork,
  canDeleteMasters,
  canManageStoreMasters,
  payload,
  submitAction,
  correctionCandidates,
  openDataEntry,
  openMasterReadiness,
  openFirstPieceInspection,
  navigationAccess,
  onMasterEntryTypeChange,
  preferredDataEntryType,
  preferredDataEntryDefaults,
  productionFloorCode,
  storeMasterData,
  onProductionFloorChange,
}: {
  activeTab: DashboardTabId
  canAssignMaintenanceSchedules: boolean
  canRecordMaintenanceWork: boolean
  canDeleteMasters: boolean
  canManageStoreMasters: boolean
  payload: DashboardPayload
  submitAction: SubmitAction
  correctionCandidates: DashboardPayload[]
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
  openMasterReadiness: () => void
  openFirstPieceInspection: () => void
  navigationAccess: UnifiedNavigationAccess
  onMasterEntryTypeChange: (entryType: string) => void
  preferredDataEntryType: string
  preferredDataEntryDefaults: Record<string, unknown>
  productionFloorCode: ProductionFloorCode
  storeMasterData?: StoreMasterData | null
  onProductionFloorChange: (floorCode: ProductionFloorCode) => void
}) {
  const productionControl = asRecord(payload.productionControl)

  if (activeTab === "productionDashboardTab") {
    return <ProductionDashboardPanel payload={payload} />
  }

  if (activeTab === "jobCardStatusTab") {
    return (
      <JobCardsPanel
        productionControl={productionControl}
        productionFloorCode={productionFloorCode}
        submitAction={submitAction}
        openMasterReadiness={openMasterReadiness}
      />
    )
  }

  if (activeTab === "machineDetailTab") {
    return <MachineDetailPanel productionControl={productionControl} />
  }

  if (activeTab === "machineMasterTab") {
    return (
      <CentralMachineMasterWorkspace
        canAssignMaintenanceSchedules={canAssignMaintenanceSchedules}
        payload={payload}
        submitAction={submitAction}
        openDataEntry={openDataEntry}
      />
    )
  }

  if (activeTab === "masterGapsTab") {
    return (
      <MasterReadinessPanel
        productionControl={productionControl}
        productionFloorCode={productionFloorCode}
        submitAction={submitAction}
        openDataEntry={openDataEntry}
      />
    )
  }

  if (activeTab === "dataEntryTab") {
    return (
      <div className="grid gap-4">
        <DataEntryPanel
          key={preferredDataEntryType}
          payload={payload}
          submitAction={submitAction}
          preferredEntryType={preferredDataEntryType}
          preferredDefaults={preferredDataEntryDefaults}
          allowedEntryTypes={masterDataEntryTypes}
          productionFloorCode={productionFloorCode}
          onProductionFloorChange={onProductionFloorChange}
          onEntryTypeChange={onMasterEntryTypeChange}
          canManageStoreMasters={canManageStoreMasters}
          storeMasterData={storeMasterData}
          externalOptions={externalMasterDataOptions(
            navigationAccess,
            "dataEntry"
          )}
          title="Master Data Entry"
        />
      </div>
    )
  }

  if (activeTab === "operationalEntryTab") {
    return (
      <div className="grid gap-4">
        <DataEntryPanel
          key={`operational-${preferredDataEntryType}`}
          payload={payload}
          submitAction={submitAction}
          preferredEntryType={preferredDataEntryType}
          preferredDefaults={preferredDataEntryDefaults}
          allowedEntryTypes={operationalDataEntryTypes}
          productionFloorCode={productionFloorCode}
          onProductionFloorChange={onProductionFloorChange}
          onEntryTypeChange={onMasterEntryTypeChange}
          operationalTabs={{
            dataEntryHref: operationalDataDashboardHref(
              "dataEntry",
              productionFloorCode,
              preferredDataEntryType
            ),
            masterTablesHref: operationalDataDashboardHref(
              "masterTables",
              productionFloorCode,
              preferredDataEntryType
            ),
          }}
          externalOptions={externalOperationalEntryOptions(
            navigationAccess,
            "dataEntry"
          )}
          title="Operational Entry"
        />
      </div>
    )
  }

  if (activeTab === "operationalTablesTab") {
    return (
      <div className="grid gap-4">
        <OperationalTablesPanel
          payload={payload}
          productionControl={productionControl}
          submitAction={submitAction}
          openDataEntry={openDataEntry}
          preferredEntryType={preferredDataEntryType}
          productionFloorCode={productionFloorCode}
          onProductionFloorChange={onProductionFloorChange}
          onEntryTypeChange={onMasterEntryTypeChange}
          operationalTabs={{
            dataEntryHref: operationalDataDashboardHref(
              "dataEntry",
              productionFloorCode,
              preferredDataEntryType
            ),
            masterTablesHref: operationalDataDashboardHref(
              "masterTables",
              productionFloorCode,
              preferredDataEntryType
            ),
          }}
          externalOptions={externalOperationalEntryOptions(
            navigationAccess,
            "masterTables"
          )}
        />
      </div>
    )
  }

  if (activeTab === "masterTablesTab") {
    return (
      <div className="grid gap-4">
        <MasterTablesPanel
          payload={payload}
          productionControl={productionControl}
          submitAction={submitAction}
          openDataEntry={openDataEntry}
          preferredEntryType={preferredDataEntryType}
          productionFloorCode={productionFloorCode}
          canDeleteMasters={canDeleteMasters}
          canManageStoreMasters={canManageStoreMasters}
          storeMasterData={storeMasterData}
        />
      </div>
    )
  }
  if (activeTab === "setupChecklistMasterTab") {
    return (
      <DataEntryPanel
        key={`checklists-${preferredDataEntryType}`}
        payload={payload}
        submitAction={submitAction}
        preferredEntryType={preferredDataEntryType}
        preferredDefaults={preferredDataEntryDefaults}
        allowedEntryTypes={checklistWorkspaceEntryTypes}
        title="Checklist Workspace"
      />
    )
  }

  if (activeTab === "maintenanceMastersTab") {
    return (
      <DataEntryPanel
        key={`maintenance-${preferredDataEntryType}`}
        payload={payload}
        submitAction={submitAction}
        preferredEntryType={preferredDataEntryType}
        preferredDefaults={preferredDataEntryDefaults}
        allowedEntryTypes={maintenanceMasterEntryTypes}
        title="Maintenance Master Workspace"
      />
    )
  }

  if (activeTab === "qualityMastersTab") {
    return (
      <DataEntryPanel
        key={`quality-${preferredDataEntryType}`}
        payload={payload}
        submitAction={submitAction}
        preferredEntryType={preferredDataEntryType}
        preferredDefaults={preferredDataEntryDefaults}
        allowedEntryTypes={qualityWorkspaceEntryTypes}
        title="Quality Master Workspace"
      />
    )
  }

  if (activeTab === "maintenanceTab") {
    return (
      <UniversalMaintenanceWorkspace
        canRecordMaintenanceWork={canRecordMaintenanceWork}
        payload={payload}
        submitAction={submitAction}
      />
    )
  }

  if (activeTab === "planningControlTab") {
    return (
      <PlanningControlPanel
        productionFloorCode={productionFloorCode}
        productionControl={productionControl}
        submitAction={submitAction}
      />
    )
  }

  if (activeTab === "shopFloorStatusTab") {
    return (
      <ShopFloorStatusPanel
        productionControl={productionControl}
        submitAction={submitAction}
      />
    )
  }

  if (activeTab === "shopFloorTasksTab") {
    return (
      <RoleTaskPanel
        productionControl={productionControl}
        submitAction={submitAction}
        role="shopFloor"
      />
    )
  }

  if (activeTab === "machinistTasksTab") {
    return (
      <RoleTaskPanel
        productionControl={productionControl}
        submitAction={submitAction}
        role="machinist"
      />
    )
  }

  if (activeTab === "qualityControlTasksTab") {
    return (
      <RoleTaskPanel
        productionControl={productionControl}
        submitAction={submitAction}
        role="quality"
        onStartFirstPieceInspection={openFirstPieceInspection}
      />
    )
  }

  if (activeTab === "firstPieceInspectionTab") {
    return (
      <FirstPieceInspectionPanel
        tasks={pendingFirstPieceTasks(productionControl)}
        productionControl={productionControl}
        submitAction={submitAction}
        openDataEntry={openDataEntry}
        onTaskComplete={() => undefined}
      />
    )
  }

  if (activeTab === "correctionsTab") {
    return (
      <CorrectionsPanel
        rows={correctionCandidates}
        submitAction={submitAction}
      />
    )
  }

  return (
    <ProductionControlPanel
      productionControl={productionControl}
      submitAction={submitAction}
    />
  )
}

function UniversalMaintenanceWorkspace({
  canRecordMaintenanceWork,
  payload,
  submitAction,
}: {
  canRecordMaintenanceWork: boolean
  payload: DashboardPayload
  submitAction: (
    path: string,
    body: Record<string, unknown>,
    options?: { throwOnError?: boolean }
  ) => Promise<void>
}) {
  const [reloadKey, setReloadKey] = useState(0)
  const conventional = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional&scope=maintenance",
    0,
    undefined,
    0,
    reloadKey
  )
  const conventional02 = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional-02&scope=maintenance",
    0,
    undefined,
    0,
    reloadKey
  )
  const cnc = usePostgresOperationalPage(
    "/api/dashboard?floor=cnc&scope=maintenance",
    0,
    undefined,
    0,
    reloadKey
  )
  const forging = usePostgresOperationalPage(
    "/api/dashboard?floor=forging&scope=maintenance",
    0,
    undefined,
    0,
    reloadKey
  )
  const floorPages = useMemo(
    () =>
      [conventional.data, conventional02.data, cnc.data, forging.data].filter(
        (page): page is DashboardPayload => Boolean(page)
      ),
    [cnc.data, conventional.data, conventional02.data, forging.data]
  )
  const productionControl = useMemo(
    () =>
      combinedMachineMasterProductionControl(
        floorPages.length ? floorPages : [payload]
      ),
    [floorPages, payload]
  )

  async function saveAndReload(path: string, body: Record<string, unknown>) {
    await submitAction(path, body, { throwOnError: true })
    setReloadKey((current) => current + 1)
  }

  return (
    <MaintenancePanel
      canRecordMaintenanceWork={canRecordMaintenanceWork}
      productionControl={productionControl}
      submitAction={saveAndReload}
    />
  )
}

function ProductionDashboardPanel({ payload }: { payload: DashboardPayload }) {
  const conventional = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional",
    30_000,
    undefined,
    3_000
  )
  const conventional02 = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional-02",
    30_000,
    undefined,
    3_000
  )
  const cnc = usePostgresOperationalPage(
    "/api/dashboard?floor=cnc",
    30_000,
    undefined,
    3_000
  )
  const forging = usePostgresOperationalPage(
    "/api/dashboard?floor=forging",
    30_000,
    undefined,
    3_000
  )
  const floorPayloads = useMemo(
    () =>
      [
        {
          productionFloorCode: "conventional",
          payload:
            conventional.data ??
            (payload.productionFloorCode === "conventional"
              ? payload
              : undefined),
        },
        {
          productionFloorCode: "conventional-02",
          payload:
            conventional02.data ??
            (payload.productionFloorCode === "conventional-02"
              ? payload
              : undefined),
        },
        {
          productionFloorCode: "cnc",
          payload:
            cnc.data ??
            (payload.productionFloorCode === "cnc" ? payload : undefined),
        },
        {
          productionFloorCode: "forging",
          payload:
            forging.data ??
            (payload.productionFloorCode === "forging" ? payload : undefined),
        },
      ] as const,
    [cnc.data, conventional.data, conventional02.data, forging.data, payload]
  )
  const rows = useMemo(
    () => universalProductionDashboardRows(floorPayloads),
    [floorPayloads]
  )
  const pending = rows.filter(
    (row) => displayValue(row.status) !== "Dispatched"
  ).length
  const dispatched = rows.filter(
    (row) => displayValue(row.status) === "Dispatched"
  ).length
  const rmReceived = rows.filter(
    (row) => displayValue(row.rmReceivedDate) !== "-"
  ).length
  const floorLoadErrors = [
    conventional.error,
    conventional02.error,
    cnc.error,
    forging.error,
  ].filter(Boolean)

  return (
    <section className="grid gap-6">
      <PageHeader
        description={
          <>
            {formatNumber(rmReceived)} Work Orders Have Received Raw Material.
            Current Probable Dates Recalculate With Live Production Progress.
          </>
        }
        icon={LayoutDashboard}
        title="Production Dashboard"
      />

      <DashboardSection className="contents" title="Key Performance Indicators">
        <MetricSummary
          scope="Work-order volume and dispatch position across every production unit."
          items={[
            {
              description: "Across all production units",
              icon: <ListChecks aria-hidden="true" />,
              label: "Total Work Orders",
              tone: "brand",
              value: rows.length,
            },
            {
              description: "Awaiting dispatch completion",
              icon: <Activity aria-hidden="true" />,
              label: "Pending Dispatch",
              tone: pending ? "warning" : "positive",
              value: pending,
            },
            {
              description: "Completed dispatches",
              icon: <CheckCircle2 aria-hidden="true" />,
              label: "Dispatched",
              tone: "positive",
              value: dispatched,
            },
          ]}
        />
      </DashboardSection>

      <DashboardSection
        description="Current probable dispatch dates based on live production progress."
        title="Operational Detail"
      >
        <DataTableCard
          description="All Production Units In One Dispatch View."
          icon={LayoutDashboard}
          title="Work Order Dispatch Overview"
        >
          <div className="grid gap-4">
            {floorLoadErrors.length ? (
              <div
                className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] px-3 py-2 text-sm text-[var(--color-warning-text)]"
                role="status"
              >
                Some Production Units Could Not Be Loaded. The Table Will Retry
                Automatically.
              </div>
            ) : null}
            <div className="min-w-0">
              <OperationalTable
                excelFilters
                fitViewport
                containerClassName="rounded-lg border [--table-viewport-bottom:3.25rem]"
              >
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-28">JC No.</TableHead>
                    <TableHead className="min-w-32">FG PO No.</TableHead>
                    <TableHead className="min-w-28">Part Code</TableHead>
                    <TableHead className="min-w-36">Production Unit</TableHead>
                    <TableHead className="min-w-28 text-right">
                      Ordered Qty
                    </TableHead>
                    <TableHead className="min-w-20">Unit</TableHead>
                    <TableHead className="min-w-36">RM Received Date</TableHead>
                    <TableHead className="min-w-52">
                      Planned Dispatch Date During RM Receipt
                    </TableHead>
                    <TableHead className="min-w-52">
                      Current Probable Dispatch Date
                    </TableHead>
                    <TableHead className="min-w-28">Status</TableHead>
                    <TableHead className="min-w-36">Latest Dispatch Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length ? (
                    rows.map((row) => (
                      <TableRow
                        key={[
                          displayValue(row.jcNo),
                          displayValue(row.partCode),
                        ].join("-")}
                      >
                        <TableCell>
                          <Link
                            className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                            href={jobCardWorkspaceHref(
                              displayValue(row.jcNo),
                              normalizeProductionFloorCode(
                                row.productionFloorCode
                              )
                            )}
                            title={"Open Job Card " + displayValue(row.jcNo)}
                          >
                            {displayValue(row.jcNo)}
                          </Link>
                        </TableCell>
                        <TableCell>{displayValue(row.fgPoNo)}</TableCell>
                        <TableCell>{displayValue(row.partCode)}</TableCell>
                        <TableCell>
                          {displayValue(row.productionUnit)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatNumber(Number(row.orderedQty) || 0)}
                        </TableCell>
                        <TableCell>{displayValue(row.unit)}</TableCell>
                        <TableCell>
                          {displayValue(row.rmReceivedDate)}
                        </TableCell>
                        <TableCell>
                          {text(row.plannedDispatchDateAtRmReceipt) ? (
                            displayValue(row.plannedDispatchDateAtRmReceipt)
                          ) : (
                            <span className="text-muted-foreground">
                              Not recorded
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          {formatPlanningFinish(
                            row.currentProbableDispatchDate,
                            row.currentProbableDispatchWorkingHours
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge value={row.status} tone={row.status === "Partially dispatched" ? "information" : undefined} />
                        </TableCell>
                        <TableCell>
                          {displayValue(row.dispatchedDate)}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={11}
                        className="h-28 text-center text-sm text-muted-foreground"
                      >
                        No Work Orders Available.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </OperationalTable>
            </div>
          </div>
        </DataTableCard>
      </DashboardSection>
    </section>
  )
}

function ProductionControlPanel({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  return (
    <PlannerDecisionConsole
      productionControl={productionControl}
      submitAction={submitAction}
    />
  )
}

function PlannerDecisionConsole({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const [activeView, setActiveView] = useState<PlannerDecisionView>("new")
  const [activeAction, setActiveAction] =
    useState<PlannerDecisionAction | null>(null)
  const conflicts = asArray(productionControl.plannerActionConflicts)
  const history = asArray(productionControl.plannerActionLog)
  const machineIssues = asArray(productionControl.machineConstraintRows)
  const [reviewDate, setReviewDate] = useState(() => istDateValue())
  useEffect(() => {
    const timer = setInterval(() => setReviewDate(istDateValue()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const openIssues = openMachineIssues(machineIssues)
  const overdueIssues = openIssues.filter((row) =>
    machineIssueNeedsReview(row, reviewDate)
  )
  const activeIssues = openIssues.filter(
    (row) => !machineIssueNeedsReview(row, reviewDate)
  )

  return (
    <PlannerDecisionWorkspace
      orderAcceptanceHref={`/order-acceptance?floor=${productionFloorFromLocation()}`}
      activeAction={activeAction}
      activeView={activeView}
      historyCount={history.length}
      pendingCount={conflicts.length + overdueIssues.length}
      onActionChange={setActiveAction}
      onViewChange={setActiveView}
      panels={{
        urgentDelivery: <UrgentDeliveryPlannerForm key={productionFloorFromLocation()} productionControl={productionControl} floor={productionFloorFromLocation()} />,
        setupRelease: (
          <ReleaseSetupPlannerForm floor={productionFloorFromLocation()} onSave={(setup, reason) =>
            submitAction("setup-release", { setupStateId: setup.id, expectedRowVersion: Number(setup.rowVersion),
              productionFloorCode: productionFloorFromLocation(), reason }, { throwOnError: true })} />
        ),
        setupReopen: (
          <ReopenSetupPlannerForm floor={productionFloorFromLocation()} onSave={(setup, reason) =>
            submitAction("setup-reopen", { setupStateId: setup.id, expectedRowVersion: Number(setup.rowVersion),
              productionFloorCode: productionFloorFromLocation(), reason }, { throwOnError: true })} />
        ),
        priority: (
          <PlannerPriorityForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        machineUnavailable: (
          <MachineConstraintPlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        machineSwitch: (
          <PartMachineSwitchPlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        parallelMachine: (
          <ParallelMachinePlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        earlyDownstream: (
          <EarlyDownstreamPlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        rawMaterialRejection: (
          <RawMaterialRejectionPlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        routeChange: (
          <RouteChangePlannerForm
            productionControl={productionControl}
            submitAction={submitAction}
          />
        ),
        pending: (
          <div className="grid gap-4">
            {conflicts.length ? (
              <PlannerActionConflictPanel
                productionControl={productionControl}
                submitAction={submitAction}
              />
            ) : !overdueIssues.length ? (
              <div className="rounded-lg border border-dashed bg-muted/10 p-6 text-center">
                <div className="font-medium">
                  No conflicting decisions require review.
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  New conflicts will appear here before they affect the live
                  plan.
                </div>
              </div>
            ) : null}
            {overdueIssues.length ? (
              <PlannerActiveMachineIssues
                rows={overdueIssues}
                submitAction={submitAction}
                needsReview
              />
            ) : null}
          </div>
        ),
        issues: (
          <PlannerActiveMachineIssues
            rows={activeIssues}
            submitAction={submitAction}
          />
        ),
        history: <ActionLogTable rows={history} />,
      }}
    />
  )
}

// Nothing is left to plan once the final setup is Item Complete, which is when
// actualFinishDate is filled. Dispatch alone does not close a Job Card here.
function completedJobCardKeys(productionControl: DashboardPayload) {
  return new Set(
    asArray(productionControl.productionDashboardRows)
      .filter((row) => Boolean(str(row.actualFinishDate)))
      .map((row) => machineKey(jobCardNumber(row)))
  )
}

function openWorkOrders(productionControl: DashboardPayload) {
  const completed = completedJobCardKeys(productionControl)
  return asArray(productionControl.workOrders).filter(
    (row) => !completed.has(machineKey(jobCardNumber(row)))
  )
}

// Rows a planner may pick for an action. Queue checks must keep using every
// planned row, so a machine that is still occupied never looks free.
function plannerSelectableRows(
  productionControl: DashboardPayload,
  plannedRows: DashboardPayload[]
) {
  const completed = completedJobCardKeys(productionControl)
  return plannedRows.filter(
    (row) =>
      !shopFloorItemIsFinished(row) &&
      !completed.has(machineKey(jobCardNumber(row)))
  )
}

function RawMaterialRejectionPlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const workOrders = useMemo(
    () => openWorkOrders(productionControl),
    [productionControl]
  )
  const productionSessions = asArray(productionControl.productionCardRows)
  const eligibleWorkOrders = useMemo(
    () =>
      workOrders.filter((row) => {
        const usableKg =
          row.rmUsableKg === undefined
            ? Number(row.rmInwardKg) || 0
            : Number(row.rmUsableKg) || 0
        return jobCardNumber(row) !== "-" && usableKg > 0
      }),
    [workOrders]
  )
  const [jcNo, setJcNo] = useState("")
  const [rejectedKg, setRejectedKg] = useState("")
  const [planningAction, setPlanningAction] = useState("")
  const [reason, setReason] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const selectedWorkOrder = eligibleWorkOrders.find(
    (row) => jobCardNumber(row).toLowerCase() === jcNo.toLowerCase()
  )
  const receivedKg = Number(selectedWorkOrder?.rmInwardKg) || 0
  const previouslyRejectedKg = Number(selectedWorkOrder?.rmRejectedKg) || 0
  const usableKg =
    selectedWorkOrder?.rmUsableKg === undefined
      ? receivedKg
      : Number(selectedWorkOrder.rmUsableKg) || 0
  const requiredRmKg = Number(selectedWorkOrder?.requiredRmKg) || 0
  const orderPcs = Number(selectedWorkOrder?.orderPcs) || 0
  const enteredRejectedKg = Number(rejectedKg) || 0
  const validQuantity = enteredRejectedKg > 0 && enteredRejectedKg <= usableKg
  const rejectionBalance = rawMaterialRejectionBalance({
    requiredRmKg,
    orderPcs,
    rejectedKg: enteredRejectedKg,
    usableKgBefore: usableKg,
  })
  const { remainingKg, supportedPieces } = rejectionBalance
  const isFullRejection =
    validQuantity && !rejectionBalance.canContinueAcceptedQuantity
  const effectivePlanningAction = isFullRejection
    ? "wait_for_replacement"
    : planningAction
  const openSession = productionSessions.find((session) => {
    const sessionJc = str(
      session.jobCardNumber || session.jobCard || session.jcNo
    )
    const isOpen =
      str(session.status).toLowerCase() === "open" ||
      (Boolean(session.startTime) && !session.endTime)
    return isOpen && sessionJc.toLowerCase() === jcNo.toLowerCase()
  })
  const canSave = Boolean(
    selectedWorkOrder &&
    validQuantity &&
    effectivePlanningAction &&
    reason.trim() &&
    !openSession
  )

  function resetDecision() {
    setRejectedKg("")
    setPlanningAction("")
    setReason("")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave || isSubmitting) return
    setIsSubmitting(true)
    try {
      await submitAction(
        "raw-material-rejection",
        {
          jcNo,
          rejectedKg: enteredRejectedKg,
          planningAction: effectivePlanningAction,
          productionFloorCode: productionFloorFromLocation(),
          reason,
        },
        { throwOnError: true }
      )
      resetDecision()
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      aria-busy={isSubmitting}
      className="grid gap-4 rounded-xl border bg-background p-4"
      onSubmit={submit}
    >
      <div>
        <div className="text-sm font-medium">Raw Material Rejection</div>
        <div className="text-xs text-muted-foreground">
          Record kilograms dispatched back. The original receipt and completed
          production history remain unchanged.
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Field label="Job Card / Part">
          <SearchableSelect
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={jcNo}
            required
            onChange={(event) => {
              setJcNo(event.target.value)
              resetDecision()
            }}
          >
            <option value="">Select Job Card</option>
            {eligibleWorkOrders.map((row) => {
              const rowUsableKg =
                row.rmUsableKg === undefined
                  ? Number(row.rmInwardKg) || 0
                  : Number(row.rmUsableKg) || 0
              return (
                <option key={jobCardNumber(row)} value={jobCardNumber(row)}>
                  {itemCode(row)} / {jobCardNumber(row)} /{" "}
                  {formatNumber(rowUsableKg)} kg usable
                </option>
              )
            })}
          </SearchableSelect>
        </Field>
        <Field label="Rejected RM (kg)">
          <Input
            min="0.001"
            max={usableKg || undefined}
            step="0.001"
            type="number"
            value={rejectedKg}
            required
            onChange={(event) => {
              setRejectedKg(event.target.value)
              setPlanningAction("")
            }}
          />
        </Field>
        <Field label="Reason">
          <Input
            value={reason}
            placeholder="Chemistry / crack / supplier rejection"
            required
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
      </div>

      {selectedWorkOrder ? (
        <div
          className="grid gap-3 rounded-lg border bg-muted/15 p-3"
          aria-live="polite"
        >
          <div className="flex flex-wrap gap-2">
            <StatusBadge value={`${formatNumber(receivedKg)} kg received`} />
            <StatusBadge
              value={`${formatNumber(previouslyRejectedKg)} kg previously rejected`}
            />
            <StatusBadge value={`${formatNumber(usableKg)} kg usable`} />
          </div>
          {openSession ? (
            <div className="rounded-md border bg-background p-3 text-sm">
              <div className="font-medium">
                Close the open Production Session first.
              </div>
              <div className="text-muted-foreground">
                Save its actual output, then return here. The server will not
                remove a running setup from the plan.
              </div>
            </div>
          ) : null}
          {validQuantity ? (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-md border bg-background p-3">
                <div className="text-xs text-muted-foreground">
                  After rejection
                </div>
                <div className="mt-1 font-semibold">
                  {formatNumber(remainingKg)} kg usable
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Provisional Setup 1 quantity from RM:{" "}
                  {formatNumber(supportedPieces)} pcs
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Recorded good production becomes the downstream cumulative
                  quantity.
                </div>
              </div>
              <div className="rounded-md border bg-background p-3">
                {isFullRejection ? (
                  <>
                    <div className="font-medium">Full RM rejected</div>
                    <div className="mt-1 text-sm text-muted-foreground">
                      Remove Setup 1 and all downstream setups. Planning resumes
                      after replacement RM restores the ordered kilograms.
                    </div>
                  </>
                ) : (
                  <Field label="Planner decision for remaining accepted RM">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      value={planningAction}
                      required
                      onChange={(event) =>
                        setPlanningAction(event.target.value)
                      }
                    >
                      <option value="">Choose Planning Decision</option>
                      <option value="continue_accepted_quantity">
                        Continue Accepted Quantity
                      </option>
                      <option value="wait_for_replacement">
                        Remove Plan And Wait For Replacement
                      </option>
                    </SearchableSelect>
                  </Field>
                )}
              </div>
            </div>
          ) : rejectedKg ? (
            <div className="text-sm text-muted-foreground">
              Enter a rejected quantity greater than zero and not above the
              current {formatNumber(usableKg)} kg usable balance.
            </div>
          ) : null}
        </div>
      ) : null}

      <Button
        className="w-fit"
        type="submit"
        disabled={!canSave || isSubmitting}
      >
        {isSubmitting ? "Saving..." : "Save RM Rejection And Recalculate"}
      </Button>
    </form>
  )
}

function MachineConstraintPlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const plannedRows = asArray(productionControl.machinePlanDetailRows)
  const machineRows = asArray(productionControl.machinePlanningRows)
  const machineOptions = useMemo(
    () =>
      plannedMachineOptions(
        plannedRows,
        machineBoardRows(machineRows, plannedRows)
      ),
    [machineRows, plannedRows]
  )
  const [machineNo, setMachineNo] = useState("")
  const [unavailableFrom, setUnavailableFrom] = useState("")
  const [unavailableTo, setUnavailableTo] = useState("")
  const [rescheduleAction, setRescheduleAction] = useState("shift_required")
  const [planningMode, setPlanningMode] = useState("system_recalculate")
  const [reason, setReason] = useState("")
  const [reviewReady, setReviewReady] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [resolvedMachineConflictIds, setResolvedMachineConflictIds] = useState<
    Set<string>
  >(() => new Set())
  const [selectedSourceStops, setSelectedSourceStops] = useState<
    Record<string, boolean>
  >({})
  const [queueReviewConfirmed, setQueueReviewConfirmed] = useState(false)
  const [queueAfterByRow, setQueueAfterByRow] = useState<
    Record<string, string>
  >({})
  const affectedRows = useMemo(
    () =>
      machineConstraintAffectedRows(plannedRows, {
        machineNo,
        rescheduleAction,
        unavailableFrom,
        unavailableTo,
      }),
    [machineNo, plannedRows, rescheduleAction, unavailableFrom, unavailableTo]
  )
  const queueReviewGroups = useMemo(
    () =>
      machineConstraintQueueReview({
        plannedRows,
        machineRows,
        affectedRows,
        machineNo,
        rescheduleAction,
        includeSameMachineLater: machineKey(rescheduleAction) === "delay",
        includeDownstream: false,
      }),
    [affectedRows, machineNo, machineRows, plannedRows, rescheduleAction]
  )
  const runningRows = affectedRows.filter(
    (row) =>
      parallelTargetRowIsActive(row) && machineIssueRowNeedsProducedQty(row)
  )
  const lockedCount = affectedRows.filter(machineIssueRowIsLocked).length
  const plannedCount = affectedRows.length - lockedCount
  const queueReviewRequired = planningMode === "review_then_plan"
  const movableAffectedRows = useMemo(
    () => machineConstraintMovableRows(affectedRows, rescheduleAction),
    [affectedRows, rescheduleAction]
  )
  const proposedMachineQueuePlacements = useMemo(
    () =>
      machineConstraintQueuePlacements(
        queueReviewGroups,
        movableAffectedRows,
        queueAfterByRow
      ),
    [movableAffectedRows, queueAfterByRow, queueReviewGroups]
  )
  const destinationMachines = new Set(
    queueReviewRequired
      ? proposedMachineQueuePlacements.map((placement) =>
          machineKey(placement.targetMachine)
        )
      : []
  )
  const destinationRunningRows = plannedRows.filter(
    (row) =>
      destinationMachines.has(machineKey(machineValue(row, "machine"))) &&
      parallelTargetRowIsActive(row) &&
      machineIssueRowNeedsProducedQty(row)
  )
  const selectedDestinationStops = destinationRunningRows.filter(
    (row) => selectedSourceStops[machineIssueRowKey(row)]
  )
  const machineConstraintConflicts = useMemo(
    () =>
      machineConstraintPreSaveConflicts(
        asArray(productionControl.machineConstraintRows),
        {
          machineNo,
          unavailableFrom,
          unavailableTo,
          rescheduleAction,
          planningMode,
          queuePlacements: proposedMachineQueuePlacements,
          resolvedIds: resolvedMachineConflictIds,
        }
      ),
    [
      machineNo,
      planningMode,
      productionControl.machineConstraintRows,
      proposedMachineQueuePlacements,
      resolvedMachineConflictIds,
      rescheduleAction,
      unavailableFrom,
      unavailableTo,
    ]
  )
  const canReview = Boolean(machineNo.trim() && unavailableFrom)
  const shiftAllHasNoPlannedRows =
    machineKey(rescheduleAction) === "shift_all" && !affectedRows.length
  const canSave =
    canReview &&
    Boolean(reason.trim()) &&
    reviewReady &&
    !shiftAllHasNoPlannedRows &&
    !machineConstraintConflicts.length &&
    (!queueReviewRequired || queueReviewConfirmed) &&
    (machineKey(rescheduleAction) === "delay" ||
      runningRows.every((row) => selectedSourceStops[machineIssueRowKey(row)]))

  function updateField(
    setter: Dispatch<SetStateAction<string>>,
    value: string
  ) {
    setter(value)
    setSelectedSourceStops({})
    setReviewReady(false)
    setQueueReviewConfirmed(false)
    setQueueAfterByRow({})
    setResolvedMachineConflictIds(new Set())
  }

  function updatePlanningInput(
    setter: Dispatch<SetStateAction<string>>,
    value: string
  ) {
    setter(value)
    setQueueReviewConfirmed(false)
    setQueueAfterByRow({})
    setResolvedMachineConflictIds(new Set())
  }

  async function reverseMachineConstraintConflict(conflict: DashboardPayload) {
    const targetId = displayValue(conflict.targetId)
    if (!targetId || targetId === "-") return
    await submitAction("reverse-entry", {
      targetTable: "machineConstraints",
      targetId,
      targetKey:
        displayValue(conflict.targetKey) !== "-"
          ? displayValue(conflict.targetKey)
          : "",
      targetLabel:
        displayValue(conflict.targetLabel) !== "-"
          ? displayValue(conflict.targetLabel)
          : "",
      reason: `Planner replacing conflicting machine unavailable action for ${machineNo}`,
      correctedBy: "Planner",
    })
    setResolvedMachineConflictIds((current) => new Set([...current, targetId]))
  }
  async function saveMachineIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewReady) {
      setReviewReady(true)
      return
    }
    if (!canSave || isSubmitting) return
    setIsSubmitting(true)
    try {
      const interruptedSetups = [
        ...runningRows,
        ...selectedDestinationStops,
      ].map((row) => ({
        jcNo: jobCardNumber(row),
        setupNo: displayValue(row.setupNo),
        machine: machineValue(row, "machine"),
      }))
      const queuePlacements = proposedMachineQueuePlacements
      await submitAction("machine-constraint", {
        machineNo,
        unavailableFrom,
        unavailableTo,
        rescheduleAction,
        planningMode,
        interruptedSetups,
        queuePlacements,
        reason,
        remark: `Reviewed ${affectedRows.length} affected setup rows; ${lockedCount} locked; ${plannedCount} planned; ${runningRows.length} running rows require canonical session handling; ${queueReviewGroups.length} queue review groups; ${queuePlacements.length} queue placements; ${planningMode}`,
      })
      setMachineNo("")
      setUnavailableFrom("")
      setUnavailableTo("")
      setRescheduleAction("shift_required")
      setPlanningMode("system_recalculate")
      setReason("")
      setQueueAfterByRow({})
      setQueueReviewConfirmed(false)
      setSelectedSourceStops({})
      setReviewReady(false)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      className="grid gap-3 rounded-xl border bg-background p-3"
      onSubmit={saveMachineIssue}
    >
      <PlannerActionDetails
        reviewing={reviewReady}
        title="Machine unavailable details"
      >
        <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
          <Field label="Machine Unavailable">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={machineNo}
              required
              onChange={(event) =>
                updateField(setMachineNo, event.target.value)
              }
            >
              <option value="">Select Machine</option>
              {machineOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="From">
            <Input
              type="date"
              value={unavailableFrom}
              required
              onChange={(event) =>
                updateField(setUnavailableFrom, event.target.value)
              }
            />
          </Field>
          <Field label="To">
            <Input
              type="date"
              value={unavailableTo}
              onChange={(event) =>
                updateField(setUnavailableTo, event.target.value)
              }
            />
          </Field>
          <Field label="Plan Action">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={rescheduleAction}
              onChange={(event) =>
                updateField(setRescheduleAction, event.target.value)
              }
            >
              <option value="shift_required">Shift Required</option>
              <option value="shift_all">Shift All</option>
              <option value="delay">Delay Plan</option>
            </SearchableSelect>
          </Field>
          <Field label="Planning Confirmation">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={planningMode}
              onChange={(event) =>
                updatePlanningInput(setPlanningMode, event.target.value)
              }
            >
              <option value="system_recalculate">
                System Recalculation (All Planning Rules)
              </option>
              <option value="review_then_plan">
                Review Queue Before Saving
              </option>
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={reason}
              placeholder="Breakdown / Quality Hold"
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
      </PlannerActionDetails>
      {reviewReady ? (
        <div className="grid gap-2 rounded-md border bg-muted/15 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{formatNumber(affectedRows.length)} Affected Setup Rows</span>
            <span>{formatNumber(lockedCount)} Locked On Machine</span>
            <span>{formatNumber(plannedCount)} Planned/Unlocked</span>
            <span>
              {formatNumber(runningRows.length)} Running Session Checks
            </span>
          </div>
          {shiftAllHasNoPlannedRows ? (
            <div
              className="grid gap-1 rounded-md border border-destructive/30 bg-destructive/5 p-3"
              role="alert"
            >
              <div className="text-sm font-medium text-destructive">
                No Planned Setups To Shift
              </div>
              <div className="text-xs text-muted-foreground">
                Select A Machine With Planned Setup Rows, Or Choose Shift
                Required To Save Only The Machine-Unavailable Window.
              </div>
            </div>
          ) : null}
          {runningRows.length && machineKey(rescheduleAction) !== "delay" ? (
            <PlannerSetupStops
              rows={runningRows}
              selected={selectedSourceStops}
              onChange={(key, stop) => {
                setSelectedSourceStops((current) => ({
                  ...current,
                  [key]: stop,
                }))
                setQueueReviewConfirmed(false)
              }}
            />
          ) : null}
          {runningRows.length ? (
            <PlannerSessionSettlementNotice
              mode={
                machineKey(rescheduleAction) === "delay" ? "downtime" : "close"
              }
              rows={runningRows}
              sessionRows={asArray(productionControl.productionCardRows)}
            />
          ) : null}
          <PlannerQueueTable
            machine={machineNo}
            heading="Affected setups"
            rows={affectedRows.map((row) =>
              plannerQueueRow(
                row,
                selectedSourceStops[machineIssueRowKey(row)]
                  ? "stopping"
                  : undefined
              )
            )}
          />
          <PlannerPreSaveConflictReview
            conflicts={machineConstraintConflicts}
            title="Conflicting Machine Action Found"
            description="This Machine Action Cannot Be Saved While Another Active Unavailable/Breakdown Decision Overlaps The Same Machine With A Different Action Or Queue Choice."
            onKeepExisting={() => {
              setSelectedSourceStops({})
              setReviewReady(false)
              setQueueReviewConfirmed(false)
            }}
            onReverseExisting={reverseMachineConstraintConflict}
          />
          {queueReviewRequired ? (
            <>
              {destinationRunningRows.length ? (
                <div className="grid gap-1">
                  <div className="text-sm font-medium">
                    Running work on the destination machine
                  </div>
                  {destinationRunningRows.map((row) => (
                    <PlannerSetupDecision
                      key={machineIssueRowKey(row)}
                      identity={`${itemCode(row)} / ${jobCardNumber(row)} / Setup ${displayValue(row.setupNo)}`}
                      machine={machineValue(row, "machine")}
                      running
                      selected={Boolean(
                        selectedSourceStops[machineIssueRowKey(row)]
                      )}
                      onChange={(stop) => {
                        setSelectedSourceStops((current) => ({
                          ...current,
                          [machineIssueRowKey(row)]: stop,
                        }))
                        setQueueReviewConfirmed(false)
                      }}
                    />
                  ))}
                  {selectedDestinationStops.length ? (
                    <PlannerSessionSettlementNotice
                      mode="close"
                      rows={selectedDestinationStops}
                      sessionRows={asArray(
                        productionControl.productionCardRows
                      )}
                    />
                  ) : null}
                </div>
              ) : null}
              <MachineConstraintQueueReviewPanel
                groups={queueReviewGroups}
                movableRows={movableAffectedRows}
                stoppedKeys={
                  new Set(
                    Object.keys(selectedSourceStops).filter(
                      (key) => selectedSourceStops[key]
                    )
                  )
                }
                queueAfterByRow={queueAfterByRow}
                onQueueAfterChange={(rowKey, value) => {
                  setQueueReviewConfirmed(false)
                  setQueueAfterByRow((current) => {
                    const next = { ...current }
                    if (value) next[rowKey] = value
                    else delete next[rowKey]
                    return next
                  })
                }}
              />
              <Button
                type="button"
                className="w-fit"
                variant={queueReviewConfirmed ? "secondary" : "outline"}
                aria-pressed={queueReviewConfirmed}
                onClick={() => setQueueReviewConfirmed((current) => !current)}
              >
                <CheckCircle2 className="size-4" />
                {queueReviewConfirmed ? "Queue confirmed" : "Confirm queue"}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="w-fit"
          type="submit"
          disabled={!canReview || isSubmitting || (reviewReady && !canSave)}
        >
          <Wrench className="size-4" />
          {reviewReady
            ? queueReviewRequired
              ? "Save After Queue Review"
              : "Save And Replan Remaining Qty"
            : "Review Affected Queue"}
        </Button>
        {reviewReady ? (
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => {
              setSelectedSourceStops({})
              setReviewReady(false)
              setQueueReviewConfirmed(false)
            }}
          >
            Recheck Inputs
          </Button>
        ) : null}
      </div>
    </form>
  )
}
function ParallelMachinePlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const plannedRows = asArray(productionControl.machinePlanDetailRows)
  const machineRows = asArray(productionControl.machinePlanningRows)
  const eligibleRows = useMemo(
    () => plannerSelectableRows(productionControl, plannedRows),
    [plannedRows, productionControl]
  )
  const [selectedItem, setSelectedItem] = useState("")
  const [target, setTarget] = useState("")
  const [setupNo, setSetupNo] = useState("")
  const [toMachine, setToMachine] = useState("")
  const [reason, setReason] = useState("")
  const [reviewReady, setReviewReady] = useState(false)
  const [queueReviewConfirmed, setQueueReviewConfirmed] = useState(false)
  const [selectedTargetInterruptions, setSelectedTargetInterruptions] =
    useState<Record<string, boolean>>({})
  const [queueAfterByRow, setQueueAfterByRow] = useState<
    Record<string, string>
  >({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [parallelCalculation, setParallelCalculation] = useState<{ key: string; review: ParallelMachineReview } | null>(null)
  const [calculationBusy, setCalculationBusy] = useState(false)
  const [calculationError, setCalculationError] = useState<{ title: string; message: string } | null>(null)
  const [parallelDecision, setParallelDecision] = useState<ParallelWipDecision | "">("")
  const itemOptions = useMemo(
    () =>
      uniqueValues(
        eligibleRows
          .map((row) => itemCode(row))
          .filter((value) => value !== "-")
      ),
    [eligibleRows]
  )
  const jobCardOptions = useMemo(
    () =>
      uniqueValues(
        eligibleRows
          .filter(
            (row) => machineKey(itemCode(row)) === machineKey(selectedItem)
          )
          .map((row) => jobCardNumber(row))
          .filter((value) => value !== "-")
      ),
    [eligibleRows, selectedItem]
  )
  const setupOptions = useMemo(
    () =>
      uniqueValues(
        eligibleRows
          .filter((row) => partMachineSwitchTargetMatches(row, target))
          .map((row) => displayValue(row.setupNo))
          .filter((value) => value !== "-")
      ),
    [eligibleRows, target]
  )
  const selectedRows = useMemo(
    () =>
      eligibleRows
        .filter((row) => partMachineSwitchTargetMatches(row, target))
        .filter(
          (row) => machineKey(displayValue(row.setupNo)) === machineKey(setupNo)
        )
        .sort(machinePlanDisplaySort),
    [eligibleRows, setupNo, target]
  )
  const assignedMachines = useMemo(
    () =>
      uniqueValues(
        selectedRows
          .map((row) => machineValue(row, "machine"))
          .filter((value) => value !== "-")
      ),
    [selectedRows]
  )
  const targetMachineOptions = useMemo(() => {
    const assigned = new Set(assignedMachines.map(machineKey))
    const unavailable = new Set(
      openMachineIssues(asArray(productionControl.machineConstraintRows)).map(
        (row) => machineKey(displayValue(row.machineNo || row.machine))
      )
    )
    return compatibleDestinationMachineOptions({
      affectedRows: selectedRows,
      machineRows,
      sourceMachine: "",
    }).filter((machine) => {
      const key = machineKey(machine)
      return !assigned.has(key) && !unavailable.has(key)
    })
  }, [
    assignedMachines,
    machineRows,
    productionControl.machineConstraintRows,
    selectedRows,
  ])
  const occupiedMachineKeys = useMemo(
    () =>
      new Set(
        plannedRows
          .filter(parallelTargetRowIsActive)
          .map((row) => machineKey(machineValue(row, "machine")))
      ),
    [plannedRows]
  )
  const targetOccupiedRows = useMemo(
    () =>
      plannedRows.filter(
        (row) =>
          machineKey(machineValue(row, "machine")) === machineKey(toMachine) &&
          parallelTargetRowIsActive(row)
      ),
    [plannedRows, toMachine]
  )
  const selectedTargetRows = targetOccupiedRows.filter(
    (row) => selectedTargetInterruptions[machineIssueRowKey(row)]
  )
  const selectedRunningTargetRows = selectedTargetRows.filter(
    machineIssueRowNeedsProducedQty
  )
  const queueReviewGroups = useMemo(
    () =>
      machineConstraintQueueReview({
        plannedRows,
        machineRows,
        affectedRows: selectedRows.slice(0, 1),
        machineNo: assignedMachines[0] ?? "",
        rescheduleAction: "shift_required",
        explicitDestinationMachines: toMachine ? [toMachine] : [],
        includeSameMachineLater: false,
        includeDownstream: false,
      }),
    [assignedMachines, machineRows, plannedRows, selectedRows, toMachine]
  )
  const proposedQueuePlacements = useMemo(
    () =>
      machineConstraintQueuePlacements(
        queueReviewGroups,
        selectedRows.slice(0, 1),
        queueAfterByRow
      ),
    [queueAfterByRow, queueReviewGroups, selectedRows]
  )
  const parallelCandidate = {
    assignmentMode: "add_parallel_machine", target, setupNo, toMachine,
    productionFloorCode: productionFloorFromLocation(),
    interruptedSetups: selectedTargetRows.map(row => ({ jcNo: jobCardNumber(row), setupNo: displayValue(row.setupNo), machine: machineValue(row, "machine") })),
    queuePlacements: proposedQueuePlacements,
  }
  const calculationKey = JSON.stringify([parallelCandidate, selectedRows, queueReviewGroups])
  const calculatedReview = parallelCalculation?.key === calculationKey ? parallelCalculation.review : null

  async function calculateReadiness() {
    if (calculationBusy) return
    setCalculationBusy(true)
    setCalculationError(null)
    setParallelCalculation(null)
    setParallelDecision("")
    try {
      const response = await fetch("/api/plan-override", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...parallelCandidate, preview: true }) })
      // A gateway timeout returns an HTML page, not JSON.
      const result: { review?: ParallelMachineReview; error?: string } = await response.json().catch(() => ({}))
      if (!response.ok || !result.review) throw new Error(result.error || `The server did not finish the calculation (status ${response.status}). Try again.`)
      setParallelCalculation({ key: calculationKey, review: result.review })
    } catch (error) {
      setCalculationError({ title: "Unable to calculate start readiness", message: error instanceof Error ? error.message : "Unable to calculate start readiness." })
    } finally { setCalculationBusy(false) }
  }

  const canReview = Boolean(
    selectedItem &&
    target &&
    setupNo &&
    selectedRows.length &&
    toMachine &&
    targetMachineOptions.some(
      (machine) => machineKey(machine) === machineKey(toMachine)
    )
  )
  const canSave =
    canReview &&
    reviewReady &&
    queueReviewConfirmed &&
    Boolean(reason.trim()) &&
    Boolean(calculatedReview && (calculatedReview.ready || parallelDecision)) &&
    !calculationBusy

  function resetReview() {
    setReviewReady(false)
    setParallelCalculation(null)
    setParallelDecision("")
    setCalculationError(null)
    setQueueReviewConfirmed(false)
    setSelectedTargetInterruptions({})
    setQueueAfterByRow({})
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewReady) {
      setReviewReady(true)
      return
    }
    if (!canSave || isSubmitting) return
    setIsSubmitting(true)
    try {
      await submitAction("plan-override", {
        assignmentMode: "add_parallel_machine",
        target,
        setupNo,
        toMachine,
        interruptedSetups: selectedTargetRows.map((row) => ({
          jcNo: jobCardNumber(row),
          setupNo: displayValue(row.setupNo),
          machine: machineValue(row, "machine"),
        })),
        queuePlacements: proposedQueuePlacements,
        reason,
        parallelReviewFingerprint: calculatedReview?.fingerprint,
        parallelWipDecision: parallelDecision || undefined,
      }, { throwOnError: true })
      setSelectedItem("")
      setTarget("")
      setSetupNo("")
      setToMachine("")
      setReason("")
      resetReview()
    } catch (error) {
      setCalculationError({ title: "Unable to save the parallel plan", message: error instanceof Error ? error.message : "Unable to save the parallel plan." })
      setParallelCalculation(null)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      className="grid gap-3 rounded-xl border bg-background p-3"
      onSubmit={submit}
    >
      <PlannerActionDetails
        reviewing={reviewReady}
        title="Parallel machine details"
      >
        <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
          <Field label="Item Code">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={selectedItem}
              required
              onChange={(event) => {
                setSelectedItem(event.target.value)
                setTarget("")
                setSetupNo("")
                setToMachine("")
                resetReview()
              }}
            >
              <option value="">Select Item</option>
              {itemOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Job Card">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={target}
              required
              onChange={(event) => {
                setTarget(event.target.value)
                setSetupNo("")
                setToMachine("")
                resetReview()
              }}
            >
              <option value="">Select Job Card</option>
              {jobCardOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Setup No.">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={setupNo}
              required
              onChange={(event) => {
                setSetupNo(event.target.value)
                setToMachine("")
                resetReview()
              }}
            >
              <option value="">Select Setup</option>
              {setupOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Machine To Add">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={toMachine}
              required
              onChange={(event) => {
                setToMachine(event.target.value)
                resetReview()
              }}
            >
              <option value="">Select Compatible Machine</option>
              {targetMachineOptions.map((option) => (
                <option key={option} value={option}>
                  {option}{" "}
                  {occupiedMachineKeys.has(machineKey(option))
                    ? "(active setup)"
                    : "(idle)"}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={reason}
              placeholder="Planner approved parallel capacity"
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
        {target && setupNo && !targetMachineOptions.length ? (
          <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
            No compatible machine is currently available for this setup.
          </div>
        ) : null}
      </PlannerActionDetails>
      {reviewReady ? (
        <div className="grid gap-3 rounded-md border bg-muted/15 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              value={`Current machines: ${assignedMachines.join(", ")}`}
            />
            <StatusBadge value={`Add: ${toMachine}`} tone="information" />
            <StatusBadge
              value={`${displayValue(selectedRows[0]?.totalOrderPcs || selectedRows[0]?.orderPcs, true)} pcs total`}
            />
          </div>
          <div className="rounded-md border bg-background p-3 text-sm">
            Current machine sessions remain open. The new machine enters the
            normal RM at Machine, Setting, Quality Approval, and Machine Start
            workflow.
          </div>
          {targetOccupiedRows.length ? (
            <div className="grid gap-2">
              <PlannerSetupStops
                rows={targetOccupiedRows}
                required={false}
                selected={selectedTargetInterruptions}
                onChange={(key, stop) => {
                  setSelectedTargetInterruptions((current) => ({
                    ...current,
                    [key]: stop,
                  }))
                  setQueueReviewConfirmed(false)
                }}
              />
              {selectedRunningTargetRows.length ? (
                <PlannerSessionSettlementNotice
                  mode="close"
                  rows={selectedRunningTargetRows}
                  sessionRows={asArray(productionControl.productionCardRows)}
                />
              ) : null}
            </div>
          ) : null}
          <MachineConstraintQueueReviewPanel
            groups={queueReviewGroups}
            movableRows={selectedRows.slice(0, 1)}
            stoppedKeys={
              new Set(
                Object.keys(selectedTargetInterruptions).filter(
                  (key) => selectedTargetInterruptions[key]
                )
              )
            }
            queueAfterByRow={queueAfterByRow}
            onQueueAfterChange={(rowKey, value) => {
              setParallelCalculation(null)
              setParallelDecision('')
              setQueueReviewConfirmed(false)
              setQueueAfterByRow((current) => {
                const next = { ...current }
                if (value) next[rowKey] = value
                else delete next[rowKey]
                return next
              })
            }}
          />
          <Button
            type="button"
            className="w-fit"
            variant={queueReviewConfirmed ? "secondary" : "outline"}
            aria-pressed={queueReviewConfirmed}
            onClick={() => setQueueReviewConfirmed((current) => !current)}
          >
            <CheckCircle2 className="size-4" />
            {queueReviewConfirmed ? "Queue confirmed" : "Confirm queue"}
          </Button>
          {queueReviewConfirmed ? <ParallelMachineReadinessReview review={calculatedReview} busy={calculationBusy} error={calculationError} decision={parallelDecision} onCalculate={() => void calculateReadiness()} onDecision={setParallelDecision} /> : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="w-fit"
          type="submit"
          disabled={!canReview || isSubmitting || (reviewReady && !canSave)}
        >
          <Plus className="size-4" />
          {reviewReady ? parallelDecision === "start_early" ? "Approve Early Start And Add Machine" : parallelDecision === "queue" ? "Queue Machine For Calculated Start" : "Add Machine And Recalculate" : "Review Parallel Plan"}
        </Button>
        {reviewReady ? (
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={resetReview}
          >
            Recheck Inputs
          </Button>
        ) : null}
      </div>
    </form>
  )
}
function EarlyDownstreamPlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const plannedRows = asArray(productionControl.machinePlanDetailRows)
  const machineRows = asArray(productionControl.machinePlanningRows)
  // One candidate per Job Card: the first route setup not yet in the plan
  // whose previous setup is planned and still running.
  const candidates = useMemo(() => {
    const routeRows = [
      ...asArray(productionControl.routeMasterRows),
      ...asArray(productionControl.jobReworkRouteRows),
    ]
    const byJobCard = new Map<
      string,
      { row: DashboardPayload; setup: number; route: DashboardPayload }
    >()
    const sorted = plannerSelectableRows(productionControl, plannedRows).sort(
      (a, b) => plannerSetupNumber(a.setupNo) - plannerSetupNumber(b.setupNo)
    )
    for (const row of sorted) {
      const jobCard = jobCardNumber(row)
      const setup = plannerSetupNumber(row.setupNo) + 1
      if (
        byJobCard.has(jobCard) ||
        !Number.isFinite(setup) ||
        shopFloorItemIsFinished(row) ||
        plannedRows.some(
          (other) =>
            jobCardNumber(other) === jobCard &&
            plannerSetupNumber(other.setupNo) === setup
        )
      )
        continue
      const route = routeRows.find(
        (candidate) =>
          machineKey(str(candidate.partNo)) === machineKey(itemCode(row)) &&
          str(candidate.optionNumber) === str(row.optionNumber) &&
          plannerSetupNumber(candidate.setupNo) === setup
      )
      if (route) byJobCard.set(jobCard, { row, setup, route })
    }
    return byJobCard
    // plannedRows is derived from productionControl.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productionControl])
  const [target, setTarget] = useState("")
  const [toMachine, setToMachine] = useState("")
  const [reason, setReason] = useState("")
  const [reviewReady, setReviewReady] = useState(false)
  const [queueReviewed, setQueueReviewed] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const selected = candidates.get(target)
  const nextSetup = selected?.route
  const setupLabel = selected ? `Setup ${selected.setup}` : "Setup"
  const upstreamMachines = new Set(
    plannedRows
      .filter(
        (row) =>
          jobCardNumber(row) === target &&
          plannerSetupNumber(row.setupNo) === (selected?.setup ?? 0) - 1
      )
      .map((row) => machineKey(machineValue(row, "machine")))
  )
  const occupied = new Set(
    plannedRows
      .filter(
        (row) => !shopFloorItemIsFinished(row) && machineIssueRowIsLocked(row)
      )
      .map((row) => machineKey(machineValue(row, "machine")))
  )
  const unavailable = new Set(
    openMachineIssues(asArray(productionControl.machineConstraintRows)).map(
      (row) => machineKey(displayValue(row.machineNo || row.machine))
    )
  )
  const machineOptions = nextSetup
    ? compatibleDestinationMachineOptions({
        affectedRows: [
          {
            routeMachine: nextSetup.machineUsed || nextSetup.machineFamily,
            machineType: nextSetup.machineType,
          },
        ],
        machineRows,
        sourceMachine: "",
      }).filter(
        (machine) =>
          !upstreamMachines.has(machineKey(machine)) &&
          !occupied.has(machineKey(machine)) &&
          !unavailable.has(machineKey(machine))
      )
    : []
  const targetQueue = plannedRows
    .filter(
      (row) =>
        machineKey(machineValue(row, "machine")) === machineKey(toMachine) &&
        !shopFloorItemIsFinished(row)
    )
    .sort(machinePlanDisplaySort)
  const canReview = Boolean(
    selected && machineOptions.includes(toMachine)
  )

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewReady) {
      setReviewReady(true)
      return
    }
    if (!selected || !canReview || !queueReviewed || !reason.trim() || isSubmitting) return
    setIsSubmitting(true)
    try {
      await submitAction("plan-override", {
        assignmentMode: "early_downstream",
        target,
        setupNo: String(selected.setup),
        toMachine,
        reason,
      })
      setTarget("")
      setToMachine("")
      setReason("")
      setReviewReady(false)
      setQueueReviewed(false)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      className="grid gap-3 rounded-xl border bg-background p-3"
      onSubmit={submit}
    >
      <PlannerActionDetails reviewing={reviewReady} title="Early setup details">
        <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
          <Field label="Job Card">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={target}
              required
              onChange={(event) => {
                setTarget(event.target.value)
                setToMachine("")
                setReviewReady(false)
                setQueueReviewed(false)
              }}
            >
              <option value="">Select Job Card</option>
              {[...candidates].map(([jobCard, { setup }]) => (
                <option key={jobCard} value={jobCard}>
                  {`${jobCard} · Setup ${setup}`}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label={`${setupLabel} Machine`}>
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={toMachine}
              required
              onChange={(event) => {
                setToMachine(event.target.value)
                setReviewReady(false)
                setQueueReviewed(false)
              }}
            >
              <option value="">Select Compatible Machine</option>
              {machineOptions.map((machine) => (
                <option key={machine} value={machine}>
                  {machine}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={reason}
              required
              placeholder="Why this Job Card needs early overlap"
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
        {selected && !machineOptions.length ? (
          <div className="text-sm text-muted-foreground">
            No idle compatible machine is available.
          </div>
        ) : null}
      </PlannerActionDetails>
      {reviewReady && canReview ? (
        <div className="grid gap-3 rounded-md border bg-muted/15 p-3 text-sm">
          <div className="flex flex-wrap gap-2">
            <StatusBadge
              value={`${target} · ${itemCode(selected?.row ?? {})} · ${setupLabel}`}
            />
            <StatusBadge value={`Reserve ${toMachine}`} tone="information" />
            <StatusBadge value="WIP pending" tone="warning" />
          </div>
          <PlannerQueueTable
            machine={toMachine}
            heading="Current queue"
            rows={targetQueue.map((row) => plannerQueueRow(row))}
          />
          <div>
            Setup preparation may proceed. Machine start waits for recorded
            Setup {(selected?.setup ?? 1) - 1} WIP; output cannot exceed the
            remaining WIP.
          </div>
          <Button
            type="button"
            className="w-fit"
            variant={queueReviewed ? "secondary" : "outline"}
            aria-pressed={queueReviewed}
            onClick={() => setQueueReviewed((current) => !current)}
          >
            <CheckCircle2 className="size-4" />
            {queueReviewed
              ? "Queue confirmed"
              : "Confirm queue and WIP condition"}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="w-fit"
          type="submit"
          disabled={
            !canReview ||
            isSubmitting ||
            (reviewReady && (!queueReviewed || !reason.trim()))
          }
        >
          <ArrowRight className="size-4" />
          {reviewReady ? `Reserve ${setupLabel}` : "Review Early Plan"}
        </Button>
        {reviewReady ? (
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => {
              setReviewReady(false)
              setQueueReviewed(false)
            }}
          >
            Recheck Inputs
          </Button>
        ) : null}
      </div>
    </form>
  )
}

function PartMachineSwitchPlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const plannedRows = useMemo(
    () =>
      asArray(productionControl.machinePlanDetailRows).filter(
        (row) => !shopFloorItemIsFinished(row)
      ),
    [productionControl.machinePlanDetailRows]
  )
  const machineRows = asArray(productionControl.machinePlanningRows)
  const selectableRows = useMemo(
    () => plannerSelectableRows(productionControl, plannedRows),
    [plannedRows, productionControl]
  )
  const itemOptions = useMemo(
    () =>
      uniqueValues(
        selectableRows
          .map((row) => itemCode(row))
          .filter((value) => value !== "-")
      ),
    [selectableRows]
  )
  const [selectedItem, setSelectedItem] = useState("")
  const [target, setTarget] = useState("")
  const [setupNo, setSetupNo] = useState("")
  const [fromMachine, setFromMachine] = useState("")
  const [toMachine, setToMachine] = useState("")
  const [reason, setReason] = useState("")
  const [reviewReady, setReviewReady] = useState(false)
  const [queueReviewConfirmed, setQueueReviewConfirmed] = useState(false)
  const [queueAfterByRow, setQueueAfterByRow] = useState<
    Record<string, string>
  >({})
  const [selectedTargetInterruptions, setSelectedTargetInterruptions] =
    useState<Record<string, boolean>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [resolvedConflictIds, setResolvedConflictIds] = useState<Set<string>>(
    () => new Set()
  )
  const jobCardOptions = useMemo(
    () =>
      uniqueValues(
        selectableRows
          .filter(
            (row) => machineKey(itemCode(row)) === machineKey(selectedItem)
          )
          .map((row) => jobCardNumber(row))
          .filter((value) => value !== "-")
      ),
    [selectableRows, selectedItem]
  )
  const setupOptions = useMemo(
    () =>
      uniqueValues(
        plannedRows
          .filter((row) => partMachineSwitchTargetMatches(row, target))
          .map((row) => displayValue(row.setupNo))
          .filter((value) => value !== "-")
      ),
    [plannedRows, target]
  )
  const fromMachineOptions = useMemo(
    () =>
      uniqueValues(
        plannedRows
          .filter((row) => partMachineSwitchTargetMatches(row, target))
          .filter(
            (row) =>
              !setupNo.trim() ||
              machineKey(displayValue(row.setupNo)) === machineKey(setupNo)
          )
          .map((row) => machineValue(row, "machine"))
          .filter((value) => value !== "-")
      ),
    [plannedRows, setupNo, target]
  )
  const selectedRows = useMemo(
    () =>
      partMachineSwitchAffectedRows(plannedRows, {
        target,
        setupNo,
        fromMachine,
      }),
    [fromMachine, plannedRows, setupNo, target]
  )
  const targetMachineOptions = useMemo(
    () =>
      compatibleDestinationMachineOptions({
        affectedRows: selectedRows,
        machineRows,
        sourceMachine: fromMachine,
      }),
    [fromMachine, machineRows, selectedRows]
  )
  const runningRows = selectedRows.filter(
    (row) =>
      parallelTargetRowIsActive(row) && machineIssueRowNeedsProducedQty(row)
  )
  const queueReviewGroups = useMemo(
    () =>
      machineConstraintQueueReview({
        plannedRows,
        machineRows,
        affectedRows: selectedRows,
        machineNo: fromMachine,
        rescheduleAction: "shift_required",
        explicitDestinationMachines: toMachine.trim() ? [toMachine] : [],
        includeSameMachineLater: false,
        includeDownstream: false,
      }),
    [fromMachine, machineRows, plannedRows, selectedRows, toMachine]
  )
  const proposedQueuePlacements = useMemo(
    () =>
      machineConstraintQueuePlacements(
        queueReviewGroups,
        selectedRows,
        queueAfterByRow
      ),
    [queueAfterByRow, queueReviewGroups, selectedRows]
  )
  const switchConflicts = useMemo(
    () =>
      partMachineSwitchPreSaveConflicts(
        asArray(productionControl.planOverrideRows),
        {
          target,
          setupNo,
          selectedItem,
          toMachine,
          queuePlacements: proposedQueuePlacements,
          resolvedIds: resolvedConflictIds,
        }
      ),
    [
      productionControl.planOverrideRows,
      proposedQueuePlacements,
      resolvedConflictIds,
      selectedItem,
      setupNo,
      target,
      toMachine,
    ]
  )
  const targetInterruptionRows = useMemo(
    () =>
      plannedRows.filter(
        (row) =>
          machineKey(machineValue(row, "machine")) === machineKey(toMachine) &&
          parallelTargetRowIsActive(row) &&
          !selectedRows.some(
            (selected) =>
              machineIssueRowKey(selected) === machineIssueRowKey(row)
          )
      ),
    [plannedRows, selectedRows, toMachine]
  )
  const canReview =
    Boolean(
      selectedItem.trim() &&
      target.trim() &&
      setupNo.trim() &&
      fromMachine.trim() &&
      toMachine.trim()
    ) && machineKey(fromMachine) !== machineKey(toMachine)
  const canSave =
    canReview &&
    Boolean(reason.trim()) &&
    reviewReady &&
    selectedRows.length > 0 &&
    !switchConflicts.length &&
    queueReviewConfirmed &&
    runningRows.every(
      (row) => selectedTargetInterruptions[machineIssueRowKey(row)]
    )

  function updateField(
    setter: Dispatch<SetStateAction<string>>,
    value: string
  ) {
    setter(value)
    setReviewReady(false)
    setQueueReviewConfirmed(false)
    setQueueAfterByRow({})
    setSelectedTargetInterruptions({})
    setResolvedConflictIds(new Set())
  }

  async function reverseSwitchConflict(conflict: DashboardPayload) {
    const targetId = displayValue(conflict.targetId)
    if (!targetId || targetId === "-" || isSubmitting) return
    setIsSubmitting(true)
    try {
      await submitAction(
        "reverse-entry",
        {
          targetTable: "planOverrides",
          targetId,
          targetKey:
            displayValue(conflict.targetKey) !== "-"
              ? displayValue(conflict.targetKey)
              : "",
          targetLabel:
            displayValue(conflict.targetLabel) !== "-"
              ? displayValue(conflict.targetLabel)
              : "",
          reason: `Planner replacing conflicting machine switch with ${target} setup ${setupNo} to ${toMachine}`,
          correctedBy: "Planner",
        },
        { throwOnError: true }
      )
      setResolvedConflictIds((current) => new Set([...current, targetId]))
    } catch {
      // submitAction displays the error; keep the conflict for another review.
    } finally {
      setIsSubmitting(false)
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewReady) {
      setReviewReady(true)
      return
    }
    if (!canSave || isSubmitting) return
    setIsSubmitting(true)
    try {
      const sourceInterruptions = runningRows.map((row) => ({
        jcNo: jobCardNumber(row),
        setupNo: displayValue(row.setupNo),
        machine: machineValue(row, "machine"),
      }))
      const targetInterruptions = targetInterruptionRows
        .filter((row) => selectedTargetInterruptions[machineIssueRowKey(row)])
        .map((row) => ({
          jcNo: jobCardNumber(row),
          setupNo: displayValue(row.setupNo),
          machine: machineValue(row, "machine"),
        }))
      const interruptedSetups = [...sourceInterruptions, ...targetInterruptions]
      const queuePlacements = proposedQueuePlacements
      await submitAction(
        "plan-override",
        {
          target,
          setupNo,
          fromMachine,
          toMachine,
          interruptedSetups,
          queuePlacements,
          reason,
        },
        { throwOnError: true }
      )
      setSelectedItem("")
      setTarget("")
      setSetupNo("")
      setFromMachine("")
      setToMachine("")
      setReason("")
      setQueueAfterByRow({})
      setSelectedTargetInterruptions({})
      setResolvedConflictIds(new Set())
      setReviewReady(false)
      setQueueReviewConfirmed(false)
    } catch {
      // submitAction displays the error; preserve the reviewed move for correction.
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      className="grid gap-3 rounded-xl border bg-background p-3"
      onSubmit={submit}
    >
      <PlannerActionDetails reviewing={reviewReady} title="Move setup details">
        <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
          <Field label="Item Code">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={selectedItem}
              required
              onChange={(event) => {
                updateField(setSelectedItem, event.target.value)
                setTarget("")
                setSetupNo("")
                setFromMachine("")
                setToMachine("")
              }}
            >
              <option value="">Select Item</option>
              {itemOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Job Card">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={target}
              required
              onChange={(event) => {
                updateField(setTarget, event.target.value)
                setSetupNo("")
                setFromMachine("")
                setToMachine("")
              }}
            >
              <option value="">Select Job Card</option>
              {jobCardOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Setup No.">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={setupNo}
              required
              onChange={(event) => {
                updateField(setSetupNo, event.target.value)
                setFromMachine("")
                setToMachine("")
              }}
            >
              <option value="">Select Setup</option>
              {setupOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="From Machine">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={fromMachine}
              required
              onChange={(event) => {
                updateField(setFromMachine, event.target.value)
                setToMachine("")
              }}
            >
              <option value="">Select Source Machine</option>
              {fromMachineOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Plan On Machine">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={toMachine}
              required
              onChange={(event) =>
                updateField(setToMachine, event.target.value)
              }
            >
              <option value="">Select Target Machine</option>
              {targetMachineOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={reason}
              placeholder="Planner Approved Machine Switch"
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
      </PlannerActionDetails>
      {reviewReady ? (
        <div className="grid gap-2 rounded-md border bg-muted/15 p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{formatNumber(selectedRows.length)} Selected Setup Rows</span>
            <span>
              {displayValue(fromMachine)} To {displayValue(toMachine)}
            </span>
            <span>
              {formatNumber(runningRows.length)} Source Session Checks
            </span>
            <span>
              {formatNumber(targetInterruptionRows.length)} Target Running
              Setups
            </span>
          </div>
          {runningRows.length ? (
            <PlannerSetupStops
              rows={runningRows}
              selected={selectedTargetInterruptions}
              onChange={(key, stop) => {
                setSelectedTargetInterruptions((current) => ({
                  ...current,
                  [key]: stop,
                }))
                setQueueReviewConfirmed(false)
              }}
            />
          ) : null}
          {runningRows.length ? (
            <PlannerSessionSettlementNotice
              mode="close"
              rows={runningRows}
              sessionRows={asArray(productionControl.productionCardRows)}
            />
          ) : null}
          {!selectedRows.length ? (
            <StandardState
              title="Setup not found"
              description="Recheck the Job Card, setup and source machine."
            />
          ) : null}
          {targetInterruptionRows.length ? (
            <div className="grid gap-2">
              <PlannerSetupStops
                rows={targetInterruptionRows}
                required={false}
                selected={selectedTargetInterruptions}
                onChange={(key, stop) => {
                  setSelectedTargetInterruptions((current) => ({
                    ...current,
                    [key]: stop,
                  }))
                  setQueueReviewConfirmed(false)
                }}
              />
              {targetInterruptionRows.some(
                (row) =>
                  selectedTargetInterruptions[machineIssueRowKey(row)] &&
                  machineIssueRowNeedsProducedQty(row)
              ) ? (
                <PlannerSessionSettlementNotice
                  mode="close"
                  rows={targetInterruptionRows.filter(
                    (row) =>
                      selectedTargetInterruptions[machineIssueRowKey(row)] &&
                      machineIssueRowNeedsProducedQty(row)
                  )}
                  sessionRows={asArray(productionControl.productionCardRows)}
                />
              ) : null}
            </div>
          ) : null}
          <MachineConstraintQueueReviewPanel
            groups={queueReviewGroups}
            movableRows={selectedRows}
            stoppedKeys={
              new Set(
                Object.keys(selectedTargetInterruptions).filter(
                  (key) => selectedTargetInterruptions[key]
                )
              )
            }
            queueAfterByRow={queueAfterByRow}
            onQueueAfterChange={(rowKey, value) => {
              setQueueReviewConfirmed(false)
              setQueueAfterByRow((current) => {
                const next = { ...current }
                if (value) next[rowKey] = value
                else delete next[rowKey]
                return next
              })
            }}
          />
          {switchConflicts.length ? (
            <div className="grid gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
              <div>
                <div className="text-sm font-medium text-destructive">
                  Conflicting Planner Action Found
                </div>
                <div className="text-xs text-muted-foreground">
                  This Switch Cannot Be Saved While Another Active Switch Exists
                  For The Same Setup With A Different Target Or Queue Position.
                </div>
              </div>
              {switchConflicts.map((conflict, index) => (
                <div
                  key={`${displayValue(conflict.targetId)}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background p-2"
                >
                  <div>
                    <div className="text-sm font-medium">
                      {displayValue(conflict.targetLabel)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {displayValue(conflict.targetKey)} |{" "}
                      {displayValue(conflict.createdAt)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => {
                        setReviewReady(false)
                        setQueueReviewConfirmed(false)
                      }}
                    >
                      Keep Existing
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      onClick={() => void reverseSwitchConflict(conflict)}
                    >
                      <Undo2 className="size-4" />
                      Reverse Existing
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <Button
            type="button"
            className="w-fit"
            variant={queueReviewConfirmed ? "secondary" : "outline"}
            aria-pressed={queueReviewConfirmed}
            onClick={() => setQueueReviewConfirmed((current) => !current)}
          >
            <CheckCircle2 className="size-4" />
            {queueReviewConfirmed ? "Queue confirmed" : "Confirm queue"}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="w-fit"
          type="submit"
          disabled={!canReview || isSubmitting || (reviewReady && !canSave)}
        >
          <Route className="size-4" />
          {reviewReady ? "Save Machine Switch" : "Review Switch Queue"}
        </Button>
        {reviewReady ? (
          <Button
            type="button"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => {
              setReviewReady(false)
              setQueueReviewConfirmed(false)
            }}
          >
            Recheck Inputs
          </Button>
        ) : null}
      </div>
    </form>
  )
}
function MachineConstraintQueueReviewPanel({
  groups,
  movableRows = [],
  queueAfterByRow = {},
  stoppedKeys,
  onQueueAfterChange,
}: {
  groups: MachineConstraintQueueReviewGroup[]
  movableRows?: DashboardPayload[]
  queueAfterByRow?: Record<string, string>
  stoppedKeys?: ReadonlySet<string>
  onQueueAfterChange?: (rowKey: string, value: string) => void
}) {
  const destinations = groups.filter((group) => group.kind === "destination")
  const defaultMachine = destinations[0]?.machine ?? ""
  const canPlace = Boolean(
    onQueueAfterChange && movableRows.length && destinations.length
  )
  const visibleGroups = groups.filter(
    (group) =>
      !canPlace ||
      group.kind !== "destination" ||
      movableRows.some(
        (row) =>
          machineConstraintPlacementParts(
            queueAfterByRow[machineIssueRowKey(row)],
            defaultMachine
          ).machineKey === machineKey(group.machine)
      )
  )
  return (
    <div className="grid min-w-0 gap-4">
      {canPlace && onQueueAfterChange
        ? movableRows.map((row) => {
            const key = machineIssueRowKey(row)
            const placement = machineConstraintPlacementParts(
              queueAfterByRow[key],
              defaultMachine
            )
            const group =
              destinations.find(
                (group) => machineKey(group.machine) === placement.machineKey
              ) ?? destinations[0]!
            return (
              <div key={key} className="grid gap-2">
                <div className="text-sm font-medium">
                  {itemCode(row)} / {jobCardNumber(row)} / Setup{" "}
                  {displayValue(row.setupNo)}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {destinations.length > 1 ? (
                    <Field label="Move to machine">
                      <SearchableSelect
                        value={group.machine}
                        onValueChange={(machine) =>
                          onQueueAfterChange(
                            key,
                            machineConstraintPlacementValue(machine, "")
                          )
                        }
                      >
                        {destinations.map((group) => (
                          <option key={group.machine} value={group.machine}>
                            {group.machine}
                          </option>
                        ))}
                      </SearchableSelect>
                    </Field>
                  ) : null}
                  <PlannerQueuePosition
                    id={`move-position-${key}`}
                    value={placement.afterKey}
                    options={group.rows
                      .filter((queued) => !parallelTargetRowIsActive(queued))
                      .map((queued) => ({
                        value: machineConstraintQueueRowKey(queued),
                        label: `After ${jobCardNumber(queued)} / Setup ${displayValue(queued.setupNo)} · ${itemCode(queued)}`,
                      }))}
                    onChange={(after) =>
                      onQueueAfterChange(
                        key,
                        machineConstraintPlacementValue(group.machine, after)
                      )
                    }
                  />
                </div>
              </div>
            )
          })
        : null}
      {visibleGroups.map((group) => (
        <MachineConstraintQueuePlacementBoard
          key={`${group.kind}-${group.machine}`}
          group={group}
          movableRows={canPlace ? movableRows : []}
          queueAfterByRow={queueAfterByRow}
          stoppedKeys={stoppedKeys}
          defaultDestinationMachine={defaultMachine}
        />
      ))}
      {!groups.length ? (
        <StandardState
          title="No affected queue"
          description="No destination or later work appears in the current plan."
        />
      ) : null}
    </div>
  )
}

function plannerQueueRow(
  row: DashboardPayload,
  kind: PlannerQueueRow["kind"] = parallelTargetRowIsActive(row) &&
  machineIssueRowNeedsProducedQty(row)
    ? "running"
    : "queued"
): PlannerQueueRow {
  return {
    key: machineIssueRowKey(row),
    identity: `${itemCode(row)} / ${jobCardNumber(row)} / Setup ${displayValue(row.setupNo)}`,
    kind,
  }
}

function MachineConstraintQueuePlacementBoard({
  group,
  movableRows,
  queueAfterByRow,
  stoppedKeys,
  defaultDestinationMachine,
}: {
  group: MachineConstraintQueueReviewGroup
  movableRows: DashboardPayload[]
  queueAfterByRow: Record<string, string>
  defaultDestinationMachine: string
  stoppedKeys?: ReadonlySet<string>
}) {
  const placedRows = movableRows.filter(
    (row) =>
      machineConstraintPlacementParts(
        queueAfterByRow[machineIssueRowKey(row)],
        defaultDestinationMachine
      ).machineKey === machineKey(group.machine)
  )
  const rows: PlannerQueueRow[] = []
  for (let index = 0; index <= group.rows.length; index++) {
    const slotRows = placedRows.filter(
      (row) =>
        machineConstraintQueuePlacementIndex(
          group.rows,
          machineConstraintPlacementParts(
            queueAfterByRow[machineIssueRowKey(row)],
            defaultDestinationMachine
          ).afterKey
        ) === index
    )
    rows.push(...slotRows.map((row) => plannerQueueRow(row, "moved")))
    const queued = group.rows[index]
    if (queued)
      rows.push(
        plannerQueueRow(
          queued,
          stoppedKeys?.has(machineIssueRowKey(queued)) ? "stopping" : undefined
        )
      )
  }
  return (
    <PlannerQueueTable
      machine={group.machine}
      heading={placedRows.length ? "Queue after this change" : "Current queue"}
      rows={rows}
    />
  )
}

function PlannerActionConflictPanel({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const conflicts = asArray(productionControl.plannerActionConflicts)
  const [resolvingKey, setResolvingKey] = useState("")
  if (!conflicts.length) return null

  async function keepChoice(
    conflict: DashboardPayload,
    choice: DashboardPayload
  ) {
    const choices = asArray(conflict.choices)
    const keepId = displayValue(choice.targetId)
    if (!keepId || keepId === "-") return
    setResolvingKey(
      `${displayValue(conflict.jcNo)}-${displayValue(conflict.setupNo)}-${keepId}`
    )
    try {
      for (const other of choices) {
        const targetId = displayValue(other.targetId)
        if (!targetId || targetId === "-" || targetId === keepId) continue
        await submitAction("reverse-entry", {
          targetTable:
            displayValue(other.targetTable) !== "-"
              ? displayValue(other.targetTable)
              : "planOverrides",
          targetId,
          targetKey:
            displayValue(other.targetKey) !== "-"
              ? displayValue(other.targetKey)
              : "",
          targetLabel:
            displayValue(other.targetLabel) !== "-"
              ? displayValue(other.targetLabel)
              : "",
          reason: `Planner resolved conflicting machine switch and kept ${displayValue(choice.targetLabel)}`,
          correctedBy: "Planner",
        })
      }
    } finally {
      setResolvingKey("")
    }
  }

  return (
    <div className="grid gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
      <div>
        <div className="text-sm font-semibold text-destructive">
          Planner Action Conflicts
        </div>
        <div className="text-xs text-muted-foreground">
          Choose Which Active Planner Decision Should Remain. Other Conflicting
          Switch Rows Will Be Reversed With History Preserved.
        </div>
      </div>
      {conflicts.map((conflict, index) => (
        <div
          key={`${displayValue(conflict.jcNo)}-${displayValue(conflict.setupNo)}-${index}`}
          className="grid gap-2 rounded-md border bg-background p-3"
        >
          <div className="text-sm font-medium">
            {displayValue(conflict.message)}
          </div>
          <div className="text-xs text-muted-foreground">
            {displayValue(conflict.partCode)} / {displayValue(conflict.jcNo)} /
            Setup {displayValue(conflict.setupNo)}
          </div>
          <div className="flex flex-wrap gap-2">
            {asArray(conflict.choices).map((choice, choiceIndex) => {
              const key = `${displayValue(conflict.jcNo)}-${displayValue(conflict.setupNo)}-${displayValue(choice.targetId)}`
              return (
                <Button
                  key={`${displayValue(choice.targetId)}-${choiceIndex}`}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void keepChoice(conflict, choice)}
                  disabled={Boolean(resolvingKey)}
                >
                  <CheckCircle2 className="size-4" />
                  {resolvingKey === key
                    ? "Resolving"
                    : displayValue(choice.targetLabel)}
                </Button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

function PlannerActiveMachineIssues({
  rows,
  submitAction,
  needsReview = false,
}: {
  rows: DashboardPayload[]
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  needsReview?: boolean
}) {
  return (
    <div className="grid gap-2">
      <DataRowsCard
        title={
          needsReview
            ? "Machine availability needs review"
            : "Active Machine Issues"
        }
        rows={plannerPendingMachineIssueRows(rows).map((row) =>
          needsReview ? { ...row, Status: "Pending Review" } : row
        )}
        empty="No active machine constraints"
        rowLimit={rows.length}
        renderRowActions={(_row, index) => (
          <MachineIssueReviewActions
            key={str(rows[index]!._id || rows[index]!.id)}
            row={rows[index]!}
            submitAction={submitAction}
            needsReview={needsReview}
          />
        )}
      />
    </div>
  )
}

function MachineIssueReviewActions({
  row,
  submitAction,
  needsReview,
}: {
  row: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  needsReview: boolean
}) {
  const [pending, setPending] = useState(false)
  const [newEnd, setNewEnd] = useState("")
  const constraintId = str(row._id || row.id)
  async function review(action: "available" | "extend") {
    setPending(true)
    try {
      await submitAction("machine-constraint-review", {
        constraintId,
        action,
        unavailableTo: newEnd,
      })
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="flex min-w-max items-end gap-2">
      <Button
        type="button"
        size="sm"
        disabled={pending || !constraintId}
        onClick={() => void review("available")}
      >
        Mark Available
      </Button>
      {needsReview ? (
        <>
          <Field label="New end date">
            <Input
              type="date"
              value={newEnd}
              min={istDateValue()}
              onChange={(event) => setNewEnd(event.target.value)}
              disabled={pending}
            />
          </Field>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending || !newEnd || !constraintId}
            onClick={() => void review("extend")}
          >
            Extend
          </Button>
        </>
      ) : null}
    </div>
  )
}

function PlannerPreSaveConflictReview({
  conflicts,
  title,
  description,
  onKeepExisting,
  onReverseExisting,
}: {
  conflicts: DashboardPayload[]
  title: string
  description: string
  onKeepExisting: () => void
  onReverseExisting: (conflict: DashboardPayload) => void | Promise<void>
}) {
  if (!conflicts.length) return null
  return (
    <div className="grid gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
      <div>
        <div className="text-sm font-medium text-destructive">{title}</div>
        <div className="text-xs text-muted-foreground">{description}</div>
      </div>
      {conflicts.map((conflict, index) => (
        <div
          key={`${displayValue(conflict.targetId)}-${index}`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background p-2"
        >
          <div>
            <div className="text-sm font-medium">
              {displayValue(conflict.targetLabel)}
            </div>
            <div className="text-xs text-muted-foreground">
              {displayValue(conflict.targetKey)} |{" "}
              {displayValue(conflict.createdAt)}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onKeepExisting}
            >
              Keep Existing
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void onReverseExisting(conflict)}
            >
              <Undo2 className="size-4" />
              Reverse Existing
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}

function PlannerSetupStops({
  rows,
  selected,
  onChange,
  required = true,
}: {
  rows: DashboardPayload[]
  selected: Record<string, boolean>
  onChange: (key: string, stop: boolean) => void
  required?: boolean
}) {
  return (
    <div className="grid gap-1">
      <div className="text-sm font-medium">
        {required
          ? "Stop the affected setup before moving work"
          : "Target machine setup"}
      </div>
      {!required ? (
        <p className="text-xs text-muted-foreground">
          New work waits behind any setup kept running.
        </p>
      ) : null}
      {rows.map((row) => (
        <PlannerSetupDecision
          key={machineIssueRowKey(row)}
          identity={`${itemCode(row)} / ${jobCardNumber(row)} / Setup ${displayValue(row.setupNo)}`}
          machine={machineValue(row, "machine")}
          running={machineIssueRowNeedsProducedQty(row)}
          required={required}
          selected={Boolean(selected[machineIssueRowKey(row)])}
          onChange={(stop) => onChange(machineIssueRowKey(row), stop)}
        />
      ))}
    </div>
  )
}

function PlannerSessionSettlementNotice({
  mode,
  rows,
  sessionRows,
}: {
  mode: "close" | "downtime"
  rows: DashboardPayload[]
  sessionRows: DashboardPayload[]
}) {
  const sessions = rows
    .flatMap((row) => {
      const session = plannerOpenSessionForRow(sessionRows, row)
      return session ? [session] : []
    })
    .filter(
      (session, index, all) =>
        all.findIndex((candidate) => str(candidate.id) === str(session.id)) ===
        index
    )
  const actionLabel = mode === "close" ? "Close session" : "Start downtime"
  return (
    <div className="grid gap-2 rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-[var(--color-warning-text)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-medium">
            {mode === "close"
              ? "Close session before saving"
              : "Start downtime before saving"}
          </div>
          <div className="text-xs">
            {mode === "close"
              ? "Save the actual production output in the session, then return here to apply the planner action."
              : "Keep the session open and start downtime at the actual interruption time before saving this same-machine delay."}
          </div>
        </div>
        {sessions.length ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const params = new URLSearchParams({
                floor: productionFloorFromLocation(),
              })
              window.open(
                `/dashboard/production-sessions?${params.toString()}`,
                "_blank",
                "noopener,noreferrer"
              )
            }}
          >
            <Activity className="size-4" />
            Open Production Sessions
          </Button>
        )}
      </div>
      <div className="grid gap-1 text-xs">
        {sessions.length
          ? sessions.map((session) => (
              <div
                key={str(session.id)}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--color-warning)]/30 bg-background px-2 py-1.5 text-foreground"
              >
                <span>
                  {displayValue(session.sessionReference || session.id)} ·{" "}
                  {displayValue(session.machineNumber || session.machine)} ·{" "}
                  {displayValue(
                    session.jobCardNumber || session.jobCard || session.jcNo
                  )}{" "}
                  / Setup {displayValue(session.setupNumber || session.setupNo)}
                </span>
                <Button asChild type="button" size="sm" variant="outline">
                  <a
                    href={`/dashboard/production-sessions?floor=${encodeURIComponent(productionFloorFromLocation())}&session=${encodeURIComponent(str(session.id))}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {actionLabel}
                  </a>
                </Button>
              </div>
            ))
          : null}
      </div>
    </div>
  )
}

function plannerOpenSessionForRow(
  sessionRows: DashboardPayload[],
  row: DashboardPayload
) {
  return sessionRows.find(
    (session) =>
      str(session.status).toLowerCase() === "open" &&
      sameProductionCardText(
        session.machineNumber || session.machine,
        row.machineNumber || row.machine
      ) &&
      sameProductionCardText(
        session.jobCardNumber || session.jobCard || session.jcNo,
        row.jobCardNumber || row.jobCard || row.jcNo
      ) &&
      sameProductionCardText(
        session.setupNumber || session.setupNo,
        row.setupNumber || row.setupNo
      )
  )
}

function PlannerPriorityForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const workOrders = useMemo(
    () => openWorkOrders(productionControl),
    [productionControl]
  )
  const itemOptions = useMemo(
    () =>
      uniqueValues(workOrders.map(itemCode).filter((value) => value !== "-")),
    [workOrders]
  )
  const [partCode, setPartCode] = useState("")
  const [jcNo, setJcNo] = useState("")
  const [priority, setPriority] = useState("High")
  const [remark, setRemark] = useState("")
  const [planReady, setPlanReady] = useState(false)
  const [selectedInterruptions, setSelectedInterruptions] = useState<
    Record<string, boolean>
  >({})
  const [queueAfterByStep, setQueueAfterByStep] = useState<
    Record<string, string>
  >({})
  const [confirmedPrioritySteps, setConfirmedPrioritySteps] = useState<
    Record<string, boolean>
  >({})
  const [resolvedPriorityConflictIds, setResolvedPriorityConflictIds] =
    useState<Set<string>>(() => new Set())
  const jobCardOptions = useMemo(
    () =>
      uniqueValues(
        workOrders
          .filter(
            (row) =>
              !partCode || machineKey(itemCode(row)) === machineKey(partCode)
          )
          .map(jobCardNumber)
          .filter((value) => value !== "-")
      ),
    [partCode, workOrders]
  )
  const selectedPart = partCode || itemOptions[0] || ""
  const selectedJc = jcNo && jobCardOptions.includes(jcNo) ? jcNo : ""
  const priorityPlan = useMemo(
    () => priorityChangePlan(productionControl, selectedPart, selectedJc),
    [productionControl, selectedPart, selectedJc]
  )
  const priorityStepWindows = useMemo(
    () =>
      priorityPlanStepWindows(
        priorityPlan.steps,
        selectedInterruptions,
        queueAfterByStep
      ),
    [priorityPlan.steps, selectedInterruptions, queueAfterByStep]
  )
  const selectedBlockers = priorityPlan.steps
    .flatMap((step) => step.blockers)
    .filter((blocker) => selectedInterruptions[blocker.key])
  const confirmedSteps = priorityPlan.steps.filter(
    (step) => confirmedPrioritySteps[step.key]
  )
  const firstUnconfirmedStepIndex = priorityPlan.steps.findIndex(
    (step) => !confirmedPrioritySteps[step.key]
  )
  const allStepsConfirmed =
    priorityPlan.steps.length > 0 && firstUnconfirmedStepIndex === -1
  const activeStepIndex = allStepsConfirmed ? -1 : firstUnconfirmedStepIndex
  const activePriorityStep =
    activeStepIndex >= 0 ? priorityPlan.steps[activeStepIndex] : undefined
  const confirmedWindows = confirmedSteps
    .map((step) => priorityStepWindows.get(step.key))
    .filter((window): window is PriorityPlanWindow => Boolean(window))
  const itemPlanWindow =
    allStepsConfirmed && confirmedWindows.length
      ? {
          startDate: confirmedWindows[0]?.startDate ?? "",
          endDate: confirmedWindows.at(-1)?.endDate ?? "",
        }
      : undefined
  const priorityConflicts = useMemo(
    () =>
      plannerPriorityPreSaveConflicts(
        asArray(productionControl.plannerActionLog).filter(
          (row) => displayValue(row.actionType) === "Priority"
        ),
        {
          target: selectedJc || selectedPart,
          jcNo: selectedJc,
          partCode: selectedPart,
          priority,
          queueBeforeSetups: priorityPlanQueueBeforeSetups(
            priorityPlan.steps,
            queueAfterByStep
          ),
          resolvedIds: resolvedPriorityConflictIds,
        }
      ),
    [
      productionControl.plannerActionLog,
      priority,
      priorityPlan.steps,
      queueAfterByStep,
      resolvedPriorityConflictIds,
      selectedJc,
      selectedPart,
    ]
  )

  function resetPlanReview() {
    setPlanReady(false)
    setSelectedInterruptions({})
    setQueueAfterByStep({})
    setConfirmedPrioritySteps({})
    setResolvedPriorityConflictIds(new Set())
  }

  function confirmPriorityStep(stepKey: string) {
    const window = priorityStepWindows.get(stepKey)
    if (!window?.startDate || !window.endDate) return
    setConfirmedPrioritySteps((current) => ({ ...current, [stepKey]: true }))
  }

  function editPriorityStep(stepKey: string) {
    const stepIndex = priorityPlan.steps.findIndex(
      (step) => step.key === stepKey
    )
    if (stepIndex < 0) return
    const keepKeys = new Set(
      priorityPlan.steps.slice(0, stepIndex).map((step) => step.key)
    )
    const downstreamBlockerKeys = new Set(
      priorityPlan.steps
        .slice(stepIndex + 1)
        .flatMap((step) => step.blockers.map((blocker) => blocker.key))
    )
    setConfirmedPrioritySteps((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([key, confirmed]) => confirmed && keepKeys.has(key)
        )
      )
    )
    setSelectedInterruptions((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([key]) => !downstreamBlockerKeys.has(key)
        )
      )
    )
    setQueueAfterByStep((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => keepKeys.has(key))
      )
    )
  }

  async function reversePriorityConflict(conflict: DashboardPayload) {
    const targetId = displayValue(conflict.targetId)
    if (!targetId || targetId === "-") return
    await submitAction("reverse-entry", {
      targetTable: "plannerPriorities",
      targetId,
      targetKey:
        displayValue(conflict.targetKey) !== "-"
          ? displayValue(conflict.targetKey)
          : "",
      targetLabel:
        displayValue(conflict.targetLabel) !== "-"
          ? displayValue(conflict.targetLabel)
          : "",
      reason: `Planner replacing conflicting priority action with ${selectedJc || selectedPart} ${priority}`,
      correctedBy: "Planner",
    })
    setResolvedPriorityConflictIds((current) => new Set([...current, targetId]))
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!planReady) {
      setPlanReady(true)
      return
    }
    if (
      (!selectedPart && !selectedJc) ||
      !allStepsConfirmed ||
      priorityConflicts.length > 0
    )
      return
    const queueBeforeSetups = priorityPlanQueueBeforeSetups(
      priorityPlan.steps,
      queueAfterByStep
    )
    const interruptedSetups = selectedBlockers.map((blocker) => ({
      jcNo: blocker.jcNo,
      setupNo: blocker.setupNo,
      machine: blocker.machine,
    }))
    const firstInterruption = interruptedSetups[0]
    const approvalMode = selectedBlockers.some(
      (blocker) => blocker.state === "running"
    )
      ? "allow_stop_running"
      : selectedBlockers.some(
            (blocker) => blocker.state === "started_not_running"
          )
        ? "allow_started_not_running"
        : "idle_queue_only"

    submitAction("planner-priority", {
      target: selectedJc || selectedPart,
      jcNo: selectedJc,
      partCode: selectedPart,
      priority,
      approvalMode,
      confirmedSetupNumbers: priorityPlan.steps.map((step) => step.setupNo),
      interruptedJcNo: firstInterruption?.jcNo || "",
      interruptedSetupNo: firstInterruption?.setupNo || "",
      interruptedMachine: firstInterruption?.machine || "",
      interruptedSetups,
      queueBeforeSetups,
      remark,
    })
    setRemark("")
    resetPlanReview()
  }

  return (
    <form className="grid gap-5" onSubmit={submit}>
      <PlannerActionDetails reviewing={planReady} title="Priority details">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Field label="Item Code">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={partCode}
              required
              onChange={(event) => {
                setPartCode(event.target.value)
                setJcNo("")
                resetPlanReview()
              }}
            >
              <option value="">Select Item</option>
              {itemOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Jc Number">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={jcNo}
              onChange={(event) => {
                setJcNo(event.target.value)
                resetPlanReview()
              }}
            >
              <option value="">All Jcs For Item</option>
              {jobCardOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Priority">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value)
                resetPlanReview()
              }}
            >
              {["Urgent", "High", "Normal", "Low"].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={remark}
              placeholder="Customer Urgent / Dispatch Commitment"
              onChange={(event) => setRemark(event.target.value)}
            />
          </Field>
        </div>
        {!planReady ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <span className="text-sm text-muted-foreground">
              Nothing is changed until you review and confirm every affected
              setup.
            </span>
            <Button type="submit">
              <Eye className="size-4" />
              Review queue and dates
            </Button>
          </div>
        ) : null}
      </PlannerActionDetails>

      {planReady ? (
        <section
          className="grid gap-4 rounded-xl border bg-muted/15 p-4 sm:p-5"
          aria-labelledby="priority-review-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-3">
              <div>
                <div id="priority-review-heading" className="font-semibold">
                  Review queue and dates
                </div>
                <div className="text-sm text-muted-foreground">
                  {priorityPlan.steps.length > 1
                    ? "Confirm setups in order."
                    : ""}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetPlanReview}
            >
              Change Inputs
            </Button>
          </div>
          {itemPlanWindow ? (
            <div className="grid gap-1 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Complete item plan
                  </div>
                  <div className="text-base font-semibold">
                    {itemPlanWindow.startDate || "-"} to{" "}
                    {itemPlanWindow.endDate || "-"}
                  </div>
                </div>
                <Badge>
                  <CheckCircle2 className="size-3" /> Ready to apply
                </Badge>
              </div>
            </div>
          ) : null}
          {priorityPlan.steps.length ? (
            <>
              <PrioritySetupPreviewSummary
                steps={priorityPlan.steps}
                windows={priorityStepWindows}
                confirmedSteps={confirmedPrioritySteps}
                activeStepKey={
                  activeStepIndex >= 0
                    ? (priorityPlan.steps[activeStepIndex]?.key ?? "")
                    : ""
                }
                onEdit={editPriorityStep}
              />
              {activePriorityStep ? (
                <PriorityPlanStepReview
                  key={activePriorityStep.key}
                  step={activePriorityStep}
                  plannedWindow={
                    priorityStepWindows.get(activePriorityStep.key) ?? {
                      startDate: activePriorityStep.startDate,
                      endDate: activePriorityStep.endDate,
                    }
                  }
                  selectedInterruptions={selectedInterruptions}
                  queueAfterKey={queueAfterByStep[activePriorityStep.key] ?? ""}
                  sessionRows={asArray(productionControl.productionCardRows)}
                  setSelectedInterruptions={setSelectedInterruptions}
                  onQueueAfterChange={(value) =>
                    setQueueAfterByStep((current) => {
                      const next = { ...current }
                      if (value) next[activePriorityStep.key] = value
                      else delete next[activePriorityStep.key]
                      return next
                    })
                  }
                  onConfirm={() => confirmPriorityStep(activePriorityStep.key)}
                />
              ) : null}
            </>
          ) : (
            <div className="rounded-md border bg-background p-3 text-sm text-muted-foreground">
              No Planned Setup Was Found For This Item / Jc In The Current
              Machine Plan.
            </div>
          )}
          <PlannerPreSaveConflictReview
            conflicts={priorityConflicts}
            title="Conflicting Priority Action Found"
            description="This Priority Cannot Be Applied While Another Active Priority Decision Exists For The Same Item Or Job Card With Different Priority Or Queue Choices."
            onKeepExisting={resetPlanReview}
            onReverseExisting={reversePriorityConflict}
          />
        </section>
      ) : null}

      {planReady ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4">
          <div>
            <div className="text-sm text-muted-foreground">
              {allStepsConfirmed
                ? "Ready to apply."
                : "Confirm the setup review to continue."}
            </div>
          </div>
          <Button
            type="submit"
            disabled={
              priorityPlan.steps.length === 0 ||
              !allStepsConfirmed ||
              priorityConflicts.length > 0
            }
          >
            <Wrench className="size-4" />
            Apply priority
          </Button>
        </div>
      ) : null}
    </form>
  )
}

function PrioritySetupPreviewSummary({
  steps,
  windows,
  confirmedSteps,
  activeStepKey,
  onEdit,
}: {
  steps: PriorityPlanStep[]
  windows: Map<string, PriorityPlanWindow>
  confirmedSteps: Record<string, boolean>
  activeStepKey: string
  onEdit: (stepKey: string) => void
}) {
  return (
    <div className="flex flex-wrap gap-2" aria-label="Setup review progress">
      {steps.map((step) => {
        const confirmed = Boolean(confirmedSteps[step.key])
        const state = priorityPlanStepPreviewState(
          step.key,
          confirmedSteps,
          activeStepKey
        )
        const window = windows.get(step.key)
        return (
          <Button
            key={step.key}
            type="button"
            size="sm"
            variant={confirmed ? "secondary" : "outline"}
            disabled={!confirmed}
            title={
              confirmed && window
                ? `${window.startDate} to ${window.endDate} · Click to edit`
                : state.label
            }
            onClick={() => onEdit(step.key)}
          >
            Setup {step.setupNo} · {state.label}
          </Button>
        )
      })}
    </div>
  )
}
function PriorityPlanStepReview({
  step,
  plannedWindow,
  selectedInterruptions,
  queueAfterKey,
  sessionRows,
  setSelectedInterruptions,
  onQueueAfterChange,
  onConfirm,
}: {
  step: PriorityPlanStep
  plannedWindow: PriorityPlanWindow
  selectedInterruptions: Record<string, boolean>
  queueAfterKey: string
  sessionRows: DashboardPayload[]
  setSelectedInterruptions: Dispatch<SetStateAction<Record<string, boolean>>>
  onQueueAfterChange: (value: string) => void
  onConfirm: () => void
}) {
  const selectedRunningKeys = step.blockers
    .filter(
      (blocker) =>
        blocker.state === "running" && selectedInterruptions[blocker.key]
    )
    .map((blocker) => blocker.key)
  const selectedRunningCount = selectedRunningKeys.length
  const runningBlockerCount = step.blockers.filter(
    (blocker) => blocker.state === "running"
  ).length
  const selectedStartedCount = step.blockers.filter(
    (blocker) =>
      blocker.state === "started_not_running" &&
      selectedInterruptions[blocker.key]
  ).length
  const queuedBlockers = step.blockers.filter(
    (blocker) => blocker.state === "queued"
  )
  const heldQueueBlockers = priorityPlanHeldBlockers(step, queueAfterKey)

  const interruptMode = selectedRunningCount
    ? `Stop ${selectedRunningCount} running setup${selectedRunningCount === 1 ? "" : "s"}`
    : selectedStartedCount
      ? `Move ${selectedStartedCount} started setup${selectedStartedCount === 1 ? "" : "s"}`
      : runningBlockerCount
        ? "Do not stop running machine"
        : ""
  const queueMode = queuedBlockers.length
    ? heldQueueBlockers.length === 0
      ? "Position 1 on queued machine work"
      : heldQueueBlockers.length === queuedBlockers.length
        ? "Current queue position"
        : `After ${heldQueueBlockers.length} queued setup${heldQueueBlockers.length === 1 ? "" : "s"}`
    : "No queued setup ahead"
  const planMode = step.isRunning
    ? `Continue running on ${step.machine}; actual start retained`
    : [interruptMode, queueMode].filter(Boolean).join("; ")

  return (
    <div className="grid min-w-0 gap-4">
      <div>
        <div className="font-semibold">
          {step.itemCode} / {step.jcNo} / Setup {step.setupNo}
        </div>
        <div className="text-sm text-muted-foreground">
          {step.machine}
          {step.isRunning ? " · Already running" : ""}
        </div>
      </div>

      {step.blockers.some((blocker) => blocker.requiresApproval) ? (
        <div className="grid gap-3 rounded-lg border bg-muted/10 p-3">
          <div className="text-sm font-medium">
            Running or prepared work on {step.machine}
          </div>
          {step.blockers
            .filter((blocker) => blocker.requiresApproval)
            .map((blocker) => (
              <PlannerSetupDecision
                key={blocker.key}
                identity={`${blocker.itemCode} / ${blocker.jcNo} / Setup ${blocker.setupNo}`}
                machine={blocker.machine}
                running={blocker.state === "running"}
                selected={Boolean(selectedInterruptions[blocker.key])}
                onChange={(stop) =>
                  setSelectedInterruptions((current) => ({
                    ...current,
                    [blocker.key]: stop,
                  }))
                }
              />
            ))}
        </div>
      ) : null}

      {selectedRunningCount ? (
        <PlannerSessionSettlementNotice
          mode="close"
          rows={step.blockers
            .filter(
              (blocker) =>
                blocker.state === "running" &&
                selectedInterruptions[blocker.key]
            )
            .map((blocker) => ({
              jcNo: blocker.jcNo,
              machine: blocker.machine,
              setupNo: blocker.setupNo,
            }))}
          sessionRows={sessionRows}
        />
      ) : null}

      {queuedBlockers.length ? (
        <PriorityQueuePlacementBoard
          step={step}
          queueAfterKey={queueAfterKey}
          onQueueAfterChange={onQueueAfterChange}
        />
      ) : null}

      <PriorityScenarioCard
        title={
          step.isRunning ? "Current run forecast" : "Expected production dates"
        }
        window={plannedWindow}
        detail={planMode || "No queue impact"}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <span className="text-sm text-muted-foreground">
          {!plannedWindow.startDate || !plannedWindow.endDate
            ? "No feasible dates. Check tooling allocation and refresh the plan."
            : step.isRunning
              ? "The current run and its actual start are retained."
              : null}
        </span>
        <Button
          type="button"
          onClick={onConfirm}
          disabled={!plannedWindow.startDate || !plannedWindow.endDate}
        >
          Confirm Setup {step.setupNo}
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  )
}

function PriorityQueuePlacementBoard({
  step,
  queueAfterKey,
  onQueueAfterChange,
}: {
  step: PriorityPlanStep
  queueAfterKey: string
  onQueueAfterChange: (value: string) => void
}) {
  const queued = step.blockers.filter((blocker) => blocker.state === "queued")
  const position = priorityQueuePlacementIndex(queued, queueAfterKey)
  const rows: PlannerQueueRow[] = queued.map((blocker) => ({
    key: blocker.key,
    identity: `${blocker.itemCode} / ${blocker.jcNo} / Setup ${blocker.setupNo}`,
    kind: "queued",
  }))
  rows.splice(position, 0, {
    key: step.key,
    identity: `${step.itemCode} / ${step.jcNo} / Setup ${step.setupNo}`,
    kind: step.isRunning ? "running" : "moved",
  })
  return (
    <div className="grid min-w-0 gap-3">
      {step.isRunning ? null : (
        <PlannerQueuePosition
          id={`priority-position-${step.key}`}
          value={queueAfterKey}
          options={queued.map((blocker) => ({
            value: blocker.key,
            label: `After ${blocker.jcNo} / Setup ${blocker.setupNo} · ${blocker.itemCode}`,
          }))}
          onChange={onQueueAfterChange}
        />
      )}
      <PlannerQueueTable machine={step.machine} rows={rows} />
    </div>
  )
}

function priorityQueuePlacementIndex(
  queuedBlockers: PriorityPlanStep["blockers"],
  queueAfterKey: string
) {
  if (!queueAfterKey) return 0
  const blockerIndex = queuedBlockers.findIndex(
    (blocker) => blocker.key === queueAfterKey
  )
  return blockerIndex < 0 ? 0 : blockerIndex + 1
}

function PriorityScenarioCard({
  title,
  window,
  detail,
}: {
  title: string
  window: PriorityPlanWindow
  detail: string
}) {
  return (
    <div className="grid gap-1 border-t pt-3">
      <div className="text-sm font-medium">
        {title}: {window.startDate || "—"} to {window.endDate || "—"}
      </div>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  )
}

function RouteChangePlannerForm({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const workOrders = useMemo(
    () => openWorkOrders(productionControl),
    [productionControl]
  )
  const routeRows = asArray(productionControl.routeMasterRows)
  const [target, setTarget] = useState("")
  const [lookupPartCode, setLookupPartCode] = useState("")
  const [newOption, setNewOption] = useState("")
  const [reason, setReason] = useState("")
  const [setupPlan, setSetupPlan] = useState<
    Record<string, { plan: boolean; quantity: string; remark: string }>
  >({})

  const selectedWorkOrder = useMemo(() => {
    const targetKey = target.trim().toLowerCase()
    return targetKey
      ? workOrders.find(
          (row) =>
            str(row.jcNo).toLowerCase() === targetKey &&
            str(row.partCode).toLowerCase() === lookupPartCode.toLowerCase()
        )
      : undefined
  }, [lookupPartCode, target, workOrders])
  const partCode = str(selectedWorkOrder?.partCode)
  const defaultOrderQty = str(selectedWorkOrder?.orderPcs)
  const optionRows = useMemo(
    () =>
      routeRows.filter(
        (row) => str(row.partNo).toLowerCase() === partCode.toLowerCase()
      ),
    [partCode, routeRows]
  )
  const optionNumbers = useMemo(
    () => uniqueValues(optionRows.map((row) => str(row.optionNumber))),
    [optionRows]
  )
  const selectedOption = optionNumbers.includes(newOption)
    ? newOption
    : optionNumbers[0] || ""
  const selectedSetups = useMemo(
    () =>
      optionRows
        .filter((row) => str(row.optionNumber) === selectedOption)
        .sort((a, b) =>
          str(a.displaySetupNo || a.setupNo).localeCompare(
            str(b.displaySetupNo || b.setupNo),
            undefined,
            { numeric: true }
          )
        ),
    [optionRows, selectedOption]
  )
  const selectedSetupPlan = useMemo(() => {
    const next: Record<
      string,
      { plan: boolean; quantity: string; remark: string }
    > = {}
    for (const setup of selectedSetups) {
      const setupNo = str(setup.displaySetupNo || setup.setupNo)
      next[setupNo] = setupPlan[setupNo] ?? {
        plan: true,
        quantity: defaultOrderQty,
        remark: "",
      }
    }
    return next
  }, [defaultOrderQty, selectedSetups, setupPlan])

  function updateSetup(
    setupNo: string,
    patch: Partial<{ plan: boolean; quantity: string; remark: string }>
  ) {
    setSetupPlan((current) => ({
      ...current,
      [setupNo]: {
        ...(current[setupNo] ?? { plan: true, quantity: "", remark: "" }),
        ...patch,
      },
    }))
  }

  function changeTarget(jobCard: string) {
    setTarget(jobCard)
    setNewOption("")
    setSetupPlan({})
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const remainingSetups = selectedSetups.map((setup) => {
      const setupNo = str(setup.displaySetupNo || setup.setupNo)
      const state = selectedSetupPlan[setupNo] ?? {
        plan: false,
        quantity: "",
        remark: "",
      }
      return {
        setupNo,
        plan: state.plan,
        quantity: state.plan ? Number(state.quantity) || 0 : 0,
        remark: state.remark || undefined,
      }
    })
    await submitAction("route-change", {
      target: str(selectedWorkOrder?.jcNo),
      newOption: selectedOption,
      remainingSetups,
      reason,
    })
    setReason("")
  }

  return (
    <form className="grid gap-5" onSubmit={submit}>
      <PlannerActionDetails reviewing={false} title="Route change details">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <RouteChangeTargetPicker
            target={target}
            partCode={lookupPartCode}
            workOrders={workOrders}
            onPartCodeChange={(code) => {
              setLookupPartCode(code)
              changeTarget("")
            }}
            onTargetChange={changeTarget}
          />
          <Field label="New Route Option">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={selectedOption}
              disabled={!selectedWorkOrder || !optionNumbers.length}
              required
              onChange={(event) => setNewOption(event.target.value)}
            >
              {optionNumbers.length ? (
                optionNumbers.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))
              ) : (
                <option value="">
                  {selectedWorkOrder
                    ? "No route options"
                    : "Select Job Card First"}
                </option>
              )}
            </SearchableSelect>
          </Field>
          <Field label="Reason">
            <Input
              value={reason}
              placeholder="Why Route Is Changing"
              required
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </div>
        {selectedSetups.length ? (
          <OperationalTable
            excelFilters={false}
            aria-label="Remaining setups"
            containerClassName="max-h-80 rounded-md border"
          >
            <TableHeader>
              <TableRow>
                <TableHead>Setup</TableHead>
                <TableHead>Machine</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Qty To Plan</TableHead>
                <TableHead>Remark</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {selectedSetups.map((setup) => {
                const setupNo = str(setup.displaySetupNo || setup.setupNo)
                const state = selectedSetupPlan[setupNo] ?? {
                  plan: true,
                  quantity: str(selectedWorkOrder?.orderPcs),
                  remark: "",
                }
                return (
                  <TableRow key={setupNo}>
                    <TableCell>
                      <div className="font-medium">{setupNo}</div>
                      <div className="text-xs text-muted-foreground">
                        {displayValue(setup.setupName)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>{displayValue(setup.machineUsed)}</div>
                      <div className="text-xs text-muted-foreground">
                        {displayValue(setup.machineType)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <input
                        className="size-4"
                        type="checkbox"
                        checked={state.plan}
                        onChange={(event) =>
                          updateSetup(setupNo, { plan: event.target.checked })
                        }
                        aria-label={`Plan setup ${setupNo}`}
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        className="w-28"
                        type="number"
                        min="0"
                        step="1"
                        value={state.quantity}
                        aria-label={`Quantity to plan for setup ${setupNo}`}
                        disabled={!state.plan}
                        onChange={(event) =>
                          updateSetup(setupNo, { quantity: event.target.value })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        value={state.remark}
                        aria-label={`Remark for setup ${setupNo}`}
                        placeholder="Optional"
                        onChange={(event) =>
                          updateSetup(setupNo, { remark: event.target.value })
                        }
                      />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </OperationalTable>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <span className="text-sm text-muted-foreground">
            Review the remaining setup quantities before saving.
          </span>
          <Button
            className="w-fit"
            type="submit"
            disabled={
              !selectedWorkOrder || !selectedOption || !selectedSetups.length
            }
          >
            <Route className="size-4" />
            Save Route Change Plan
          </Button>
        </div>
      </PlannerActionDetails>
    </form>
  )
}

function JobCardDispatchActionForm({
  approver,
  jobCards,
  onSubmit,
  productionFloorCode,
}: {
  approver?: EmployeeOption
  jobCards: ReturnType<typeof dispatchReadyJobCards>
  onSubmit: (body: Record<string, unknown>) => void | Promise<void>
  productionFloorCode: ProductionFloorCode
}) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [selectedJobCard, setSelectedJobCard] = useState("")
  const [quantity, setQuantity] = useState("")
  const selected = jobCards.find((card) => card.jobCard === selectedJobCard)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    const form = event.currentTarget
    const formData = new FormData(form)
    setIsSubmitting(true)
    try {
      await onSubmit({
        jcNo: selectedJobCard,
        productionFloorCode,
        quantity: Number(quantity),
        remark: String(formData.get("remark") ?? "").trim(),
      })
      form.reset()
      setSelectedJobCard("")
      setQuantity("")
    } catch {
      // submitAction already displays the error; preserve the selected Job Card.
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      aria-busy={isSubmitting}
      className="grid gap-3 rounded-xl border bg-background p-3"
      onSubmit={(event) => void submit(event)}
    >
      <fieldset className="contents" disabled={isSubmitting}>
        <div>
          <div className="text-sm font-medium">Job Card Dispatch</div>
          <div className="text-xs text-muted-foreground">
            Dispatch recorded good pieces from the final setup. Production can
            continue after a partial dispatch.
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
          <Field label="Job Card">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              name="jcNo"
              required
              value={selectedJobCard}
              onChange={(event) => {
                const jobCard = event.target.value
                setSelectedJobCard(jobCard)
                setQuantity(String(jobCards.find((card) => card.jobCard === jobCard)?.availablePieces ?? ""))
              }}
            >
              <option value="">
                {jobCards.length
                  ? "Select Ready Job Card"
                  : "No Job Cards Ready For Dispatch"}
              </option>
              {jobCards.map((card) => (
                <option key={card.jobCard} value={card.jobCard}>
                  {card.jobCard} · {card.availablePieces.toLocaleString("en-IN")} pcs available
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <Field label="Dispatch Quantity (pcs)">
            <Input
              type="number"
              min="1"
              max={selected?.availablePieces}
              step="1"
              required
              disabled={!selected}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </Field>
          <Field label="Dispatched By">
            <Input
              readOnly
              value={approver
                ? [approver.code, approver.name].filter(Boolean).join(" - ")
                : "Signed-in account required"}
            />
          </Field>
          {[
            { label: "Part Code", value: selected?.partCode, missing: "Not mentioned in Work Order" },
            { label: "Grade", value: selected?.materialGrade, missing: "Not mentioned for this part" },
            { label: "RM PO No.", value: selected?.rmPoNo, missing: "Not mentioned in Work Order" },
            { label: "FG PO No.", value: selected?.fgPoNo, missing: "Not mentioned in Work Order" },
            { label: "PO Quantity (pcs)", value: selected?.orderPieces ? selected.orderPieces.toLocaleString("en-IN") : "", missing: "Not mentioned in Work Order" },
            { label: "Produced Qty (pcs)", value: selected?.availablePieces.toLocaleString("en-IN"), missing: "0" },
            ...(productionFloorCode === "forging" ? [
              { label: "Setup 2 Tool Make/Model", value: selected?.setupTwoMakeModels, missing: "Not mentioned in Tooling Master" },
              { label: "Machining Location", value: selected?.machiningLocation, missing: "Not mentioned in Work Order" },
            ] : []),
          ].map((detail) => (
            <Field key={detail.label} label={detail.label}>
              <Input readOnly value={selected ? detail.value || detail.missing : ""} />
            </Field>
          ))}
          <Field label="Dispatch Remark">
            <Input name="remark" placeholder="Optional" />
          </Field>
        </div>
        {selected ? <div className="text-xs text-muted-foreground">
          {selected.finishedGoodPieces.toLocaleString("en-IN")} finished good · {selected.dispatchedPieces.toLocaleString("en-IN")} already dispatched · {selected.availablePieces.toLocaleString("en-IN")} available now
        </div> : null}
        <Button
          className="w-fit"
          type="submit"
          disabled={!jobCards.length || !approver || isSubmitting}
        >
          <Wrench className="size-4" />
          {isSubmitting ? "Dispatching..." : "Dispatch Job Card"}
        </Button>
      </fieldset>
    </form>
  )
}

function JobCardsPanel({
  productionControl,
  productionFloorCode,
  submitAction,
  openMasterReadiness,
}: {
  productionControl: DashboardPayload
  productionFloorCode: ProductionFloorCode
  storeMasterData?: StoreMasterData | null
  submitAction: (
    path: string,
    body: Record<string, unknown>,
    options?: { throwOnError?: boolean },
  ) => Promise<void>
  openMasterReadiness: () => void
}) {
  const { signedInDispatchApprover } =
    useProductionEmployeeDirectory(productionFloorCode)
  const jobCardRows = useMemo(
    () => asArray(productionControl.jobCardStatusTiles),
    [productionControl.jobCardStatusTiles]
  )
  const readyJobCards = useMemo(
    () => dispatchReadyJobCards(jobCardRows),
    [jobCardRows]
  )

  return (
    <section className="grid gap-4">
      <JobCardRegister
        rows={jobCardRows}
        routeRows={[...asArray(productionControl.routeMasterRows), ...asArray(productionControl.jobReworkRouteRows)]}
        productionRows={asArray(productionControl.productionOutputRows)}
        finishDateRows={asArray(productionControl.productionDashboardRows)}
        floor={productionFloorCode}
        actionNeededCount={asArray(productionControl.allWorkOrderGaps).length}
        onOpenMasterReadiness={openMasterReadiness}
      />
      <SectionCard>
        <CardHeader>
          <CardTitle>Job Card Actions</CardTitle>
        </CardHeader>
        <CardContent className="max-w-2xl">
          <JobCardDispatchActionForm
            approver={signedInDispatchApprover}
            jobCards={readyJobCards}
            onSubmit={(body) => submitAction("dispatch-approval", body, { throwOnError: true })}
            productionFloorCode={productionFloorCode}
          />
        </CardContent>
      </SectionCard>
    </section>
  )
}

function MachineDetailPanel({
  productionControl,
}: {
  productionControl: DashboardPayload
}) {
  return (
    <>
      <MachinePlanningBoard
        rows={asArray(productionControl.machinePlanningRows)}
        plannedRows={asArray(productionControl.machinePlanDetailRows)}
      />
      <section className="grid gap-4">
        <DataRowsCard
          title="Machine Unavailable / Breakdown"
          rows={plannerPendingMachineIssueRows(
            asArray(productionControl.machineConstraintRows)
          )}
          empty="No machine issues saved yet"
        />
      </section>
    </>
  )
}

type ShopFloorStageId =
  | "raw_material_at_machine"
  | "setting"
  | "quality_approval"
  | "trial_pieces"
  | "trial_approval"
  | "operator_started"
  | "item_complete"

const shopFloorStages: Array<{
  id: ShopFloorStageId
  label: string
  role: string
  button: string
}> = [
  {
    id: "raw_material_at_machine",
    label: "Raw Material At The Machine",
    role: "Shop floor",
    button: "RM at machine",
  },
  {
    id: "setting",
    label: "Setting Done",
    role: "Assistant machinist",
    button: "Setting done",
  },
  {
    id: "quality_approval",
    label: "Quality Approval",
    role: "Quality",
    button: "Quality approved",
  },
  // Conventional units only (floorHasTrialPieces).
  {
    id: "trial_pieces",
    label: "20 Pcs Produced",
    role: "Machinist",
    button: "20 pcs produced",
  },
  {
    id: "trial_approval",
    label: "Quality Approval Of 20 Pcs",
    role: "Quality",
    button: "20 pcs OK",
  },
  {
    id: "operator_started",
    label: "Operator Assigned And Machine Started",
    role: "Machinist",
    button: "Start machine",
  },
]

type RoleTaskKind = "shopFloor" | "machinist" | "quality"

const roleTaskCopy: Record<RoleTaskKind, { title: string; empty: string }> = {
  shopFloor: {
    title: "Shop Floor Tasks",
    empty: "No raw-material placement tasks are pending.",
  },
  machinist: {
    title: "Machinist Tasks",
    empty: "No machinist tasks are pending.",
  },
  quality: {
    title: "Quality Control Tasks",
    empty:
      "No first-piece inspections or Quality downtime resumptions are pending.",
  },
}

function useProductionEmployeeDirectory(
  productionFloorCode?: ProductionFloorCode
) {
  const employeeMasterPage = usePostgresOperationalPage("/api/employee-master")
  const rows = useMemo(
    () => asArray(employeeMasterPage.data?.rows),
    [employeeMasterPage.data?.rows]
  )
  const floor = productionFloorCode ?? productionFloorFromLocation()
  const currentEmployeeCode = str(employeeMasterPage.data?.currentEmployeeCode)
  const accountName = str(employeeMasterPage.data?.currentUserName)
  const signedInPerformer = activeEmployeeForCode(rows, currentEmployeeCode) ??
    (accountName ? { code: "", name: accountName } : undefined)
  const workerOptions = useMemo(
    () => productionWorkerOptions(rows, floor),
    [floor, rows]
  )

  return {
    error: employeeMasterPage.error,
    loaded: employeeMasterPage.data !== undefined,
    signedInMachinist: signedInPerformer,
    signedInQuality: signedInPerformer,
    signedInShopFloor: signedInPerformer,
    signedInDispatchApprover: signedInPerformer,
    workerOptions,
  }
}

function ShopFloorStatusPanel({
  productionControl,
  submitAction,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const { signedInMachinist, signedInQuality, signedInShopFloor, workerOptions } =
    useProductionEmployeeDirectory()
  const productionFloorCode = productionFloorFromLocation()
  const productionSessionsPage = useConditionalRecords(
    `/api/production-sessions?floor=${encodeURIComponent(productionFloorCode)}&status=open&limit=500&conditional=1`
  )
  const openProductionSessions = useMemo(
    () => asArray(asRecord(productionSessionsPage.data).rows),
    [productionSessionsPage.data]
  )
  const [machineFilter, setMachineFilter] = useState("")
  const [locationFilter, setLocationFilter] = useState("")
  const [currentFilter, setCurrentFilter] = useState("")
  const [nextFilter, setNextFilter] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const plannedRows = asArray(productionControl.machinePlanDetailRows)
  const boardRows = useMemo(
    () =>
      machineBoardRows(
        asArray(productionControl.machinePlanningRows),
        plannedRows
      ),
    [plannedRows, productionControl.machinePlanningRows]
  )
  const productionCardRows = useMemo(
    () => asArray(productionControl.productionCardRows),
    [productionControl.productionCardRows]
  )
  const plannedByMachine = useMemo(
    () => groupPlannedRowsByMachine(plannedRows),
    [plannedRows]
  )
  const machineOptions = useMemo(
    () => plannedMachineOptions(plannedRows, boardRows),
    [boardRows, plannedRows]
  )
  const locationOptions = useMemo(
    () =>
      uniqueValues(
        boardRows
          .map(machineMasterLocationValue)
          .filter((value) => value !== "-")
      ),
    [boardRows]
  )
  const floorRows = useMemo(
    () =>
      boardRows
        .map((machineRow) => {
          const machine = machineValue(machineRow, "machine")
          const plans = plannedByMachine.get(machineKey(machine)) ?? []
          const current = currentShopFloorStatusItem(plans, productionCardRows)
          const next = nextShopFloorStatusItem(
            plans,
            current,
            productionCardRows
          )
          const openSession = current
            ? openProductionSessionForShopFloorItem(
                openProductionSessions,
                current
              )
            : undefined
          const actionNext = current ? undefined : next
          const status = shopFloorRowStatus(current, next, productionCardRows)
          return {
            machineRow,
            machine,
            location: machineMasterLocationValue(machineRow),
            current,
            next,
            actionNext,
            openSession,
            status,
          }
        })
        .filter(
          (row) =>
            typedFilterMatches(row.machine, machineFilter) &&
            typedFilterMatches(row.location, locationFilter) &&
            shopFloorItemMatchesFilter(row.current, currentFilter) &&
            shopFloorItemMatchesFilter(row.next, nextFilter) &&
            typedFilterMatches(row.status, statusFilter)
        ),
    [
      boardRows,
      currentFilter,
      locationFilter,
      machineFilter,
      nextFilter,
      openProductionSessions,
      plannedByMachine,
      productionCardRows,
      statusFilter,
    ]
  )
  const currentOptions = useMemo(
    () =>
      uniqueValues(
        floorRows.map((row) =>
          row.current ? shopFloorItemLabel(row.current) : "Empty"
        )
      ),
    [floorRows]
  )
  const nextOptions = useMemo(
    () =>
      uniqueValues(
        floorRows.map((row) =>
          row.next ? shopFloorItemLabel(row.next) : "No plan"
        )
      ),
    [floorRows]
  )
  const statusOptions = useMemo(
    () => uniqueValues(floorRows.map((row) => row.status)),
    [floorRows]
  )
  const currentCount = floorRows.filter((row) => row.current).length
  const nextCount = floorRows.filter((row) => row.next).length
  const waitingSetupCount = floorRows.filter(
    (row) => !row.current && row.next
  ).length

  async function saveStage(
    row: DashboardPayload,
    stage: ShopFloorStageId,
    extra: Record<string, unknown> = {}
  ) {
    const stageSpec = shopFloorStages.find((item) => item.id === stage)
    const payload = {
      jcNo: jobCardNumber(row),
      partCode: itemCode(row),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
      setupName: displayValue(row.setupName),
      machine: displayValue(row.machine),
      machineType: displayValue(row.machineType),
      productionFloorCode: normalizeProductionFloorCode(
        row.productionFloorCode ?? productionFloorFromLocation()
      ),
      stage,
      stageLabel: stageSpec?.label ?? "Item complete",
      role: stageSpec?.role ?? "Shop floor",
      doneBy: "",
      worker: "",
      remark: "",
      completedAt: new Date().toISOString(),
      ...extra,
    }
    await submitAction(
      "data-entry",
      {
        entryType: "shop_floor_status",
        key: dataEntryKey("shop_floor_status", payload),
        payload,
      },
      { throwOnError: true }
    )
  }

  async function saveSetupChecklistSession(
    row: DashboardPayload,
    session: DashboardPayload
  ) {
    const payload = setupChecklistSessionPayload(row, session)
    await submitAction("data-entry", {
      entryType: "setup_checklist_session",
      key: dataEntryKey("setup_checklist_session", payload),
      payload,
    })
  }

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Shop Floor Status</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <TrackingSummary
          tones={["brand", "positive", "information", "warning"]}
          items={[
            ["Machines", formatNumber(floorRows.length)],
            ["Current running", formatNumber(currentCount)],
            ["Next planned", formatNumber(nextCount)],
            ["Needs setup", formatNumber(waitingSetupCount)],
          ]}
        />
        <ExcelStyleFilters
          filters={[
            {
              id: "shop-floor-status-machine",
              label: "Machine No.",
              value: machineFilter,
              placeholder: "Type or select machine",
              options: machineOptions,
              onChange: setMachineFilter,
            },
            {
              id: "shop-floor-status-location",
              label: "Master Location",
              value: locationFilter,
              placeholder: "Type or select master location",
              options: locationOptions,
              onChange: setLocationFilter,
            },
            {
              id: "shop-floor-status-current",
              label: "Current Item",
              value: currentFilter,
              placeholder: "Type or select current item",
              options: currentOptions,
              onChange: setCurrentFilter,
            },
            {
              id: "shop-floor-status-next",
              label: "Next Item",
              value: nextFilter,
              placeholder: "Type or select next item",
              options: nextOptions,
              onChange: setNextFilter,
            },
            {
              id: "shop-floor-status-stage",
              label: "Status",
              value: statusFilter,
              placeholder: "Type or select status",
              options: statusOptions,
              onChange: setStatusFilter,
            },
          ]}
        />
        {floorRows.length ? (
          <div className="min-w-0 rounded-lg border">
            <OperationalTable containerClassName="max-h-[72vh]">
              <TableHeader className="sticky top-0 z-10 bg-background">
                <TableRow>
                  <TableHead className="min-w-32">Machine No.</TableHead>
                  <TableHead className="min-w-36">Master Location</TableHead>
                  <TableHead className="min-w-64">
                    Current Item Running
                  </TableHead>
                  <TableHead className="min-w-64">Next Item Planned</TableHead>
                  <TableHead className="min-w-80">Status / Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {floorRows.map((row) => (
                  <TableRow
                    key={row.machine}
                    className={
                      !row.current && row.next
                        ? "bg-[var(--color-warning-bg)]"
                        : ""
                    }
                  >
                    <TableCell className="align-middle">
                      <div className="font-semibold">{row.machine}</div>
                      <div className="text-xs text-muted-foreground">
                        {machineValue(row.machineRow, "machineType")}
                      </div>
                    </TableCell>
                    <TableCell className="align-middle text-sm">
                      {row.location}
                    </TableCell>
                    <TableCell className="align-middle">
                      {row.current ? (
                        <ShopFloorItemSummary
                          row={row.current}
                          tone="current"
                          productionCardRows={productionCardRows}
                        />
                      ) : (
                        <EmptyShopFloorSlot
                          label={
                            row.next
                              ? shopFloorStageIdsForMachine(row.next.machineType).includes("setting")
                                ? "Setup Required"
                                : pendingTaskLabel(row.next)
                              : "No Running Item"
                          }
                          compact
                        />
                      )}
                    </TableCell>
                    <TableCell className="align-middle">
                      {row.next ? (
                        <ShopFloorItemSummary row={row.next} tone="next" />
                      ) : (
                        <EmptyShopFloorSlot label="No Next Plan" compact />
                      )}
                    </TableCell>
                    <TableCell
                      className="align-middle"
                      data-filter-value={row.status}
                    >
                      {row.current ? (
                        row.openSession ? (
                          <Button asChild size="sm" variant="outline">
                            <Link
                              href={productionSessionDetailHref(
                                productionFloorCode,
                                str(row.openSession.id)
                              )}
                            >
                              <Activity className="size-4" />
                              {displayValue(row.openSession.sessionReference)}
                            </Link>
                          </Button>
                        ) : (
                          <StatusBadge value="No open session" />
                        )
                      ) : (
                        <ShopFloorRowAction
                          next={row.actionNext}
                          signedInMachinist={signedInMachinist}
                          signedInQuality={signedInQuality}
                          signedInShopFloor={signedInShopFloor}
                          onSaveStage={saveStage}
                          onSaveSetupChecklistSession={
                            saveSetupChecklistSession
                          }
                          setupChecklistMasters={asArray(
                            productionControl.setupChecklistMasterRows
                          )}
                          setupChecklistSessions={asArray(
                            productionControl.setupChecklistSessionRows
                          )}
                          workerOptions={workerOptions}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          </div>
        ) : (
          <EmptyRowsMessage>
            No Machines Match The Current Filter
          </EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function RoleTaskPanel({
  productionControl,
  submitAction,
  openDataEntry,
  enableFirstPieceInspection = false,
  onStartFirstPieceInspection,
  role,
}: {
  productionControl: DashboardPayload
  submitAction: SubmitAction
  openDataEntry?: (
    entryType: string,
    defaults?: Record<string, unknown>
  ) => void
  enableFirstPieceInspection?: boolean
  onStartFirstPieceInspection?: () => void
  role: RoleTaskKind
}) {
  const { signedInMachinist, signedInQuality, signedInShopFloor, workerOptions } =
    useProductionEmployeeDirectory()
  const copy = enableFirstPieceInspection
    ? {
        title: "First Piece Inspection",
        empty: "No first-piece inspection tasks are pending.",
      }
    : roleTaskCopy[role]
  const queueRows = useMemo(
    () => shopFloorQueueRows(productionControl),
    [productionControl]
  )
  const productionFloorCode = productionFloorFromLocation()
  const productionSessionsPage = useConditionalRecords(
    role === "quality"
      ? `/api/production-sessions?floor=${encodeURIComponent(productionFloorCode)}&status=open&limit=500&conditional=1`
      : null
  )
  const roleRows = useMemo(
    () => queueRows.filter((row) => roleTaskMatches(row, role)),
    [queueRows, role]
  )
  const downtimeRestartTasks = useMemo(
    () =>
      qualityDowntimeRestartTasks(asArray(productionSessionsPage.data?.rows)),
    [productionSessionsPage.data?.rows]
  )
  const pendingTaskCount = roleRows.length + downtimeRestartTasks.length
  // Shop floor also owns the end-of-shift idle-operator task.
  const shiftQueues = role === "shopFloor"
  const idleOperators = useShiftIdleOperators(shiftQueues, productionFloorCode)
  const [shopFloorQueue, setShopFloorQueue] = useState<
    "material" | "idle" | "completed"
  >("material")
  const taskQueue = shiftQueues ? shopFloorQueue : "material"
  const taskMachines = uniqueValues([
    ...roleRows.map((row) => row.machine),
    ...downtimeRestartTasks.map((task) => task.machineNumber),
  ])
  async function saveStage(
    row: DashboardPayload,
    stage: ShopFloorStageId,
    extra: Record<string, unknown> = {}
  ) {
    const stageSpec = shopFloorStages.find((item) => item.id === stage)
    const payload = {
      jcNo: jobCardNumber(row),
      partCode: itemCode(row),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
      setupName: displayValue(row.setupName),
      machine: displayValue(row.machine),
      machineType: displayValue(row.machineType),
      productionFloorCode: normalizeProductionFloorCode(
        row.productionFloorCode ?? productionFloorFromLocation()
      ),
      stage,
      stageLabel: stageSpec?.label ?? "Item complete",
      role: stageSpec?.role ?? "Shop floor",
      doneBy: "",
      worker: "",
      remark: "",
      completedAt: new Date().toISOString(),
      ...extra,
    }
    await submitAction(
      "data-entry",
      {
        entryType: "shop_floor_status",
        key: dataEntryKey("shop_floor_status", payload),
        payload,
      },
      { throwOnError: true }
    )
  }

  async function saveFirstPieceReport(
    row: DashboardPayload,
    report: DashboardPayload
  ) {
    const payload = {
      ...report,
      jcNo: jobCardNumber(row),
      partCode: itemCode(row),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
      setupName: displayValue(row.setupName),
      machine: displayValue(row.machine),
      machineType: displayValue(row.machineType),
      productionFloorCode: normalizeProductionFloorCode(
        row.productionFloorCode ?? productionFloorFromLocation()
      ),
    }
    await submitAction("data-entry", {
      entryType: "first_piece_inspection_report",
      key: dataEntryKey("first_piece_inspection_report", payload),
      payload,
    })
  }
  async function saveSetupChecklistSession(
    row: DashboardPayload,
    session: DashboardPayload
  ) {
    const payload = setupChecklistSessionPayload(row, session)
    await submitAction("data-entry", {
      entryType: "setup_checklist_session",
      key: dataEntryKey("setup_checklist_session", payload),
      payload,
    })
  }

  return (
    <section className="grid gap-4">
      <SectionCard>
        <CardHeader>
          <CardTitle>{copy.title}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {shiftQueues ? (
            <nav
              className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1"
              aria-label="Shop floor task queues"
            >
              {(
                [
                  ["material", "Raw material at machine", pendingTaskCount],
                  [
                    "idle",
                    "Operators without a machine",
                    idleOperators.pendingCount,
                  ],
                  ["completed", "Completed", null],
                ] as const
              ).map(([key, label, count]) => (
                <Button
                  className="shrink-0"
                  key={key}
                  type="button"
                  size="sm"
                  variant={taskQueue === key ? "default" : "ghost"}
                  aria-pressed={taskQueue === key}
                  onClick={() => setShopFloorQueue(key)}
                >
                  {label}
                  {count === null ? null : (
                    <span className="text-xs tabular-nums opacity-80">
                      {count}
                    </span>
                  )}
                </Button>
              ))}
            </nav>
          ) : null}
          {taskQueue !== "material" ? (
            <ShiftIdleOperatorsQueue
              data={idleOperators}
              view={taskQueue === "idle" ? "pending" : "completed"}
              workerOptions={workerOptions.filter(({ unit }) => !unit)}
            />
          ) : null}
          {taskQueue === "material" && role === "quality" ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const params = new URLSearchParams({
                    floor: productionFloorFromLocation(),
                  })
                  window.location.assign(
                    `/dashboard/first-piece-inspection?${params.toString()}`
                  )
                }}
              >
                <ListChecks className="size-4" />
                First Piece Inspection
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const params = new URLSearchParams({
                    floor: productionFloorFromLocation(),
                    returnTab: "qualityControlTasksTab",
                  })
                  window.location.assign(
                    `/dashboard/hourly-quality-check?${params.toString()}`
                  )
                }}
              >
                <Gauge className="size-4" />
                Hourly Quality Check
              </Button>
              <Button asChild type="button" size="sm">
                <Link
                  href={`/dashboard/production-sessions?${new URLSearchParams({
                    floor: productionFloorCode,
                  }).toString()}`}
                >
                  <Activity className="size-4" />
                  Open Production Sessions
                </Link>
              </Button>
            </div>
          ) : null}
          {taskQueue === "material" && role !== "quality" ? (
            <Button
              type="button"
              className="h-11 w-fit"
              onClick={() => {
                const params = new URLSearchParams({
                  floor: productionFloorCode,
                })
                window.location.assign(
                  `/dashboard/production-sessions?${params.toString()}`
                )
              }}
            >
              <Activity className="size-4" />
              Open Production Sessions
            </Button>
          ) : null}
          {taskQueue === "material" ? (
            <>
          <TrackingSummary
            tones={["warning", "brand", "information"]}
            items={[
              ["Pending", formatNumber(pendingTaskCount)],
              ["Machines", formatNumber(taskMachines.length)],
              [
                "Locations",
                formatNumber(
                  uniqueValues(
                    roleRows
                      .map((row) => row.location)
                      .filter((value) => value !== "-")
                  ).length
                ),
              ],
            ]}
          />
          {pendingTaskCount ? (
            <div className="min-w-0 rounded-lg border">
              <OperationalTable containerClassName="max-h-[72vh]">
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="min-w-32">Machine No.</TableHead>
                    <TableHead className="min-w-36">Master Location</TableHead>
                    <TableHead className="min-w-72">Item Setup</TableHead>
                    <TableHead className="min-w-52">Pending Task</TableHead>
                    <TableHead className="min-w-80">Entry</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {downtimeRestartTasks.map((task) => (
                    <TableRow key={`quality-downtime-${task.eventId}`}>
                      <TableCell className="align-middle">
                        <div className="font-semibold">
                          {task.machineNumber || "-"}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {task.sessionReference || "Production session"}
                        </div>
                      </TableCell>
                      <TableCell className="align-middle text-sm">
                        Production Session
                      </TableCell>
                      <TableCell className="align-middle">
                        <div className="font-medium">
                          {task.partCode || "-"}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Job {task.jobCardNumber || "-"} · Setup{" "}
                          {task.setupNumber || "-"}
                        </div>
                      </TableCell>
                      <TableCell className="align-middle">
                        <StatusBadge value="Resume Production" tone="warning" />
                        <div className="mt-1 text-xs text-muted-foreground">
                          {task.reasonName}
                          {task.startedAt
                            ? ` · ${formatIstDateTime(task.startedAt)}`
                            : ""}
                        </div>
                      </TableCell>
                      <TableCell className="align-middle">
                        <Button asChild type="button" size="sm">
                          <Link
                            href={`/dashboard/production-sessions?${new URLSearchParams(
                              {
                                floor: productionFloorCode,
                                session: task.sessionId,
                              }
                            ).toString()}`}
                          >
                            <Activity className="size-4" />
                            Resume Production
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {roleRows.map((row) => (
                    <TableRow
                      key={`${row.machine}-${shopFloorPlanKey(row.next)}`}
                    >
                      <TableCell className="align-middle">
                        <div className="font-semibold">{row.machine}</div>
                        <div className="text-xs text-muted-foreground">
                          {machineValue(row.machineRow, "machineType")}
                        </div>
                      </TableCell>
                      <TableCell className="align-middle text-sm">
                        {row.location}
                      </TableCell>
                      <TableCell className="align-middle">
                        <ShopFloorItemSummary
                          row={row.next}
                          tone="next"
                          forQuality={role === "quality"}
                        />
                      </TableCell>
                      <TableCell className="align-middle">
                        <StatusBadge value={pendingTaskLabel(row.next)} />
                      </TableCell>
                      <TableCell className="align-middle">
                        {onStartFirstPieceInspection &&
                        nextShopFloorStage(row.next)?.id === "quality_approval" ? (
                          <div className="grid justify-items-start gap-2">
                            <LastStepDone row={row.next} />
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => onStartFirstPieceInspection()}
                            >
                              <CheckCircle2 className="size-4" />
                              Open First Piece Report
                            </Button>
                          </div>
                        ) : (
                          <ShopFloorRowAction
                            next={row.next}
                            onSaveStage={saveStage}
                            onSendBack={
                              role === "quality"
                                ? (taskRow, extra) =>
                                    saveSendBackForResetting(
                                      submitAction,
                                      taskRow,
                                      extra
                                    )
                                : undefined
                            }
                            onSaveFirstPieceReport={
                              enableFirstPieceInspection
                                ? saveFirstPieceReport
                                : undefined
                            }
                            inspectionMasters={
                              enableFirstPieceInspection
                                ? combinedQualityInspectionMasterRows(
                                    productionControl
                                  )
                                : []
                            }
                            setupChecklistMasters={asArray(
                              productionControl.setupChecklistMasterRows
                            )}
                            setupChecklistSessions={asArray(
                              productionControl.setupChecklistSessionRows
                            )}
                            signedInMachinist={signedInMachinist}
                            signedInQuality={signedInQuality}
                            signedInShopFloor={signedInShopFloor}
                            workerOptions={workerOptions}
                            onSaveSetupChecklistSession={
                              saveSetupChecklistSession
                            }
                            openDataEntry={openDataEntry}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </OperationalTable>
            </div>
          ) : (
            <EmptyRowsMessage>{copy.empty}</EmptyRowsMessage>
          )}
            </>
          ) : null}
        </CardContent>
      </SectionCard>
      {enableFirstPieceInspection ? (
        <>
          <DataRowsCard
            title="First Piece Inspection Reports"
            rows={asArray(productionControl.firstPieceInspectionReportRows)}
            empty="No first-piece reports saved yet"
          />
          <DataRowsCard
            title="Quality Inspection Parameter Master"
            rows={combinedQualityInspectionMasterRows(productionControl).filter(row => !row.reworkJobCardNumber)}
            empty="No quality inspection parameters saved yet"
          />
        </>
      ) : null}
    </section>
  )
}

function FirstPieceInspectionPanel({
  tasks,
  productionControl,
  submitAction,
  openDataEntry,
  onTaskComplete,
}: {
  tasks: DashboardPayload[]
  productionControl: DashboardPayload
  submitAction: SubmitAction
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
  onTaskComplete: (row: DashboardPayload) => void
}) {
  const { signedInQuality } = useProductionEmployeeDirectory()
  const masters = combinedQualityInspectionMasterRows(productionControl)
  const [expandedTaskKey, setExpandedTaskKey] = useState<string | null>(null)
  const defaultExpandedTaskKey = tasks[0] ? shopFloorPlanKey(tasks[0]) : ""
  const activeExpandedTaskKey = expandedTaskKey ?? defaultExpandedTaskKey

  async function saveStage(
    row: DashboardPayload,
    stage: ShopFloorStageId,
    extra: Record<string, unknown> = {}
  ) {
    const stageSpec = shopFloorStages.find((item) => item.id === stage)
    const payload = {
      jcNo: jobCardNumber(row),
      partCode: itemCode(row),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
      setupName: displayValue(row.setupName),
      machine: displayValue(row.machine),
      machineType: displayValue(row.machineType),
      stage,
      stageLabel: stageSpec?.label ?? "Item complete",
      role: stageSpec?.role ?? "Shop floor",
      doneBy: "",
      worker: "",
      remark: "",
      completedAt: new Date().toISOString(),
      ...extra,
    }
    await submitAction(
      "data-entry",
      {
        entryType: "shop_floor_status",
        key: dataEntryKey("shop_floor_status", payload),
        payload,
      },
      { throwOnError: true }
    )
    if (stage === "quality_approval") onTaskComplete(row)
  }

  async function saveFirstPieceReport(
    row: DashboardPayload,
    report: DashboardPayload
  ) {
    const payload = {
      ...report,
      jcNo: jobCardNumber(row),
      partCode: itemCode(row),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
      setupName: displayValue(row.setupName),
      machine: displayValue(row.machine),
      machineType: displayValue(row.machineType),
      productionFloorCode: normalizeProductionFloorCode(
        row.productionFloorCode ?? productionFloorFromLocation()
      ),
    }
    await submitAction("data-entry", {
      entryType: "first_piece_inspection_report",
      key: dataEntryKey("first_piece_inspection_report", payload),
      payload,
    })
  }
  return (
    <section className="grid min-w-0 gap-4">
      <SectionCard
        aria-labelledby="first-piece-open-reports-title"
        id="first-piece-open-reports"
      >
        <CardHeader>
          <CardTitle id="first-piece-open-reports-title">
            Open First-Piece Reports
          </CardTitle>
          <CardDescription>
            Reports Stay On This Page Until Quality Approval Is Done. Partially
            Completed Readings Are Saved Automatically In This Browser.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {tasks.length ? (
            <div className="min-w-0 rounded-md border">
              <OperationalTable>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-14"></TableHead>
                    <TableHead>Item</TableHead>
                    <TableHead>Job Card</TableHead>
                    <TableHead className="hidden @3xl/main:table-cell">
                      Machine
                    </TableHead>
                    <TableHead className="hidden @4xl/main:table-cell">
                      Setup
                    </TableHead>
                    <TableHead className="hidden @5xl/main:table-cell">
                      Option
                    </TableHead>
                    <TableHead className="hidden @6xl/main:table-cell">
                      Task Assigned
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tasks.map((task) => {
                    const taskKey = shopFloorPlanKey(task)
                    const expanded = activeExpandedTaskKey === taskKey
                    return (
                      <Fragment key={taskKey}>
                        <TableRow
                          className="cursor-pointer"
                          onClick={() =>
                            setExpandedTaskKey(expanded ? "" : taskKey)
                          }
                        >
                          <TableCell>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="size-10 p-0"
                              aria-label={
                                expanded ? "Collapse Report" : "Expand Report"
                              }
                            >
                              {expanded ? (
                                <ChevronDown className="size-4" />
                              ) : (
                                <ChevronRight className="size-4" />
                              )}
                            </Button>
                          </TableCell>
                          <TableCell className="font-medium">
                            {itemCode(task)}
                          </TableCell>
                          <TableCell>{jobCardNumber(task)}</TableCell>
                          <TableCell className="hidden @3xl/main:table-cell">
                            {displayValue(task.machine)}
                          </TableCell>
                          <TableCell className="hidden @4xl/main:table-cell">
                            {displayValue(task.setupNo)}
                          </TableCell>
                          <TableCell className="hidden @5xl/main:table-cell">
                            {displayValue(task.optionNumber)}
                          </TableCell>
                          <TableCell className="hidden @6xl/main:table-cell">
                            {displayValue(task.shopFloorUpdatedAt)}
                          </TableCell>
                        </TableRow>
                        {expanded ? (
                          <TableRow>
                            <TableCell
                              colSpan={7}
                              className="bg-muted/15 p-2 @2xl/main:p-4"
                            >
                              <ShopFloorRowAction
                                next={task}
                                onSaveStage={saveStage}
                                onSendBack={async (row, extra) => {
                                  await saveSendBackForResetting(
                                    submitAction,
                                    row,
                                    extra
                                  )
                                  onTaskComplete(row)
                                }}
                                onSaveFirstPieceReport={saveFirstPieceReport}
                                inspectionMasters={masters}
                                signedInQuality={signedInQuality}
                                openDataEntry={openDataEntry}
                              />
                            </TableCell>
                          </TableRow>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </TableBody>
              </OperationalTable>
            </div>
          ) : (
            <EmptyRowsMessage>
              Start A Quality Approval Task From The Quality Control Tab To Open
              Its First-Piece Report Here.
            </EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
    </section>
  )
}

function useFirstPieceReportViews(productionFloorCode: ProductionFloorCode) {
  const { state } = useDashboardDelivery({ floor: productionFloorCode })
  const dashboardPayload = dashboardPayloadFromState(state.data ?? undefined)
  const payload = useMemo(
    () =>
      state.data === null
        ? ({} as DashboardPayload)
        : dashboardPayloadForProductionFloor(
            dashboardPayload,
            productionFloorCode
          ),
    [dashboardPayload, productionFloorCode, state.data]
  )
  const productionControl = asRecord(payload.productionControl)
  const reportRows = asArray(productionControl.firstPieceInspectionReportRows)
  const reports = useMemo(
    () => reportRows.map(firstPieceReportView),
    [reportRows]
  )

  return {
    error: state.request === "error",
    loading: state.data === null && state.request !== "error",
    reportRows,
    reports,
  }
}

function FirstPieceInspectionReportsShell({
  productionFloorCode,
}: {
  productionFloorCode: ProductionFloorCode
}) {
  const { error, loading, reports } =
    useFirstPieceReportViews(productionFloorCode)

  return (
    <section className="grid w-full min-w-0 gap-4 text-foreground">
      <PageHeader
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={firstPieceInspectionHref(productionFloorCode)}>
                <ArrowLeft className="size-4" />
                Open Reports
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link
                href={dashboardTabHref(
                  "qualityControlTasksTab",
                  productionFloorCode
                )}
              >
                <LayoutDashboard className="size-4" />
                Quality Control
              </Link>
            </Button>
          </>
        }
        description="Review completed first-piece inspections and open each report on its own page."
        title="Saved First-Piece Reports"
      />
      {loading ? <DashboardLoadingSkeleton cards={0} /> : null}
      {error ? (
        <DashboardErrorState
          description="Refresh the page and try again."
          title="First-piece reports could not be loaded"
        />
      ) : null}
      {!loading && !error ? (
        <SavedFirstPieceReports
          productionFloorCode={productionFloorCode}
          reports={reports}
        />
      ) : null}
    </section>
  )
}

function FirstPieceInspectionReportShell({
  productionFloorCode,
  reportId,
}: {
  productionFloorCode: ProductionFloorCode
  reportId: string
}) {
  const { error, loading, reportRows, reports } =
    useFirstPieceReportViews(productionFloorCode)
  const report = reports.find(
    (candidate) => candidate.id.toLowerCase() === reportId.toLowerCase()
  )
  const rawReport = report ? reportRows[reports.indexOf(report)] : undefined

  return (
    <section className="grid w-full min-w-0 gap-4 text-foreground">
      <PageHeader
        actions={
          <Button asChild variant="outline">
            <Link href={firstPieceReportsHref(productionFloorCode)}>
              <ArrowLeft className="size-4" />
              Saved Reports
            </Link>
          </Button>
        }
        description="Review results or correct saved readings with a reason."
        title="First-Piece Inspection Report"
      />
      {loading ? <DashboardLoadingSkeleton cards={0} /> : null}
      {error ? (
        <DashboardErrorState
          description="Refresh the page and try again."
          title="The first-piece report could not be loaded"
        />
      ) : null}
      {!loading && !error && report && rawReport ? (
        <FirstPieceInspectionReport
          productionFloorCode={productionFloorCode}
          rawReport={rawReport}
          report={report}
        />
      ) : null}
      {!loading && !error && !report ? (
        <SectionCard>
          <CardContent>
            <EmptyRowsMessage>
              This First-Piece Inspection Report Could Not Be Found.
            </EmptyRowsMessage>
          </CardContent>
        </SectionCard>
      ) : null}
    </section>
  )
}

function SavedFirstPieceReports({
  productionFloorCode,
  reports,
}: {
  productionFloorCode: ProductionFloorCode
  reports: FirstPieceReportView[]
}) {
  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Saved First Piece Inspection Reports</CardTitle>
        <CardDescription>
          Review The Recorded Dimensions And Five Readings For Each Inspection.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {reports.length ? (
          <OperationalTable
            containerClassName="rounded-md border"
            filterStorageKey="first-piece-inspection-reports"
          >
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">Report</TableHead>
                <TableHead>Job Card</TableHead>
                <TableHead>Part Number</TableHead>
                <TableHead>Machine</TableHead>
                <TableHead>Option / Setup</TableHead>
                <TableHead>Inspected At</TableHead>
                <TableHead>Inspected By</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Remark</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map((report) => (
                <TableRow key={report.id}>
                  <TableCell>
                    <Button asChild className="h-9 gap-1 px-2" variant="ghost">
                      <Link
                        href={firstPieceReportHref(
                          productionFloorCode,
                          report.id
                        )}
                      >
                        <Eye className="size-4" />
                        View
                      </Link>
                    </Button>
                  </TableCell>
                  <TableCell className="font-medium">
                    {report.jobCardNumber || "-"}
                  </TableCell>
                  <TableCell>{report.partCode || "-"}</TableCell>
                  <TableCell>{report.machineNumber || "-"}</TableCell>
                  <TableCell>
                    {report.optionNumber || "-"} / {report.setupNumber || "-"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {report.inspectedAt
                      ? formatIstDateTime(report.inspectedAt)
                      : "-"}
                  </TableCell>
                  <TableCell>{report.approvedBy || "-"}</TableCell>
                  <TableCell>
                    <StatusBadge value={report.status} />
                  </TableCell>
                  <TableCell>{report.remark || "-"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        ) : (
          <EmptyRowsMessage>No First-Piece Reports Saved Yet</EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function FirstPieceInspectionReport({
  productionFloorCode,
  rawReport,
  report: savedReport,
}: {
  productionFloorCode: ProductionFloorCode
  rawReport: DashboardPayload
  report: FirstPieceReportView
}) {
  const [localReport, setLocalReport] = useState<DashboardPayload | null>(null)
  const report = localReport ? firstPieceReportView(localReport) : savedReport
  const [editing, setEditing] = useState(false)
  const [readings, setReadings] = useState(() =>
    savedReport.dimensions.map((dimension) => [...dimension.readings])
  )
  const [remark, setRemark] = useState(savedReport.remark)
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<ActionStatus>(null)
  const source = localReport ?? rawReport
  const sourceDimensions = asArray(source.dimensions)
  const changed =
    remark !== report.remark ||
    readings.some((row, index) =>
      row.some(
        (value, piece) => value !== report.dimensions[index]?.readings[piece]
      )
    )
  const canSave =
    reason.trim() &&
    changed &&
    readings.length > 0 &&
    readings.every(
      (row) => row.length >= 5 && row.slice(0, 5).every((value) => value.trim())
    )

  async function saveCorrection() {
    if (!canSave || saving) return
    const payload = {
      ...source,
      correctionReason: reason.trim(),
      dimensions: sourceDimensions.map((dimension, index) => ({
        ...dimension,
        readings:
          readings[index]?.map((value) => optionalNumber(value) ?? value) ?? [],
      })),
      notes: remark,
      remark,
      productionFloorCode,
    }
    setSaving(true)
    setStatus(null)
    try {
      await savePostgresDashboardEntry("first_piece_inspection_report", payload)
      setLocalReport({
        ...payload,
        correctionHistory: [
          ...asArray(source.correctionHistory),
          { at: new Date().toISOString(), reason: reason.trim() },
        ],
      })
      setEditing(false)
      setReason("")
      setStatus({
        tone: "default",
        message: "First-piece report correction saved.",
      })
    } catch (error) {
      setStatus({
        tone: "destructive",
        message:
          error instanceof Error
            ? error.message
            : "Correction could not be saved.",
      })
    } finally {
      setSaving(false)
    }
  }
  const overallResult = report.result
  const history = asArray(source.correctionHistory)

  return (
    <div className="grid min-w-0 gap-4">
      <SectionCard>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                {report.machineNumber || "Machine"} ·{" "}
                {report.partCode || "Part"}
              </CardTitle>
              <CardDescription>
                Five-piece readings captured during first-piece approval.
              </CardDescription>
            </div>
            <StatusBadge
              tone={
                overallResult === "Not OK"
                  ? "danger"
                  : overallResult === "OK"
                    ? "positive"
                    : "neutral"
              }
              value={overallResult}
            />
            {!editing ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setReadings(
                    report.dimensions.map((dimension) => [
                      ...dimension.readings,
                    ])
                  )
                  setRemark(report.remark)
                  setStatus(null)
                  setEditing(true)
                }}
              >
                <Pencil className="size-4" /> Correct report
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <TileField label="Job Card" value={report.jobCardNumber} />
          <TileField label="Part Number" value={report.partCode} />
          <TileField label="Machine" value={report.machineNumber} />
          <TileField
            label="Option / Setup"
            value={`${report.optionNumber || "-"} / ${report.setupNumber || "-"}`}
          />
          <TileField
            label="Inspected At"
            value={
              report.inspectedAt ? formatIstDateTime(report.inspectedAt) : "-"
            }
          />
          <TileField label="Inspected By" value={report.approvedBy} />
          <TileField label="Approval Status" value={report.status} />
          <TileField label="Remark" value={report.remark} />
        </CardContent>
      </SectionCard>

      {editing ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Correction details</CardTitle>
            <CardDescription>
              Change the saved readings or remark, then explain why.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <LabeledInput
              label="Report remark"
              value={remark}
              onChange={setRemark}
            />
            <LabeledInput
              label="Reason for edit"
              value={reason}
              onChange={setReason}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={!canSave || saving}
                onClick={saveCorrection}
              >
                {saving ? "Saving…" : "Save correction"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </SectionCard>
      ) : null}
      {status ? (
        <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
      ) : null}

      <SectionCard>
        <CardHeader>
          <CardTitle>Dimension Results</CardTitle>
          <CardDescription>
            Each piece is evaluated against its saved tolerance. An
            out-of-tolerance reading and its full row turn red.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {report.dimensions.length ? (
            <OperationalTable
              containerClassName="rounded-md border"
              excelFilters={false}
            >
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Parameter</TableHead>
                  <TableHead>Specification</TableHead>
                  <TableHead>Tolerance</TableHead>
                  {Array.from({ length: 5 }, (_, reading) => (
                    <TableHead key={reading}>Piece {reading + 1}</TableHead>
                  ))}
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.dimensions.map((dimension, dimensionIndex) => {
                  const rowToneClass =
                    dimension.result === "Not OK"
                      ? "bg-[var(--color-danger-bg)] hover:bg-[var(--color-danger-bg)]"
                      : dimension.result === "OK"
                        ? "bg-[var(--color-positive-bg)] hover:bg-[var(--color-positive-bg)]"
                        : ""
                  return (
                    <TableRow
                      className={rowToneClass}
                      key={`${dimension.code}-${dimension.name}-${dimensionIndex}`}
                    >
                      <TableCell className="font-medium">
                        {dimension.code || "-"}
                      </TableCell>
                      <TableCell>{dimension.name || "-"}</TableCell>
                      <TableCell>{dimension.specification || "-"}</TableCell>
                      <TableCell>{dimension.tolerance || "-"}</TableCell>
                      {Array.from({ length: 5 }, (_, reading) => {
                        const value = dimension.readings[reading] || "-"
                        const result = dimension.readingResults[reading]
                        return (
                          <TableCell
                            className="text-right tabular-nums"
                            key={reading}
                          >
                            {editing ? (
                              <FirstPieceReadingControl
                                master={
                                  sourceDimensions[dimensionIndex] ?? {
                                    inputType: dimension.inputType,
                                  }
                                }
                                value={
                                  readings[dimensionIndex]?.[reading] ?? ""
                                }
                                onChange={(nextValue) =>
                                  setReadings((current) =>
                                    current.map((row, rowIndex) =>
                                      rowIndex === dimensionIndex
                                        ? row.map((entry, pieceIndex) =>
                                            pieceIndex === reading
                                              ? nextValue
                                              : entry
                                          )
                                        : row
                                    )
                                  )
                                }
                              />
                            ) : result === "Not OK" ? (
                              <StatusBadge
                                aria-label={`Piece ${reading + 1}: ${value}, out of tolerance`}
                                className="ml-auto"
                                tone="danger"
                                value={value}
                              />
                            ) : (
                              value
                            )}
                          </TableCell>
                        )
                      })}
                      <TableCell>
                        <StatusBadge
                          tone={
                            dimension.result === "Not OK"
                              ? "danger"
                              : dimension.result === "OK"
                                ? "positive"
                                : "warning"
                          }
                          value={dimension.result}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="text-right" colSpan={9}>
                    Overall Result
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={
                        overallResult === "Not OK"
                          ? "danger"
                          : overallResult === "OK"
                            ? "positive"
                            : "warning"
                      }
                      value={overallResult}
                    />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </OperationalTable>
          ) : (
            <EmptyRowsMessage>
              This Legacy Report Has No Saved Dimension Readings.
            </EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
      {history.length ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Correction history</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {history.map((entry, index) => (
              <div className="rounded-md border p-3" key={index}>
                {str(entry.at) ? `${formatIstDateTime(str(entry.at))} · ` : ""}
                {displayValue(entry.reason)}
              </div>
            ))}
          </CardContent>
        </SectionCard>
      ) : null}
    </div>
  )
}

function shopFloorToolingLabel(row: DashboardPayload) {
  const items = asArray(row.toolingItems)
  const labels = items.length
    ? items.map((item) =>
        [str(item.assetCode), str(item.makeModel)].filter(Boolean).join(" · ")
      )
    : Array.isArray(row.requiredToolingCodes)
      ? row.requiredToolingCodes.map(str)
      : []
  return labels.join(", ") || "None"
}

// Forging Setup 1 only: the tools of Setup 2, for identification and planning.
function setupTwoToolingLabel(row: DashboardPayload) {
  if (!Array.isArray(row.setupTwoTooling)) return ""
  return row.setupTwoTooling.map(str).join(", ") || "Not entered in Tooling Master"
}

// A tool the unit makes itself: one Job Card makes it, the others wait for it or use it.
function inHouseToolText(row: DashboardPayload, item: DashboardPayload) {
  if (item.makeHere)
    return "MAKE THIS TOOL during this setting, it is not in stock"
  const jobCard = str(item.madeInJobCard)
  if (!jobCard) return "Being made in-house, not in stock yet"
  if (item.made)
    return jobCard === str(row.jcNo)
      ? "Made in this Job Card, not marked yet"
      : `Use the tool made in Job Card ${jobCard}, not marked yet`
  return jobCard === str(row.jcNo)
    ? "WAIT, do not make it. Another setup of this Job Card makes this tool"
    : `WAIT, do not make it. This tool is for Job Card ${jobCard} to make`
}

// One line per tool: old code, new number and rack of the one piece to pick up.
// Tools without an old marking keep their size/type instead.
function shopFloorToolingLines(row: DashboardPayload) {
  const items = asArray(row.toolingItems)
  if (!items.length) return [shopFloorToolingLabel(row)]
  return items.map((item) => {
    if (item.beingMade)
      return [str(item.assetCode), str(item.makeModel), inHouseToolText(row, item)]
        .filter(Boolean)
        .join(" · ")
    const pieces = asArray(item.pieces)
    const rack = (piece: DashboardPayload) =>
      str(piece.rack) ? `Rack ${str(piece.rack)}` : "Rack not entered"
    if (pieces.some((piece) => str(piece.oldCode)))
      return pieces
        .map((piece) =>
          [
            str(piece.oldCode) ? `Old code ${str(piece.oldCode)}` : "",
            str(item.assetCode),
            rack(piece),
          ]
            .filter(Boolean)
            .join(" · ")
        )
        .join(" or ")
    return [
      str(item.assetCode),
      str(item.makeModel),
      item.allInUse ? "All pieces in use" : pieces.map(rack).join(" or "),
    ]
      .filter(Boolean)
      .join(" · ")
  })
}

function ShopFloorItemSummary({
  row,
  tone,
  compact = false,
  forQuality = false,
  productionCardRows = [],
}: {
  row: DashboardPayload
  tone: "current" | "next"
  compact?: boolean
  // Quality needs only the job line, the measuring program and the weight per piece.
  forQuality?: boolean
  productionCardRows?: DashboardPayload[]
}) {
  const statusLabel =
    tone === "current"
      ? shopFloorCurrentStatusLabel(row, productionCardRows)
      : shopFloorWorkflowLabel(row) || "Planned"
  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="text-sm font-medium text-foreground">
          {itemCode(row)}
        </span>
        <StatusBadge value={statusLabel} />
        <span>{jobCardNumber(row)}</span>
        <span>RM PO: {displayValue(row.rmPoNo)}</span>
        <span>FG PO: {displayValue(row.fgPoNo)}</span>
        <span>Setup {displayValue(row.setupNo)}</span>
        <span>Option {displayValue(row.optionNumber)}</span>
        <span>Rm: {displayValue(row.rmStatus)}</span>
      </div>
    )
  }
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{itemCode(row)}</span>
        <StatusBadge value={statusLabel} />
      </div>
      <div className="text-xs text-muted-foreground">
        {jobCardNumber(row)} | RM PO: {displayValue(row.rmPoNo)} | FG PO:{" "}
        {displayValue(row.fgPoNo)} | Option {displayValue(row.optionNumber)} |
        Setup{" "}
        {[displayValue(row.setupNo), str(row.setupName)].filter(Boolean).join(" · ")}
      </div>
      {forQuality ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Measuring machine program:
          <StatusBadge
            tone={
              row.measuringProgramAvailable === true
                ? "positive"
                : row.measuringProgramAvailable === false
                  ? "warning"
                  : "inactive"
            }
            value={
              row.measuringProgramAvailable === true
                ? "Available"
                : row.measuringProgramAvailable === false
                  ? "Not available"
                  : "Not recorded"
            }
          />
        </div>
      ) : (
        <>
          <div className="text-xs text-muted-foreground">
            Setup: {displayValue(row.setupPlannedDate || row.plannedDate)} |
            Production: {displayValue(row.plannedProductionStartDate)} | Estimated
            setup finish:{" "}
            {formatPlanningFinish(
              row.plannedProductionEndDate,
              row.plannedProductionEndWorkingHours
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            Rm: {displayValue(row.rmStatus)}
          </div>
          <div className="text-xs text-muted-foreground">
            {shopFloorToolingLines(row).map((line) => (
              <div key={line}>Tooling: {line}</div>
            ))}
            {setupTwoToolingLabel(row) ? (
              <div>Setup 2 tooling (not used now): {setupTwoToolingLabel(row)}</div>
            ) : null}
          </div>
        </>
      )}
      <div className="text-xs text-muted-foreground">
        Weight per piece after this setup:{" "}
        {Number(row.stageWeight) > 0 ? `${row.stageWeight} g` : "Not set"}
      </div>
      {tone === "next" && nextShopFloorStage(row)?.id === "raw_material_at_machine" ? (
        <div className="text-sm">
          RM Location: {optionalText(row.rmLocation) ?? "Not recorded"}
        </div>
      ) : null}
    </div>
  )
}

const sentBackForResettingLabel = "Sent back for re-setting"

// Quality found the dimensions wrong while approving: back to the machinist for re-setting
// (they press Setting done again, same checklist). The note is optional.
async function saveSendBackForResetting(
  submitAction: SubmitAction,
  row: DashboardPayload,
  extra: Record<string, unknown>
) {
  const payload = {
    jcNo: jobCardNumber(row),
    partCode: itemCode(row),
    optionNumber: displayValue(row.optionNumber),
    setupNo: displayValue(row.setupNo),
    setupName: displayValue(row.setupName),
    machine: displayValue(row.machine),
    machineType: displayValue(row.machineType),
    productionFloorCode: normalizeProductionFloorCode(
      row.productionFloorCode ?? productionFloorFromLocation()
    ),
    stage: "resetting",
    stageLabel: sentBackForResettingLabel,
    role: "Quality",
    doneBy: "",
    worker: "",
    remark: "",
    completedAt: new Date().toISOString(),
    ...extra,
  }
  await submitAction(
    "data-entry",
    {
      entryType: "shop_floor_status",
      key: dataEntryKey("shop_floor_status", payload),
      payload,
    },
    { throwOnError: true }
  )
}

function ShopFloorRowAction({
  next,
  onSaveStage,
  onSendBack,
  onSaveFirstPieceReport,
  onSaveSetupChecklistSession,
  inspectionMasters = [],
  setupChecklistMasters = [],
  setupChecklistSessions = [],
  signedInMachinist,
  signedInQuality,
  signedInShopFloor,
  workerOptions = [],
  openDataEntry,
}: {
  next?: DashboardPayload
  onSaveStage: (
    row: DashboardPayload,
    stage: ShopFloorStageId,
    extra?: Record<string, unknown>
  ) => Promise<void>
  onSendBack?: (
    row: DashboardPayload,
    extra: Record<string, unknown>
  ) => Promise<void>
  onSaveFirstPieceReport?: (
    row: DashboardPayload,
    report: DashboardPayload
  ) => Promise<void>
  onSaveSetupChecklistSession?: (
    row: DashboardPayload,
    session: DashboardPayload
  ) => Promise<void>
  inspectionMasters?: DashboardPayload[]
  setupChecklistMasters?: DashboardPayload[]
  setupChecklistSessions?: DashboardPayload[]
  signedInMachinist?: { code: string; name: string }
  signedInQuality?: { code: string; name: string }
  signedInShopFloor?: { code: string; name: string }
  workerOptions?: WorkerOption[]
  openDataEntry?: (
    entryType: string,
    defaults?: Record<string, unknown>
  ) => void
}) {
  const [workerCode, setWorkerCode] = useState("")
  const [remark, setRemark] = useState("")
  const [sendBackNote, setSendBackNote] = useState("")
  // Tool pieces the machinist changed, by setup and tool; the shown piece is used otherwise.
  const [toolChoices, setToolChoices] = useState<Record<string, string>>({})
  const [toolFormFor, setToolFormFor] = useState("")
  // Set when the save was refused because RM or the setup is late and needs a reason.
  const [reasonNeeded, setReasonNeeded] = useState<ShopFloorStageId | null>(
    null
  )
  const remarkRef = useRef<HTMLInputElement>(null)
  // First-piece report already saved by an approval that was then refused as late:
  // a retry re-sends the same note, so the saved report is not treated as a correction.
  const savedReport = useRef<{ key: string; remark: string } | null>(null)
  const [inspectionReadings, setInspectionReadings] = useState<
    Record<string, string[]>
  >({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const row = next
  const stage = str(row?.shopFloorStage) as ShopFloorStageId
  const stageIndex = shopFloorStageIndex(stage)
  const nextStage = next ? nextShopFloorStage(next) : undefined
  // Approval already over the item's ideal time since Setting Done (server: process route
  // quality approval time, else qualityApprovalStandardMinutes; it may allow more when the
  // inspector was busy on other machines): ask for the reason before the first press.
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  // Both Quality steps: the first pieces, and in the Conventional units the 20 pieces.
  const isApproval =
    nextStage?.id === "quality_approval" || nextStage?.id === "trial_approval"
  const approvalWaitMinutes =
    isApproval && next
      ? Math.floor((clock - Date.parse(str(next.shopFloorUpdatedAt))) / 60_000)
      : NaN
  // The item's ideal approval time from the process route (Cycle Time), else 45 min; +10% like setup time.
  const approvalIdealMinutes = Number(next?.qualityApprovalMinutes) || 45
  const lateApproval = approvalWaitMinutes > Math.round(approvalIdealMinutes * 1.1)
  const reasonStage =
    reasonNeeded && reasonNeeded === nextStage?.id
      ? reasonNeeded
      : lateApproval
        ? (nextStage?.id ?? null)
        : null
  const lateReason = reasonStage
    ? reasonStage === "raw_material_at_machine"
        ? "Reason for late RM"
      : isApproval
        ? "Reason for late approval"
        : "Reason for setup delay"
    : null
  const checklistSessionId = next ? setupChecklistSessionId(next) : ""
  const snapshotChecklistSession = useMemo(
    () =>
      next
        ? setupChecklistSessionForRow(setupChecklistSessions, next)
        : undefined,
    [next, setupChecklistSessions]
  )
  const [localChecklistSession, setLocalChecklistSession] = useState<
    DashboardPayload | undefined
  >(undefined)
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setLocalChecklistSession(
        checklistSessionId
          ? readStoredSetupChecklistSession(checklistSessionId)
          : undefined
      )
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [checklistSessionId])
  const matchingLocalChecklistSession =
    str(localChecklistSession?.sessionId) === checklistSessionId
      ? localChecklistSession
      : undefined
  const currentChecklistSession = mostCompleteSetupChecklistSession(
    snapshotChecklistSession,
    matchingLocalChecklistSession,
    nextStage?.id
  )
  const activeChecklistMasters = useMemo(
    () => activeSetupChecklistMasterRows(setupChecklistMasters),
    [setupChecklistMasters]
  )
  const needsSetupChecklist = Boolean(
    nextStage?.id === "setting" && onSaveSetupChecklistSession
  )
  const toolsToName = (
    next && nextStage?.id === "setting" ? asArray(next.toolingItems) : []
  )
    .filter((item) => asArray(item.options).length > 1)
    .map((item) => {
      const code = str(item.assetCode)
      const key = `${checklistSessionId}|${code}`
      const suggested = str(asArray(item.pieces)[0]?.unitId)
      return {
        code,
        key,
        options: asArray(item.options),
        suggested,
        unitId: toolChoices[key] ?? suggested,
      }
    })
  const toolsNamed = toolsToName.every(({ unitId }) => unitId)
  // Opened by the button, or by itself when there is no free piece to suggest.
  const noSuggestedPiece = toolsToName.some(({ suggested }) => !suggested)
  const toolFormOpen =
    noSuggestedPiece || (toolFormFor !== "" && toolFormFor === checklistSessionId)
  const needsWorkerSelection = nextStage?.id === "operator_started"
  const performer =
    nextStage?.id === "raw_material_at_machine"
      ? signedInShopFloor
      : isApproval
        ? signedInQuality
        : signedInMachinist
  const effectiveDoneBy = performer?.name ?? ""
  const hasEligibleDoneBy = Boolean(performer)
  const selectedWorker = workerOptions.find(({ code }) => code === workerCode)
  const hasEligibleWorker = Boolean(selectedWorker)
  const setupChecklistReady =
    !needsSetupChecklist ||
    (Boolean(currentChecklistSession) &&
      setupChecklistValuesComplete(
        asArray(currentChecklistSession?.items),
        {}
      ))
  const checklistPageHref =
    next && needsSetupChecklist
      ? setupChecklistPageHref(next, effectiveDoneBy)
      : ""
  const setupChecklistStatus = !needsSetupChecklist
    ? "Not required"
    : setupChecklistReady
      ? "Completion saved"
      : currentChecklistSession
        ? "Saved progress"
        : "Checklist pending"
  const firstPieceMasters = useMemo(
    () =>
      next && nextStage?.id === "quality_approval"
        ? matchingFirstPieceInspectionMasters(inspectionMasters, next)
        : [],
    [inspectionMasters, next, nextStage?.id]
  )
  const needsFirstPieceInspection =
    nextStage?.id === "quality_approval" && Boolean(onSaveFirstPieceReport)
  const firstPieceDraftKey =
    needsFirstPieceInspection && next ? firstPieceReportKey(next) : ""
  const [loadedFirstPieceDraftKey, setLoadedFirstPieceDraftKey] = useState("")
  const canSubmitInspection =
    !needsFirstPieceInspection ||
    (firstPieceMasters.length > 0 &&
      firstPieceMasters.every((master) =>
        firstPieceReadingsFor(inspectionReadings, master).every(Boolean)
      ))

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (!firstPieceDraftKey) {
        setLoadedFirstPieceDraftKey("")
        return
      }
      const draft = readStoredFirstPieceInspectionDraft(firstPieceDraftKey)
      setRemark(draft?.remark ?? "")
      setInspectionReadings(draft?.readings ?? {})
      setLoadedFirstPieceDraftKey(firstPieceDraftKey)
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [firstPieceDraftKey])

  useEffect(() => {
    if (!firstPieceDraftKey || loadedFirstPieceDraftKey !== firstPieceDraftKey)
      return
    writeStoredFirstPieceInspectionDraft(firstPieceDraftKey, {
      approvedBy: effectiveDoneBy,
      readings: inspectionReadings,
      remark,
    })
  }, [
    effectiveDoneBy,
    firstPieceDraftKey,
    inspectionReadings,
    loadedFirstPieceDraftKey,
    remark,
  ])

  function updateInspectionReading(
    master: DashboardPayload,
    pieceIndex: number,
    value: string
  ) {
    const masterKey = firstPieceMasterKey(master)
    setInspectionReadings((currentReadings) => {
      const readings = [
        ...(currentReadings[masterKey] ?? Array.from({ length: 5 }, () => "")),
      ]
      readings[pieceIndex] = value
      return { ...currentReadings, [masterKey]: readings }
    })
  }

  async function submitNextStage() {
    if (!next || !nextStage || isSubmitting) return
    if (!hasEligibleDoneBy || (needsWorkerSelection && !hasEligibleWorker))
      return
    if (nextStage.id === "quality_approval" && !canSubmitInspection) return
    if (needsSetupChecklist && !setupChecklistReady) return
    if (!toolsNamed) return
    setIsSubmitting(true)
    try {
      const taskCompletedAt = new Date().toISOString()
      const firstPieceInspection = needsFirstPieceInspection
        ? {
            reportId: firstPieceTaskReportId(
              firstPieceReportKey(next),
              str(next.shopFloorUpdatedAt)
            ),
            taskAssignedAt: str(next.shopFloorUpdatedAt),
            taskCompletedAt,
            checkedPieces: 5,
            dimensions: firstPieceMasters.map((master) => ({
              parameterCode: qualityParameterCode(master),
              parameterName: qualityParameterName(master),
              uid: str(master.uid),
              description: str(master.description),
              instrumentUsed: str(master.instrumentUsed),
              inputType: qualityParameterInputType(master),
              specification: str(master.specification),
              tolerancePlus: optionalNumber(master.tolerancePlus),
              toleranceMinus: optionalNumber(master.toleranceMinus),
              readings: firstPieceReadingsFor(inspectionReadings, master).map(
                (value) => optionalNumber(value) ?? value
              ),
            })),
          }
        : undefined
      if (
        needsFirstPieceInspection &&
        firstPieceInspection &&
        onSaveFirstPieceReport
      ) {
        const reportRemark =
          savedReport.current?.key === firstPieceDraftKey
            ? savedReport.current.remark
            : remark
        await onSaveFirstPieceReport(next, {
          ...firstPieceInspection,
          approvedBy: effectiveDoneBy,
          remark: reportRemark,
        })
        savedReport.current = { key: firstPieceDraftKey, remark: reportRemark }
      }
      const setupChecklist = needsSetupChecklist
        ? currentChecklistSession
        : undefined
      await onSaveStage(next, nextStage.id, {
        doneBy: effectiveDoneBy,
        worker: nextStage.id === "operator_started" ? (selectedWorker?.name ?? "") : "",
        remark,
        firstPieceInspection,
        setupChecklist,
        ...(toolsToName.length
          ? {
              toolPieces: Object.fromEntries(
                toolsToName.map(({ code, unitId }) => [code, unitId])
              ),
            }
          : {}),
      })
      if (firstPieceDraftKey)
        removeStoredFirstPieceInspectionDraft(firstPieceDraftKey)
      setWorkerCode("")
      setRemark("")
      setReasonNeeded(null)
      savedReport.current = null
      setInspectionReadings({})
    } catch (error) {
      // The message is already shown; a late RM / long setup also points at Remark.
      if (
        error instanceof Error &&
        /reason for the delay/i.test(error.message)
      ) {
        setReasonNeeded(nextStage.id)
        remarkRef.current?.focus()
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function sendBack() {
    if (!next || !onSendBack || isSubmitting || !hasEligibleDoneBy) return
    if (
      !window.confirm(
        "Send this setup back to the machinist for re-setting? You will approve it again after they press Setting done."
      )
    )
      return
    setIsSubmitting(true)
    try {
      await onSendBack(next, {
        doneBy: effectiveDoneBy,
        remark: sendBackNote.trim(),
      })
      // Readings are taken again after the re-setting.
      if (firstPieceDraftKey)
        removeStoredFirstPieceInspectionDraft(firstPieceDraftKey)
      setSendBackNote("")
      setRemark("")
      setReasonNeeded(null)
      savedReport.current = null
      setInspectionReadings({})
    } catch {
      // The message is already shown.
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!next) {
    return (
      <span className="text-sm text-muted-foreground">No Action Pending</span>
    )
  }

  const sentBackByQuality =
    nextStage?.id === "setting" &&
    str(next.shopFloorStageLabel) === sentBackForResettingLabel

  const remarkBox = (
    <Input
      ref={remarkRef}
      className={cn(
        "h-8",
        lateReason &&
          "border-[var(--color-warning)] ring-2 ring-[var(--color-warning)]/30"
      )}
      value={remark}
      placeholder={lateReason ? `${lateReason} (needed)` : "Remark"}
      onChange={(event) => setRemark(event.target.value)}
    />
  )
  const lateReasonNote = lateReason ? (
    <div className="flex items-center gap-1 text-sm font-medium text-[var(--color-warning-text)] sm:col-start-2">
      <ArrowUp className="size-4 shrink-0" />
      Note {lateReason.replace(/^Reason/, "reason")}
      {lateApproval
        ? ` (${approvalWaitMinutes >= 60 ? `${Math.floor(approvalWaitMinutes / 60)} h ${approvalWaitMinutes % 60} min` : `${approvalWaitMinutes} min`} since ${nextStage?.id === "trial_approval" ? "20 pcs produced" : "Setting Done"})`
        : ""}
    </div>
  ) : null
  // Approval: Remark sits by the approval button, below any readings,
  // so a late-approval reason is typed right there without scrolling back up.
  const remarkByButton = isApproval

  if (nextStage && next.shopFloorTaskReady === false) {
    return (
      <div className="grid gap-2">
        <ShopFloorProgress
          activeIndex={stageIndex}
          machineType={row?.machineType}
        />
        <LastStepDone row={next} />
        <StatusBadge value="Task not ready" />
        <div className="text-sm text-muted-foreground">
          {displayValue(next.shopFloorTaskBlocker).replace(
            /No recorded Setup 1 WIP is available to start production/,
            `Waiting for good pieces from the previous setup to be recorded. End its production session with the weight or count, then ${nextStage.id === "trial_pieces" ? "produce the 20 pcs" : "assign the worker here"}`
          ) || "Previous setup WIP buffer is not ready"}
        </div>
      </div>
    )
  }

  return (
    <div className="grid gap-2">
      <ShopFloorProgress
        activeIndex={stageIndex}
        machineType={row?.machineType}
      />
      <LastStepDone row={next} />
      {nextStage ? (
        <>
          <div className="text-sm font-medium">{nextStage.label}</div>
          {sentBackByQuality ? (
            <div className="grid gap-1 rounded-md border-[1.5px] border-[var(--color-danger)] bg-[var(--color-danger-bg)] p-2.5 text-sm text-[var(--color-danger-text)]">
              <b>
                Sent back by Quality for re-setting
                {str(next.shopFloorDoneBy) ? ` (${str(next.shopFloorDoneBy)})` : ""}
              </b>
              <span>
                {str(next.shopFloorRemark) || "No note given by Quality."}
              </span>
              <span className="text-xs">
                Fix the setting, then press Setting done. No need to fill the
                checklist again.
              </span>
            </div>
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label={`${nextStage.label} done by`}
              className="h-8"
              readOnly
              value={performer
                ? [performer.code, performer.name].filter(Boolean).join(" - ")
                : "Signed-in account required"}
            />
            {nextStage.id === "operator_started" ? (
              <SearchableSelect
                aria-label="Operator (Worker)"
                className="h-8 rounded-md border bg-background px-2 text-sm"
                value={workerCode}
                onChange={(event) => setWorkerCode(event.target.value)}
              >
                <option value="">
                  {workerOptions.length
                    ? "Select Worker"
                    : "No Workers In This Production Unit's Shop Floor"}
                </option>
                {workerOptions.map((workerOption) => (
                  <option key={workerOption.code} value={workerOption.code}>
                    {workerOptionLabel(workerOption)}
                  </option>
                ))}
              </SearchableSelect>
            ) : remarkByButton ? null : (
              remarkBox
            )}
            {remarkByButton ? null : lateReasonNote}
          </div>
          {normalizeShopFloorStage(next.shopFloorStage) === "trial_approval" ? (
            <div className="text-sm text-muted-foreground">
              The 20 pcs are not in production yet. Include them in the
              worker&apos;s weight or count at the end.
            </div>
          ) : null}
          {nextStage.id === "operator_started" ? (
            <Input
              className="h-8"
              value={remark}
              placeholder="Remark"
              onChange={(event) => setRemark(event.target.value)}
            />
          ) : null}
          {needsSetupChecklist ? (
            <div className="grid gap-2 rounded-md border bg-background p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-medium">Setup Checklist</div>
                <StatusBadge value={setupChecklistStatus} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-fit"
                  disabled={!hasEligibleDoneBy}
                  onClick={() => {
                    window.location.href = checklistPageHref
                  }}
                >
                  Open Checklist
                </Button>
                {!activeChecklistMasters.length &&
                openDataEntry ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-fit"
                    onClick={() =>
                      openDataEntry(
                        "setup_checklist_master",
                        setupChecklistMasterDefaults()
                      )
                    }
                  >
                    Add Setup Checklist
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          {toolsToName.length && !toolFormOpen ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={() => setToolFormFor(checklistSessionId)}
            >
              Took a different piece
            </Button>
          ) : null}
          {toolsToName.length && toolFormOpen ? (
            <div className="grid gap-2 rounded-md border bg-background p-2.5 sm:max-w-md">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                Select the piece you took, then press Setting done.
                {noSuggestedPiece ? null : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setToolChoices({})
                      setToolFormFor("")
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
              {toolsToName.map(({ code, key, options, unitId }) => (
                <label className="grid gap-1 text-sm font-medium" key={key}>
                  Piece used for {code}
                  <NativeSelect
                    value={unitId}
                    onChange={(event) =>
                      setToolChoices((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))
                    }
                  >
                    {unitId ? null : (
                      <NativeSelectOption value="">Select piece</NativeSelectOption>
                    )}
                    {options.map((piece) => (
                      <NativeSelectOption
                        key={str(piece.unitId)}
                        value={str(piece.unitId)}
                      >
                        {[
                          str(piece.oldCode)
                            ? `Old code ${str(piece.oldCode)}`
                            : "",
                          str(piece.unitId),
                          str(piece.rack)
                            ? `Rack ${str(piece.rack)}`
                            : "Rack not entered",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
              ))}
            </div>
          ) : null}
          {needsFirstPieceInspection ? (
            <FirstPieceInspectionForm
              row={next}
              masters={firstPieceMasters}
              readings={inspectionReadings}
              onReadingChange={updateInspectionReading}
              onAddMaster={openDataEntry}
              showDraftSaved={loadedFirstPieceDraftKey === firstPieceDraftKey}
            />
          ) : null}
          {remarkByButton ? (
            <div className="flex flex-col gap-1 sm:max-w-md">
              {remarkBox}
              {lateReasonNote}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="w-fit"
              disabled={
                !canSubmitInspection ||
                !setupChecklistReady ||
                !toolsNamed ||
                !hasEligibleDoneBy ||
                (needsWorkerSelection && !hasEligibleWorker) ||
                isSubmitting
              }
              onClick={() => void submitNextStage()}
            >
              <CheckCircle2 className="size-4" />
              {nextStage.button}
            </Button>
            {isApproval && onSendBack ? (
              <>
                <Input
                  aria-label="Note for re-setting"
                  className="h-8 w-full sm:w-64"
                  value={sendBackNote}
                  placeholder="Note for re-setting (optional)"
                  onChange={(event) => setSendBackNote(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-fit border-[var(--color-danger)] text-[var(--color-danger-text)]"
                  disabled={!hasEligibleDoneBy || isSubmitting}
                  onClick={() => void sendBack()}
                >
                  <Undo2 className="size-4" />
                  {nextStage.id === "trial_approval"
                    ? "20 pcs not OK, send back for re-setting"
                    : "Send back for re-setting"}
                </Button>
              </>
            ) : null}
          </div>
        </>
      ) : (
        <div className="text-sm text-muted-foreground">
          {shopFloorNoPendingActionLabel(next.shopFloorStage)}
        </div>
      )}
    </div>
  )
}

function SetupChecklistForm({
  row,
  items,
  session,
  values,
  itemRemarks,
  onValueChange,
  onItemRemarkChange,
  onAddMaster,
}: {
  row: DashboardPayload
  items: DashboardPayload[]
  session?: DashboardPayload
  values: Record<string, string>
  itemRemarks: Record<string, string>
  onValueChange: (item: DashboardPayload, value: string) => void
  onItemRemarkChange: (item: DashboardPayload, value: string) => void
  onAddMaster?: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const defaults = setupChecklistMasterDefaults()
  if (!items.length) {
    return (
      <div className="grid gap-2 rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-sm">
        <div className="font-medium text-[var(--color-warning-text)]">
          Setup Checklist Missing
        </div>
        <div className="text-[var(--color-warning-text)]">
          Create An Active Setting Checklist Before Continuing.
        </div>
        {onAddMaster ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-fit"
            onClick={() => onAddMaster("setup_checklist_master", defaults)}
          >
            Add Setup Checklist
          </Button>
        ) : null}
      </div>
    )
  }
  return (
    <div className="grid gap-3 rounded-md border bg-muted/15 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium">
            Setup Checklist completion
          </div>
          <div className="text-xs text-muted-foreground">
            {itemCode(row)} / Jc {jobCardNumber(row)} / Option{" "}
            {displayValue(row.optionNumber)} / Setup {displayValue(row.setupNo)}{" "}
            / Machine {displayValue(row.machine)} /{" "}
            {formatDate(new Date().toISOString())}
          </div>
        </div>
        <StatusBadge
          value={`Version ${displayValue(session?.masterVersion || items[0]?.version)}`}
        />
      </div>
      <div className="min-w-0">
        <OperationalTable>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-12">Seq</TableHead>
              <TableHead className="min-w-72">Check Point</TableHead>
              <TableHead className="min-w-36">Entry</TableHead>
              <TableHead className="min-w-52">Remark</TableHead>
              <TableHead className="min-w-28">Required</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item, index) => {
              const itemKey = setupChecklistItemKey(item, index)
              const inputType = str(item.inputType || "checkbox").toLowerCase()
              const existingValue = setupChecklistExistingValue(item)
              const value = values[itemKey] ?? existingValue
              const itemRemark =
                itemRemarks[itemKey] ??
                setupChecklistExistingItemRemark(item)
              return (
                <TableRow key={itemKey}>
                  <TableCell>
                    {displayValue(item.sequence || index + 1)}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">
                      {displayValue(item.checkPoint)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {displayValue(item.section)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {inputType === "checkbox" ? (
                      <SearchableSelect
                        className="h-8 rounded-md border bg-background px-2 text-sm"
                        value={value}
                        onChange={(event) =>
                          onValueChange(item, event.target.value)
                        }
                      >
                        <option value="">Select</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </SearchableSelect>
                    ) : (
                      <Input
                        className="h-8 min-w-28"
                        type={inputType === "number" ? "number" : "text"}
                        value={value}
                        onChange={(event) =>
                          onValueChange(item, event.target.value)
                        }
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 min-w-48"
                      value={itemRemark}
                      onChange={(event) =>
                        onItemRemarkChange(item, event.target.value)
                      }
                    />
                  </TableCell>
                  <TableCell>
                    {setupChecklistItemRequired(item) ? "Yes" : "No"}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </OperationalTable>
      </div>
    </div>
  )
}
function FirstPieceInspectionForm({
  row,
  masters,
  readings,
  onReadingChange,
  onAddMaster,
  showDraftSaved = false,
}: {
  row: DashboardPayload
  masters: DashboardPayload[]
  readings: Record<string, string[]>
  onReadingChange: (
    master: DashboardPayload,
    pieceIndex: number,
    value: string
  ) => void
  onAddMaster?: (entryType: string, defaults?: Record<string, unknown>) => void
  showDraftSaved?: boolean
}) {
  const defaults = firstPieceMasterDefaults(row)
  if (!masters.length) {
    return (
      <div className="grid gap-2 rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-sm">
        <div className="font-medium text-[var(--color-warning-text)]">
          First Piece Inspection Master Missing
        </div>
        <div className="text-[var(--color-warning-text)]">
          Add Dimensions For This Part, Option, And Setup Before Quality
          Approval.
        </div>
        {onAddMaster ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-fit"
            onClick={() => onAddMaster("quality_parameter_master", defaults)}
          >
            Add Inspection Master
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="grid gap-3 rounded-md border bg-muted/15 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium">
            First Piece Inspection Report
          </div>
          <div className="text-xs text-muted-foreground">
            Task Assigned: {displayValue(row.shopFloorUpdatedAt)}
          </div>
          {showDraftSaved ? (
            <div className="mt-1 text-xs font-medium text-[var(--color-positive-text)]">
              Unfinished Readings Are Saved Automatically.
            </div>
          ) : null}
        </div>
        {onAddMaster ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onAddMaster("quality_parameter_master", defaults)}
          >
            Add Dimension
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 @5xl/main:hidden">
        {masters.map((master) => (
          <div
            className="grid gap-3 rounded-lg border bg-background p-3"
            key={`mobile-${firstPieceMasterKey(master)}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-medium">
                  {qualityParameterName(master)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {qualityParameterCode(master)} /{" "}
                  {displayValue(master.instrumentUsed)}
                </div>
              </div>
              <Badge variant="outline">
                {displayValue(master.specification)} (
                {qualityParameterTolerance(master)})
              </Badge>
            </div>
            <div className="grid gap-2 @lg/main:grid-cols-2 @2xl/main:grid-cols-3 @4xl/main:grid-cols-5">
              {[0, 1, 2, 3, 4].map((pieceIndex) => (
                <label
                  className="grid gap-1 text-xs font-medium"
                  key={pieceIndex}
                >
                  Piece {pieceIndex + 1}
                  <FirstPieceReadingControl
                    master={master}
                    value={
                      firstPieceReadingsFor(readings, master)[pieceIndex] ?? ""
                    }
                    onChange={(value) =>
                      onReadingChange(master, pieceIndex, value)
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="hidden min-w-0 @5xl/main:block">
        <OperationalTable>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-40">Dimension</TableHead>
              <TableHead className="min-w-28">Instrument</TableHead>
              <TableHead className="min-w-28">Spec</TableHead>
              <TableHead className="min-w-24">Tol +</TableHead>
              <TableHead className="min-w-24">Tol -</TableHead>
              {[1, 2, 3, 4, 5].map((piece) => (
                <TableHead key={piece} className="min-w-24">
                  P{piece}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {masters.map((master) => (
              <TableRow key={firstPieceMasterKey(master)}>
                <TableCell>
                  <div className="font-medium">
                    {qualityParameterCode(master) || displayValue(master.uid)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {qualityParameterName(master)}
                  </div>
                </TableCell>
                <TableCell>{displayValue(master.instrumentUsed)}</TableCell>
                <TableCell>{displayValue(master.specification)}</TableCell>
                <TableCell>{displayValue(master.tolerancePlus)}</TableCell>
                <TableCell>{displayValue(master.toleranceMinus)}</TableCell>
                {[0, 1, 2, 3, 4].map((pieceIndex) => {
                  const value =
                    firstPieceReadingsFor(readings, master)[pieceIndex] ?? ""
                  return (
                    <TableCell key={pieceIndex}>
                      <FirstPieceReadingControl
                        master={master}
                        value={value}
                        onChange={(nextValue) =>
                          onReadingChange(master, pieceIndex, nextValue)
                        }
                      />
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </OperationalTable>
      </div>
    </div>
  )
}

function FirstPieceReadingControl({
  master,
  onChange,
  value,
}: {
  master: DashboardPayload
  onChange: (value: string) => void
  value: string
}) {
  const result = qualityReadingResult(master, value)
  return (
    <div
      className={`grid gap-1 rounded-md ${qualityResultTone(result) === "bad" ? "bg-[var(--color-danger-bg)]" : ""}`}
    >
      {qualityParameterInputType(master) === "pass_fail" ? (
        <SearchableSelect
          className={`h-11 min-w-20 rounded-md border bg-background px-2 text-sm @5xl/main:h-8 ${qualityReadingInputClass(result)}`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
        >
          <option value="">Select</option>
          <option value="OK">Ok</option>
          <option value="Not OK">Not Ok</option>
        </SearchableSelect>
      ) : (
        <Input
          className={`h-11 min-w-20 @5xl/main:h-8 ${qualityReadingInputClass(result)}`}
          type={
            qualityParameterInputType(master) === "number" ? "number" : "text"
          }
          inputMode={
            qualityParameterInputType(master) === "number"
              ? "decimal"
              : undefined
          }
          step="0.001"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required
        />
      )}
      <StatusBadge value={result || "Pending"} />
    </div>
  )
}

function ShopFloorProgress({
  activeIndex,
  machineType,
}: {
  activeIndex: number
  machineType: unknown
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {shopFloorStageIdsForMachine(
        machineType,
        productionFloorFromLocation()
      ).map((stage, index) => {
        const done = shopFloorStageIndex(stage) <= activeIndex
        return (
          <Badge
            key={stage}
            title={shopFloorStages.find((item) => item.id === stage)?.label}
            variant="outline"
            className={
              done
                ? "border-[var(--color-positive)]/30 bg-[var(--color-positive-bg)] text-[var(--color-positive-text)]"
                : "text-muted-foreground"
            }
          >
            {index + 1}
          </Badge>
        )
      })}
    </div>
  )
}

// The last finished step with its date and time, e.g. RM at the machine.
function LastStepDone({ row }: { row: DashboardPayload }) {
  const stage = shopFloorStages[shopFloorStageIndex(str(row.shopFloorStage))]
  const doneAt = str(row.shopFloorUpdatedAt)
  if (!stage || !doneAt) return null
  const label =
    str(row.shopFloorStageLabel) === sentBackForResettingLabel
      ? sentBackForResettingLabel
      : stage.label
  return (
    <div className="text-xs text-muted-foreground">
      Last done: {label} ·{" "}
      <span className="font-medium text-foreground tabular-nums">
        {formatIstDateTime(doneAt)}
      </span>
    </div>
  )
}

function EmptyShopFloorSlot({
  label,
  compact,
}: {
  label: string
  compact?: boolean
}) {
  return (
    <div
      className={`grid place-items-center rounded-lg border border-dashed bg-muted/20 p-3 text-center text-sm text-muted-foreground ${compact ? "min-h-16" : "min-h-32"}`}
    >
      {label}
    </div>
  )
}

function MasterReadinessPanel({
  productionControl,
  productionFloorCode,
  submitAction,
  openDataEntry,
}: {
  productionControl: DashboardPayload
  productionFloorCode: ProductionFloorCode
  submitAction: SubmitAction
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const masterGaps = asArray(productionControl.masterGaps)
  const allWorkOrderGaps = asArray(productionControl.allWorkOrderGaps)
  return (
    <section className="grid gap-4">
      <MetricSummary
        scope="Selected production unit · before table filters"
        items={[
          {
            label: "Validation Rows",
            value: masterGaps.length,
            description: "Rows in Production Validation",
            tone: "warning",
          },
          {
            label: "Missing-detail Rows",
            value: allWorkOrderGaps.length,
            description: "Rows in Whole Work-Order Missing Details",
            tone: "information",
          },
        ]}
      />
      <WorkOrderGapTable
        title="Production Validation"
        rows={masterGaps}
        productionControl={productionControl}
        productionFloorCode={productionFloorCode}
        submitAction={submitAction}
        openDataEntry={openDataEntry}
      />
      <WorkOrderGapTable
        title="Whole Work-Order Missing Details"
        rows={allWorkOrderGaps}
        productionControl={productionControl}
        productionFloorCode={productionFloorCode}
        submitAction={submitAction}
        openDataEntry={openDataEntry}
      />
    </section>
  )
}

function WorkOrderGapTable({
  title,
  rows,
  productionControl,
  productionFloorCode,
  submitAction,
  openDataEntry,
}: {
  title: string
  rows: DashboardPayload[]
  productionControl: DashboardPayload
  productionFloorCode: ProductionFloorCode
  submitAction: SubmitAction
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const [visibleRowCount, setVisibleRowCount] = useState(rows.length)
  return (
    <SectionCard>
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle>{title}</CardTitle>
        <Badge variant="outline">
          {formatNumber(visibleRowCount)} / {formatNumber(rows.length)} Rows
        </Badge>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="overflow-hidden rounded-md border">
          <OperationalTable onFilteredRowCountChange={setVisibleRowCount}>
            <TableHeader>
              <TableRow>
                <TableHead>Job Card</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Ordered Qty</TableHead>
                <TableHead data-filter-all-label="All Options">
                  Option No.
                </TableHead>
                <TableHead data-filter-all-label="All Setups">
                  Setup No.
                </TableHead>
                <TableHead data-filter-all-label="All Work Orders">
                  Rm
                </TableHead>
                <TableHead data-filter-all-label="All Gaps">
                  Missing Details
                </TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length ? (
                rows.map((row, index) => (
                  <WorkOrderGapRow
                    key={`${title}-${jobCardNumber(row)}-${index}`}
                    row={row}
                    productionControl={productionControl}
                    productionFloorCode={productionFloorCode}
                    submitAction={submitAction}
                    openDataEntry={openDataEntry}
                  />
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="h-24 text-center text-muted-foreground"
                  >
                    No Work-Order Gaps Match The Selected Filters
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </OperationalTable>
        </div>
      </CardContent>
    </SectionCard>
  )
}

function WorkOrderGapRow({
  row,
  productionControl,
  productionFloorCode,
  submitAction,
  openDataEntry,
}: {
  row: DashboardPayload
  productionControl: DashboardPayload
  productionFloorCode: ProductionFloorCode
  submitAction: SubmitAction
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const jcNo = str(row.jcNo || row.jobCard)
  const options = asArray(row.availableOptions)
  const gaps = workOrderGapLabels(
    row,
    productionFloorCode
  )

  async function submitRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const optionNumber = String(
      new FormData(event.currentTarget).get("optionNumber") || ""
    ).trim()
    if (!jcNo || !optionNumber) return
    await submitAction("route-selection", { jcNo, optionNumber })
  }

  return (
    <TableRow>
      <TableCell className="min-w-32 font-medium">{jcNo || "-"}{row.isRevision === true ? <div><StatusBadge tone="warning" value={row.disposition === "replacement" ? "Replacement" : "Rework"} /></div> : null}</TableCell>
      <TableCell className="min-w-40">
        <div>{itemCode(row)}</div>
        <div className="text-xs text-muted-foreground">
          {displayValue(row.description)}
        </div>
      </TableCell>
      <TableCell className="tabular-nums">
        {displayValue(row.orderPcs, true)}
      </TableCell>
      <TableCell>{displayValue(row.optionNumber)}</TableCell>
      <TableCell>{displayValue(row.missingSetupNo || row.setupNo)}</TableCell>
      <TableCell
        data-filter-value={
          str(row.rmStatus) === "Received" ? "Rm Received" : "Waiting Rm"
        }
      >
        {displayValue(row.rmStatus)}
      </TableCell>
      <TableCell className="min-w-44" data-filter-values={JSON.stringify(gaps)}>
        <div className="flex flex-wrap gap-1.5">
          {gaps.map((gap) => (
            <Badge key={gap} variant="outline">
              {gap}
            </Badge>
          ))}
        </div>
      </TableCell>
      <TableCell className="min-w-80">
        <div className="grid gap-2">
          {row.routeSelectionMissing ? (
            <form
              className="grid gap-1.5"
              onSubmit={(event) => void submitRoute(event)}
            >
              <Label className="text-xs text-muted-foreground">
                {row.isRework === true ? "Use Existing Route" : "Select Option Number"}
              </Label>
              <div className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_7.5rem]">
                <SearchableSelect
                  className="h-9 min-w-0 rounded-md border bg-background px-3 text-sm"
                  name="optionNumber"
                  defaultValue=""
                  required
                >
                  <option value="">Select Option</option>
                  {options.map((option, optionIndex) => {
                    const record = asRecord(option)
                    const value =
                      str(record.optionNumber || record.option || option) ||
                      String(optionIndex + 1)
                    return (
                      <option key={`${jcNo}-${value}`} value={value}>
                        {routeOptionText(record, value)}
                      </option>
                    )
                  })}
                </SearchableSelect>
                <Button type="submit" size="sm" className="w-full">
                  Save Option
                </Button>
              </div>
            </form>
          ) : null}
          {row.isRework === true ? <ReworkRouteEditor jobCardNumber={jcNo}
            machineFamilies={machineFamilyOptions(asArray(productionControl.machinePlanningRows))}
            toolingCodes={Array.isArray(productionControl.toolingAssetCodes) ? productionControl.toolingAssetCodes.filter((value): value is string => typeof value === "string") : []}
            parameterNames={asArray(productionControl.parameterMasterRows).filter(row => str(row.status).toLowerCase() !== "inactive").map(row => str(row.name))}
            instrumentNames={asArray(productionControl.measuringInstrumentMasterRows).filter(row => str(row.status).toLowerCase() !== "inactive").map(row => str(row.name))}
            submitAction={submitAction} /> : null}
          <div className="grid gap-2 sm:grid-cols-4">
            {row.routeMasterMissing && row.isRework !== true ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  openDataEntry("route", dataEntryDefaultsFromGap(row, "route"))
                }
              >
                {row.planningItemMissing
                  ? "Create Product Route"
                  : "Add Routing"}
              </Button>
            ) : null}
            {row.cycleTimeMissing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  openDataEntry("cycle", dataEntryDefaultsFromGap(row, "cycle"))
                }
              >
                Add Cycle Time
              </Button>
            ) : null}
            {row.toolingPlanMissing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  openDataEntry(
                    "tooling",
                    dataEntryDefaultsFromGap(row, "tooling")
                  )
                }
              >
                Add Tooling
              </Button>
            ) : null}
            {row.machineMasterMissing ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  openDataEntry(
                    "machine_master",
                    dataEntryDefaultsFromGap(row, "machine_master")
                  )
                }
              >
                Add Machine
              </Button>
            ) : null}
          </div>
        </div>
      </TableCell>
    </TableRow>
  )
}

/** Opens Cycle Time or Tooling Master on the Part Readiness row's setup. */
function routeLineParams(
  entryType: string,
  row: Record<string, unknown>
): Record<string, string> {
  if (entryType !== "cycle" && entryType !== "tooling") return {}
  if (!str(row.partNo) || !str(row.setupNo)) return {}
  return {
    partNo: str(row.partNo),
    optionNumber: str(row.optionNumber),
    setupNo: str(row.setupNo),
  }
}

function workOrderGapLabels(
  row: DashboardPayload,
  productionFloorCode?: string
) {
  return [
    row.planningItemMissing ? "Planning item" : "",
    row.routeSelectionMissing ? "Route option" : "",
    row.routeMasterMissing ? "Route master" : "",
    row.cycleTimeMissing ? "Cycle time" : "",
    ...(row.toolingPlanMissing
      ? missingToolingLabels(asRecord(row.currentTooling), productionFloorCode)
      : []),
    row.machineMasterMissing ? "Machine master" : "",
  ].filter(Boolean)
}

function dataEntryDefaultsFromGap(
  row: DashboardPayload,
  entryType: "route" | "cycle" | "tooling" | "machine_master"
) {
  const optionNumber = str(row.optionNumber || row.selectedOption)
  const setupNo = str(row.missingSetupNo || row.setupNo)
  const setupName = str(row.setupName || row.missingSetupName)
  const machineUsed = str(
    row.machineUsed || row.routeMachine || row.machineFamily || row.machineType
  )
  if (entryType === "machine_master") {
    return {
      machineNo: "",
      machineFamily: machineUsed,
      machineType: str(row.machineType),
      status: "Active",
      remarks: machineUsed
        ? `Active machine required for route family ${machineUsed}`
        : "Active machine required for route family",
      __returnTab: "masterGapsTab",
    }
  }
  const defaults: Record<string, unknown> = {
    partNo: itemCode(row) !== "-" ? itemCode(row) : "",
    optionNumber:
      optionNumber && optionNumber !== "Not selected" ? optionNumber : "",
    setupNo,
    setupName,
  }

  if (entryType === "route") {
    return {
      ...defaults,
      machineFamily: machineUsed,
      machineType: str(row.machineType),
      numberOfSetups: str(row.numberOfSetups),
    }
  }

  if (entryType === "cycle") {
    return {
      ...defaults,
      cycleTime: "",
      loading: "",
      unloading: "",
      totalTime: "",
      setupTimeMinutes: "",
      qualityApprovalMinutes: "",
    }
  }

  return defaults
}

function DataEntryPanel({
  canManageStoreMasters = false,
  payload,
  submitAction,
  preferredEntryType,
  preferredDefaults,
  allowedEntryTypes,
  productionFloorCode,
  onProductionFloorChange,
  onEntryTypeChange,
  operationalTabs,
  storeMasterData,
  title = "Production data entry",
  externalOptions = [],
}: {
  canManageStoreMasters?: boolean
  payload: DashboardPayload
  submitAction: SubmitAction
  preferredEntryType: string
  preferredDefaults: Record<string, unknown>
  allowedEntryTypes?: readonly string[]
  productionFloorCode?: ProductionFloorCode
  onProductionFloorChange?: (floorCode: ProductionFloorCode) => void
  onEntryTypeChange?: (entryType: string) => void
  operationalTabs?: { dataEntryHref: string; masterTablesHref: string }
  storeMasterData?: StoreMasterData | null
  title?: string
  externalOptions?: ExternalMasterDataOption[]
}) {
  const canUseMaster = useMasterAccess()
  const canUseOperationalEntry = useOperationalEntryAccess()
  const masterStateUrl = useMasterStateUrl()
  const operationalEntryStateUrl = useOperationalEntryStateUrl()
  const dataEntry = asRecord(payload.dataEntry)
  const productionControl = asRecord(payload.productionControl)
  const searchParams = useSearchParams()
  const operationalSelection =
    operationalEntrySelectionFromContext(searchParams)
  const entryDefaults = {
    ...preferredDefaults,
    ...routeLineParams(
      preferredEntryType,
      Object.fromEntries(searchParams.entries())
    ),
  }
  const selectionLocked = Boolean(
    masterSelectionFromContext(searchParams) ||
    operationalSelection ||
    masterStateUrl ||
    operationalEntryStateUrl
  )
  const canUseEntry = useCallback(
    (entry: string, action: "read" | "save" | "import") =>
      operationalTabs
        ? canUseOperationalEntry(entry, action, productionFloorCode)
        : canUseMaster(
            entry,
            action,
            productionFloorCode,
            searchParams.get("storeMaster") ?? "ITEM_TYPE"
          ),
    [
      operationalTabs,
      canUseOperationalEntry,
      canUseMaster,
      productionFloorCode,
      searchParams,
    ]
  )
  const availableSpecs = useMemo(
    () =>
      (allowedEntryTypes?.length
        ? dataEntrySpecs.filter((spec) =>
            allowedEntryTypes.includes(spec.entryType)
          )
        : dataEntrySpecs
      ).filter(
        (spec) =>
          (spec.entryType !== "store_masters" || storeMasterData) &&
          canUseEntry(spec.entryType, "read")
      ),
    [allowedEntryTypes, storeMasterData, canUseEntry]
  )
  const initialEntryType = availableSpecs.some(
    (spec) => spec.entryType === preferredEntryType
  )
    ? preferredEntryType
    : availableSpecs[0]?.entryType || "route"
  const [bulkEntryType, setBulkEntryType] = useState(initialEntryType)
  const [isImporting, setIsImporting] = useState(false)
  const selectedSpec =
    availableSpecs.find((spec) => spec.entryType === bulkEntryType) ??
    availableSpecs[0]
  const selectedMasterIsCompanyWide =
    isCompanyWideMasterEntryType(bulkEntryType)
  const selectedMasterRows = useMemo(
    () =>
      selectedSpec
        ? masterTableRows(selectedSpec.entryType, payload, productionControl)
        : [],
    [payload, productionControl, selectedSpec]
  )

  async function importEntryFile(
    file: File,
    importMode?: "update_locations" | "update_required_rm"
  ) {
    if (isImporting || !file.name || !canUseEntry(bulkEntryType, "import"))
      return
    setIsImporting(true)
    try {
      const fileBase64 = await readFileAsDataUrl(file)
      await submitAction(
        "data-import",
        {
          entryType: bulkEntryType,
          fileName: file.name,
          fileBase64,
          ...(importMode ? { importMode } : {}),
          ...(selectedMasterIsCompanyWide ? {} : { productionFloorCode }),
        },
        { throwOnError: true }
      )
    } finally {
      setIsImporting(false)
    }
  }

  const csvImportAction = bulkEntryType.startsWith("rework_") || !canUseEntry(
    bulkEntryType,
    "import"
  ) ? null : bulkEntryType === "store_masters" ? (
    <MasterDataCsvImportButton
      action={importStoreMasterCsvAction}
      fields={{
        store_master: searchParams.get("storeMaster") ?? "ITEM_TYPE",
      }}
    />
  ) : (
    <>
      <MasterDataCsvClientImportButton
        key={bulkEntryType}
        disabled={isImporting}
        label={bulkEntryType === "rm_inward" ? "Receive RM CSV" : "Upload CSV"}
        onFile={importEntryFile}
      />
      {bulkEntryType === "rm_inward" ? (
        <MasterDataCsvClientImportButton
          disabled={isImporting}
          label="Update locations CSV"
          onFile={file => importEntryFile(file, "update_locations")}
        />
      ) : null}
      {bulkEntryType === "work_order" ? (
        <MasterDataCsvClientImportButton
          disabled={isImporting}
          label="Update Required RM CSV"
          onFile={file => importEntryFile(file, "update_required_rm")}
        />
      ) : null}
    </>
  )

  return (
    <section className="grid gap-4">
      {productionFloorCode ? (
        operationalTabs ? (
          <OperationalWorkspaceTabs
            activeView="dataEntry"
            csvDownloadAction={
              !bulkEntryType.startsWith("rework_") && canUseEntry(bulkEntryType, "read") ? (
                <MasterDataCsvDownloadButton
                  href={`/api/data-template?${new URLSearchParams({ entryType: bulkEntryType, floor: productionFloorCode })}`}
                />
              ) : null
            }
            csvImportAction={csvImportAction}
            dataEntryHref={operationalTabs.dataEntryHref}
            masterTablesHref={operationalTabs.masterTablesHref}
          />
        ) : (
          <MasterDataTabs
            activeView="dataEntry"
            csvImportAction={csvImportAction}
            entryType={bulkEntryType}
            productionFloorCode={productionFloorCode}
          />
        )
      ) : null}
      {operationalTabs && bulkEntryType === "rm_inward" ? (
        <p className="text-xs text-muted-foreground">
          All CSV dates must be DD-MM-YYYY (e.g. 21-09-2026).
          {" "}For existing receipts, fill RM Location in the View Records download
          and use Update locations CSV. This updates all receipts for each Job Card
          and date; received kg and planning stay unchanged.
          {canWeighRmInCrates(productionFloorCode)
            ? " RM in crates: fill Gross Kg incl crates and the crate counts, and leave Rm Inward Kg blank. Use one row per load. A repeated weight is skipped and shown in the message."
            : null}
        </p>
      ) : null}
      {operationalTabs && bulkEntryType === "work_order" ? (
        <p className="text-xs text-muted-foreground">
          For existing Job Cards, fill Required RM (kg) in the View Records
          download and use Update Required RM CSV. Only Job Cards in the selected
          Production Unit are updated; blank values are ignored and unmatched
          Job Cards are reported as skipped. Order quantities and plans stay
          unchanged. Use Upload CSV for full Work Orders.
        </p>
      ) : null}
      {!selectionLocked || isImporting ? (
        <SectionCard width="wide">
          <CardHeader>
            <CardTitle>{title}</CardTitle>
          </CardHeader>
          {isImporting ? (
            <div className="px-6">
              <ProcessingNotice message="Reading and importing the CSV file..." />
            </div>
          ) : null}
          <fieldset
            aria-busy={isImporting}
            className="contents"
            disabled={isImporting}
          >
            <CardContent className="grid gap-4">
              {productionFloorCode &&
              onProductionFloorChange &&
              !selectionLocked &&
              !selectedMasterIsCompanyWide ? (
                <div className="grid gap-2 @3xl/main:grid-cols-[minmax(240px,360px)_1fr] @3xl/main:items-end">
                  <Field label="Production Unit">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      required
                      value={productionFloorCode}
                      onChange={(event) =>
                        onProductionFloorChange(
                          normalizeProductionFloorCode(event.target.value)
                        )
                      }
                    >
                      {productionFloors
                        .filter(
                          (floor) =>
                            !operationalTabs ||
                            canUseOperationalEntry(
                              bulkEntryType,
                              "read",
                              floor.code
                            )
                        )
                        .map((floor) => (
                          <option key={floor.code} value={floor.code}>
                            {floor.label}
                          </option>
                        ))}
                    </SearchableSelect>
                  </Field>
                  <p className="pb-2 text-sm text-muted-foreground">
                    Uploads and manual entries are saved for the selected
                    Production Unit.
                  </p>
                </div>
              ) : null}
              <div
                className={`grid gap-3 ${bulkEntryType === "store_masters" ? (selectionLocked ? "" : "@3xl/main:grid-cols-[220px]") : selectionLocked ? "@3xl/main:grid-cols-[minmax(0,1fr)_auto]" : "@3xl/main:grid-cols-[220px_minmax(0,1fr)_auto]"}`}
              >
                {!selectionLocked ? (
                  <Field label="Select Entry Form">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      value={bulkEntryType}
                      onChange={(event) => {
                        const external = externalOptions.find(
                          (option) => option.id === event.target.value
                        )
                        if (external) {
                          window.location.assign(external.href)
                          return
                        }
                        setBulkEntryType(event.target.value)
                        onEntryTypeChange?.(event.target.value)
                      }}
                    >
                      {availableSpecs.map((spec) => (
                        <option key={spec.entryType} value={spec.entryType}>
                          {spec.title}
                        </option>
                      ))}
                      {externalOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.title}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                ) : null}
              </div>
            </CardContent>
          </fieldset>
        </SectionCard>
      ) : null}
      {selectedSpec?.entryType === "store_masters" && storeMasterData ? (
        <StoreMasterWorkspace
          canManage={canManageStoreMasters}
          data={storeMasterData}
          mode="entry"
        />
      ) : selectedSpec && canUseEntry(selectedSpec.entryType, "save") ? (
        <DataEntryForm
          key={selectedSpec.entryType}
          spec={selectedSpec}
          submitAction={submitAction}
          defaults={
            selectedSpec.entryType === preferredEntryType
              ? entryDefaults
              : {}
          }
          dataEntry={dataEntry}
          masterRows={selectedMasterRows}
          productionControl={productionControl}
          productionFloorCode={
            selectedMasterIsCompanyWide ? undefined : productionFloorCode
          }
          storeMasterData={storeMasterData}
        />
      ) : null}
    </section>
  )
}

function OperationalTablesPanel({
  payload,
  productionControl,
  submitAction,
  openDataEntry,
  preferredEntryType,
  productionFloorCode,
  onProductionFloorChange,
  onEntryTypeChange,
  operationalTabs,
  externalOptions = [],
}: {
  payload: DashboardPayload
  productionControl: DashboardPayload
  submitAction: SubmitAction
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
  preferredEntryType?: string
  productionFloorCode: ProductionFloorCode
  onProductionFloorChange: (floorCode: ProductionFloorCode) => void
  onEntryTypeChange: (entryType: string) => void
  operationalTabs: { dataEntryHref: string; masterTablesHref: string }
  externalOptions?: ExternalOperationalEntryOption[]
}) {
  const searchParams = useSearchParams()
  const canUseOperationalEntry = useOperationalEntryAccess()
  const operationalEntryStateUrl = useOperationalEntryStateUrl()
  const selectionLocked = Boolean(
    operationalEntrySelectionFromContext(searchParams) ||
    operationalEntryStateUrl
  )
  const specs = useMemo(
    () =>
      dataEntrySpecs.filter(
        (spec) =>
          (operationalDataEntryTypes as readonly string[]).includes(
            spec.entryType
          ) &&
          canUseOperationalEntry(spec.entryType, "read", productionFloorCode)
      ),
    [canUseOperationalEntry, productionFloorCode]
  )
  const [entryType, setEntryType] = useState(() =>
    specs.some((spec) => spec.entryType === preferredEntryType)
      ? (preferredEntryType ?? "")
      : (specs[0]?.entryType ?? "")
  )
  const [searchQuery, setSearchQuery] = useState("")
  const [tableResetKey, setTableResetKey] = useState(0)
  const [cancellationRow, setCancellationRow] =
    useState<DashboardPayload | null>(null)
  const [cancellationReason, setCancellationReason] = useState("")
  const [isCancelling, setIsCancelling] = useState(false)
  const [receiptToDelete, setReceiptToDelete] = useState<DashboardPayload | null>(null)
  const [receiptDeleteReason, setReceiptDeleteReason] = useState("")
  const [isDeletingReceipt, setIsDeletingReceipt] = useState(false)
  const [receiptToEdit, setReceiptToEdit] = useState<DashboardPayload | null>(null)
  const [receiptLocation, setReceiptLocation] = useState("")
  const [isSavingLocation, setIsSavingLocation] = useState(false)
  const [locationError, setLocationError] = useState("")
  const selectedSpec =
    specs.find((spec) => spec.entryType === entryType) ?? specs[0]
  const dataEntry = asRecord(payload.dataEntry)
  const rows = useMemo(
    () =>
      selectedSpec
        ? operationalEntryRows(
            selectedSpec.entryType,
            dataEntry,
            productionControl
          )
        : [],
    [dataEntry, productionControl, selectedSpec]
  )
  const columns = useMemo(
    () =>
      selectedSpec ? masterTableColumns(selectedSpec, productionFloorCode) : [],
    [selectedSpec, productionFloorCode]
  )
  const filteredRows = useMemo(
    () =>
      rows.filter((row) => masterTableRowMatches(row, columns, searchQuery)),
    [columns, rows, searchQuery]
  )
  const canCancelWorkOrders =
    selectedSpec?.entryType === "work_order" &&
    canUseOperationalEntry("work_order", "save", productionFloorCode)
  const canDeleteReceipts =
    selectedSpec?.entryType === "rm_inward" &&
    canUseOperationalEntry("rm_inward", "delete", productionFloorCode)
  const canEditReceiptLocations =
    selectedSpec?.entryType === "rm_inward" &&
    canUseOperationalEntry("rm_inward", "save", productionFloorCode)

  async function saveReceiptLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const sourceId = receiptToEdit && masterTableRecordId(receiptToEdit)
    if (!sourceId || !receiptLocation.trim() || isSavingLocation) return
    setIsSavingLocation(true)
    setLocationError("")
    try {
      await submitAction(
        "rm-inward-location",
        { productionFloorCode, sourceId, location: receiptLocation.trim() },
        { throwOnError: true }
      )
      setReceiptToEdit(null)
    } catch (error) {
      setLocationError(error instanceof Error ? error.message : "Location could not be saved.")
    } finally {
      setIsSavingLocation(false)
    }
  }

  async function deleteReceipt() {
    const sourceId = receiptToDelete && masterTableRecordId(receiptToDelete)
    if (!sourceId || !receiptDeleteReason.trim() || isDeletingReceipt) return
    setIsDeletingReceipt(true)
    try {
      await submitAction(
        "rm-inward-delete",
        { productionFloorCode, sourceId, reason: receiptDeleteReason.trim() },
        { throwOnError: true }
      )
      setReceiptToDelete(null)
      setReceiptDeleteReason("")
    } finally {
      setIsDeletingReceipt(false)
    }
  }

  async function cancelWorkOrderLine() {
    if (!cancellationRow || !cancellationReason.trim() || isCancelling) return
    setIsCancelling(true)
    try {
      await submitAction(
        "work-order-cancellation",
        {
          jcNo: str(cancellationRow.jcNo),
          productionFloorCode,
          reason: cancellationReason.trim(),
        },
        { throwOnError: true }
      )
      setCancellationRow(null)
      setCancellationReason("")
    } finally {
      setIsCancelling(false)
    }
  }

  if (!selectedSpec) {
    return (
      <SectionCard>
        <CardHeader>
          <CardTitle>View Records</CardTitle>
          <CardDescription>
            No Operational Entry Definitions Are Configured.
          </CardDescription>
        </CardHeader>
      </SectionCard>
    )
  }

  return (
    <section className="grid gap-4">
      <OperationalWorkspaceTabs
        activeView="masterTables"
        dataEntryHref={operationalTabs.dataEntryHref}
        exportAction={
          canUseOperationalEntry(
            selectedSpec.entryType,
            "export",
            productionFloorCode
          ) ? (
            <DataDownloadButton
              disabled={!rows.length || !columns.length}
              label="Download CSV"
              onClick={() =>
                downloadMasterTableCsv(selectedSpec, rows, columns, "all-rows")
              }
            />
          ) : null
        }
        masterTablesHref={operationalTabs.masterTablesHref}
      />
      <MetricSummary
        scope={`${selectedSpec.title} · search applied, before column filters`}
        items={[
          { label: "Saved Rows", value: rows.length, tone: "information" },
          {
            label: "Search Matches",
            value: filteredRows.length,
            tone: "brand",
          },
        ]}
      />
      <SectionCard>
        <CardHeader>
          <CardTitle>View Records</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 @4xl/main:grid-cols-[minmax(220px,320px)_minmax(220px,320px)_minmax(260px,1fr)]">
          {!selectionLocked ? (
            <>
              <Field label="Production Unit">
                <SearchableSelect
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                  required
                  value={productionFloorCode}
                  onChange={(event) =>
                    onProductionFloorChange(
                      normalizeProductionFloorCode(event.target.value)
                    )
                  }
                >
                  {productionFloors
                    .filter((floor) =>
                      canUseOperationalEntry(
                        selectedSpec.entryType,
                        "read",
                        floor.code
                      )
                    )
                    .map((floor) => (
                      <option key={floor.code} value={floor.code}>
                        {floor.label}
                      </option>
                    ))}
                </SearchableSelect>
              </Field>
              <Field label="Entry Table">
                <SearchableSelect
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                  value={selectedSpec.entryType}
                  onChange={(event) => {
                    const external = externalOptions.find(
                      (option) => option.id === event.target.value
                    )
                    if (external) {
                      window.location.assign(external.href)
                      return
                    }
                    setEntryType(event.target.value)
                    onEntryTypeChange(event.target.value)
                    setSearchQuery("")
                    setTableResetKey((current) => current + 1)
                  }}
                >
                  {specs.map((spec) => (
                    <option key={spec.entryType} value={spec.entryType}>
                      {spec.title}
                    </option>
                  ))}
                  {externalOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.title}
                    </option>
                  ))}
                </SearchableSelect>
              </Field>
            </>
          ) : null}
          <Field label="Search All Visible Columns">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search Saved Rows"
                value={searchQuery}
              />
            </div>
          </Field>
          <div className="flex flex-wrap items-end gap-2 @4xl/main:col-span-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setSearchQuery("")
                setTableResetKey((current) => current + 1)
              }}
            >
              Clear Filters
            </Button>

            {canUseOperationalEntry(
              selectedSpec.entryType,
              "save",
              productionFloorCode
            ) ? (
              <Button
                type="button"
                onClick={() => openDataEntry(selectedSpec.entryType)}
              >
                <Plus className="size-4" />
                Add Entry
              </Button>
            ) : null}
          </div>
        </CardContent>
      </SectionCard>

      <SectionCard>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>{selectedSpec.title}</CardTitle>
            </div>
            <Badge variant="outline">
              {formatNumber(filteredRows.length)} / {formatNumber(rows.length)}{" "}
              Rows
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {!rows.length ? (
            <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              No Saved Rows Found For This Operational Entry.
            </div>
          ) : (
            <div className="min-w-0 rounded-md border">
              <OperationalTable
                key={`${selectedSpec.entryType}-${tableResetKey}`}
              >
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => (
                      <TableHead
                        key={column.key}
                        className="h-10 min-w-28 px-2 py-1 text-xs"
                      >
                        {column.label}
                      </TableHead>
                    ))}
                    {canCancelWorkOrders || canDeleteReceipts || canEditReceiptLocations ? (
                      <TableHead className="h-10 w-28 px-2 py-1 text-right text-xs">
                        Actions
                      </TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRows.map((row, index) => (
                    <TableRow
                      key={masterTableRowKey(
                        selectedSpec.entryType,
                        row,
                        index
                      )}
                    >
                      {columns.map((column) => (
                        <TableCell
                          key={column.key}
                          className="max-w-64 px-2 py-1.5 align-top text-xs leading-5 whitespace-normal"
                        >
                          {column.key === "status" ? (
                            <StatusBadge value={row.status || "Open"} />
                          ) : (
                            masterTableCellText(row, column.key)
                          )}
                        </TableCell>
                      ))}
                      {canCancelWorkOrders ? (
                        <TableCell className="px-2 py-1.5 text-right align-top">
                          <Button
                            disabled={
                              !str(row.jcNo) ||
                              str(row.status).toLowerCase() === "cancelled"
                            }
                            onClick={() => {
                              setCancellationRow(row)
                              setCancellationReason("")
                            }}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <Ban className="size-3.5" />
                            Cancel Line
                          </Button>
                        </TableCell>
                      ) : null}
                      {canDeleteReceipts || canEditReceiptLocations ? (
                        <TableCell className="px-2 py-1.5 text-right align-top">
                          <div className="flex justify-end gap-2">
                            {canEditReceiptLocations ? (
                              <Button
                                disabled={!masterTableRecordId(row)}
                                onClick={() => {
                                  setReceiptToEdit(row)
                                  setReceiptLocation(str(row.rmLocation))
                                  setLocationError("")
                                }}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Pencil className="size-3.5" />
                                Edit Location
                              </Button>
                            ) : null}
                            {canDeleteReceipts ? (
                              <Button
                                disabled={!masterTableRecordId(row)}
                                onClick={() => {
                                  setReceiptToDelete(row)
                                  setReceiptDeleteReason("")
                                }}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Trash2 className="size-3.5" />
                                Delete
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </OperationalTable>
            </div>
          )}
        </CardContent>
      </SectionCard>
      <Dialog
        open={canCancelWorkOrders && Boolean(cancellationRow)}
        onOpenChange={(open) => {
          if (!open && !isCancelling) {
            setCancellationRow(null)
            setCancellationReason("")
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Work Order Line</DialogTitle>
            <DialogDescription>
              Remove this Job Card and all its setups from active planning. Its
              Work Order, RM receipts, and production history remain available
              for audit.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <div className="font-medium">
                {cancellationRow
                  ? `${displayValue(cancellationRow.partCode)} / ${displayValue(cancellationRow.jcNo)}`
                  : ""}
              </div>
              <div className="mt-1 text-muted-foreground">
                {Number(cancellationRow?.rmInwardKg) > 0
                  ? `${formatNumber(Number(cancellationRow?.rmInwardKg))} kg RM received; receipt history will be preserved.`
                  : "No Raw Material receipt is recorded for this line."}
              </div>
            </div>
            <Field label="Cancellation Reason">
              <Input
                disabled={isCancelling}
                onChange={(event) => setCancellationReason(event.target.value)}
                placeholder="Customer cancelled / Raw Material unavailable"
                required
                value={cancellationReason}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              disabled={isCancelling}
              onClick={() => {
                setCancellationRow(null)
                setCancellationReason("")
              }}
              type="button"
              variant="outline"
            >
              Keep Line
            </Button>
            <Button
              disabled={!cancellationReason.trim() || isCancelling}
              onClick={() => void cancelWorkOrderLine()}
              type="button"
              variant="destructive"
            >
              {isCancelling ? "Cancelling..." : "Cancel Work Order Line"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={canEditReceiptLocations && Boolean(receiptToEdit)}
        onOpenChange={(open) => {
          if (!open && !isSavingLocation) setReceiptToEdit(null)
        }}
      >
        <StandardDialogContent
          title="Edit RM Location"
          description="Update the storage location of this receipt."
        >
          <form className="grid gap-4" onSubmit={saveReceiptLocation}>
            {locationError ? <StandardState variant="error" title="Location not saved" description={locationError} /> : null}
            <p className="text-sm text-muted-foreground">
              {receiptToEdit
                ? `${displayValue(receiptToEdit.jcNo)} · ${formatRmInwardDate(receiptToEdit.rmInwardDate)} · ${displayValue(receiptToEdit.rmInwardKg)} kg`
                : ""}
            </p>
            <div className="grid gap-2">
              <Label htmlFor="receipt-location">RM Location</Label>
              <Input
                id="receipt-location"
                disabled={isSavingLocation}
                onChange={(event) => setReceiptLocation(event.target.value)}
                placeholder="e.g. RM Store / Rack A3"
                required
                value={receiptLocation}
              />
            </div>
            <DialogFooter>
              <Button disabled={isSavingLocation} onClick={() => setReceiptToEdit(null)} type="button" variant="outline">
                Cancel
              </Button>
              <Button disabled={!receiptLocation.trim() || isSavingLocation} type="submit">
                {isSavingLocation ? "Saving..." : "Save Location"}
              </Button>
            </DialogFooter>
          </form>
        </StandardDialogContent>
      </Dialog>
      <Dialog
        open={canDeleteReceipts && Boolean(receiptToDelete)}
        onOpenChange={(open) => {
          if (!open && !isDeletingReceipt) {
            setReceiptToDelete(null)
            setReceiptDeleteReason("")
          }
        }}
      >
        <StandardDialogContent
          title="Delete RM Inward Entry"
          description="This receipt will leave active records and RM totals. Production history remains, and the deletion is recorded for audit."
        >
          <div className="grid gap-4">
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              {receiptToDelete
                ? `${displayValue(receiptToDelete.jcNo)} · ${formatRmInwardDate(receiptToDelete.rmInwardDate)} · ${displayValue(receiptToDelete.rmInwardKg)} kg`
                : ""}
            </div>
            <Field label="Deletion Reason">
              <Input
                disabled={isDeletingReceipt}
                onChange={(event) => setReceiptDeleteReason(event.target.value)}
                placeholder="Entered by mistake"
                required
                value={receiptDeleteReason}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              disabled={isDeletingReceipt}
              onClick={() => setReceiptToDelete(null)}
              type="button"
              variant="outline"
            >
              Keep Entry
            </Button>
            <Button
              disabled={!receiptDeleteReason.trim() || isDeletingReceipt}
              onClick={() => void deleteReceipt()}
              type="button"
              variant="destructive"
            >
              {isDeletingReceipt ? "Deleting..." : "Delete Entry"}
            </Button>
          </DialogFooter>
        </StandardDialogContent>
      </Dialog>
    </section>
  )
}

function MasterTablesPanel({
  canManageStoreMasters,
  payload,
  productionControl,
  submitAction,
  openDataEntry,
  preferredEntryType,
  productionFloorCode,
  storeMasterData,
}: {
  canDeleteMasters: boolean
  canManageStoreMasters: boolean
  payload: DashboardPayload
  productionControl: DashboardPayload
  submitAction: (
    path: string,
    body: Record<string, unknown>,
    options?: { throwOnError?: boolean }
  ) => Promise<void>
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
  preferredEntryType?: string
  productionFloorCode: ProductionFloorCode
  storeMasterData?: StoreMasterData | null
}) {
  const canUseMaster = useMasterAccess()
  const searchParams = useSearchParams()
  const specs = useMemo(
    () =>
      masterTableSpecs().filter(
        (spec) =>
          (spec.entryType !== "store_masters" || storeMasterData) &&
          canUseMaster(
            spec.entryType,
            "read",
            productionFloorCode,
            searchParams.get("storeMaster") ?? "ITEM_TYPE"
          )
      ),
    [storeMasterData, canUseMaster, productionFloorCode, searchParams]
  )
  const selectedSpec =
    specs.find((spec) => spec.entryType === preferredEntryType) ?? specs[0]

  const [deleteRow, setDeleteRow] = useState<DashboardPayload | null>(null)
  const [replacementRecordId, setReplacementRecordId] = useState("")
  const [deleteReason, setDeleteReason] = useState("")
  const [machineAction, setMachineAction] = useState("")
  const [shiftFloorCode, setShiftFloorCode] = useState("")
  const [shiftLocation, setShiftLocation] = useState("")
  const [isDeleting, setIsDeleting] = useState(false)
  const rows = useMemo(
    () =>
      selectedSpec
        ? masterTableRows(selectedSpec.entryType, payload, productionControl)
        : [],
    [payload, productionControl, selectedSpec]
  )
  const columns = useMemo(
    () =>
      selectedSpec ? masterTableColumns(selectedSpec, productionFloorCode) : [],
    [selectedSpec, productionFloorCode]
  )
  const filteredRows = rows
  const deleteRecordId = deleteRow ? masterTableRecordId(deleteRow) : ""
  const isMachine = selectedSpec?.entryType === "machine_master"
  const isDelete = !isMachine || machineAction === "delete"
  const shiftFloors = productionFloors.filter(
    (floor) =>
      floor.code !== productionFloorCode &&
      canUseMaster("machine_master", "save", floor.code)
  )
  const removalReady =
    isDelete ||
    machineAction === "scrap" ||
    (machineAction === "shift" && shiftFloorCode && shiftLocation.trim())
  const replacementRows = rows.filter(
    (row) =>
      masterTableRecordId(row) && masterTableRecordId(row) !== deleteRecordId
  )

  async function deleteSelectedMaster() {
    if (!deleteRow || !deleteRecordId || !deleteReason.trim() || !selectedSpec)
      return
    setIsDeleting(true)
    try {
      await submitAction(
        "master-delete",
        {
          kind: selectedSpec.entryType,
          reason: deleteReason.trim(),
          recordId: deleteRecordId,
          productionFloorCode,
          replacementRecordId: replacementRecordId || undefined,
          returnTab: "masterTablesTab",
          ...(isDelete
            ? {}
            : {
                machineAction,
                toProductionFloorCode: shiftFloorCode,
                location: shiftLocation.trim(),
              }),
        },
        { throwOnError: true }
      )
      setDeleteRow(null)
      setReplacementRecordId("")
      setDeleteReason("")
    } finally {
      setIsDeleting(false)
    }
  }

  if (!selectedSpec) {
    return (
      <SectionCard>
        <CardHeader>
          <CardTitle>View Records</CardTitle>
          <CardDescription>
            No Master Definitions Are Configured.
          </CardDescription>
        </CardHeader>
      </SectionCard>
    )
  }

  return (
    <section className="grid gap-4">
      <MasterDataTabs
        activeView="masterTables"
        entryType={selectedSpec.entryType}
        exportDisabled={!rows.length || !columns.length}
        onExport={() =>
          downloadMasterTableCsv(selectedSpec, rows, columns, "all-rows")
        }
        productionFloorCode={productionFloorCode}
      />
      {selectedSpec.entryType !== "store_masters" ? (
        <MetricSummary
          scope={`${selectedSpec.title} · loaded records, before table filters`}
          items={
            ["setup_checklist_master", "maintenance_checklist_master"].includes(
              selectedSpec.entryType
            )
              ? [
                  {
                    label: "Checklists",
                    value: new Set(
                      rows.map((row) => str(row.checklistCode)).filter(Boolean)
                    ).size,
                    tone: "information",
                  },
                  {
                    label: "Checklist Steps",
                    value: rows.length,
                    tone: "brand",
                  },
                ]
              : [
                  {
                    label: "Master Records",
                    value: rows.length,
                    tone: "information",
                  },
                ]
          }
        />
      ) : null}
      {selectedSpec.entryType === "store_masters" && storeMasterData ? (
        <StoreMasterWorkspace
          canManage={canManageStoreMasters}
          data={storeMasterData}
          mode="table"
        />
      ) : (
        <SectionCard>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>{selectedSpec.title}</CardTitle>
              </div>
              <Badge variant="outline">
                {formatNumber(filteredRows.length)} /{" "}
                {formatNumber(rows.length)} Rows
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            {!rows.length ? (
              <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
                No Saved Rows Found For This Master.
              </div>
            ) : (
              <div className="min-w-0 rounded-md border">
                <OperationalTable key={selectedSpec.entryType}>
                  <TableHeader>
                    <TableRow>
                      {columns.map((column) => (
                        <TableHead
                          key={column.key}
                          className="h-10 min-w-28 px-2 py-1 text-xs"
                        >
                          {column.label}
                        </TableHead>
                      ))}
                      <TableHead className="h-10 w-24 px-2 py-1 text-right text-xs">
                        Actions
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRows.map((row, index) => (
                      <TableRow
                        key={masterTableRowKey(
                          selectedSpec.entryType,
                          row,
                          index
                        )}
                      >
                        {columns.map((column) => (
                          <TableCell
                            key={column.key}
                            className="max-w-64 px-2 py-1.5 align-top text-xs leading-5 whitespace-normal"
                          >
                            {masterTableCellText(row, column.key)}
                          </TableCell>
                        ))}
                        <TableCell className="px-2 py-1.5 align-top">
                          <div className="flex justify-end gap-1">
                            {canUseMaster(
                              selectedSpec.entryType,
                              "save",
                              productionFloorCode
                            ) ? (
                              <Button
                                onClick={() =>
                                  openDataEntry(
                                    selectedSpec.entryType,
                                    masterEditDefaults(
                                      selectedSpec.entryType,
                                      row
                                    )
                                  )
                                }
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Pencil className="size-3.5" />
                                Edit
                              </Button>
                            ) : null}
                            {canUseMaster(
                              selectedSpec.entryType,
                              "delete",
                              productionFloorCode
                            ) ? (
                              <Button
                                aria-label={`${isMachine ? "Remove Or Shift" : "Delete"} ${masterTableRowLabel(row, columns)}`}
                                disabled={!masterTableRecordId(row)}
                                onClick={() => {
                                  setDeleteRow(row)
                                  setReplacementRecordId("")
                                  setDeleteReason("")
                                  setMachineAction("")
                                  setShiftFloorCode("")
                                  setShiftLocation("")
                                }}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Trash2 className="size-3.5" />
                                {isMachine ? "Remove / Shift" : "Delete"}
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </OperationalTable>
              </div>
            )}
          </CardContent>
        </SectionCard>
      )}
      <Dialog
        open={
          canUseMaster(selectedSpec.entryType, "delete", productionFloorCode) &&
          Boolean(deleteRow)
        }
        onOpenChange={(open) => {
          if (!open && !isDeleting) setDeleteRow(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isMachine
                ? "Remove Or Shift Machine"
                : `Delete ${selectedSpec.title} Row`}
            </DialogTitle>
            <DialogDescription>
              {isMachine
                ? "Scrap or shift keeps all old production records. Finish or move running work on the machine first."
                : "Unused rows delete immediately. If this row is used, select the correct replacement so linked records remain valid."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="rounded-md border bg-muted/40 p-3 text-sm">
              <span className="text-muted-foreground">Selected: </span>
              <span className="font-medium">
                {deleteRow ? masterTableRowLabel(deleteRow, columns) : ""}
              </span>
            </div>
            {isMachine ? (
              <Field label="What Do You Want To Do?">
                <SearchableSelect
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                  disabled={isDeleting}
                  value={machineAction}
                  onChange={(event) => setMachineAction(event.target.value)}
                >
                  <option value="">Select</option>
                  <option value="scrap">Scrap The Machine</option>
                  <option value="shift">Shift To Another Unit</option>
                  <option value="delete">Delete (Added By Mistake)</option>
                </SearchableSelect>
              </Field>
            ) : null}
            {machineAction === "shift" ? (
              <>
                <Field label="Shift To Unit">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    disabled={isDeleting}
                    value={shiftFloorCode}
                    onChange={(event) => setShiftFloorCode(event.target.value)}
                  >
                    <option value="">Select Unit</option>
                    {shiftFloors.map((floor) => (
                      <option key={floor.code} value={floor.code}>
                        {floor.shortLabel}
                      </option>
                    ))}
                  </SearchableSelect>
                </Field>
                <Field label="Machine Location In The New Unit">
                  <Input
                    disabled={isDeleting}
                    onChange={(event) => setShiftLocation(event.target.value)}
                    required
                    value={shiftLocation}
                  />
                </Field>
              </>
            ) : null}
            {isDelete ? (
            <Field label="Select Replacement (Required Only If Used)">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                disabled={isDeleting}
                value={replacementRecordId}
                onChange={(event) => setReplacementRecordId(event.target.value)}
              >
                <option value="">No replacement — row must be unused</option>
                {replacementRows.map((row, index) => (
                  <option
                    key={masterTableRowKey(selectedSpec.entryType, row, index)}
                    value={masterTableRecordId(row)}
                  >
                    {masterTableRowLabel(row, columns)}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            ) : null}
            <Field label={isDelete ? "Reason For Deletion" : "Reason"}>
              <Input
                disabled={isDeleting}
                onChange={(event) => setDeleteReason(event.target.value)}
                placeholder={
                  isDelete
                    ? "Example: Duplicate master"
                    : "Example: Sold as scrap / Needed in the other unit"
                }
                required
                value={deleteReason}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button
              disabled={isDeleting}
              onClick={() => setDeleteRow(null)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={
                !deleteReason.trim() ||
                !deleteRecordId ||
                !removalReady ||
                isDeleting
              }
              onClick={deleteSelectedMaster}
              type="button"
              variant="destructive"
            >
              {isDeleting
                ? "Saving..."
                : machineAction === "scrap"
                  ? "Scrap Machine"
                  : machineAction === "shift"
                    ? "Shift Machine"
                    : !isDelete
                      ? "Save"
                    : replacementRecordId
                  ? "Replace And Delete"
                  : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

type MasterTableColumn = {
  key: string
  label: string
}

function masterTableRows(
  entryType: string,
  payload: DashboardPayload,
  productionControl: DashboardPayload,
  directRows?: DashboardPayload[]
) {
  const dataEntry = asRecord(payload.dataEntry)
  const rows: DashboardPayload[] = []
  if (directRows) {
    rows.push(...directRows)
  } else {
    for (const source of productionMasterRowSources[entryType] ?? []) {
      rows.push(...asArray(productionControl[source]))
      rows.push(...asArray(dataEntry[source]))
    }
    rows.push(...dataEntryRowsForProductionMaster(entryType, dataEntry))
  }

  const matchingRows = rowsForProductionMaster(entryType, rows)
  if (entryType === "quality_parameter_master")
    return mergeQualityParameterRows(matchingRows)
  if (entryType === "maintenance_master")
    return activeMaintenanceMasterRows(
      dedupeMasterTableRows(entryType, matchingRows)
    )
  if (entryType === "maintenance_checklist_master")
    return mergeMaintenanceChecklistRows(matchingRows)
  if (entryType === "setup_checklist_master")
    return mergeSetupChecklistRows(matchingRows)
  return dedupeMasterTableRows(entryType, matchingRows)
}

function dedupeMasterTableRows(entryType: string, rows: DashboardPayload[]) {
  const byKey = new Map<string, DashboardPayload>()
  rows.forEach((row, index) => {
    const key =
      dataEntryKey(entryType, row) || JSON.stringify(row) || String(index)
    byKey.set(key, row)
  })
  return [...byKey.values()].sort((a, b) =>
    masterTableRowKey(entryType, a, 0).localeCompare(
      masterTableRowKey(entryType, b, 0),
      undefined,
      { numeric: true }
    )
  )
}

function masterTableColumns(
  spec: DataEntrySpec,
  productionFloorCode?: ProductionFloorCode
): MasterTableColumn[] {
  const columns = columnsForProductionMaster(spec.fields).filter((column) =>
    column.key !== "machiningLocation" || productionFloorCode === "forging"
  ).map((column) =>
    spec.entryType === "tooling"
      ? {
          ...column,
          label: toolingFields(productionFloorCode).find(
            (field) => field.name === column.key
          )?.label ?? column.label,
        }
      : column
  )
  if (spec.entryType === "rework_rejected") return [
    { key: "jcNo", label: "Failed Rework Revision" },
    { key: "receiptReference", label: "Return Reference" },
    { key: "reworkRejectedQuantity", label: "Rejected Pieces" },
    { key: "reworkRejectedOn", label: "Rejection Date" },
    { key: "reworkRejectionReason", label: "Reason" },
    { key: "replacementJobCardNumber", label: "Replacement Revision" },
  ]
  if (spec.entryType === "rework_received") return [
    { key: "rootJobCardNumber", label: "Job Card" },
    { key: "revisionNumber", label: "Revision" },
    { key: "disposition", label: "Activity" },
    { key: "returnQuantity", label: "Total Return Qty" },
    { key: "jcNo", label: "Activity Reference" },
    { key: "partCode", label: "Part Code" },
    ...columns.map(column => column.key === "quantity" ? { ...column, label: "Activity Qty" } : column),
  ]
  return spec.entryType === "work_order"
    ? [
        ...columns,
        { key: "status", label: "Status" },
        { key: "cancellationReason", label: "Cancellation Reason" },
        { key: "cancelledAt", label: "Cancelled At" },
      ]
    : columns
}

function masterTableCellText(row: DashboardPayload, key: string) {
  if (["cycleTime", "loading", "unloading", "setupTimeMinutes", "qualityApprovalMinutes"].includes(key) && row.cycleBasis === "weight_batch") return "-"
  if (key === "rmInwardDate") return formatRmInwardDate(row[key]) || "-"
  return displayValue(row[key])
}

function masterTableRecordId(row: DashboardPayload) {
  return str(row._id || row.sourceId || row.id)
}

function masterTableRowLabel(
  row: DashboardPayload,
  columns: MasterTableColumn[]
) {
  return (
    columns
      .slice(0, 3)
      .map((column) => masterTableCellText(row, column.key))
      .filter((value) => value && value !== "-")
      .join(" — ") ||
    masterTableRecordId(row) ||
    "Master row"
  )
}

function downloadMasterTableCsv(
  spec: DataEntrySpec,
  rows: DashboardPayload[],
  columns: MasterTableColumn[],
  scope: "all-rows" | "visible-rows"
) {
  const header = columns.map((column) => csvCell(column.label)).join(",")
  const body = rows.map((row) =>
    columns
      .map((column) => csvCell(
        isCsvDateColumn(column.key)
          ? formatCsvDate(row[column.key])
          // Raw values, so the filled Cycle Time sheet uploads again (no "-" or thousand commas).
          : spec.entryType === "cycle" ||
          (spec.entryType === "rm_inward" || spec.entryType === "work_order") &&
        ["rmInwardKg", "orderPcs", "orderKg", "requiredRmKg"].includes(column.key)
          ? str(row[column.key])
          : masterTableCellText(row, column.key)
      ))
      .join(",")
  )
  const blob = new Blob(["\ufeff", [header, ...body].join("\r\n"), "\r\n"], {
    type: "text/csv;charset=utf-8",
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = `${safeExportFileName(spec.title)}-${istDateValue()}-${scope}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function csvCell(value: unknown) {
  const textValue = str(value)
  const doubleQuote = String.fromCharCode(34)
  const escaped = textValue.replaceAll(
    doubleQuote,
    `${doubleQuote}${doubleQuote}`
  )
  return /[",\r\n]/.test(textValue)
    ? `${doubleQuote}${escaped}${doubleQuote}`
    : textValue
}

function safeExportFileName(value: unknown) {
  return (
    str(value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "master-table"
  )
}
function masterTableRowMatches(
  row: DashboardPayload,
  columns: MasterTableColumn[],
  searchQuery: string
) {
  const query = searchQuery.trim().toLowerCase()
  return (
    !query ||
    columns.some((column) =>
      masterTableCellText(row, column.key).toLowerCase().includes(query)
    )
  )
}

function masterTableRowKey(
  entryType: string,
  row: DashboardPayload,
  index: number
) {
  return `${entryType}|${masterTableRecordId(row) || dataEntryKey(entryType, row) || JSON.stringify(row) || index}`
}

const centralMachineMasterRowKeys = [
  "machinePlanningRows",
  "maintenanceScheduleRows",
  "maintenanceTaskRows",
  "maintenanceMasterRows",
  "maintenanceChecklistMasterRows",
  "productionRunRows",
  "rejectionReasonMasterRows",
] as const

function combinedMachineMasterProductionControl(pages: DashboardPayload[]) {
  const controls = pages.map((page) => asRecord(page.productionControl))
  return Object.fromEntries(
    centralMachineMasterRowKeys.map((key) => [
      key,
      key === "maintenanceMasterRows"
        ? maintenanceMasterRowsForMachineAssignment(pages)
        : key === "rejectionReasonMasterRows"
          ? maintenanceDowntimeReasonRows(pages)
          : controls.flatMap((control) => asArray(control[key])),
    ])
  )
}

function CentralMachineMasterWorkspace({
  canAssignMaintenanceSchedules,
  payload,
  submitAction,
  openDataEntry,
}: {
  canAssignMaintenanceSchedules: boolean
  payload: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const [reloadKey, setReloadKey] = useState(0)
  const conventional = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional",
    0,
    undefined,
    0,
    reloadKey
  )
  const conventional02 = usePostgresOperationalPage(
    "/api/dashboard?floor=conventional-02",
    0,
    undefined,
    0,
    reloadKey
  )
  const cnc = usePostgresOperationalPage(
    "/api/dashboard?floor=cnc",
    0,
    undefined,
    0,
    reloadKey
  )
  const forging = usePostgresOperationalPage(
    "/api/dashboard?floor=forging",
    0,
    undefined,
    0,
    reloadKey
  )
  const floorPages = useMemo(
    () =>
      [conventional.data, conventional02.data, cnc.data, forging.data].filter(
        (page): page is DashboardPayload => Boolean(page)
      ),
    [cnc.data, conventional.data, conventional02.data, forging.data]
  )
  const productionControl = useMemo(
    () =>
      combinedMachineMasterProductionControl(
        floorPages.length ? floorPages : [payload]
      ),
    [floorPages, payload]
  )
  async function saveAndReload(path: string, body: Record<string, unknown>) {
    await submitAction(path, body)
    setReloadKey((current) => current + 1)
  }

  return (
    <MachineMasterPanel
      canAssignMaintenanceSchedules={canAssignMaintenanceSchedules}
      productionControl={productionControl}
      submitAction={saveAndReload}
      openDataEntry={openDataEntry}
    />
  )
}

function MachineMasterPanel({
  canAssignMaintenanceSchedules,
  productionControl,
  submitAction,
  openDataEntry,
}: {
  canAssignMaintenanceSchedules: boolean
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  openDataEntry: (entryType: string, defaults?: Record<string, unknown>) => void
}) {
  const isClientHydrated = useSyncExternalStore(
    subscribeToHydration,
    clientHydrationSnapshot,
    serverHydrationSnapshot
  )
  const machineRows = useMemo(
    () =>
      maintenanceMachineRows(asArray(productionControl.machinePlanningRows)),
    [productionControl.machinePlanningRows]
  )
  const scheduleRows = useMemo(
    () => plannedMaintenanceScheduleRows(asArray(productionControl.maintenanceScheduleRows)),
    [productionControl.maintenanceScheduleRows]
  )
  const completionRows = asArray(productionControl.maintenanceTaskRows)
  const maintenanceMasterRows = useMemo(
    () =>
      activeMaintenanceMasterRows(
        asArray(productionControl.maintenanceMasterRows)
      ),
    [productionControl.maintenanceMasterRows]
  )
  const checklistRows = asArray(
    productionControl.maintenanceChecklistMasterRows
  )
  const activeChecklistRows = useMemo(
    () => activeMaintenanceChecklistRows(checklistRows),
    [checklistRows]
  )
  const checklistOptions = useMemo(
    () => maintenanceChecklistOptions(activeChecklistRows),
    [activeChecklistRows]
  )
  const [selectedMaintenanceCode, setSelectedMaintenanceCode] = useState("")
  const { machineNo: selectedMachineNo } = isClientHydrated
    ? machineMasterQueryFromLocation()
    : { machineNo: "" }
  const [selectedChecklistCode, setSelectedChecklistCode] = useState("")
  const [historyQuery, setHistoryQuery] = useState("")
  const [historyTypeFilter, setHistoryTypeFilter] = useState("")
  const [historyCodeFilter, setHistoryCodeFilter] = useState("")
  const [historyPartFilter, setHistoryPartFilter] = useState("")
  const [historyResultFilter, setHistoryResultFilter] = useState("")
  const [selectedReportKey, setSelectedReportKey] = useState("")
  const [isScheduleFormOpen, setIsScheduleFormOpen] = useState(false)
  const [visibleScheduleCount, setVisibleScheduleCount] = useState(0)

  const selectedMaintenance = maintenanceMasterRows.find(
    (row) =>
      machineKey(row.maintenanceCode) === machineKey(selectedMaintenanceCode)
  )
  const selectedMachine = machineRows.find(
    (row) => machineKey(row.machineNo) === machineKey(selectedMachineNo)
  )
  const machineSchedules = selectedMachineNo
    ? maintenanceSchedulesForMachine(scheduleRows, selectedMachineNo)
    : []
  const machineHistory = selectedMachineNo
    ? maintenanceHistoryRowsForMachine(completionRows, selectedMachineNo)
    : []
  const filteredHistory = machineHistory.filter((row) =>
    maintenanceHistoryMatches(
      row,
      historyQuery,
      historyTypeFilter,
      historyCodeFilter,
      historyPartFilter,
      historyResultFilter
    )
  )
  const selectedReport =
    filteredHistory.find(
      (row) => maintenanceRecordKey(row) === selectedReportKey
    ) ??
    machineHistory.find(
      (row) => maintenanceRecordKey(row) === selectedReportKey
    )
  const selectedChecklistRows = selectedChecklistCode
    ? maintenanceChecklistRowsForCode(
        activeChecklistRows,
        selectedChecklistCode
      )
    : []
  const typeOptions = uniqueValues(
    machineHistory.map((row) => displayValue(row.maintenanceType || "Planned"))
  )
  const codeOptions = uniqueValues(
    machineHistory
      .map((row) => displayValue(row.maintenanceCode))
      .filter((value) => value !== "-")
  )
  const resultOptions = uniqueValues(
    machineHistory
      .map((row) => displayValue(row.result))
      .filter((value) => value !== "-")
  )
  const partOptions = uniqueValues(machineHistory.flatMap(maintenanceChangedItems))

  function closeMachine() {
    window.location.assign(dashboardTabHref("machineMasterTab"))
  }

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedMachine) return
    const form = event.currentTarget
    const body = formPayload(new FormData(form), maintenanceScheduleFields())
    if (!selectedMaintenance) return
    const checklistCode =
      displayValue(selectedMaintenance.checklistCode) !== "-"
        ? displayValue(selectedMaintenance.checklistCode)
        : ""
    const payload = {
      ...body,
      machineNo: displayValue(selectedMachine.machineNo),
      maintenanceCode: displayValue(selectedMaintenance.maintenanceCode),
      maintenanceTitle: displayValue(selectedMaintenance.maintenanceTitle),
      checklistCode,
      checklistTitle: maintenanceChecklistTitle(
        activeChecklistRows,
        checklistCode
      ),
      frequencyDays:
        optionalNumber(selectedMaintenance.frequencyDays) ??
        displayValue(selectedMaintenance.frequencyDays),
      frequencyBasis:
        displayValue(selectedMaintenance.frequencyBasis) !== "-"
          ? displayValue(selectedMaintenance.frequencyBasis)
          : "Calendar days",
      estimatedMinutes:
        optionalNumber(selectedMaintenance.estimatedMinutes) ??
        displayValue(selectedMaintenance.estimatedMinutes),
      machineFamily:
        displayValue(selectedMachine.machineFamily) !== "-"
          ? displayValue(selectedMachine.machineFamily)
          : "",
      machineType:
        displayValue(selectedMachine.machineType) !== "-"
          ? displayValue(selectedMachine.machineType)
          : "",
      machineName:
        displayValue(selectedMachine.machineName) !== "-"
          ? displayValue(selectedMachine.machineName)
          : "",
      productionFloorCode: normalizeProductionFloorCode(
        selectedMachine.productionFloorCode
      ),
      location:
        displayValue(selectedMachine.location) !== "-"
          ? displayValue(selectedMachine.location)
          : "",
      updatedAt: new Date().toISOString(),
    }
    await submitAction("data-entry", {
      entryType: "maintenance_schedule",
      key: dataEntryKey("maintenance_schedule", payload),
      payload,
    })
    form.reset()
    setSelectedMaintenanceCode("")
    setSelectedChecklistCode("")
    setIsScheduleFormOpen(false)
  }

  if (!selectedMachineNo) {
    return (
      <section className="grid gap-4">
        <MetricSummary
          scope="All machines and maintenance records across production units, before table filters."
          items={[
            { label: "Machines", tone: "brand", value: machineRows.length },
            {
              label: "Schedule master",
              tone: "information",
              value: maintenanceMasterRows.length,
            },
            { label: "Schedules", tone: "accent", value: scheduleRows.length },
            { label: "Records", tone: "positive", value: completionRows.length },
          ]}
        />
        <SectionCard>
          <CardHeader>
            <CardTitle>All Machines</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-muted-foreground">
                {formatNumber(machineRows.length)} Machines
              </div>
              <Button asChild type="button" size="sm" variant="outline">
                <Link
                  href={masterDataDashboardHref(
                    "dataEntry",
                    defaultProductionFloorCode,
                    "machine_master"
                  )}
                >
                  Open Machine Master
                </Link>
              </Button>
            </div>
            <div className="min-w-0">
              <OperationalTable containerClassName="max-h-[72vh] rounded-lg border">
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead>Machine No.</TableHead>
                    <TableHead>Machine Family</TableHead>
                    <TableHead>Machine Type</TableHead>
                    <TableHead>Machine Size</TableHead>
                    <TableHead>Production Unit</TableHead>
                    <TableHead>Machine Location</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {machineRows.length ? (
                    machineRows.map((row) => {
                      const machineNo = displayValue(row.machineNo)
                      return (
                        <TableRow key={machineNo}>
                          <TableCell>
                            <Link
                              className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                              href={`${dashboardTabHref("machineMasterTab")}&machine=${encodeURIComponent(machineNo)}`}
                              title={`Open Machine ${machineNo}`}
                            >
                              {machineNo}
                            </Link>
                          </TableCell>
                          <TableCell>
                            {displayValue(row.machineFamily)}
                          </TableCell>
                          <TableCell>{displayValue(row.machineType)}</TableCell>
                          <TableCell>{displayValue(row.machineName)}</TableCell>
                          <TableCell>
                            {machineProductionUnitLabel(row)}
                          </TableCell>
                          <TableCell>{displayValue(row.location)}</TableCell>
                          <TableCell>
                            <StatusBadge value={row.status || "Active"} />
                          </TableCell>
                        </TableRow>
                      )
                    })
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={7}
                        className="h-24 text-center text-sm text-muted-foreground"
                      >
                        No Machines Match The Selected Filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </OperationalTable>
            </div>
          </CardContent>
        </SectionCard>
      </section>
    )
  }

  if (!selectedMachine) {
    return (
      <section className="grid gap-4">
        <SectionCard>
          <CardHeader>
            <CardTitle>Machine Not Found</CardTitle>
            <CardDescription>
              The Selected Machine Is Not Available In Machine Master.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" variant="outline" onClick={closeMachine}>
              Back To Machines
            </Button>
          </CardContent>
        </SectionCard>
      </section>
    )
  }

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            Machine {displayValue(selectedMachine.machineNo)}
          </h2>
        </div>
        <Button type="button" variant="outline" onClick={closeMachine}>
          Back To Machines
        </Button>
      </div>
      <MetricSummary
        scope={`Machine ${displayValue(selectedMachine.machineNo)} · Schedule master includes all production units.`}
        items={[
          { label: "Schedules", tone: "accent", value: machineSchedules.length },
          { label: "Records", tone: "positive", value: machineHistory.length },
          { label: "Filtered", tone: "information", value: filteredHistory.length },
          {
            label: "Schedule master",
            tone: "brand",
            value: maintenanceMasterRows.length,
          },
        ]}
      />
      <SectionCard>
        <CardHeader>
          <CardTitle>{displayValue(selectedMachine.machineNo)}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-4">
            <TileField
              label="Machine Family"
              value={selectedMachine.machineFamily}
              important
            />
            <TileField
              label="Machine Type"
              value={selectedMachine.machineType}
            />
            <TileField
              label="Machine Size"
              value={selectedMachine.machineName}
            />
            <TileField
              label="Machine Model No."
              value={selectedMachine.machineModelNo}
            />
            <TileField label="Machine Make" value={selectedMachine.machineMake} />
            <TileField label="Machine Load" value={selectedMachine.machineLoad} />
            <TileField
              label="Machine Serial No."
              value={selectedMachine.machineSerialNo}
            />
            <TileField
              label="Machine Installation Date"
              value={selectedMachine.machineInstallationDate}
            />
            <TileField
              label="Machine Stabiliser No."
              value={selectedMachine.machineStabiliserNo}
            />
            <TileField label="Machine MCB No." value={selectedMachine.machineMcbNo} />
            <TileField
              label="Machine Warranty"
              value={selectedMachine.machineWarranty}
            />
            <TileField
              label="Production Unit"
              value={machineProductionUnitLabel(selectedMachine)}
            />
            <TileField
              label="Machine Location"
              value={selectedMachine.location}
            />
            <TileField
              label="Machine Status"
              value={selectedMachine.status || "Active"}
            />
            <TileField label="Remarks" value={selectedMachine.remarks} />
            <TileField
              label="Maintenance Records"
              value={machineHistory.length}
              numeric
            />
          </div>
        </CardContent>
      </SectionCard>
      <MachineStoreAssets
        machineNumber={displayValue(selectedMachine.machineNo)}
      />
      <SectionCard>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>Assigned Maintenance Schedules</CardTitle>
            <CardDescription>
              {machineSchedules.length
                ? `${formatNumber(visibleScheduleCount)} of ${formatNumber(machineSchedules.length)} schedules shown`
                : "No Schedules Assigned Yet"}
            </CardDescription>
          </div>
          {canAssignMaintenanceSchedules ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={isScheduleFormOpen ? "secondary" : "default"}
                onClick={() => setIsScheduleFormOpen((open) => !open)}
              >
                <CalendarDays className="size-4" />
                {isScheduleFormOpen ? "Close Entry" : "Assign Schedule"}
              </Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4">
          {canAssignMaintenanceSchedules && isScheduleFormOpen ? (
            <div className="grid gap-4 rounded-lg border p-3">
              {!maintenanceMasterRows.length ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
                  <span>No Maintenance Schedule Master Saved Yet.</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => openDataEntry("maintenance_master", {})}
                  >
                    Open Maintenance Masters
                  </Button>
                </div>
              ) : null}
              {!checklistOptions.length ? (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] p-3 text-sm text-[var(--color-warning-text)]">
                  <span>No Maintenance Checklist Saved Yet.</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      openDataEntry(
                        "maintenance_checklist_master",
                        maintenanceChecklistMasterDefaults("machineMasterTab")
                      )
                    }
                  >
                    Open Checklists
                  </Button>
                </div>
              ) : null}
              {selectedChecklistRows.length ? (
                <MaintenanceChecklistPreview rows={selectedChecklistRows} />
              ) : null}
              <form className="grid gap-3" onSubmit={saveSchedule}>
                <input
                  type="hidden"
                  name="machineNo"
                  value={displayValue(selectedMachine.machineNo)}
                />
                <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
                  <Field label="Maintenance Schedule">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      value={selectedMaintenanceCode}
                      onChange={(event) => {
                        const code = event.target.value
                        setSelectedMaintenanceCode(code)
                        const master = maintenanceMasterRows.find(
                          (row) =>
                            machineKey(row.maintenanceCode) === machineKey(code)
                        )
                        setSelectedChecklistCode(
                          displayValue(master?.checklistCode) !== "-"
                            ? displayValue(master?.checklistCode)
                            : ""
                        )
                      }}
                      required
                    >
                      <option value="">Select Schedule</option>
                      {maintenanceMasterRows.map((row) => (
                        <option
                          key={displayValue(row.maintenanceCode)}
                          value={displayValue(row.maintenanceCode)}
                        >
                          {displayValue(row.maintenanceTitle)}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                  <Field label="Schedule Code">
                    <Input
                      value={displayValue(selectedMaintenance?.maintenanceCode)}
                      readOnly
                    />
                  </Field>
                  <Field label="Frequency Days">
                    <Input
                      value={displayValue(selectedMaintenance?.frequencyDays)}
                      readOnly
                    />
                  </Field>
                  <Field label="Checklist Code">
                    <Input
                      value={displayValue(selectedMaintenance?.checklistCode)}
                      readOnly
                    />
                  </Field>
                  <Field label="First Due Date">
                    <Input
                      name="firstDueDate"
                      type="date"
                      defaultValue={todayIsoDate()}
                      required
                    />
                  </Field>
                  <Field label="Estimated Minutes">
                    <Input
                      value={displayValue(
                        selectedMaintenance?.estimatedMinutes
                      )}
                      readOnly
                    />
                  </Field>
                  <Field label="Status">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      name="status"
                      defaultValue="Active"
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </SearchableSelect>
                  </Field>
                  <Field label="Remark">
                    <Input name="remark" />
                  </Field>
                </div>
                <Button
                  type="submit"
                  className="w-fit"
                  disabled={!selectedMaintenance}
                >
                  <CalendarDays className="size-4" />
                  Save Schedule
                </Button>
              </form>
            </div>
          ) : null}
          {machineSchedules.length ? (
            <div className="min-w-0">
              <OperationalTable
                containerClassName="rounded-lg border"
                onFilteredRowCountChange={(visible) =>
                  setVisibleScheduleCount(visible)
                }
              >
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Checklist</TableHead>
                    <TableHead>Frequency</TableHead>
                    <TableHead>First Due</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {machineSchedules.length ? (
                    machineSchedules.map((row) => (
                      <TableRow key={maintenanceScheduleKey(row)}>
                        <TableCell>
                          {displayValue(row.maintenanceCode)}
                        </TableCell>
                        <TableCell>
                          {displayValue(row.maintenanceTitle)}
                        </TableCell>
                        <TableCell>{displayValue(row.checklistCode)}</TableCell>
                        <TableCell>{maintenanceFrequencyLabel(row)}</TableCell>
                        <TableCell>{displayValue(row.firstDueDate)}</TableCell>
                        <TableCell>
                          <StatusBadge value={row.status || "Active"} />
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="h-24 text-center text-sm text-muted-foreground"
                      >
                        No Machine Schedules Match The Selected Filters.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </OperationalTable>
            </div>
          ) : (
            <EmptyRowsMessage>
              No Maintenance Schedules Saved For This Machine.
            </EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
      <SectionCard>
        <CardHeader>
          <CardTitle>Maintenance History</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-3 @4xl/main:grid-cols-2 @6xl/main:grid-cols-[minmax(0,1fr)_repeat(4,160px)]">
            <Label className="grid gap-1 text-xs font-medium text-muted-foreground">
              <span>Search</span>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  value={historyQuery}
                  placeholder="Search Maintenance Report"
                  onChange={(event) => setHistoryQuery(event.target.value)}
                />
              </div>
            </Label>
            <FilterSelect
              label="Type"
              value={historyTypeFilter}
              onChange={setHistoryTypeFilter}
              options={[
                ["", "All types"],
                ...typeOptions.map(
                  (value) => [value, value] as [string, string]
                ),
              ]}
            />
            <FilterSelect
              label="Code"
              value={historyCodeFilter}
              onChange={setHistoryCodeFilter}
              options={[
                ["", "All codes"],
                ...codeOptions.map(
                  (value) => [value, value] as [string, string]
                ),
              ]}
            />
            <FilterSelect
              label="Part"
              value={historyPartFilter}
              onChange={setHistoryPartFilter}
              options={[
                ["", "All parts"],
                ...partOptions.map(
                  (value) => [value, value] as [string, string]
                ),
              ]}
            />
            <FilterSelect
              label="Result"
              value={historyResultFilter}
              onChange={setHistoryResultFilter}
              options={[
                ["", "All results"],
                ...resultOptions.map(
                  (value) => [value, value] as [string, string]
                ),
              ]}
            />
          </div>
          {filteredHistory.length ? (
            <div className="min-w-0">
              <OperationalTable containerClassName="rounded-lg border">
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Maintenance</TableHead>
                    <TableHead>Items Changed</TableHead>
                    <TableHead>Done By</TableHead>
                    <TableHead>Result</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredHistory.map((row) => {
                    const key = maintenanceRecordKey(row)
                    return (
                      <TableRow
                        key={key}
                        className={
                          key === selectedReportKey ? "bg-muted/50" : ""
                        }
                      >
                        <TableCell>
                          {row.legacyHistory
                            ? formatIstDate(str(row.completedDate))
                            : formatIstDateTime(
                                str(row.completedAt || row.completedDate)
                              )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            value={row.maintenanceType || "Planned"}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">
                            {displayValue(row.maintenanceCode)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {displayValue(row.maintenanceTitle)}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-64 truncate">
                          {maintenanceChangedItems(row).join(", ") || "-"}
                        </TableCell>
                        <TableCell>{displayValue(row.completedBy)}</TableCell>
                        <TableCell>
                          <StatusBadge value={row.result} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedReportKey(key)}
                          >
                            Report
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </OperationalTable>
            </div>
          ) : (
            <EmptyRowsMessage>
              No Maintenance Records Match This Machine And Filter.
            </EmptyRowsMessage>
          )}
          {selectedReport ? (
            <MaintenanceReportDetail row={selectedReport} />
          ) : null}
        </CardContent>
      </SectionCard>
    </section>
  )
}

function MaintenancePanel({
  canRecordMaintenanceWork,
  productionControl,
  submitAction,
}: {
  canRecordMaintenanceWork: boolean
  productionControl: DashboardPayload
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const [taskDate, setTaskDate] = useState(() => todayIsoDate())
  const [requestRows, setRequestRows] = useState<MaintenanceRequestRow[]>([])
  const [requestReloadKey, setRequestReloadKey] = useState(0)
  const [selectedBreakdownTaskKey, setSelectedBreakdownTaskKey] = useState("")
  const [breakdownTarget, setBreakdownTarget] = useState<"machine" | "asset">("machine")
  const [assetCategoryFilter, setAssetCategoryFilter] = useState("")
  const [assetSubcategoryFilter, setAssetSubcategoryFilter] = useState("")
  const [selectedAssetBreakdownId, setSelectedAssetBreakdownId] = useState("")
  const [assetBreakdownReloadKey, setAssetBreakdownReloadKey] = useState(0)
  const [assetBreakdownStatus, setAssetBreakdownStatus] = useState<ActionStatus>(null)
  const [assetLoadError, setAssetLoadError] = useState("")
  const [assetBreakdownData, setAssetBreakdownData] = useState<{
    assets: Array<{
      assetCategory: string
      assetCode: string
      assetName: string
      assetSubcategory: string
      holderName: string | null
      itemCode: string
      status: string
    }>
    breakdowns: Array<{ assetCode: string; id: string; reasonName: string; startedAt: string }>
    runningIssues: Array<{
      assetCode: string
      id: string
      issue: string
      priority: string
      remark: string | null
      reportedAt: string
      reportedBy: string | null
    }>
    schedules: Array<{
      assetCode: string
      assetName: string
      changedItems: string[]
      checklistCode: string | null
      checklistSteps: Array<{ sequence: number; value: string; remark: string }>
      endedAt: string | null
      frequencyDays: number
      holderName: string | null
      itemCode: string
      maintenanceCode: string
      maintenanceTitle: string
      nextDueOn: string
      scheduleId: string
      startedAt: string | null
      taskStatus: string | null
      workDone: string | null
    }>
  }>({ assets: [], breakdowns: [], runningIssues: [], schedules: [] })
  const [followUps, setFollowUps] = useState<MaintenanceFollowUp[]>([])
  const [followUpReloadKey, setFollowUpReloadKey] = useState(0)
  const followUpsByKey = useMemo(
    () => {
      const byKey = new Map<string, MaintenanceFollowUp[]>()
      for (const followUp of followUps) {
        byKey.set(followUp.targetKey, [...(byKey.get(followUp.targetKey) ?? []), followUp])
      }
      return byKey
    },
    [followUps]
  )
  const followUpCell = (kind: "machine" | "asset", targetKey: string, equipment: string) => (
    <TableCell>
      <MaintenanceFollowUpCell
        canAdd={canRecordMaintenanceWork}
        equipment={equipment}
        followUps={followUpsByKey.get(targetKey.toLowerCase()) ?? []}
        kind={kind}
        onSaved={() => setFollowUpReloadKey((key) => key + 1)}
        targetKey={targetKey}
      />
    </TableCell>
  )
  const [entryKind, setEntryKind] = useState<"breakdown" | "running-issue">("breakdown")
  const [convertingIssue, setConvertingIssue] = useState<
    | { kind: "machine"; equipment: string; issue: string; key: string }
    | { kind: "asset"; equipment: string; issue: string; key: string }
    | null
  >(null)
  const [changedItems, setChangedItems] = useState([""])
  const [selectedSchedule, setSelectedSchedule] =
    useState<DashboardPayload | null>(null)
  const [checklistSteps, setChecklistSteps] = useState<
    MaintenanceChecklistStep[]
  >([])
  const [startedAt, setStartedAt] = useState("")
  const [endedAt, setEndedAt] = useState("")
  const [plannedChangedItems, setPlannedChangedItems] = useState([""])
  const [workDone, setWorkDone] = useState("")
  const [checklistStatus, setChecklistStatus] = useState<ActionStatus>(null)
  const [isSavingChecklist, setIsSavingChecklist] = useState(false)
  const [isCompletingBreakdown, setIsCompletingBreakdown] = useState(false)
  const [breakdownCompletionStatus, setBreakdownCompletionStatus] = useState<ActionStatus>(null)
  const workPhotosRef = useRef<MaintenanceWorkPhotosHandle>(null)
  const [savedProgress, setSavedProgress] = useState<
    Record<string, DashboardPayload>
  >({})
  const machineRows = useMemo(
    () =>
      maintenanceMachineRows(asArray(productionControl.machinePlanningRows)),
    [productionControl.machinePlanningRows]
  )
  const scheduleRows = useMemo(
    () => plannedMaintenanceScheduleRows(asArray(productionControl.maintenanceScheduleRows)),
    [productionControl.maintenanceScheduleRows]
  )
  const completionRows = asArray(productionControl.maintenanceTaskRows)
  const employeeMasterPage = usePostgresOperationalPage("/api/employee-master")
  const currentEmployeeCode = str(employeeMasterPage.data?.currentEmployeeCode)
  const signedInAccountName = str(employeeMasterPage.data?.currentUserName)
  const linkedEmployee = useMemo(
    () => activeEmployeeForCode(asArray(employeeMasterPage.data?.rows), currentEmployeeCode),
    [employeeMasterPage.data?.rows, currentEmployeeCode]
  )
  const signedInPerformer = linkedEmployee ??
    (signedInAccountName ? { code: "", name: signedInAccountName } : null)
  const performerDisplay = signedInPerformer
    ? [signedInPerformer.code, signedInPerformer.name].filter(Boolean).join(" - ")
    : "Signed-in account name required"
  const checklistRows = asArray(
    productionControl.maintenanceChecklistMasterRows
  )
  const activeChecklistRows = useMemo(
    () => mergeMaintenanceChecklistRows(checklistRows),
    [checklistRows]
  )
  const productionRunRows = useMemo(
    () => asArray(productionControl.productionRunRows),
    [productionControl.productionRunRows]
  )
  const dueRows = useMemo(
    () =>
      maintenanceDueRows(
        scheduleRows,
        completionRows,
        machineRows,
        activeChecklistRows,
        productionRunRows
      ),
    [
      scheduleRows,
      completionRows,
      machineRows,
      activeChecklistRows,
      productionRunRows,
    ]
  )
  const assetDueRows = useMemo(() => assetBreakdownData.schedules.map((schedule) => ({
    assetCode: schedule.assetCode,
    assetScheduleId: schedule.scheduleId,
    machineType: schedule.assetName,
    location: schedule.holderName,
    maintenanceCode: schedule.maintenanceCode,
    maintenanceTitle: schedule.maintenanceTitle,
    checklistCode: schedule.checklistCode,
    checklistTitle: maintenanceChecklistTitle(activeChecklistRows, schedule.checklistCode),
    checklistSteps: maintenanceChecklistRowsForCode(activeChecklistRows, schedule.checklistCode),
    savedChecklistSteps: schedule.checklistSteps,
    changedItems: schedule.changedItems,
    startedAt: schedule.startedAt,
    endedAt: schedule.endedAt,
    workDone: schedule.workDone,
    taskStatus: schedule.taskStatus,
    frequencyDays: schedule.frequencyDays,
    nextDueDate: schedule.nextDueOn,
    status: schedule.nextDueOn < todayIsoDate() ? "Overdue"
      : schedule.nextDueOn === todayIsoDate() ? "Due" : "Upcoming",
  } as DashboardPayload)), [assetBreakdownData.schedules, activeChecklistRows])
  const dueNowRows = [...dueRows, ...assetDueRows].filter((row) => row.status !== "Upcoming")
  const workRows = useMemo(
    () => unifiedMechanicalWorkRows([...dueRows, ...assetDueRows], requestRows),
    [dueRows, assetDueRows, requestRows]
  )
  const visibleWorkRows = useMemo(
    () => mechanicalWorkRowsForDate(workRows, taskDate),
    [workRows, taskDate]
  )
  const breakdownRows = completionRows.filter(
    (row) => str(row.maintenanceType).toLowerCase() === "breakdown"
  )
  const openBreakdownRows = breakdownRows.filter(
    (row) => str(row.status).toLowerCase() === "in progress"
  )
  const openRunningIssueRows = completionRows.filter(
    (row) =>
      str(row.maintenanceType).toLowerCase() === "running issue" &&
      str(row.status).toLowerCase() === "open"
  )
  const selectedBreakdown = [...openBreakdownRows, ...openRunningIssueRows].find(
    (row) => str(row.taskId) === selectedBreakdownTaskKey
  )
  const selectedIsRunningIssue =
    str(selectedBreakdown?.maintenanceType).toLowerCase() === "running issue"
  const assetsWithoutBreakdown = assetBreakdownData.assets.filter((asset) =>
    !assetBreakdownData.breakdowns.some((breakdown) => breakdown.assetCode === asset.assetCode)
  )
  const assetCategories = [...new Set(assetsWithoutBreakdown.map((asset) => asset.assetCategory))].sort()
  const assetSubcategories = [...new Set(assetsWithoutBreakdown
    .filter((asset) => !assetCategoryFilter || asset.assetCategory === assetCategoryFilter)
    .map((asset) => asset.assetSubcategory))].sort()
  const selectableAssets = assetsWithoutBreakdown.filter((asset) =>
    (!assetCategoryFilter || asset.assetCategory === assetCategoryFilter) &&
    (!assetSubcategoryFilter || asset.assetSubcategory === assetSubcategoryFilter)
  )
  const selectedAssetBreakdown = assetBreakdownData.breakdowns.find(
    (row) => row.id === selectedAssetBreakdownId
  )
  const selectedAssetIssue = assetBreakdownData.runningIssues.find(
    (row) => row.id === selectedAssetBreakdownId
  )
  const runningIssueCount =
    openRunningIssueRows.length + assetBreakdownData.runningIssues.length
  const raisingRunningIssue = entryKind === "running-issue" && !convertingIssue
  const downtimeReasons = useMemo(() => {
    const byCode = new Map<string, { code: string; name: string }>()
    for (const row of asArray(productionControl.rejectionReasonMasterRows)) {
      if (str(row.status || "Active").toLowerCase() === "inactive") continue
      const code = str(row.code)
      const name = str(
        row.rejectionReason || row.downtimeReason || row.reason || row.name
      )
      if (code && name) byCode.set(code.toLowerCase(), { code, name })
    }
    return [...byCode.values()].sort((left, right) =>
      left.code.localeCompare(right.code, undefined, { numeric: true })
    )
  }, [productionControl.rejectionReasonMasterRows])

  useEffect(() => {
    let active = true
    void fetch("/api/maintenance/requests", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return { rows: [] }
        return (await response.json()) as { rows?: MaintenanceRequestRow[] }
      })
      .then((result) => {
        if (active) setRequestRows(result.rows ?? [])
      })
      .catch(() => {
        if (active) setRequestRows([])
      })
    return () => {
      active = false
    }
  }, [requestReloadKey])

  useEffect(() => {
    let active = true
    void fetch("/api/maintenance/assets", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Asset maintenance could not be loaded.")
        return (await response.json()) as typeof assetBreakdownData
      })
      .then((data) => { if (active) { setAssetBreakdownData(data); setAssetLoadError("") } })
      .catch((error: unknown) => {
        if (active) {
          const message = error instanceof Error ? error.message : "Asset maintenance could not be loaded."
          setAssetLoadError(message)
        }
      })
    return () => { active = false }
  }, [assetBreakdownReloadKey])

  // Follow-ups of closed records drop out, so reload when either list changes.
  useEffect(() => {
    let active = true
    void fetch("/api/maintenance/follow-ups", { cache: "no-store" })
      .then(async (response) =>
        response.ok ? ((await response.json()) as { rows: MaintenanceFollowUp[] }).rows : []
      )
      .then((rows) => { if (active) setFollowUps(rows) })
      .catch(() => { if (active) setFollowUps([]) })
    return () => { active = false }
  }, [followUpReloadKey, assetBreakdownReloadKey])

  async function submitAssetMaintenance(body: Record<string, unknown>) {
    const response = await fetch("/api/maintenance/assets", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
    const result = (await response.json()) as { error?: string }
    if (!response.ok) throw new Error(result.error || "Asset maintenance update failed.")
    setAssetBreakdownReloadKey((current) => current + 1)
  }

  async function advanceRequest(
    requestId: string,
    action: "start" | "complete"
  ) {
    const response = await fetch("/api/maintenance/requests", {
      body: JSON.stringify({ action, requestId }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    })
    if (!response.ok) throw new Error("Maintenance request update failed.")
    setRequestReloadKey((current) => current + 1)
  }

  function taskKeyForSchedule(row: DashboardPayload) {
    if (row.assetScheduleId) return `asset|${row.assetScheduleId}|${row.nextDueDate}`
    const occurrence =
      maintenanceFrequencyBasis(row) === "running"
        ? isoDateValue(row.lastCompletedDate || row.firstDueDate) || "initial"
        : isoDateValue(row.nextDueDate) || todayIsoDate()
    return maintenanceTaskId(row, occurrence)
  }

  function photoTargetForSchedule(row: DashboardPayload): MaintenanceWorkPhotoTarget {
    return row.assetScheduleId
      ? { kind: "asset-planned", scheduleId: str(row.assetScheduleId), dueOn: str(row.nextDueDate) }
      : { kind: "machine", taskKey: taskKeyForSchedule(row) }
  }

  function openMaintenanceChecklist(row: DashboardPayload) {
    const taskKey = taskKeyForSchedule(row)
    const draft = row.assetScheduleId ? row :
      savedProgress[taskKey] ?? completionRows.find(
        (task) =>
          str(task.taskId) === taskKey && str(task.status) === "In Progress"
      )
    setChecklistSteps(
      maintenanceChecklistStepsForSchedule(
        activeChecklistRows,
        str(row.checklistCode),
        row.assetScheduleId ? row.savedChecklistSteps : draft?.checklistSteps
      )
    )
    setStartedAt(
      draft?.startedAt
        ? istDateTimeInputValue(str(draft.startedAt))
        : canRecordMaintenanceWork ? istDateTimeInputValue() : ""
    )
    setEndedAt(draft?.endedAt ? istDateTimeInputValue(str(draft.endedAt)) : "")
    setPlannedChangedItems(
      maintenanceChangedItems(draft ?? {}).length
        ? maintenanceChangedItems(draft ?? {})
        : [""]
    )
    setWorkDone(str(draft?.workDone))
    setChecklistStatus(null)
    setSelectedSchedule(row)
  }

  function updateChecklistStep(
    sequence: number,
    field: "value" | "remark",
    value: string
  ) {
    setChecklistSteps((current) =>
      current.map((step) => {
        if (step.sequence !== sequence) return step
        return {
          ...step,
          [field]: value,
          result:
            field === "value"
              ? value
                ? step.inputType === "checkbox"
                  ? value === "Yes"
                    ? "OK"
                    : "Not OK"
                  : "Recorded"
                : ""
              : step.result,
        }
      })
    )
  }

  async function saveMaintenanceChecklist(complete: boolean) {
    const row = selectedSchedule
    if (!canRecordMaintenanceWork || !row || isSavingChecklist) return
    const performer = signedInPerformer
    if (!performer) {
      setChecklistStatus({
        tone: "destructive",
        message: "Your signed-in account needs a name to record maintenance work.",
      })
      return
    }
    const startIso = istDateTimeInputToIso(startedAt)
    const endIso = endedAt ? istDateTimeInputToIso(endedAt) : ""
    if (!startIso || (complete && !endIso)) {
      setChecklistStatus({
        tone: "destructive",
        message: "Enter valid maintenance start and end times.",
      })
      return
    }
    if (endIso && new Date(endIso).getTime() < new Date(startIso).getTime()) {
      setChecklistStatus({
        tone: "destructive",
        message: "End time must be after start time.",
      })
      return
    }
    if (
      complete &&
      ((!row.assetScheduleId && !checklistSteps.length) ||
        checklistSteps.some((step) => step.required && !step.value.trim()))
    ) {
      setChecklistStatus({
        tone: "destructive",
        message: "Complete every required checklist point.",
      })
      return
    }
    const completedDate = endIso ? istDateValue(endIso) : todayIsoDate()
    const dueDate = isoDateValue(row.nextDueDate) || completedDate
    const frequencyDays = optionalNumber(row.frequencyDays) ?? 0
    const changedItems = plannedChangedItems.map(str).filter(Boolean)
    const actualMinutes = maintenanceDurationMinutes(startIso, endIso)
    const payload = {
      taskId: taskKeyForSchedule(row),
      maintenanceType: "Planned",
      scheduleKey: maintenanceScheduleKey(row),
      productionFloorCode: str(row.productionFloorCode),
      machineNo: displayValue(row.machineNo),
      machineType:
        displayValue(row.machineType) !== "-"
          ? displayValue(row.machineType)
          : "",
      maintenanceCode: displayValue(row.maintenanceCode),
      maintenanceTitle: displayValue(row.maintenanceTitle),
      frequencyBasis: maintenanceFrequencyBasis(row),
      checklistCode:
        displayValue(row.checklistCode) !== "-"
          ? displayValue(row.checklistCode)
          : "",
      checklistTitle:
        displayValue(row.checklistTitle) !== "-"
          ? displayValue(row.checklistTitle)
          : "",
      checklistSteps,
      dueDate,
      completedDate: complete ? completedDate : "",
      startedAt: startIso,
      endedAt: endIso,
      completedAt: complete ? endIso : "",
      completedBy: performer.name,
      completedByEmployeeCode: performer.code || null,
      actualMinutes,
      status: complete ? "Completed" : "In Progress",
      result: complete ? "Completed" : "In Progress",
      changedItems,
      partsChanged: changedItems.join(", "),
      workDone,
      nextDueDate:
        !complete || maintenanceFrequencyBasis(row) === "running"
          ? ""
          : frequencyDays > 0
            ? addIsoDays(completedDate, frequencyDays)
            : "",
      remark: workDone,
    }
    setIsSavingChecklist(true)
    setChecklistStatus(null)
    try {
      const save = async (finish: boolean) => {
        if (row.assetScheduleId) {
          await submitAssetMaintenance({
            action: "save-planned",
            scheduleId: row.assetScheduleId,
            dueOn: row.nextDueDate,
            startedAt: startIso,
            endedAt: endIso || null,
            status: finish ? "Completed" : "In Progress",
            checklistSteps: checklistSteps.map(({ sequence, value, remark }) => ({ sequence, value, remark })),
            changedItems,
            workDone,
          })
          return
        }
        const savedPayload = finish ? payload : {
          ...payload,
          completedAt: "",
          completedDate: "",
          nextDueDate: "",
          result: "In Progress",
          status: "In Progress",
        }
        await submitAction("data-entry", {
          entryType: "maintenance_task",
          key: dataEntryKey("maintenance_task", savedPayload),
          payload: savedPayload,
        })
        setSavedProgress((current) => ({ ...current, [payload.taskId]: savedPayload }))
      }
      if (!complete || workPhotosRef.current?.hasPending()) await save(false)
      await workPhotosRef.current?.uploadPending()
      if (complete) await save(true)
      setChecklistStatus({
        tone: "default",
        message: complete
          ? "Maintenance completed."
          : "Checklist progress saved.",
      })
      setSelectedSchedule(null)
    } catch (error) {
      setChecklistStatus({
        tone: "destructive",
        message:
          error instanceof Error ? error.message : "Checklist save failed.",
      })
    } finally {
      setIsSavingChecklist(false)
    }
  }

  async function startBreakdownMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    if (breakdownTarget === "asset") {
      const startedAt = istDateTimeInputToIso(str(formData.get("startedAt")))
      const reasonCode = str(formData.get("downtimeReasonCode"))
      const reason = downtimeReasons.find((candidate) => candidate.code === reasonCode)
      try {
        if (raisingRunningIssue) {
          if (!startedAt) throw new Error("Select a valid reported time.")
          await submitAssetMaintenance({
            action: "raise-issue",
            assetCode: str(formData.get("assetCode")),
            issue: str(formData.get("runningIssue")),
            priority: str(formData.get("priority")),
            remark: str(formData.get("remark")),
            reportedAt: startedAt,
          })
          setAssetBreakdownStatus({ tone: "default", message: "Asset running issue recorded." })
          form.reset()
          return
        }
        if (!startedAt || !reason) throw new Error("Select a valid start time and reason.")
        await submitAssetMaintenance({
          action: "start",
          assetCode: str(formData.get("assetCode")),
          reasonCode,
          reasonName: reason.name,
          remark: str(formData.get("remark")),
          runningIssueId: convertingIssue?.kind === "asset" ? convertingIssue.key : null,
          startedAt,
        })
        setAssetBreakdownStatus({ tone: "default", message: "Asset breakdown started." })
        setConvertingIssue(null)
        form.reset()
      } catch (error) {
        setAssetBreakdownStatus({
          tone: "destructive",
          message: error instanceof Error ? error.message : "Asset breakdown failed.",
        })
      }
      return
    }
    const machineNo = str(formData.get("machineNo"))
    const machine = machineRows.find(
      (row) => machineKey(row.machineNo) === machineKey(machineNo)
    )
    const startedAt = istDateTimeInputToIso(str(formData.get("startedAt")))
    if (raisingRunningIssue) {
      if (!startedAt) throw new Error("Select a valid reported time.")
      const issuePayload = {
        taskId: runningIssueTaskId(machineNo, startedAt),
        maintenanceType: "Running Issue",
        machineNo,
        productionFloorCode: str(machine?.productionFloorCode),
        priority: str(formData.get("priority")),
        reportedAt: startedAt,
        runningIssue: str(formData.get("runningIssue")),
        remark: str(formData.get("remark")),
      }
      await submitAction("data-entry", {
        entryType: "maintenance_task",
        key: dataEntryKey("maintenance_task", issuePayload),
        payload: issuePayload,
      })
      form.reset()
      return
    }
    if (!startedAt) throw new Error("Select a valid breakdown start time.")
    const downtimeReasonCode = str(formData.get("downtimeReasonCode"))
    const downtimeReason = downtimeReasons.find(
      (reason) => reason.code === downtimeReasonCode
    )
    if (!downtimeReason) throw new Error("Select a downtime reason.")
    const payload = {
      breakdownAction: "start",
      taskId:
        convertingIssue?.kind === "machine"
          ? convertingIssue.key
          : breakdownMaintenanceTaskId(machineNo, startedAt),
      maintenanceType: "Breakdown",
      machineNo,
      machineType:
        displayValue(machine?.machineType) !== "-"
          ? displayValue(machine?.machineType)
          : "",
      machineName:
        displayValue(machine?.machineName) !== "-"
          ? displayValue(machine?.machineName)
          : "",
      productionFloorCode: str(machine?.productionFloorCode),
      location:
        displayValue(machine?.location) !== "-"
          ? displayValue(machine?.location)
          : "",
      maintenanceCode: str(formData.get("maintenanceCode")) || "BREAKDOWN",
      maintenanceTitle:
        str(formData.get("maintenanceTitle")) || "Breakdown maintenance",
      startedAt,
      status: "In Progress",
      downtimeReasonCode,
      breakdownReason: downtimeReason.name,
      remark: str(formData.get("remark")),
    }
    await submitAction("data-entry", {
      entryType: "maintenance_task",
      key: dataEntryKey("maintenance_task", payload),
      payload,
    })
    setConvertingIssue(null)
    form.reset()
  }

  function startBreakdownFromIssue(issue: NonNullable<typeof convertingIssue>) {
    setConvertingIssue(issue)
    setBreakdownTarget(issue.kind)
    setEntryKind("breakdown")
    setAssetBreakdownStatus(null)
    document.getElementById("maintenance-entry-form")?.scrollIntoView({ behavior: "smooth" })
  }

  async function completeBreakdownMaintenance(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()
    if (isCompletingBreakdown) return
    const form = event.currentTarget
    const formData = new FormData(form)
    const taskId = str(formData.get("taskId"))
    const completedAt = istDateTimeInputToIso(str(formData.get("completedAt")))
    const performer = signedInPerformer
    const payload = {
      ...(selectedIsRunningIssue
        ? { maintenanceType: "Running Issue", runningIssueAction: "resolve" }
        : { maintenanceType: "Breakdown", breakdownAction: "complete" }),
      changedItems: changedItems.map(str).filter(Boolean),
      completedAt,
      completedBy: performer?.name ?? "",
      completedByEmployeeCode: performer?.code || null,
      result: "Completed",
      taskId,
      workDone: str(formData.get("workDone")),
      remark: str(formData.get("remark")),
    }
    setIsCompletingBreakdown(true)
    setBreakdownCompletionStatus(null)
    try {
      if (!completedAt) throw new Error("Select a valid completion time.")
      if (!performer) throw new Error("Your signed-in account needs a name to record maintenance work.")
      if (!payload.workDone) throw new Error("Enter the work done.")
      await workPhotosRef.current?.uploadPending()
      await submitAction("data-entry", {
        entryType: "maintenance_task",
        key: dataEntryKey("maintenance_task", payload),
        payload,
      })
      setSelectedBreakdownTaskKey("")
      setChangedItems([""])
    } catch (error) {
      setBreakdownCompletionStatus({ tone: "destructive", message: error instanceof Error ? error.message : "Breakdown could not be completed." })
    } finally {
      setIsCompletingBreakdown(false)
    }
  }

  async function completeAssetBreakdownMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const selected = selectedAssetBreakdown ?? selectedAssetIssue
    if (!selected || isCompletingBreakdown) return
    const formData = new FormData(event.currentTarget)
    setIsCompletingBreakdown(true)
    setBreakdownCompletionStatus(null)
    try {
      const completedAt = istDateTimeInputToIso(str(formData.get("completedAt")))
      if (!completedAt) throw new Error("Select a valid completion time.")
      if (!str(formData.get("workDone"))) throw new Error("Enter the work done.")
      await workPhotosRef.current?.uploadPending()
      await submitAssetMaintenance({
        action: "complete",
        breakdownId: selected.id,
        changedItems: changedItems.map(str).filter(Boolean),
        completedAt,
        remark: str(formData.get("remark")),
        workDone: str(formData.get("workDone")),
      })
      setSelectedAssetBreakdownId("")
      setChangedItems([""])
      setAssetBreakdownStatus({
        tone: "default",
        message: selectedAssetIssue ? "Asset running issue closed." : "Asset breakdown completed.",
      })
    } catch (error) {
      setBreakdownCompletionStatus({
        tone: "destructive",
        message: error instanceof Error ? error.message : "Asset breakdown could not be completed.",
      })
    } finally {
      setIsCompletingBreakdown(false)
    }
  }

  if (selectedSchedule) {
    const checklistFieldsDisabled = !canRecordMaintenanceWork || isSavingChecklist
    const answeredCount = checklistSteps.filter((step) =>
      step.value.trim()
    ).length
    const elapsedMinutes = maintenanceDurationMinutes(
      istDateTimeInputToIso(startedAt),
      istDateTimeInputToIso(endedAt)
    )
    return (
      <section className="grid min-w-0 gap-4">
        <PageHeader
          title="Maintenance Checklist"
          actions={
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedSchedule(null)}
            >
              <ArrowLeft className="size-4" /> Back to Tasks
            </Button>
          }
        />
        <SectionCard>
          <CardHeader>
            <CardTitle>
              {checklistSteps.length
                ? `${displayValue(selectedSchedule.checklistCode)} - ${displayValue(selectedSchedule.checklistTitle)}`
                : "Maintenance work"}
            </CardTitle>
            <CardDescription>
              {displayValue(selectedSchedule.assetCode || selectedSchedule.machineNo)} /{" "}
              {displayValue(selectedSchedule.maintenanceCode)} -{" "}
              {displayValue(selectedSchedule.maintenanceTitle)}
              <br />
              {answeredCount} of {checklistSteps.length} points answered.
              {canRecordMaintenanceWork ? " Save progress to finish later." : null}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Tabs defaultValue="checklist">
              <TabsList aria-label="Maintenance entry">
                <TabsTrigger value="checklist">Checklist and work</TabsTrigger>
                <TabsTrigger value="photos">Photos</TabsTrigger>
              </TabsList>
              <TabsContent className="grid gap-4 data-[state=inactive]:hidden" forceMount value="checklist">
            {checklistSteps.length ? (
              <OperationalTable containerClassName="max-h-[65vh] rounded-lg border">
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead className="min-w-14">Step</TableHead>
                    <TableHead className="min-w-80">Check Point</TableHead>
                    <TableHead className="min-w-36">Entry</TableHead>
                    <TableHead className="min-w-48">Remark</TableHead>
                    <TableHead>Required</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {checklistSteps.map((step) => (
                    <TableRow key={step.sequence}>
                      <TableCell>{step.sequence}</TableCell>
                      <TableCell className="font-medium whitespace-normal">
                        {step.stepDescription}
                      </TableCell>
                      <TableCell>
                        {step.inputType === "checkbox" ? (
                          <SearchableSelect
                            aria-label={`Step ${step.sequence} entry`}
                            className="h-9 min-w-32 rounded-md border bg-background px-2 text-sm"
                            disabled={checklistFieldsDisabled}
                            value={step.value}
                            onChange={(event) =>
                              updateChecklistStep(
                                step.sequence,
                                "value",
                                event.target.value
                              )
                            }
                          >
                            <option value="">Select</option>
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                          </SearchableSelect>
                        ) : (
                          <Input
                            aria-label={`Step ${step.sequence} entry`}
                            className="h-9 min-w-32"
                            disabled={checklistFieldsDisabled}
                            type={
                              step.inputType === "number" ? "number" : "text"
                            }
                            value={step.value}
                            onChange={(event) =>
                              updateChecklistStep(
                                step.sequence,
                                "value",
                                event.target.value
                              )
                            }
                          />
                        )}
                      </TableCell>
                      <TableCell>
                        <Input
                          aria-label={`Step ${step.sequence} remark`}
                          className="h-9 min-w-44"
                          disabled={checklistFieldsDisabled}
                          value={step.remark}
                          onChange={(event) =>
                            updateChecklistStep(
                              step.sequence,
                              "remark",
                              event.target.value
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>{step.required ? "Yes" : "No"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </OperationalTable>
            ) : (
              <EmptyRowsMessage>
                No checklist points found for this maintenance schedule.
              </EmptyRowsMessage>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {canRecordMaintenanceWork ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="maintenance-completed-by">
                    Performed by
                  </Label>
                  <Input
                    id="maintenance-completed-by"
                    readOnly
                    value={performerDisplay}
                  />
                </div>
              ) : null}
              <div className="grid gap-1.5">
                <Label htmlFor="maintenance-started-at">Start date and time</Label>
                <Input
                  id="maintenance-started-at"
                  type="datetime-local"
                  disabled={checklistFieldsDisabled}
                  value={startedAt}
                  onChange={(event) => setStartedAt(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="maintenance-ended-at">End date and time</Label>
                <Input
                  id="maintenance-ended-at"
                  type="datetime-local"
                  disabled={checklistFieldsDisabled}
                  value={endedAt}
                  onChange={(event) => setEndedAt(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="maintenance-actual-minutes">Actual minutes</Label>
                <Input
                  id="maintenance-actual-minutes"
                  readOnly
                  value={elapsedMinutes ?? ""}
                />
              </div>
              <div className="grid gap-2">
                <Label>Parts changed</Label>
                {plannedChangedItems.map((item, index) => (
                  <div className="flex gap-2" key={index}>
                    <Input
                      aria-label={`Changed part ${index + 1}`}
                      disabled={checklistFieldsDisabled}
                      value={item}
                      onChange={(event) =>
                        setPlannedChangedItems((current) =>
                          current.map((value, itemIndex) =>
                            itemIndex === index ? event.target.value : value
                          )
                        )
                      }
                    />
                    {canRecordMaintenanceWork && plannedChangedItems.length > 1 ? (
                      <Button
                        aria-label={`Remove changed part ${index + 1}`}
                        disabled={isSavingChecklist}
                        onClick={() =>
                          setPlannedChangedItems((current) =>
                            current.filter((_, itemIndex) => itemIndex !== index)
                          )
                        }
                        size="icon"
                        type="button"
                        variant="outline"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                ))}
                {canRecordMaintenanceWork ? (
                  <Button
                    className="w-fit"
                    disabled={isSavingChecklist}
                    onClick={() =>
                      setPlannedChangedItems((current) => [...current, ""])
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Plus className="size-4" /> Add part
                  </Button>
                ) : null}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="maintenance-work-done">
                  Work done / remarks
                </Label>
                <Input
                  id="maintenance-work-done"
                  disabled={checklistFieldsDisabled}
                  value={workDone}
                  onChange={(event) => setWorkDone(event.target.value)}
                />
              </div>
            </div>
              </TabsContent>
              <TabsContent className="data-[state=inactive]:hidden" forceMount value="photos">
                <MaintenanceWorkPhotos
                  disabled={checklistFieldsDisabled}
                  key={taskKeyForSchedule(selectedSchedule)}
                  ref={workPhotosRef}
                  target={photoTargetForSchedule(selectedSchedule)}
                />
              </TabsContent>
            </Tabs>
            {checklistStatus ? (
              <AlertMessage tone={checklistStatus.tone}>
                {checklistStatus.message}
              </AlertMessage>
            ) : null}
            {canRecordMaintenanceWork ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSavingChecklist || !signedInPerformer}
                  onClick={() => void saveMaintenanceChecklist(false)}
                >
                  Save Progress
                </Button>
                <Button
                  type="button"
                  disabled={isSavingChecklist || !signedInPerformer || (!selectedSchedule.assetScheduleId && !checklistSteps.length)}
                  onClick={() => void saveMaintenanceChecklist(true)}
                >
                  <CheckCircle2 className="size-4" /> Complete Maintenance
                </Button>
              </div>
            ) : null}
          </CardContent>
        </SectionCard>
      </section>
    )
  }

  return (
    <section className="grid gap-4">
      <MetricSummary
        scope="Machine and asset maintenance with Mechanical requests across every production unit."
        items={[
          { label: "Machines", tone: "brand", value: machineRows.length },
          { label: "Assets", tone: "brand", value: new Set(assetBreakdownData.schedules.map((row) => row.assetCode)).size },
          {
            label: "Saved schedules",
            tone: "positive",
            value: scheduleRows.length + assetDueRows.length,
          },
          { label: "Due now", tone: "warning", value: dueNowRows.length },
          {
            label: "Request work",
            tone: "information",
            value: requestRows.length,
          },
          {
            label: "Open breakdowns",
            tone: "danger",
            value: openBreakdownRows.length + assetBreakdownData.breakdowns.length,
          },
          { label: "Running issues", tone: "warning", value: runningIssueCount },
        ]}
      />
      <SectionCard
        className={dueNowRows.length ? "border-[var(--color-warning)]/30" : ""}
      >
        <CardHeader>
          <CardTitle>Maintenance Pending Tasks</CardTitle>
          <CardDescription>
            {taskDate
              ? `${taskDate === todayIsoDate() ? "Today's and overdue" : formatIstDate(`${taskDate}T00:00:00+05:30`)} tasks · ${visibleWorkRows.length} pending`
              : `All dates · ${visibleWorkRows.length} pending`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <div className="grid gap-1">
              <Label htmlFor="mechanical-task-date">Task date (IST)</Label>
              <Input
                className="w-44"
                id="mechanical-task-date"
                onChange={(event) => setTaskDate(event.target.value)}
                type="date"
                value={taskDate}
              />
            </div>
            <Button
              onClick={() => setTaskDate(todayIsoDate())}
              type="button"
              variant={taskDate === todayIsoDate() ? "default" : "outline"}
            >
              Today
            </Button>
            <Button
              onClick={() => setTaskDate("")}
              type="button"
              variant={taskDate ? "outline" : "default"}
            >
              All dates
            </Button>
          </div>
          {assetLoadError ? (
            <AlertMessage tone="destructive">{assetLoadError}</AlertMessage>
          ) : null}
          {checklistStatus ? (
            <AlertMessage tone={checklistStatus.tone}>
              {checklistStatus.message}
            </AlertMessage>
          ) : null}
          {visibleWorkRows.length ? (
            <div className="min-w-0 rounded-lg border">
              <OperationalTable filterStorageKey={`mechanical-pending-tasks-${taskDate || "all"}`}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Work Type</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Machine / Asset / Location</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Relevant Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Assignee</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleWorkRows.map((work) => {
                    const scheduled =
                      work.workType === "Scheduled"
                        ? (work.scheduled as DashboardPayload)
                        : null
                    const taskState = scheduled?.assetScheduleId
                      ? { status: scheduled.taskStatus }
                      : scheduled
                      ? savedProgress[taskKeyForSchedule(scheduled)] ??
                        completionRows.find(
                          (task) =>
                            str(task.taskId) === taskKeyForSchedule(scheduled)
                        )
                      : null
                    return (
                      <TableRow
                        className={
                          work.priority === "Urgent"
                            ? "bg-[var(--color-error-bg)]/55 hover:bg-[var(--color-error-bg)]/75"
                            : undefined
                        }
                        key={
                          work.workType === "Scheduled"
                            ? `scheduled:${maintenanceScheduleKey(
                                work.scheduled as DashboardPayload
                              )}`
                            : `request:${work.requestId}`
                        }
                      >
                        <TableCell>
                          <Badge variant="outline">{work.workType}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              work.priority === "Urgent"
                                ? "destructive"
                                : "secondary"
                            }
                          >
                            {work.priority}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">
                            {work.machineOrLocation}
                          </div>
                          {scheduled ? (
                            <div className="text-xs text-muted-foreground">
                              {displayValue(scheduled.machineType)}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="max-w-96">
                          {scheduled ? (
                            <>
                              <div className="font-medium">
                                {displayValue(scheduled.maintenanceCode)} -{" "}
                                {displayValue(scheduled.maintenanceTitle)}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                Every {maintenanceFrequencyLabel(scheduled)} ·{" "}
                                {formatNumber(
                                  asArray(scheduled.checklistSteps).length
                                )}{" "}
                                checklist steps
                              </div>
                            </>
                          ) : (
                            <div className="line-clamp-3">
                              {work.description}
                            </div>
                          )}
                        </TableCell>
                        <TableCell data-filter-value={istDateValue(work.date)}>
                          <div>
                            {work.date
                              ? scheduled
                                ? formatIstDate(work.date)
                                : formatIstDateTime(work.date)
                              : "—"}
                          </div>
                          {scheduled &&
                          displayValue(scheduled.dueProgress) !== "-" ? (
                            <div className="text-xs text-muted-foreground">
                              {displayValue(scheduled.dueProgress)}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            value={
                              str(taskState?.status) === "In Progress"
                                ? "In Progress"
                                : work.status
                            }
                          />
                        </TableCell>
                        <TableCell>{work.assignee ?? "Unassigned"}</TableCell>
                        <TableCell>
                          {scheduled ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                scheduled.status === "Upcoming"
                                  ? "outline"
                                  : "default"
                              }
                              disabled={str(taskState?.status) === "Completed"}
                              onClick={() =>
                                openMaintenanceChecklist(scheduled)
                              }
                            >
                              <ListChecks className="size-4" />
                              {!canRecordMaintenanceWork
                                ? "View Checklist"
                                : str(taskState?.status) === "Completed"
                                  ? "Completed"
                                  : str(taskState?.status) === "In Progress"
                                    ? "Resume Checklist"
                                    : "Open Checklist"}
                            </Button>
                          ) : work.workType === "Request" &&
                            (work.status === "Approved" ||
                              work.status === "In Progress") ? (
                            <Button
                              onClick={() =>
                                void advanceRequest(
                                  work.requestId,
                                  work.status === "Approved"
                                    ? "start"
                                    : "complete"
                                )
                              }
                              size="sm"
                              type="button"
                            >
                              {work.status === "Approved"
                                ? "Start"
                                : "Complete"}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </OperationalTable>
            </div>
          ) : (
            <EmptyRowsMessage>
              {taskDate
                ? `No pending tasks for ${formatIstDate(`${taskDate}T00:00:00+05:30`)}. Choose another date or All dates.`
                : "No pending maintenance tasks."}
            </EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
      <SectionCard>
        <CardHeader>
          <CardTitle>Open Breakdowns & Running Issues</CardTitle>
          <CardDescription>
            Breakdowns stay open until repaired. Running Issues can still be
            used; start a breakdown when the machine is stopped for repair.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {openBreakdownRows.length || assetBreakdownData.breakdowns.length || runningIssueCount ? (
            <OperationalTable>
              <TableHeader>
                <TableRow>
                  <TableHead>Machine / Unit ID</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Started / Reported</TableHead>
                  <TableHead>Reason / Issue</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Follow-up</TableHead>
                  {canRecordMaintenanceWork ? <TableHead>Action</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {openBreakdownRows.map((row) => (
                  <TableRow key={str(row.taskId)}>
                    <TableCell className="font-medium">
                      {displayValue(row.machineNo)}
                    </TableCell>
                    <TableCell><StatusBadge tone="danger" value="Breakdown" /></TableCell>
                    <TableCell>
                      {formatIstDateTime(str(row.startedAt))}
                    </TableCell>
                    <TableCell>{displayValue(row.breakdownReason)}</TableCell>
                    <TableCell>-</TableCell>
                    {followUpCell("machine", str(row.taskId), displayValue(row.machineNo))}
                    {canRecordMaintenanceWork ? (
                      <TableCell>
                        <Button
                          onClick={() => {
                            setSelectedBreakdownTaskKey(str(row.taskId))
                            setSelectedAssetBreakdownId("")
                            setBreakdownCompletionStatus(null)
                            setChangedItems([""])
                          }}
                          size="sm"
                          type="button"
                        >
                          Complete
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {assetBreakdownData.breakdowns.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      <Link className="underline underline-offset-4" href={`/store/assets/${encodeURIComponent(row.assetCode)}`}>{row.assetCode}</Link>
                      <span className="ml-2 text-xs text-muted-foreground">Asset</span>
                    </TableCell>
                    <TableCell><StatusBadge tone="danger" value="Breakdown" /></TableCell>
                    <TableCell>{formatIstDateTime(row.startedAt)}</TableCell>
                    <TableCell>{row.reasonName}</TableCell>
                    <TableCell>-</TableCell>
                    {followUpCell("asset", row.id, row.assetCode)}
                    {canRecordMaintenanceWork ? (
                      <TableCell>
                        <Button onClick={() => { setSelectedAssetBreakdownId(row.id); setSelectedBreakdownTaskKey(""); setBreakdownCompletionStatus(null); setChangedItems([""]) }} size="sm" type="button">Complete</Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {openRunningIssueRows.map((row) => (
                  <TableRow key={str(row.taskId)}>
                    <TableCell className="font-medium">{displayValue(row.machineNo)}</TableCell>
                    <TableCell><StatusBadge tone="warning" value="Running Issue" /></TableCell>
                    <TableCell>{formatIstDateTime(str(row.reportedAt))}</TableCell>
                    <TableCell className="max-w-96 whitespace-normal">
                      {displayValue(row.runningIssue)}
                      <div className="text-xs text-muted-foreground">
                        {[str(row.reportedBy) && `By ${str(row.reportedBy)}`, str(row.remark)].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={row.priority === "Urgent" ? "danger" : "neutral"} value={displayValue(row.priority)} />
                    </TableCell>
                    {followUpCell("machine", str(row.taskId), displayValue(row.machineNo))}
                    {canRecordMaintenanceWork ? (
                      <TableCell>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            onClick={() => startBreakdownFromIssue({
                              kind: "machine",
                              equipment: str(row.machineNo),
                              issue: str(row.runningIssue),
                              key: str(row.taskId),
                            })}
                            size="sm"
                            type="button"
                            variant="destructive"
                          >
                            <Wrench className="size-4" /> Start Breakdown
                          </Button>
                          <Button
                            onClick={() => {
                              setSelectedBreakdownTaskKey(str(row.taskId))
                              setSelectedAssetBreakdownId("")
                              setBreakdownCompletionStatus(null)
                              setChangedItems([""])
                            }}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Mark Fixed
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {assetBreakdownData.runningIssues.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      <Link className="underline underline-offset-4" href={`/store/assets/${encodeURIComponent(row.assetCode)}`}>{row.assetCode}</Link>
                      <span className="ml-2 text-xs text-muted-foreground">Asset</span>
                    </TableCell>
                    <TableCell><StatusBadge tone="warning" value="Running Issue" /></TableCell>
                    <TableCell>{formatIstDateTime(row.reportedAt)}</TableCell>
                    <TableCell className="max-w-96 whitespace-normal">
                      {row.issue}
                      <div className="text-xs text-muted-foreground">
                        {[row.reportedBy && `By ${row.reportedBy}`, row.remark].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={row.priority === "Urgent" ? "danger" : "neutral"} value={row.priority} />
                    </TableCell>
                    {followUpCell("asset", row.id, row.assetCode)}
                    {canRecordMaintenanceWork ? (
                      <TableCell>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            onClick={() => startBreakdownFromIssue({
                              kind: "asset",
                              equipment: row.assetCode,
                              issue: row.issue,
                              key: row.id,
                            })}
                            size="sm"
                            type="button"
                            variant="destructive"
                          >
                            <Wrench className="size-4" /> Start Breakdown
                          </Button>
                          <Button
                            onClick={() => {
                              setSelectedAssetBreakdownId(row.id)
                              setSelectedBreakdownTaskKey("")
                              setBreakdownCompletionStatus(null)
                              setChangedItems([""])
                            }}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Mark Fixed
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          ) : (
            <EmptyRowsMessage>No open breakdowns or running issues.</EmptyRowsMessage>
          )}
        </CardContent>
      </SectionCard>
      {canRecordMaintenanceWork ? (
        <SectionCard id="maintenance-entry-form" width="wide">
          <CardHeader>
            <CardTitle>
              {convertingIssue
                ? `Start Breakdown · ${convertingIssue.equipment}`
                : "Record Breakdown or Running Issue"}
            </CardTitle>
            <CardDescription>
              {convertingIssue
                ? `Running issue: ${convertingIssue.issue}. The machine is now stopped for repair.`
                : "Breakdown: machine or Unit ID has stopped. Running Issue: it has a fault but can still be used."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-3" key={convertingIssue?.key ?? entryKind} onSubmit={startBreakdownMaintenance}>
              <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
                {convertingIssue ? (
                  <Field label={convertingIssue.kind === "machine" ? "Machine No." : "Asset Unit ID"}>
                    <Input readOnly value={convertingIssue.equipment} />
                    <input
                      name={convertingIssue.kind === "machine" ? "machineNo" : "assetCode"}
                      type="hidden"
                      value={convertingIssue.equipment}
                    />
                  </Field>
                ) : <>
                <Field label="Entry Type">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    onChange={(event) => setEntryKind(event.target.value as "breakdown" | "running-issue")}
                    value={entryKind}
                  >
                    <option value="breakdown">Breakdown (stopped)</option>
                    <option value="running-issue">Running Issue (still working)</option>
                  </SearchableSelect>
                </Field>
                <Field label="Select Machine or Asset">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    onChange={(event) => setBreakdownTarget(event.target.value as "machine" | "asset")}
                    value={breakdownTarget}
                  >
                    <option value="machine">Machine</option>
                    <option value="asset">Asset</option>
                  </SearchableSelect>
                </Field>
                {breakdownTarget === "machine" ? <Field label="Machine No.">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    name="machineNo"
                    required
                  >
                    <option value="">Select Machine</option>
                    {machineRows.map((row) => (
                      <option
                        key={displayValue(row.machineNo)}
                        value={displayValue(row.machineNo)}
                      >
                        {displayValue(row.machineNo)}
                      </option>
                    ))}
                  </SearchableSelect>
                </Field> : <>
                <Field label="Category">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    onChange={(event) => {
                      setAssetCategoryFilter(event.target.value)
                      setAssetSubcategoryFilter("")
                    }}
                    value={assetCategoryFilter}
                  >
                    <option value="">All Categories</option>
                    {assetCategories.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </SearchableSelect>
                </Field>
                <Field label="Subcategory">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    onChange={(event) => setAssetSubcategoryFilter(event.target.value)}
                    value={assetSubcategoryFilter}
                  >
                    <option value="">All Subcategories</option>
                    {assetSubcategories.map((subcategory) => (
                      <option key={subcategory} value={subcategory}>{subcategory}</option>
                    ))}
                  </SearchableSelect>
                </Field>
                <Field label="Asset Unit ID">
                  <SearchableSelect className="h-9 rounded-md border bg-background px-3 text-sm" name="assetCode" required>
                    <option value="">Select Asset Unit ID</option>
                    {selectableAssets.map((asset) => (
                      <option key={asset.assetCode} value={asset.assetCode}>
                        {asset.assetCode} · {asset.assetName}{asset.holderName ? ` · ${asset.holderName}` : ""}
                      </option>
                    ))}
                  </SearchableSelect>
                </Field>
                </>}
                </>}
                <Field label={raisingRunningIssue ? "Issue Noticed At" : "Breakdown Started At"}>
                  <Input
                    name="startedAt"
                    type="datetime-local"
                    defaultValue={istDateTimeInputValue()}
                    required
                  />
                </Field>
                {raisingRunningIssue ? <>
                  <Field label="Issue">
                    <Input name="runningIssue" placeholder="What is wrong?" required />
                  </Field>
                  <Field label="Priority">
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      defaultValue="Normal"
                      name="priority"
                    >
                      <option value="Normal">Normal</option>
                      <option value="Urgent">Urgent</option>
                    </SearchableSelect>
                  </Field>
                </> : <Field label="Defect / Downtime Reason">
                  <SearchableSelect
                    className="h-9 rounded-md border bg-background px-3 text-sm"
                    name="downtimeReasonCode"
                    required
                  >
                    <option value="">Select reason</option>
                    {downtimeReasons.map((reason) => (
                      <option key={reason.code} value={reason.code}>
                        {reason.code} · {reason.name}
                      </option>
                    ))}
                  </SearchableSelect>
                </Field>}
                <Field label="Remark">
                  <Input name="remark" />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  className="w-fit"
                  disabled={breakdownTarget === "machine" ? !machineRows.length : !assetBreakdownData.assets.length}
                >
                  <Wrench className="size-4" />
                  {raisingRunningIssue ? "Record Running Issue" : "Start Breakdown"}
                </Button>
                {convertingIssue ? (
                  <Button onClick={() => setConvertingIssue(null)} type="button" variant="outline">
                    Cancel
                  </Button>
                ) : null}
              </div>
            </form>
            {assetBreakdownStatus ? <div className="mt-3"><AlertMessage tone={assetBreakdownStatus.tone}>{assetBreakdownStatus.message}</AlertMessage></div> : null}
          </CardContent>
        </SectionCard>
      ) : null}
      {canRecordMaintenanceWork && selectedBreakdown ? (
        <SectionCard width="wide">
          <CardHeader>
            <CardTitle>
              {selectedIsRunningIssue ? "Close Running Issue" : "Complete Breakdown"} ·{" "}
              {displayValue(selectedBreakdown.machineNo)}
            </CardTitle>
            <CardDescription>
              {selectedIsRunningIssue
                ? `Reported ${formatIstDateTime(str(selectedBreakdown.reportedAt))} · ${displayValue(selectedBreakdown.runningIssue)} · Fixed without stopping the machine.`
                : `Started ${formatIstDateTime(str(selectedBreakdown.startedAt))} · ${displayValue(selectedBreakdown.breakdownReason)}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4"
              noValidate
              onSubmit={completeBreakdownMaintenance}
            >
              <input
                name="taskId"
                type="hidden"
                value={str(selectedBreakdown.taskId)}
              />
              <Tabs defaultValue="work">
                <TabsList aria-label="Breakdown completion entry">
                  <TabsTrigger value="work">Work details</TabsTrigger>
                  <TabsTrigger value="photos">Photos</TabsTrigger>
                </TabsList>
                <TabsContent className="grid gap-4 data-[state=inactive]:hidden" forceMount value="work">
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Completed At">
                  <Input
                    defaultValue={istDateTimeInputValue()}
                    name="completedAt"
                    required
                    type="datetime-local"
                  />
                </Field>
                <Field label="Completed By">
                  <Input
                    readOnly
                    value={performerDisplay}
                  />
                </Field>
              </div>
              <Field label="Work Done">
                <Input name="workDone" required />
              </Field>
              <div className="grid gap-2">
                <Label>Items Changed</Label>
                {changedItems.map((item, index) => (
                  <div className="flex gap-2" key={index}>
                    <Input
                      aria-label={`Changed item ${index + 1}`}
                      onChange={(event) =>
                        setChangedItems((current) =>
                          current.map((value, itemIndex) =>
                            itemIndex === index ? event.target.value : value
                          )
                        )
                      }
                      placeholder="Part or component"
                      value={item}
                    />
                    {changedItems.length > 1 ? (
                      <Button
                        aria-label={`Remove changed item ${index + 1}`}
                        onClick={() =>
                          setChangedItems((current) =>
                            current.filter(
                              (_, itemIndex) => itemIndex !== index
                            )
                          )
                        }
                        size="icon"
                        type="button"
                        variant="outline"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                ))}
                <Button
                  className="w-fit"
                  onClick={() => setChangedItems((current) => [...current, ""])}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus className="size-4" /> Add Item
                </Button>
              </div>
              <Field label="Remark">
                <Input name="remark" />
              </Field>
                </TabsContent>
                <TabsContent className="data-[state=inactive]:hidden" forceMount value="photos">
                  <MaintenanceWorkPhotos
                    disabled={isCompletingBreakdown}
                    key={str(selectedBreakdown.taskId)}
                    ref={workPhotosRef}
                    target={{ kind: "machine", taskKey: str(selectedBreakdown.taskId) }}
                  />
                </TabsContent>
              </Tabs>
              {breakdownCompletionStatus ? <AlertMessage tone={breakdownCompletionStatus.tone}>{breakdownCompletionStatus.message}</AlertMessage> : null}
              <div className="flex flex-wrap gap-2">
                <Button disabled={!signedInPerformer || isCompletingBreakdown} type="submit">
                  <CheckCircle2 className="size-4" />{" "}
                  {selectedIsRunningIssue ? "Mark Fixed" : "Complete Breakdown"}
                </Button>
                <Button
                  onClick={() => {
                    setSelectedBreakdownTaskKey("")
                    setChangedItems([""])
                  }}
                  type="button"
                  variant="outline"
                >
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </SectionCard>
      ) : null}
      {canRecordMaintenanceWork && (selectedAssetBreakdown || selectedAssetIssue) ? (
        <SectionCard width="wide">
          <CardHeader>
            <CardTitle>
              {selectedAssetIssue ? "Close Asset Running Issue" : "Complete Asset Breakdown"} ·{" "}
              {(selectedAssetBreakdown ?? selectedAssetIssue)?.assetCode}
            </CardTitle>
            <CardDescription>
              {selectedAssetIssue
                ? `Reported ${formatIstDateTime(selectedAssetIssue.reportedAt)} · ${selectedAssetIssue.issue} · Fixed without stopping the unit.`
                : selectedAssetBreakdown
                  ? `Started ${formatIstDateTime(selectedAssetBreakdown.startedAt)} · ${selectedAssetBreakdown.reasonName}`
                  : null}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" noValidate onSubmit={completeAssetBreakdownMaintenance}>
              <Tabs defaultValue="work">
                <TabsList aria-label="Asset breakdown completion entry">
                  <TabsTrigger value="work">Work details</TabsTrigger>
                  <TabsTrigger value="photos">Photos</TabsTrigger>
                </TabsList>
                <TabsContent className="grid gap-4 data-[state=inactive]:hidden" forceMount value="work">
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Completed At">
                  <Input defaultValue={istDateTimeInputValue()} name="completedAt" required type="datetime-local" />
                </Field>
                <Field label="Completed By">
                  <Input readOnly value={performerDisplay} />
                </Field>
              </div>
              <Field label="Work Done"><Input name="workDone" required /></Field>
              <div className="grid gap-2">
                <Label>Items Changed</Label>
                {changedItems.map((item, index) => (
                  <div className="flex gap-2" key={index}>
                    <Input aria-label={`Changed item ${index + 1}`} value={item}
                      onChange={(event) => setChangedItems((current) => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} />
                    {changedItems.length > 1 ? <Button aria-label={`Remove changed item ${index + 1}`} onClick={() => setChangedItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} size="icon" type="button" variant="outline"><Trash2 className="size-4" /></Button> : null}
                  </div>
                ))}
                <Button className="w-fit" onClick={() => setChangedItems((current) => [...current, ""])} size="sm" type="button" variant="outline"><Plus className="size-4" /> Add Item</Button>
              </div>
              <Field label="Remark"><Input name="remark" /></Field>
                </TabsContent>
                <TabsContent className="data-[state=inactive]:hidden" forceMount value="photos">
                  <MaintenanceWorkPhotos
                    disabled={isCompletingBreakdown}
                    key={selectedAssetBreakdownId}
                    ref={workPhotosRef}
                    target={{ kind: "asset-breakdown", breakdownId: selectedAssetBreakdownId }}
                  />
                </TabsContent>
              </Tabs>
              {breakdownCompletionStatus ? <AlertMessage tone={breakdownCompletionStatus.tone}>{breakdownCompletionStatus.message}</AlertMessage> : null}
              <div className="flex flex-wrap gap-2">
                <Button disabled={!signedInPerformer || isCompletingBreakdown} type="submit"><CheckCircle2 className="size-4" /> {selectedAssetIssue ? "Mark Fixed" : "Complete Breakdown"}</Button>
                <Button onClick={() => { setSelectedAssetBreakdownId(""); setChangedItems([""]) }} type="button" variant="outline">Cancel</Button>
              </div>
            </form>
          </CardContent>
        </SectionCard>
      ) : null}
    </section>
  )
}

function MaintenanceReportDetail({ row }: { row: DashboardPayload }) {
  const checklistSteps = asArray(row.checklistSteps)
  return (
    <div className="grid gap-3 rounded-lg border bg-muted/15 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">Maintenance Report</div>
          <div className="text-xs text-muted-foreground">
            {displayValue(row.machineNo)} / {displayValue(row.completedDate)} /{" "}
            {displayValue(row.maintenanceCode)}
          </div>
        </div>
        <StatusBadge value={row.maintenanceType || "Planned"} />
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <TileField
          label="Maintenance"
          value={`${displayValue(row.maintenanceCode)} - ${displayValue(row.maintenanceTitle)}`}
          important
        />
        <TileField label="Completed By" value={row.completedBy} />
        <TileField
          label="Started At"
          value={
            row.legacyHistory
              ? `${formatIstDate(str(row.startedDate))} · Time not recorded`
              : row.startedAt
                ? formatIstDateTime(str(row.startedAt))
                : ""
          }
        />
        <TileField
          label="Ended At"
          value={
            row.legacyHistory
              ? `${formatIstDate(str(row.completedDate))} · Time not recorded`
              : row.endedAt
                ? formatIstDateTime(str(row.endedAt))
                : ""
          }
        />
        <TileField label="Actual Minutes" value={row.actualMinutes} numeric />
        <TileField label="Result" value={row.result} />
        <TileField
          label="Items Changed"
          value={maintenanceChangedItems(row).join(", ")}
        />
        <TileField label="Breakdown Reason" value={row.breakdownReason} />
        <TileField label="Work Done" value={row.workDone} />
        <TileField label="Next Due" value={row.nextDueDate} />
      </div>
      {displayValue(row.remark) !== "-" ? (
        <div className="text-sm text-muted-foreground">
          {displayValue(row.remark)}
        </div>
      ) : null}
      {checklistSteps.length ? (
        <div className="min-w-0 rounded-md border bg-background">
          <OperationalTable>
            <TableHeader>
              <TableRow>
                <TableHead>Step</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {checklistSteps.map((step, index) => (
                <TableRow key={`${displayValue(step.sequence)}-${index}`}>
                  <TableCell>{displayValue(step.sequence)}</TableCell>
                  <TableCell>{displayValue(step.stepDescription)}</TableCell>
                  <TableCell>{displayValue(step.value)}</TableCell>
                  <TableCell>
                    <StatusBadge value={step.result || "Recorded"} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        </div>
      ) : null}
    </div>
  )
}
function MaintenanceChecklistPreview({ rows }: { rows: DashboardPayload[] }) {
  return (
    <div className="grid gap-2 rounded-md border bg-muted/15 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium">
          {displayValue(rows[0]?.checklistCode)} -{" "}
          {displayValue(rows[0]?.checklistTitle)}
        </div>
        <StatusBadge value={`${formatNumber(rows.length)} steps`} />
      </div>
      <div className="grid gap-1 text-sm">
        {rows.slice(0, 6).map((row) => (
          <div
            key={maintenanceChecklistStepKey(row)}
            className="flex gap-2 text-muted-foreground"
          >
            <span className="min-w-10 font-medium text-foreground">
              {displayValue(row.sequence)}
            </span>
            <span>{displayValue(row.stepDescription)}</span>
          </div>
        ))}
        {rows.length > 6 ? (
          <div className="text-xs text-muted-foreground">
            {formatNumber(rows.length - 6)} More Steps
          </div>
        ) : null}
      </div>
    </div>
  )
}
// RM arrives with an Item Code and RM PO No.; together they identify the Job Card.
// POs that already have their RM are offered only in the Completed RM PO list.
function rmInwardFields(
  fields: LegacyField[],
  jobCards: DashboardPayload[],
  values: Record<string, unknown>
): LegacyField[] {
  const same = (left: unknown, right: unknown) =>
    str(left).toLowerCase() === str(right).toLowerCase()
  const open = jobCards.filter((row) =>
    row.isRework !== true && str(row.jcNo) && str(row.partCode) &&
    !["Cancelled", "Rejected"].includes(str(row.status))
  )
  const itemCodeRows = open.filter((row) => same(row.partCode, values.partCode))
  const fullRows = itemCodeRows.filter((row) => row.rmFull === true)
  const fullPoNumbers = uniqueValues(fullRows.map((row) => str(row.rmPoNo)))
  const extraRows = fullRows.filter((row) => str(row.rmPoNo) && row.rmPoNo === values.extraRm)
  const isExtra = extraRows.length > 0
  const itemRows = isExtra ? extraRows : itemCodeRows.filter((row) => row.rmFull !== true)
  const poNumbers = uniqueValues(itemRows.map((row) => str(row.rmPoNo)))
  const poNo = poNumbers.length === 1
    ? poNumbers[0]
    : poNumbers.find((value) => value === values.rmPoNo)
  const matches = poNo ? itemRows.filter((row) => same(row.rmPoNo, poNo)) : []
  const jobCardNumbers = uniqueValues(matches.map((row) => str(row.jcNo)))
  const jobCard = jobCardNumbers.length === 1
    ? matches[0]
    : matches.find((row) => str(row.jcNo) === values.jcNo)
  const choices = (options: string[]) => options.length === 1 ? options : ["", ...options]
  return [
    {
      name: "partCode",
      label: "Item Code",
      required: true,
      placeholder: "Select Item Code",
      options: ["", ...uniqueValues(open.map((row) => str(row.partCode)))],
    },
    {
      name: "rmPoNo",
      label: "RM PO No.",
      required: true,
      placeholder: !itemCodeRows.length
        ? "Select Item Code first"
        : !itemRows.length ? "All POs completed"
        : poNumbers.length ? "Select RM PO No." : "No RM PO No. in Work Order",
      options: choices(poNumbers),
      dependsOn: ["partCode", "extraRm"],
    },
    ...fields.flatMap((field) => field.name === "jcNo" ? [{
      ...field,
      placeholder: matches.length ? "Select Job Card" : "Fills on its own",
      options: choices(jobCardNumbers),
      dependsOn: ["partCode", "rmPoNo", "extraRm"],
      optionLabels: jobCardNumbers.length > 1
        ? Object.fromEntries(matches.map((row) =>
            [str(row.jcNo), `${str(row.jcNo)} - ${formatNumber(Number(row.orderPcs) || 0)} pcs`]))
        : undefined,
    }, {
      name: "fgPoNo",
      label: "FG PO No.",
      placeholder: jobCard ? "Not mentioned in Work Order" : "Fills on its own",
      defaultValue: str(jobCard?.fgPoNo),
      readOnly: true,
    }] : [field]),
    ...(fullPoNumbers.length ? [{
      name: "extraRm",
      label: "Completed RM PO (Extra RM Only)",
      placeholder: "Not extra RM",
      options: ["", ...fullPoNumbers],
      optionLabels: Object.fromEntries(fullPoNumbers.map((number) => {
        const rows = fullRows.filter((row) => row.rmPoNo === number)
        const total = (key: string) =>
          formatNumber(rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0))
        return [number, `${number} - ${total("rmUsableKg")} of ${total("requiredRmKg")} kg received`]
      })),
      dependsOn: ["partCode"],
    }] : []),
  ]
}

// Forged parts reach these units in crates; bar and other RM is still typed as net kg.
const canWeighRmInCrates = (floor?: string) => floor === "cnc" || floor === "conventional-02"

function DataEntryForm({
  spec,
  submitAction,
  defaults,
  dataEntry,
  masterRows = [],
  productionControl = {},
  productionFloorCode,
  storeMasterData,
}: {
  spec: DataEntrySpec
  submitAction: SubmitAction
  defaults: Record<string, unknown>
  dataEntry?: DashboardPayload
  masterRows?: DashboardPayload[]
  productionControl?: DashboardPayload
  productionFloorCode?: ProductionFloorCode
  storeMasterData?: StoreMasterData | null
}) {
  const [locallyGeneratedCodes, setLocallyGeneratedCodes] = useState<string[]>(
    []
  )
  const canWeighCrates = spec.entryType === "rm_inward" &&
    canWeighRmInCrates(productionFloorCode)
  const [inCrates, setInCrates] = useState(false)
  const [crateDraft, setCrateDraft] = useState<WeighingsDraft>(emptyWeighingsDraft)
  const crateWeighed = weighingsFromDraft(crateDraft)
  const crateValues: Record<string, string> = canWeighCrates && inCrates
    ? { rmInwardKg: crateWeighed.weighings.length ? String(productionWeighingTotals(crateWeighed.weighings).netWeightKg) : "" }
    : {}
  const generatedCode = nextAutomaticMasterCode(spec.entryType, [
    ...masterRows,
    ...locallyGeneratedCodes.map((code) => ({ code })),
  ])
  const resolvedDefaults = {
    ...(spec.entryType === "rm_inward" ? { rmInwardDate: istDateValue() } : {}),
    ...defaults,
    ...(spec.entryType === "machine_master" && productionFloorCode
      ? { productionFloorCode }
      : {}),
    ...(generatedCode ? { code: generatedCode } : {}),
  }
  const toolingAssetCodes = Array.isArray(productionControl.toolingAssetCodes)
    ? productionControl.toolingAssetCodes.filter(
        (value): value is string => typeof value === "string"
      )
    : (storeMasterData?.items.map((item) => item.typeCode) ?? [])
  const setupNames = setupNameOptions([
    ...dataEntryRowsForProductionMaster("setup_name_master", dataEntry ?? {}),
    ...asArray(productionControl.setupNameMasterRows),
  ])
  const routeMachineFamilies = machineFamilyOptions([
    ...asArray(productionControl.machinePlanningRows),
  ])
  const lockedFields = new Set([
    ...(defaults.__editingMaster ? immutableMasterFields(spec.entryType) : []),
    ...(spec.entryType === "machine_master" ? ["productionFloorCode"] : []),
  ])
  const resolvedFields = spec.fields.filter((field) =>
    field.name !== "machiningLocation" || productionFloorCode === "forging"
  ).map((field) => {
    if ((spec.entryType === "rework_received" && field.name === "originalJobCardNumber") ||
      (spec.entryType === "rework_rejected" && field.name === "jobCardNumber")) {
      const activities = asArray(productionControl.jobCardActivityOptions ?? productionControl.workOrders)
        .filter(row => spec.entryType !== "rework_rejected" || row.isRework === true && !["Cancelled", "Rejected"].includes(str(row.status)))
        .map(row => str(row.jcNo)).filter(Boolean)
      return { ...field, options: ["", ...activities] }
    }
    const routeOptions =
      spec.entryType === "route" && field.name === "setupName"
        ? { ...field, options: ["", ...setupNames] }
        : spec.entryType === "route" && field.name === "machineFamily"
          ? { ...field, options: ["", ...routeMachineFamilies] }
          : spec.entryType === "route" && field.name === "machineType"
            ? { ...field, readOnly: true }
            : field
    const withOptions =
      spec.entryType === "tooling" &&
      toolingAssetCodes.length &&
      ["fixture", "tooling", "foamTool"].includes(field.name)
        ? { ...routeOptions, options: ["", ...toolingAssetCodes] }
        : routeOptions
    return lockedFields.has(field.name)
      ? { ...withOptions, readOnly: true }
      : withOptions
  })
  const defaultsKey = JSON.stringify(resolvedDefaults)
  if (spec.entryType === "maintenance_master") {
    return (
      <MaintenanceMasterForm
        spec={spec}
        submitAction={submitAction}
        defaults={defaults}
        dataEntry={dataEntry}
        productionControl={productionControl}
      />
    )
  }
  if (spec.entryType === "maintenance_checklist_master") {
    return (
      <MaintenanceChecklistMasterForm
        spec={spec}
        submitAction={submitAction}
        defaults={defaults}
        dataEntry={dataEntry}
      />
    )
  }
  if (spec.entryType === "setup_checklist_master") {
    return (
      <div className="grid gap-4">
        <SetupChecklistMasterForm
          spec={spec}
          submitAction={submitAction}
          defaults={defaults}
          rows={masterRows}
        />
        {productionFloorCode ? (
          <MachineChecklistAssignments productionFloorCode={productionFloorCode} canManage />
        ) : null}
      </div>
    )
  }
  if (spec.entryType === "quality_parameter_master") {
    if (!productionFloorCode) {
      throw new Error("Production unit is required for inspection parameters.")
    }
    return (
      <QualityParameterMasterForm
        spec={spec}
        submitAction={submitAction}
        defaults={defaults}
        dataEntry={dataEntry}
        masterRows={masterRows}
        productionControl={productionControl}
        productionFloorCode={productionFloorCode}
      />
    )
  }
  if (spec.entryType === "cycle" || spec.entryType === "tooling") {
    return (
      <PlanningMasterRelationForm
        defaults={resolvedDefaults}
        kind={spec.entryType}
        routeRows={asArray(productionControl.routeMasterRows)}
        submitAction={submitAction}
        productionFloorCode={productionFloorCode}
        toolingAssetCodes={toolingAssetCodes}
        toolingRows={asArray(productionControl.toolingMasterRows)}
      />
    )
  }
  return (
    <SectionCard
      width={
        resolvedFields.length === 1
          ? "compact"
          : resolvedFields.length <= 4 && spec.entryType !== "rm_inward"
            ? "standard"
            : "wide"
      }
    >
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
        {spec.entryType.startsWith("rework_") ? (
          <CardDescription>{spec.description}</CardDescription>
        ) : null}
        {spec.entryType === "route" ? (
          <CardDescription>
            Use a new option for changed setup sequence, setup count or
            manufacturing process. Correct names, machine family and stage
            weight here. Existing sessions keep their starting weight. A single
            available option is selected automatically for normal Job Cards. Rework always requires planner selection.
          </CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        <LegacyActionForm
          key={`${spec.entryType}-${defaultsKey}`}
          title={`Save ${spec.title}`}
          fields={resolvedFields}
          resolveFields={
            spec.entryType === "rm_inward"
              ? (values) => rmInwardFields(
                  resolvedFields.map((field) => field.name in crateValues ? { ...field, readOnly: true } : field),
                  asArray(productionControl.jobCardActivityOptions ?? productionControl.workOrders),
                  { ...values, ...crateValues }
                )
              : undefined
          }
          defaults={resolvedDefaults}
          deriveValues={
            canWeighCrates && inCrates
              ? () => crateValues
              : spec.entryType === "route"
              ? (values) => ({
                  machineType: machineTypeForFamily(
                    asArray(productionControl.machinePlanningRows),
                    values.machineFamily
                  ),
                })
              : spec.entryType === "rework_rejected"
                ? (values) => ({ quantity: str(asArray(productionControl.jobCardActivityOptions ?? productionControl.workOrders).find(row => row.jcNo === values.jobCardNumber)?.orderPcs) })
                : undefined
          }
          buttonLabel={`Save ${spec.title}`}
          onSubmit={async (body) => {
            if (canWeighCrates && inCrates && (crateWeighed.error || !crateWeighed.weighings.length)) {
              throw new Error(crateWeighed.error || "Enter the gross weight and the crates used.")
            }
            await submitAction("data-entry", {
              entryType: spec.entryType,
              id: defaults.__entryId,
              key: defaults.__entryKey,
              returnTab: defaults.__returnTab,
              payload: {
                ...body,
                extraRm: undefined,
                fgPoNo: undefined,
                ...(canWeighCrates && inCrates ? { weighings: crateWeighed.weighings } : {}),
                ...(productionFloorCode ? { productionFloorCode } : {}),
              },
            }, { throwOnError: true })
            if (generatedCode)
              setLocallyGeneratedCodes((current) => [...current, generatedCode])
            setCrateDraft(emptyWeighingsDraft)
            setInCrates(false)
          }}
        >
          {canWeighCrates ? <div className="grid gap-3">
            <div className="text-sm font-medium">How did the RM come?</div>
            <div className="flex flex-wrap gap-2">
              {([[false, "Without crates"], [true, "In crates"]] as const).map(([value, label]) => (
                <Button key={label} type="button" className="h-11" variant={inCrates === value ? "default" : "outline"} aria-pressed={inCrates === value} onClick={() => setInCrates(value)}>{label}</Button>
              ))}
            </div>
            {inCrates ? <WeighingsField draft={crateDraft} onChange={setCrateDraft} /> : null}
          </div> : null}
        </LegacyActionForm>
      </CardContent>
    </SectionCard>
  )
}

function PlanningMasterRelationForm({
  defaults,
  kind,
  productionFloorCode,
  routeRows,
  submitAction,
  toolingAssetCodes,
  toolingRows,
}: {
  defaults: Record<string, unknown>
  kind: "cycle" | "tooling"
  productionFloorCode?: ProductionFloorCode
  routeRows: DashboardPayload[]
  submitAction: (
    path: string,
    body: Record<string, unknown>,
    options?: { throwOnError?: boolean }
  ) => Promise<void>
  toolingAssetCodes: string[]
  toolingRows: DashboardPayload[]
}) {
  const options = useMemo(() => routeMasterLineOptions(routeRows), [routeRows])
  const defaultKey = routeMasterLineKey(defaults)
  const [pickedKey, setSelectedKey] = useState<string | null>(null)
  const selectedKey =
    pickedKey ??
    (options.some((option) => option.key === defaultKey) ? defaultKey : "")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const selected = options.find((option) => option.key === selectedKey)?.value
  const currentTooling = asRecord(
    toolingRows.find((row) => routeMasterLineKey(row) === selectedKey)
  )
  const toolingKey = JSON.stringify([selectedKey, currentTooling])
  const blastingCycle = kind === "cycle" && isBlastingMachine(selected?.machineType)
  const title = kind === "cycle" ? "Cycle Time Master" : "Tooling Master"

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || isSubmitting) return
    setIsSubmitting(true)
    try {
      const input = Object.fromEntries(
        new FormData(event.currentTarget).entries()
      )
      await submitAction("data-entry", {
        entryType: kind,
        id: defaults.__entryId,
        key: defaults.__entryKey,
        returnTab: defaults.__returnTab,
        payload: {
          ...planningMasterPayload(kind, selected, input),
          ...(productionFloorCode ? { productionFloorCode } : {}),
        },
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <SectionCard width="wide">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          Select One Existing Route Master Line. Its Part, Option, Setup, Setup
          Name, And Machine Family Cannot Be Retyped Here.
          {kind === "cycle" ? (
            <>
              {" "}
              A revised cycle time applies immediately to open sessions and
              remaining planning. Closed sessions and recorded output remain
              unchanged.
            </>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          aria-busy={isSubmitting}
          className="grid gap-4"
          onSubmit={(event) => void submit(event)}
        >
          <fieldset className="contents" disabled={isSubmitting}>
            <Field label="Route Master Line">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                onChange={(event) => setSelectedKey(event.target.value)}
                required
                value={selectedKey}
              >
                <option value="">Select Part · Option · Setup</option>
                {options.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            {selected ? (
              <div className="grid gap-3 rounded-xl border bg-muted/30 p-3 md:grid-cols-2 @5xl/main:grid-cols-4">
                <TileField
                  label="Part No."
                  value={selected.partNo || selected.partCode}
                />
                <TileField label="Option No." value={selected.optionNumber} />
                <TileField label="Setup No." value={selected.setupNo} />
                <TileField label="Setup Name" value={selected.setupName} />
                <TileField
                  label="Machine Family"
                  value={selected.machineFamily}
                />
                <TileField label="Machine Type" value={selected.machineType} />
              </div>
            ) : null}
            {blastingCycle ? (
              <div className="grid gap-2">
                <FormGrid className="max-w-xl xl:grid-cols-2">
                  <Field label="Batch weight (kg)">
                    <Input
                      name="batchWeightKg"
                      type="number"
                      min="0.001"
                      step="0.001"
                      required
                      defaultValue={str(defaults.batchWeightKg)}
                    />
                  </Field>
                  <Field label="Batch time (minutes)">
                    <Input
                      name="batchTimeMinutes"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      defaultValue={str(defaults.batchTimeMinutes)}
                    />
                  </Field>
                </FormGrid>
                <p className="text-sm text-muted-foreground">
                  Enter the net product weight per batch and its normal total
                  time, including loading and unloading.
                </p>
              </div>
            ) : kind === "cycle" ? (
              <div className="grid gap-3">
                <div className="grid gap-3 md:grid-cols-3">
                  <Field label="Machining Time Sec">
                    <Input
                      name="cycleTime"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      defaultValue={str(defaults.cycleTime)}
                    />
                  </Field>
                  <Field label="Loading Time Sec">
                    <Input
                      name="loading"
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue={str(defaults.loading)}
                    />
                  </Field>
                  <Field label="Unloading Time Sec">
                    <Input
                      name="unloading"
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue={str(defaults.unloading)}
                    />
                  </Field>
                </div>
                <p className="text-sm text-muted-foreground">
                  Total cycle time = machining + loading + unloading. Sessions,
                  capacity and planning use the total.
                </p>
                <FormGrid className="max-w-xl md:grid-cols-2">
                  <Field label="Setup Time Min">
                    <Input
                      name="setupTimeMinutes"
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue={str(defaults.setupTimeMinutes)}
                    />
                  </Field>
                  <Field label="Quality Approval Time Min">
                    <Input
                      name="qualityApprovalMinutes"
                      type="number"
                      min="1"
                      step="0.01"
                      placeholder="45"
                      defaultValue={str(defaults.qualityApprovalMinutes)}
                    />
                  </Field>
                </FormGrid>
                <p className="text-sm text-muted-foreground">
                  Setup time: normal time to set the machine for this setup.
                  Shown as the setup target on Job Cards. Optional.
                </p>
                <p className="text-sm text-muted-foreground">
                  Quality approval time: time Quality gets to approve the first
                  piece after Setting Done, plus 10%, plus 15 min for each other
                  machine they approve meanwhile. Later needs a reason. Blank =
                  45 min.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
                {toolingFields(productionFloorCode).map(({ name, label }) => (
                  <Field key={`${name}-${toolingKey}`} label={label}>
                    <SearchableSelect
                      className="h-9 rounded-md border bg-background px-3 text-sm"
                      name={name}
                      defaultValue={str(currentTooling[name])}
                    >
                      <option value="">Not Required</option>
                      <option value={toolingToMake}>
                        To Make (Required, Not Available)
                      </option>
                      {toolingAssetCodes.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                ))}
                <Field key={`remarks-${toolingKey}`} label="Remarks">
                  <Input
                    name="remarks"
                    defaultValue={str(currentTooling.remarks)}
                  />
                </Field>
              </div>
            )}
            <Button
              className="w-fit"
              disabled={!selected || isSubmitting}
              type="submit"
            >
              <Wrench className="size-4" />
              {isSubmitting ? "Processing..." : `Save ${title}`}
            </Button>
          </fieldset>
        </form>
      </CardContent>
    </SectionCard>
  )
}

function QualityParameterMasterForm({
  spec,
  submitAction,
  defaults,
  dataEntry,
  masterRows,
  productionControl,
  productionFloorCode,
}: {
  spec: DataEntrySpec
  submitAction: (
    path: string,
    body: Record<string, unknown>,
    options?: { throwOnError?: boolean }
  ) => Promise<void>
  defaults: Record<string, unknown>
  dataEntry?: DashboardPayload
  masterRows: DashboardPayload[]
  productionControl: DashboardPayload
  productionFloorCode: ProductionFloorCode
}) {
  const canUseControl = useQualityParameterControlAccess()
  const masterStateUrl = useMasterStateUrl()
  const hourlyQualityPageData = usePostgresOperationalPage(
    masterStateUrl ? null : "/api/hourly-quality",
    5_000
  ).data
  const hourlyQualityPageRecord = asRecord(hourlyQualityPageData)
  const [localRows, setLocalRows] = useState<DashboardPayload[]>([])
  const [removedRows, setRemovedRows] = useState<DashboardPayload[]>([])
  const [status, setStatus] = useState<ActionStatus>(null)
  const [isSaving, setIsSaving] = useState(false)
  const persistedRows = useMemo(() => {
    return mergeQualityParameterRows([
      ...masterRows,
      ...qualityParameterRowsFromDataEntry(dataEntry),
      ...asArray(hourlyQualityPageRecord.qualityParameterMasterRows).filter(row => !row.reworkJobCardNumber),
    ])
  }, [
    dataEntry,
    hourlyQualityPageRecord.qualityParameterMasterRows,
    masterRows,
  ])
  const savedRows = useMemo(
    () => mergeQualityParameterRows([...persistedRows, ...localRows]),
    [persistedRows, localRows]
  )
  const [setupFields, setSetupFields] = useState(() => ({
    partNo: str(defaults.partNo),
    optionNumber: str(defaults.optionNumber),
    setupNo: str(defaults.setupNo),
  }))
  const selectedSetupKey = qualityParameterSetupKey(setupFields)
  const selectedRows = useMemo(
    () =>
      selectedSetupKey.replaceAll("|", "")
        ? sortQualityParameterRows(
            savedRows.filter(
              (row) =>
                qualityParameterSetupKey(row) === selectedSetupKey &&
                str(row.status || "Active").toLowerCase() !== "inactive"
            )
          )
        : [],
    [savedRows, selectedSetupKey]
  )
  const [drafts, setDrafts] = useState<QualityParameterDraft[]>(() =>
    selectedRows.length
      ? selectedRows.map(qualityParameterDraftFromRow)
      : [newQualityParameterDraft(1)]
  )
  const loadedParameterSetRef = useRef("")
  const [savedProgramAvailability, setSavedProgramAvailability] = useState<
    Record<string, boolean>
  >({})
  const [programDraft, setProgramDraft] = useState<{
    setupKey: string
    available: boolean
  } | null>(null)
  const [isSavingProgram, setIsSavingProgram] = useState(false)

  useEffect(() => {
    const nextSignature = `${selectedSetupKey}|${qualityParameterRowsSignature(selectedRows)}`
    if (loadedParameterSetRef.current === nextSignature) return
    loadedParameterSetRef.current = nextSignature
    const timeout = window.setTimeout(() => {
      setDrafts(
        selectedRows.length
          ? selectedRows.map(qualityParameterDraftFromRow)
          : [newQualityParameterDraft(1)]
      )
      setRemovedRows([])
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [selectedRows, selectedSetupKey])

  const routeLines = useMemo(
    () =>
      qualityParameterRouteLines(asArray(productionControl.routeMasterRows)),
    [productionControl.routeMasterRows]
  )
  const itemOptions = useMemo(
    () => uniqueValues(routeLines.map((row) => row.partNo)),
    [routeLines]
  )
  const optionOptions = useMemo(
    () =>
      uniqueValues(
        routeLines
          .filter(
            (row) => machineKey(row.partNo) === machineKey(setupFields.partNo)
          )
          .map((row) => row.optionNumber)
      ),
    [routeLines, setupFields.partNo]
  )
  const setupNumberOptions = useMemo(
    () =>
      uniqueValues(
        routeLines
          .filter(
            (row) =>
              machineKey(row.partNo) === machineKey(setupFields.partNo) &&
              machineKey(row.optionNumber) ===
                machineKey(setupFields.optionNumber)
          )
          .map((row) => row.setupNo)
      ),
    [routeLines, setupFields.optionNumber, setupFields.partNo]
  )
  const selectedRouteLine = routeLines.find(
    (row) =>
      qualityParameterSetupKey(row) === qualityParameterSetupKey(setupFields)
  )
  const selectedRouteLineExists = !!selectedRouteLine
  const savedProgramAvailable =
    savedProgramAvailability[selectedSetupKey] ??
    selectedRouteLine?.measuringProgramAvailable ?? false
  const programAvailable =
    programDraft?.setupKey === selectedSetupKey
      ? programDraft.available
      : savedProgramAvailable

  async function saveProgramAvailability() {
    if (!selectedRouteLineExists) return
    setIsSavingProgram(true)
    setStatus(null)
    try {
      await submitAction(
        "quality-measuring-program",
        { ...setupFields, available: programAvailable, productionFloorCode },
        { throwOnError: true }
      )
      setSavedProgramAvailability((current) => ({
        ...current,
        [selectedSetupKey]: programAvailable,
      }))
      setProgramDraft(null)
      setStatus({
        tone: "default",
        message: "Measuring machine program availability saved.",
      })
    } catch (err) {
      setStatus({
        tone: "destructive",
        message:
          err instanceof Error ? err.message : "Program availability save failed.",
      })
    } finally {
      setIsSavingProgram(false)
    }
  }

  function updateDraft(
    draftId: string,
    field: keyof QualityParameterDraft,
    value: string
  ) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.draftId === draftId
          ? {
              ...draft,
              [field]: value,
              inputType: qualityParameterInputType({
                ...draft,
                [field]: value,
              }),
            }
          : draft
      )
    )
  }

  function addDraft() {
    setDrafts((current) => [
      ...current,
      newQualityParameterDraft(current.length + 1),
    ])
  }

  function removeDraft(draft: QualityParameterDraft) {
    if (draft.persisted)
      setRemovedRows((current) => [
        ...current,
        qualityParameterPayload(draft, setupFields, "Inactive"),
      ])
    setDrafts((current) =>
      current.filter((item) => item.draftId !== draft.draftId)
    )
  }

  async function saveParameterSet() {
    const activeDrafts = drafts.filter((draft) => draft.parameterName.trim())
    const duplicateSequences = activeDrafts
      .map((draft, index) => str(optionalNumber(draft.sequence) ?? index + 1))
      .filter(
        (sequence, index, sequences) =>
          sequence && sequences.indexOf(sequence) !== index
      )
    const duplicateParameter =
      duplicateQualityParameterCombination(activeDrafts)
    if (!selectedRouteLineExists) {
      setStatus({
        tone: "destructive",
        message:
          "Select an item, option, and setup that already exists in Route Master.",
      })
      return
    }
    if (!activeDrafts.length) {
      setStatus({
        tone: "destructive",
        message: "Add at least one parameter row.",
      })
      return
    }
    if (duplicateSequences.length) {
      setStatus({
        tone: "destructive",
        message:
          "Step numbers must be unique for this item, option, and setup.",
      })
      return
    }
    if (duplicateParameter) {
      setStatus({
        tone: "destructive",
        message:
          "The same parameter and specification cannot be repeated for one item, option, and setup.",
      })
      return
    }
    setIsSaving(true)
    setStatus(null)
    try {
      const activePayloads = activeDrafts.map((draft, index) =>
        normalizeUserEnteredPayload(
          qualityParameterPayload(
            { ...draft, sequence: draft.sequence || String(index + 1) },
            setupFields,
            "Active"
          )
        )
      )
      const inactivePayloads = removedRows
        .filter(
          (row) =>
            !activePayloads.some(
              (payload) =>
                dataEntryKey(spec.entryType, payload) ===
                dataEntryKey(spec.entryType, row)
            )
        )
        .map((row) => normalizeUserEnteredPayload(row))
      const loadedSignatures = new Map(
        selectedRows.map((row) => [
          qualityParameterMasterKey(row),
          qualityParameterRowsSignature([
            normalizeUserEnteredPayload(
              qualityParameterPayload(
                qualityParameterDraftFromRow(row),
                setupFields,
                "Active"
              )
            ),
          ]),
        ])
      )
      const changes = [
        ...activePayloads.filter(
          (payload) =>
            loadedSignatures.get(qualityParameterMasterKey(payload)) !==
            qualityParameterRowsSignature([payload])
        ),
        ...inactivePayloads,
      ].map((payload) => ({
        payload,
        reviseParameter: loadedSignatures.has(
          qualityParameterMasterKey(payload)
        ),
      }))
      if (changes.length) {
        await submitAction(
          "quality-parameter-set",
          { changes, returnTab: "qualityParameterMasterTab" },
          { throwOnError: true }
        )
      }
      setLocalRows((current) =>
        mergeQualityParameterRows([
          ...current,
          ...activePayloads,
          ...inactivePayloads,
        ])
      )
      setDrafts(activePayloads.map(qualityParameterDraftFromRow))
      setRemovedRows([])
      setStatus({
        tone: "default",
        message: changes.length
          ? "Quality inspection parameter set saved."
          : "No parameter changes to save.",
      })
    } catch (err) {
      setStatus({
        tone: "destructive",
        message:
          err instanceof Error ? err.message : "Quality parameter save failed.",
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
      </CardHeader>
      {isSaving ? (
        <div className="px-6">
          <ProcessingNotice message="Saving quality inspection parameters..." />
        </div>
      ) : null}
      <fieldset
        aria-busy={isSaving || isSavingProgram}
        className="contents"
        disabled={isSaving || isSavingProgram}
      >
        <CardContent className="grid gap-4">
          {!routeLines.length ? (
            <AlertMessage tone="destructive">
              Create The Item, Option, And Setup Line In Route Master Before
              Adding Quality Inspection Parameters.
            </AlertMessage>
          ) : null}
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Item Code">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={setupFields.partNo}
                onChange={(event) => {
                  setSetupFields({
                    partNo: event.target.value,
                    optionNumber: "",
                    setupNo: "",
                  })
                  setStatus(null)
                }}
                required
              >
                <option value="">Select Route Master Item</option>
                {itemOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            <Field label="Option No.">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={setupFields.optionNumber}
                onChange={(event) => {
                  setSetupFields((current) => ({
                    ...current,
                    optionNumber: event.target.value,
                    setupNo: "",
                  }))
                  setStatus(null)
                }}
                required
                disabled={!setupFields.partNo}
              >
                <option value="">Select Option</option>
                {optionOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            <Field label="Setup No.">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={setupFields.setupNo}
                onChange={(event) => {
                  setSetupFields((current) => ({
                    ...current,
                    setupNo: event.target.value,
                  }))
                  setStatus(null)
                }}
                required
                disabled={!setupFields.optionNumber}
              >
                <option value="">Select Setup</option>
                {setupNumberOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Measuring machine program">
                <SearchableSelect
                  aria-label="Measuring machine program"
                  value={programAvailable ? "available" : "not_available"}
                  disabled={!selectedRouteLineExists}
                  onChange={(event) =>
                    setProgramDraft({
                      setupKey: selectedSetupKey,
                      available: event.target.value === "available",
                    })
                  }
                >
                  <option value="available">Available</option>
                  <option value="not_available">Not available</option>
                </SearchableSelect>
              </Field>
              <Button
                type="button"
                variant="outline"
                disabled={!selectedRouteLineExists}
                onClick={() => void saveProgramAvailability()}
              >
                {isSavingProgram ? "Saving" : "Save Program Availability"}
              </Button>
              {selectedRouteLineExists ? (
                <StatusBadge
                  className="self-center"
                  tone={savedProgramAvailable ? "positive" : "inactive"}
                  value={savedProgramAvailable ? "Available" : "Not available"}
                />
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              Independent of inspection parameters. Update when the program is ready.
            </p>
          </div>
          <div className="min-w-0 rounded-lg border">
            <OperationalTable>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-20">Seq</TableHead>
                  <TableHead className="min-w-52">Parameter</TableHead>
                  <TableHead className="min-w-32">Spec</TableHead>
                  <TableHead className="min-w-40">Instrument</TableHead>
                  <TableHead className="min-w-28">Tol +</TableHead>
                  <TableHead className="min-w-28">Tol -</TableHead>
                  <TableHead className="min-w-32">Input</TableHead>
                  <TableHead className="min-w-44">Remark</TableHead>
                  <TableHead className="w-12"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((draft, index) => (
                  <TableRow key={draft.draftId}>
                    <TableCell>
                      <Input
                        className="h-8 min-w-16"
                        type="number"
                        min="1"
                        value={draft.sequence || String(index + 1)}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "sequence",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-48"
                        aria-label="Parameter"
                        value={
                          str(
                            asArray(productionControl.parameterMasterRows).find(
                              (row) =>
                                str(row.name).toLowerCase() ===
                                draft.parameterName.trim().toLowerCase()
                            )?.name
                          ) || draft.parameterName
                        }
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "parameterName",
                            event.target.value
                          )
                        }
                      >
                        <option value="">Select Parameter</option>
                        {asArray(productionControl.parameterMasterRows)
                          .filter(
                            (row) =>
                              str(row.status).toLowerCase() !== "inactive" ||
                              str(row.name).toLowerCase() ===
                                draft.parameterName.trim().toLowerCase()
                          )
                          .map((row) => (
                            <option
                              key={str(row.name)}
                              value={str(row.name)}
                              disabled={
                                str(row.status).toLowerCase() === "inactive"
                              }
                            >
                              {str(row.name)}
                            </option>
                          ))}
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-28"
                        value={draft.specification}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "specification",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-36"
                        aria-label="Measuring Instrument"
                        value={
                          str(
                            asArray(
                              productionControl.measuringInstrumentMasterRows
                            ).find(
                              (row) =>
                                str(row.name).toLowerCase() ===
                                draft.instrumentUsed.trim().toLowerCase()
                            )?.name
                          ) || draft.instrumentUsed
                        }
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "instrumentUsed",
                            event.target.value
                          )
                        }
                      >
                        <option value="">Select Measuring Instrument</option>
                        {asArray(
                          productionControl.measuringInstrumentMasterRows
                        )
                          .filter(
                            (row) =>
                              str(row.status).toLowerCase() !== "inactive" ||
                              str(row.name).toLowerCase() ===
                                draft.instrumentUsed.trim().toLowerCase()
                          )
                          .map((row) => (
                            <option
                              key={str(row.name)}
                              value={str(row.name)}
                              disabled={
                                str(row.status).toLowerCase() === "inactive"
                              }
                            >
                              {str(row.name)}
                            </option>
                          ))}
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-24"
                        type="text"
                        value={draft.tolerancePlus}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "tolerancePlus",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-24"
                        type="text"
                        value={draft.toleranceMinus}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "toleranceMinus",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-28 rounded-md border bg-background px-2 text-sm"
                        value={draft.inputType}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "inputType",
                            event.target.value
                          )
                        }
                      >
                        <option
                          value="number"
                          disabled={hasNonNumericQualityTolerance(draft)}
                        >
                          Number
                        </option>
                        <option value="text">Text</option>
                        <option value="pass_fail">Ok / Not Ok</option>
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-40"
                        value={draft.remark}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "remark",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      {canUseControl(productionFloorCode, "remove") ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="size-8 p-0"
                          aria-label="Remove Parameter"
                          onClick={() => removeDraft(draft)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {canUseControl(productionFloorCode, "add") ? (
              <Button type="button" variant="outline" onClick={addDraft}>
                <Plus className="size-4" />
                Add Parameter
              </Button>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {status ? (
                <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
              ) : null}
              <Button
                type="button"
                disabled={isSaving}
                onClick={() => void saveParameterSet()}
              >
                <CheckCircle2 className="size-4" />
                {isSaving ? "Saving" : "Save Parameter Set"}
              </Button>
            </div>
          </div>
        </CardContent>
      </fieldset>
    </SectionCard>
  )
}
function MaintenanceMasterForm({
  spec,
  submitAction,
  defaults,
  dataEntry,
  productionControl,
}: {
  spec: DataEntrySpec
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  defaults: Record<string, unknown>
  dataEntry?: DashboardPayload
  productionControl?: DashboardPayload
}) {
  const [localRows, setLocalRows] = useState<DashboardPayload[]>([])
  const persistedRows = useMemo(
    () => maintenanceMasterRowsFromDataEntry(dataEntry),
    [dataEntry]
  )
  const savedRows = useMemo(() => {
    const persistedKeys = new Set(persistedRows.map(maintenanceMasterKey))
    return [
      ...persistedRows,
      ...localRows.filter(
        (row) => !persistedKeys.has(maintenanceMasterKey(row))
      ),
    ]
  }, [persistedRows, localRows])
  const scheduleOptions = useMemo(
    () => activeMaintenanceMasterRows(savedRows),
    [savedRows]
  )
  const checklistRows = useMemo(
    () =>
      activeMaintenanceChecklistRows(
        maintenanceChecklistRowsForSchedule(dataEntry, productionControl)
      ),
    [dataEntry, productionControl]
  )
  const checklistOptions = useMemo(
    () => maintenanceChecklistOptions(checklistRows),
    [checklistRows]
  )
  const defaultCode =
    displayValue(defaults.maintenanceCode) !== "-"
      ? displayValue(defaults.maintenanceCode)
      : nextMaintenanceMasterCode(savedRows)
  const [selectedCode, setSelectedCode] = useState(defaultCode)
  const selectedMaster = savedRows.find(
    (row) => maintenanceMasterKey(row) === machineKey(selectedCode)
  )
  const isExistingSchedule = Boolean(selectedMaster)
  const selectedChecklistCode = displayValue(
    selectedMaster?.checklistCode ?? defaults.checklistCode
  )
  const [checklistCodeOverride, setChecklistCodeOverride] = useState("")
  const previewChecklistCode =
    checklistCodeOverride ||
    (selectedChecklistCode !== "-" ? selectedChecklistCode : "")
  const previewChecklistRows = previewChecklistCode
    ? maintenanceChecklistRowsForCode(checklistRows, previewChecklistCode)
    : []

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    const checklistCode = str(formData.get("checklistCode"))
    const payload = {
      maintenanceCode: selectedCode || nextMaintenanceMasterCode(savedRows),
      maintenanceTitle: str(formData.get("maintenanceTitle")),
      frequencyDays:
        optionalNumber(formData.get("frequencyDays")) ??
        str(formData.get("frequencyDays")),
      frequencyBasis: str(formData.get("frequencyBasis")) || "Calendar days",
      checklistCode,
      checklistTitle: maintenanceChecklistTitle(checklistRows, checklistCode),
      estimatedMinutes:
        optionalNumber(formData.get("estimatedMinutes")) ??
        str(formData.get("estimatedMinutes")),
      status: "Active",
      remark: str(formData.get("remark")),
    }
    void submitAction("data-entry", {
      entryType: spec.entryType,
      id: defaults.__entryId,
      key: dataEntryKey(spec.entryType, payload),
      returnTab: defaults.__returnTab,
      payload,
    })
    setLocalRows((current) => [
      ...current.filter(
        (row) => maintenanceMasterKey(row) !== maintenanceMasterKey(payload)
      ),
      payload,
    ])
    setSelectedCode(
      str(payload.maintenanceCode) || nextMaintenanceMasterCode(savedRows)
    )
  }

  const selectedTitle = displayValue(
    selectedMaster?.maintenanceTitle ?? defaults.maintenanceTitle
  )
  const selectedFrequency = displayValue(
    selectedMaster?.frequencyDays ?? defaults.frequencyDays
  )
  const selectedFrequencyBasis = displayValue(
    selectedMaster?.frequencyBasis ?? defaults.frequencyBasis
  )
  const selectedEstimatedMinutes = displayValue(
    selectedMaster?.estimatedMinutes ?? defaults.estimatedMinutes
  )
  const selectedRemark = displayValue(selectedMaster?.remark ?? defaults.remark)

  return (
    <SectionCard width="wide">
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px]">
          <Field label="Maintenance Schedule">
            <SearchableSelect
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={selectedCode}
              onChange={(event) => {
                setSelectedCode(event.target.value)
                setChecklistCodeOverride("")
              }}
            >
              <option value={nextMaintenanceMasterCode(savedRows)}>
                New Schedule ({nextMaintenanceMasterCode(savedRows)})
              </option>
              {scheduleOptions.map((row) => (
                <option
                  key={displayValue(row.maintenanceCode)}
                  value={displayValue(row.maintenanceCode)}
                >
                  {displayValue(row.maintenanceCode)} -{" "}
                  {displayValue(row.maintenanceTitle)}
                </option>
              ))}
            </SearchableSelect>
          </Field>
          <TileField
            label="Saved Schedules"
            value={scheduleOptions.length}
            numeric
          />
        </div>
        {previewChecklistRows.length ? (
          <MaintenanceChecklistPreview rows={previewChecklistRows} />
        ) : null}
        <form
          key={`${spec.entryType}-${selectedCode}`}
          className="grid gap-3 rounded-xl border bg-background p-3"
          onSubmit={submit}
        >
          <div>
            <div className="text-sm font-medium">
              {isExistingSchedule
                ? "Update Maintenance Schedule"
                : "Create Maintenance Schedule"}
            </div>
            <div className="text-xs text-muted-foreground">
              The Generated Code Identifies This Reusable Schedule; The Title Is
              What Users Select When Assigning It To Machines.
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2 @5xl/main:grid-cols-3">
            <Field label="Maintenance Code">
              <Input name="maintenanceCode" value={selectedCode} readOnly />
            </Field>
            <Field label="Maintenance Schedule Title">
              <Input
                name="maintenanceTitle"
                defaultValue={selectedTitle !== "-" ? selectedTitle : ""}
                required
              />
            </Field>
            <Field label="Frequency">
              <Input
                name="frequencyDays"
                type="number"
                min="1"
                defaultValue={
                  selectedFrequency !== "-" ? selectedFrequency : ""
                }
                required
              />
            </Field>
            <Field label="Frequency Basis">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                name="frequencyBasis"
                defaultValue={
                  selectedFrequencyBasis !== "-"
                    ? selectedFrequencyBasis
                    : "Calendar Days"
                }
              >
                <option value="Calendar days">Calendar Days</option>
                <option value="Running days">Running Days</option>
              </SearchableSelect>
            </Field>
            <Field label="Checklist">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                name="checklistCode"
                value={previewChecklistCode}
                onChange={(event) =>
                  setChecklistCodeOverride(event.target.value)
                }
              >
                <option value="">No Checklist</option>
                {checklistOptions.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.code} - {row.title}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            <Field label="Estimated Minutes">
              <Input
                name="estimatedMinutes"
                type="number"
                min="0"
                defaultValue={
                  selectedEstimatedMinutes !== "-"
                    ? selectedEstimatedMinutes
                    : ""
                }
              />
            </Field>
            <Field label="Remark">
              <Input
                name="remark"
                defaultValue={selectedRemark !== "-" ? selectedRemark : ""}
              />
            </Field>
          </div>
          <Button className="w-fit" type="submit">
            <Wrench className="size-4" />
            {isExistingSchedule ? "Update Schedule" : "Create Schedule"}
          </Button>
        </form>
      </CardContent>
    </SectionCard>
  )
}
function MaintenanceChecklistMasterForm({
  spec,
  submitAction,
  defaults,
  dataEntry,
}: {
  spec: DataEntrySpec
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
  defaults: Record<string, unknown>
  dataEntry?: DashboardPayload
}) {
  const [localRows, setLocalRows] = useState<DashboardPayload[]>([])
  const [removedRows, setRemovedRows] = useState<DashboardPayload[]>([])
  const [status, setStatus] = useState<ActionStatus>(null)
  const [isSaving, setIsSaving] = useState(false)
  const persistedRows = useMemo(
    () => maintenanceChecklistMasterRowsFromDataEntry(dataEntry),
    [dataEntry]
  )
  const savedRows = useMemo(
    () => mergeMaintenanceChecklistRows([...persistedRows, ...localRows]),
    [persistedRows, localRows]
  )
  const checklistOptions = useMemo(
    () => maintenanceChecklistOptions(savedRows),
    [savedRows]
  )
  const defaultCode =
    displayValue(defaults.checklistCode) !== "-"
      ? displayValue(defaults.checklistCode)
      : nextMaintenanceChecklistCode(savedRows)
  const [selectedCode, setSelectedCode] = useState(defaultCode)
  const selectedRows = useMemo(
    () =>
      selectedCode
        ? maintenanceChecklistRowsForCode(savedRows, selectedCode)
        : [],
    [savedRows, selectedCode]
  )
  const selectedChecklist = checklistOptions.find(
    (row) => machineKey(row.code) === machineKey(selectedCode)
  )
  const defaultTitle =
    selectedChecklist?.title ||
    (displayValue(defaults.checklistTitle) !== "-"
      ? displayValue(defaults.checklistTitle)
      : "")
  const [checklistTitle, setChecklistTitle] = useState(defaultTitle)
  const [drafts, setDrafts] = useState<MaintenanceChecklistStepDraft[]>(() =>
    selectedRows.length
      ? selectedRows.map(maintenanceChecklistDraftFromRow)
      : [newMaintenanceChecklistDraft(1)]
  )

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const rows = selectedCode
        ? maintenanceChecklistRowsForCode(savedRows, selectedCode)
        : []
      const option = checklistOptions.find(
        (item) => machineKey(item.code) === machineKey(selectedCode)
      )
      setChecklistTitle(
        option?.title ||
          (displayValue(defaults.checklistTitle) !== "-"
            ? displayValue(defaults.checklistTitle)
            : "")
      )
      setDrafts(
        rows.length
          ? rows.map(maintenanceChecklistDraftFromRow)
          : [newMaintenanceChecklistDraft(1)]
      )
      setRemovedRows([])
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [checklistOptions, defaults.checklistTitle, savedRows, selectedCode])

  function startNewChecklist() {
    const nextCode = nextMaintenanceChecklistCode(savedRows)
    setSelectedCode(nextCode)
    setChecklistTitle("")
    setDrafts([newMaintenanceChecklistDraft(1)])
    setRemovedRows([])
    setStatus(null)
  }

  function updateDraft(
    draftId: string,
    field: keyof MaintenanceChecklistStepDraft,
    value: string
  ) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.draftId === draftId ? { ...draft, [field]: value } : draft
      )
    )
  }

  function addDraft() {
    setDrafts((current) => [
      ...current,
      newMaintenanceChecklistDraft(current.length + 1),
    ])
  }

  function removeDraft(draft: MaintenanceChecklistStepDraft) {
    if (draft.persisted)
      setRemovedRows((current) => [
        ...current,
        maintenanceChecklistPayload(
          draft,
          selectedCode,
          checklistTitle,
          "Inactive"
        ),
      ])
    setDrafts((current) =>
      current.filter((item) => item.draftId !== draft.draftId)
    )
  }

  async function saveChecklist() {
    const code = selectedCode || nextMaintenanceChecklistCode(savedRows)
    const title = checklistTitle.trim()
    const activeDrafts = drafts.filter((draft) => draft.stepDescription.trim())
    const duplicateSequences = activeDrafts
      .map((draft, index) => str(optionalNumber(draft.sequence) ?? index + 1))
      .filter(
        (sequence, index, sequences) =>
          sequence && sequences.indexOf(sequence) !== index
      )
    if (!title) {
      setStatus({
        tone: "destructive",
        message: "Checklist title is required.",
      })
      return
    }
    if (!activeDrafts.length) {
      setStatus({
        tone: "destructive",
        message: "Add at least one checklist step.",
      })
      return
    }
    if (duplicateSequences.length) {
      setStatus({
        tone: "destructive",
        message: "Step numbers must be unique in one checklist.",
      })
      return
    }
    setIsSaving(true)
    setStatus(null)
    try {
      const activePayloads = activeDrafts.map((draft, index) =>
        normalizeUserEnteredPayload(
          maintenanceChecklistPayload(
            { ...draft, sequence: draft.sequence || String(index + 1) },
            code,
            title,
            "Active"
          )
        )
      )
      const inactivePayloads = removedRows
        .filter(
          (row) =>
            !activePayloads.some(
              (payload) =>
                dataEntryKey(spec.entryType, payload) ===
                dataEntryKey(spec.entryType, row)
            )
        )
        .map((row) => normalizeUserEnteredPayload(row))
      for (const payload of [...activePayloads, ...inactivePayloads]) {
        await submitAction("data-entry", {
          entryType: spec.entryType,
          id: defaults.__entryId,
          key: dataEntryKey(spec.entryType, payload),
          returnTab: defaults.__returnTab,
          payload,
        })
      }
      setLocalRows((current) =>
        mergeMaintenanceChecklistRows([
          ...current,
          ...activePayloads,
          ...inactivePayloads,
        ])
      )
      setChecklistTitle(str(activePayloads[0]?.checklistTitle))
      setDrafts(activePayloads.map(maintenanceChecklistDraftFromRow))
      setRemovedRows([])
      setSelectedCode(code)
      setStatus({ tone: "default", message: "Maintenance checklist saved." })
    } catch (err) {
      setStatus({
        tone: "destructive",
        message:
          err instanceof Error
            ? err.message
            : "Maintenance checklist save failed.",
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
      </CardHeader>
      {isSaving ? (
        <div className="px-6">
          <ProcessingNotice message="Saving maintenance checklist..." />
        </div>
      ) : null}
      <fieldset aria-busy={isSaving} className="contents" disabled={isSaving}>
        <CardContent className="grid gap-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_140px_140px]">
            <Field label="Checklist">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={selectedCode}
                onChange={(event) => setSelectedCode(event.target.value)}
              >
                <option value={nextMaintenanceChecklistCode(savedRows)}>
                  New Checklist ({nextMaintenanceChecklistCode(savedRows)})
                </option>
                {checklistOptions.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.code} - {row.title}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={startNewChecklist}
              >
                <Plus className="size-4" />
                New Checklist
              </Button>
            </div>
            <TileField
              label="Checklists"
              value={checklistOptions.length}
              numeric
            />
            <TileField
              label="Steps"
              value={
                drafts.filter((draft) => draft.stepDescription.trim()).length
              }
              numeric
            />
          </div>
          <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)]">
            <Field label="Checklist Code">
              <Input value={selectedCode} readOnly />
            </Field>
            <Field label="Checklist Title">
              <Input
                value={checklistTitle}
                onChange={(event) => setChecklistTitle(event.target.value)}
                required
              />
            </Field>
          </div>
          <div className="min-w-0 rounded-lg border">
            <OperationalTable>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-20">Step No.</TableHead>
                  <TableHead className="min-w-80">Step Description</TableHead>
                  <TableHead className="min-w-32">Input</TableHead>
                  <TableHead className="min-w-44">Remark</TableHead>
                  <TableHead className="w-12"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((draft, index) => (
                  <TableRow key={draft.draftId}>
                    <TableCell>
                      <Input
                        className="h-8 min-w-16"
                        type="number"
                        min="1"
                        value={draft.sequence || String(index + 1)}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "sequence",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-72"
                        value={draft.stepDescription}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "stepDescription",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-28 rounded-md border bg-background px-2 text-sm"
                        value={draft.inputType}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "inputType",
                            event.target.value
                          )
                        }
                      >
                        <option value="checkbox">Checkbox</option>
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-40"
                        value={draft.remark}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "remark",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label="Remove Checklist Step"
                        onClick={() => removeDraft(draft)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" onClick={addDraft}>
              <Plus className="size-4" />
              Add Step
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {status ? (
                <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
              ) : null}
              <Button
                type="button"
                disabled={isSaving}
                onClick={() => void saveChecklist()}
              >
                <CheckCircle2 className="size-4" />
                {isSaving ? "Saving" : "Save Checklist"}
              </Button>
            </div>
          </div>
        </CardContent>
      </fieldset>
    </SectionCard>
  )
}

function SetupChecklistMasterForm({
  spec,
  submitAction,
  defaults,
  rows,
}: {
  spec: DataEntrySpec
  submitAction: SubmitAction
  defaults: Record<string, unknown>
  rows: DashboardPayload[]
}) {
  const [localRows, setLocalRows] = useState<DashboardPayload[]>([])
  const [removedRows, setRemovedRows] = useState<DashboardPayload[]>([])
  const [status, setStatus] = useState<ActionStatus>(null)
  const [isSaving, setIsSaving] = useState(false)
  const savedRows = useMemo(
    () => mergeSetupChecklistRows([...rows, ...localRows]),
    [localRows, rows]
  )
  const checklistOptions = useMemo(
    () => setupChecklistOptions(savedRows),
    [savedRows]
  )
  const defaultCode =
    displayValue(defaults.checklistCode) !== "-"
      ? displayValue(defaults.checklistCode)
      : ""
  const [selectedCode, setSelectedCode] = useState(defaultCode)
  const selectedRows = useMemo(
    () => setupChecklistRowsForCode(savedRows, selectedCode),
    [savedRows, selectedCode]
  )
  const selectedChecklist = checklistOptions.find(
    (row) => machineKey(row.code) === machineKey(selectedCode)
  )
  const [checklistTitle, setChecklistTitle] = useState(
    selectedChecklist?.title || str(defaults.checklistTitle)
  )
  const [effectiveFrom, setEffectiveFrom] = useState(
    displayValue(selectedRows[0]?.effectiveFrom ?? defaults.effectiveFrom) !==
      "-"
      ? displayValue(selectedRows[0]?.effectiveFrom ?? defaults.effectiveFrom)
      : todayIsoDate()
  )
  const [drafts, setDrafts] = useState<SetupChecklistStepDraft[]>(() =>
    selectedRows.length
      ? selectedRows.map(setupChecklistDraftFromRow)
      : [newSetupChecklistDraft(1)]
  )

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const matchingRows = setupChecklistRowsForCode(savedRows, selectedCode)
      const option = checklistOptions.find(
        (item) => machineKey(item.code) === machineKey(selectedCode)
      )
      setChecklistTitle(option?.title || "")
      setEffectiveFrom(
        displayValue(matchingRows[0]?.effectiveFrom) !== "-"
          ? displayValue(matchingRows[0]?.effectiveFrom)
          : todayIsoDate()
      )
      setDrafts(
        matchingRows.length
          ? matchingRows.map(setupChecklistDraftFromRow)
          : [newSetupChecklistDraft(1)]
      )
      setRemovedRows([])
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [checklistOptions, savedRows, selectedCode])

  function startNewChecklist() {
    setSelectedCode("")
    setChecklistTitle("")
    setEffectiveFrom(todayIsoDate())
    setDrafts([newSetupChecklistDraft(1)])
    setRemovedRows([])
    setStatus(null)
  }

  function updateDraft(
    draftId: string,
    field: keyof SetupChecklistStepDraft,
    value: string
  ) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.draftId === draftId ? { ...draft, [field]: value } : draft
      )
    )
  }

  function removeDraft(draft: SetupChecklistStepDraft) {
    if (draft.persisted)
      setRemovedRows((current) => [
        ...current,
        setupChecklistPayload(
          draft,
          selectedCode,
          checklistTitle,
          effectiveFrom,
          "Inactive"
        ),
      ])
    setDrafts((current) =>
      current.filter((item) => item.draftId !== draft.draftId)
    )
  }

  async function saveChecklist() {
    let code = selectedCode
    const title = checklistTitle.trim()
    const activeDrafts = drafts.filter((draft) => draft.checkPoint.trim())
    const duplicateSequences = activeDrafts
      .map((draft, index) => str(optionalNumber(draft.sequence) ?? index + 1))
      .filter(
        (sequence, index, sequences) =>
          sequence && sequences.indexOf(sequence) !== index
      )
    if (!title) {
      setStatus({
        tone: "destructive",
        message: "Checklist title is required.",
      })
      return
    }
    if (!activeDrafts.length) {
      setStatus({
        tone: "destructive",
        message: "Add at least one checklist step.",
      })
      return
    }
    if (duplicateSequences.length) {
      setStatus({
        tone: "destructive",
        message: "Step numbers must be unique in one checklist.",
      })
      return
    }
    setIsSaving(true)
    setStatus(null)
    try {
      const activePayloads = activeDrafts.map((draft, index) =>
        normalizeUserEnteredPayload(
          setupChecklistPayload(
            { ...draft, sequence: draft.sequence || String(index + 1) },
            code,
            title,
            effectiveFrom,
            "Active"
          )
        )
      )
      const inactivePayloads = removedRows
        .filter(
          (row) =>
            !activePayloads.some(
              (payload) =>
                dataEntryKey(spec.entryType, payload) ===
                dataEntryKey(spec.entryType, row)
            )
        )
        .map((row) => normalizeUserEnteredPayload(row))
      for (const payload of [...activePayloads, ...inactivePayloads]) {
        await submitAction("data-entry", {
          entryType: spec.entryType,
          key: dataEntryKey(spec.entryType, payload),
          payload: { ...payload, checklistCode: code, version: code },
        }, {
          throwOnError: true,
          onSuccess: (result) => { code = result.code || code },
        })
        if (!code) throw new Error("Checklist code was not returned. Reload View Records before retrying.")
        payload.checklistCode = code
        payload.version = code
      }
      setLocalRows((current) =>
        mergeSetupChecklistRows([
          ...current,
          ...activePayloads,
          ...inactivePayloads,
        ])
      )
      setChecklistTitle(str(activePayloads[0]?.checklistTitle))
      setDrafts(activePayloads.map(setupChecklistDraftFromRow))
      setRemovedRows([])
      setSelectedCode(code)
      setStatus({ tone: "default", message: `Setup checklist ${code} saved.` })
    } catch (err) {
      setStatus({
        tone: "destructive",
        message:
          err instanceof Error ? err.message : "Setup checklist save failed.",
      })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
        <CardDescription>New checklist codes are assigned on save from one shared sequence across all production units.</CardDescription>
      </CardHeader>
      {isSaving ? (
        <div className="px-6">
          <ProcessingNotice message="Saving setup checklist..." />
        </div>
      ) : null}
      <fieldset aria-busy={isSaving} className="contents" disabled={isSaving}>
        <CardContent className="grid gap-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_140px_140px]">
            <Field label="Checklist">
              <SearchableSelect
                className="h-9 rounded-md border bg-background px-3 text-sm"
                value={selectedCode}
                onChange={(event) => setSelectedCode(event.target.value)}
              >
                <option value="">New Checklist</option>
                {checklistOptions.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.code} - {row.title}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            <div className="flex items-end">
              <Button
                type="button"
                variant="outline"
                onClick={startNewChecklist}
              >
                <Plus className="size-4" />
                New Checklist
              </Button>
            </div>
            <TileField
              label="Checklists"
              value={checklistOptions.length}
              numeric
            />
            <TileField
              label="Steps"
              value={drafts.filter((draft) => draft.checkPoint.trim()).length}
              numeric
            />
          </div>
          <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)_180px]">
            <Field label="Checklist Code">
              <Input value={selectedCode} placeholder="Assigned on save" readOnly />
            </Field>
            <Field label="Checklist Title">
              <Input
                value={checklistTitle}
                onChange={(event) => setChecklistTitle(event.target.value)}
                required
              />
            </Field>
            <Field label="Effective From">
              <Input
                type="date"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
              />
            </Field>
          </div>
          <div className="min-w-0 rounded-lg border">
            <OperationalTable>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-20">Step</TableHead>
                  <TableHead className="min-w-72">Check Point</TableHead>
                  <TableHead className="min-w-32">Input</TableHead>
                  <TableHead className="min-w-28">Required</TableHead>
                  <TableHead className="min-w-52">Section</TableHead>
                  <TableHead className="min-w-44">Remark</TableHead>
                  <TableHead className="w-12"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drafts.map((draft, index) => (
                  <TableRow key={draft.draftId}>
                    <TableCell>
                      <Input
                        className="h-8 min-w-16"
                        type="number"
                        min="1"
                        value={draft.sequence || String(index + 1)}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "sequence",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-64"
                        value={draft.checkPoint}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "checkPoint",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-28 rounded-md border bg-background px-2 text-sm"
                        value={draft.inputType}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "inputType",
                            event.target.value
                          )
                        }
                      >
                        <option value="checkbox">Checkbox</option>
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        className="h-8 min-w-24 rounded-md border bg-background px-2 text-sm"
                        value={draft.required}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "required",
                            event.target.value
                          )
                        }
                      >
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </SearchableSelect>
                    </TableCell>
                    <TableCell>
                      Setting
                    </TableCell>
                    <TableCell>
                      <Input
                        className="h-8 min-w-40"
                        value={draft.remark}
                        onChange={(event) =>
                          updateDraft(
                            draft.draftId,
                            "remark",
                            event.target.value
                          )
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label="Remove Setup Checklist Step"
                        onClick={() => removeDraft(draft)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setDrafts((current) => [
                  ...current,
                  newSetupChecklistDraft(current.length + 1),
                ])
              }
            >
              <Plus className="size-4" />
              Add Step
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {status ? (
                <AlertMessage tone={status.tone}>{status.message}</AlertMessage>
              ) : null}
              <Button
                type="button"
                disabled={isSaving}
                onClick={() => void saveChecklist()}
              >
                <CheckCircle2 className="size-4" />
                {isSaving ? "Saving" : "Save Checklist"}
              </Button>
            </div>
          </div>
        </CardContent>
      </fieldset>
    </SectionCard>
  )
}
function PlanningControlPanel({
  productionFloorCode,
  productionControl,
  submitAction,
}: {
  productionFloorCode: ProductionFloorCode
  productionControl: DashboardPayload
  submitAction: SubmitAction
}) {
  const searchParams = useSearchParams()
  const queue = searchParams.get("review")
  const date = searchParams.get("date")
  const shift = searchParams.get("shift")
  const machine = searchParams.get("machine")
  return (
    <section className="grid gap-4">
      <PlanningControlReview
        key={JSON.stringify([productionFloorCode, queue, date, shift, machine])}
        floor={productionFloorCode}
        defaultQueue={queue}
        machineReview={queue === "shift-coverage" && date && shift && machine ? { date, shift, machine } : undefined}
        workflowRows={asArray(productionControl.workflowExceptionRows)}
        dispatchRows={asArray(productionControl.productionDashboardRows)}
        reworkRows={asArray(productionControl.workOrders).filter(row => row.isRevision === true && row.optionSource === "Planner required")}
        onAcceptMaterial={(row, reason) =>
          submitAction("raw-material-short-accept", { jobCardNumber: row.jobCardNumber,
            expectedRowVersion: row.rowVersion, productionFloorCode, reason }, { throwOnError: true })}
        onInHouseTool={(action) => submitAction("in-house-tool", { ...action, productionFloorCode }, { throwOnError: true })}
        onClose={(session, comment) =>
          submitAction("production-session-efficiency-flag-close", {
            productionFloorCode,
            sessionId: String(session.id),
            expectedRowVersion: Number(session.rowVersion),
            comment,
          }, { throwOnError: true })
        }
        onResolve={(row) => {
          const payload = plannerWorkflowResolutionPayload(row, productionFloorCode)
          return submitAction("data-entry", {
            entryType: "shop_floor_status",
            productionFloorCode,
            key: dataEntryKey("shop_floor_status", payload),
            payload,
          }, { throwOnError: true })
        }}
      />
    </section>
  )
}

function CorrectionsPanel({
  rows,
  submitAction,
}: {
  rows: DashboardPayload[]
  submitAction: (path: string, body: Record<string, unknown>) => Promise<void>
}) {
  const [tableFilter, setTableFilter] = useState("")
  const [entryTypeFilter, setEntryTypeFilter] = useState("")
  const [productionUnitFilter, setProductionUnitFilter] = useState("")
  const [query, setQuery] = useState("")
  const [correctedBy, setCorrectedBy] = useState("Planner")
  const [reasonById, setReasonById] = useState<Record<string, string>>({})
  const tableOptions = useMemo(
    () =>
      uniqueValues(
        rows
          .map((row) => displayValue(row.targetTable))
          .filter((value) => value !== "-")
      ),
    [rows]
  )
  const entryTypeOptions = useMemo(
    () =>
      uniqueValues(
        rows
          .map((row) => displayValue(row.entryType))
          .filter((value) => value !== "-")
      ),
    [rows]
  )
  const productionUnitOptions = useMemo(
    () => uniqueValues(rows.map(correctionProductionUnitLabel)),
    [rows]
  )
  const filteredRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          typedFilterMatches(displayValue(row.targetTable), tableFilter) &&
          typedFilterMatches(displayValue(row.entryType), entryTypeFilter) &&
          typedFilterMatches(
            correctionProductionUnitLabel(row),
            productionUnitFilter
          ) &&
          correctionRowMatchesQuery(row, query)
      ),
    [entryTypeFilter, productionUnitFilter, query, rows, tableFilter]
  )

  async function reverseRow(row: DashboardPayload) {
    const targetId = displayValue(row.targetId)
    const reason = str(reasonById[targetId])
    await submitAction("reverse-entry", {
      targetTable: displayValue(row.targetTable),
      targetId,
      targetKey:
        displayValue(row.targetKey) !== "-" ? displayValue(row.targetKey) : "",
      targetLabel:
        displayValue(row.targetLabel) !== "-"
          ? displayValue(row.targetLabel)
          : "",
      reason,
      correctedBy,
    })
    setReasonById((current) => ({ ...current, [targetId]: "" }))
  }
  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Corrections</CardTitle>
        <CardDescription>
          Review Every Production Unit In One Place. Reverse Wrong Entries
          Without Deleting History; Reversed Entries Stop Affecting Live Status
          And Task Queues.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <TrackingSummary
          tones={["brand", "information", "accent", "neutral"]}
          items={[
            ["Active entries", formatNumber(filteredRows.length)],
            ["Production units", formatNumber(productionUnitOptions.length)],
            ["Modules", formatNumber(tableOptions.length)],
            ["Entry types", formatNumber(entryTypeOptions.length)],
          ]}
        />
        <div className="grid gap-3 @4xl/main:grid-cols-[minmax(0,1fr)_180px_180px_200px_220px]">
          <Label className="grid gap-1 text-xs font-medium text-muted-foreground">
            <span>Search</span>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                value={query}
                placeholder="Search Entry, Machine, Job Card, Setup, Remark..."
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          </Label>
          <FilterSelect
            label="Production Unit"
            value={productionUnitFilter}
            onChange={setProductionUnitFilter}
            options={[
              ["", "All production units"],
              ...productionUnitOptions.map(
                (value) => [value, value] as [string, string]
              ),
            ]}
          />
          <FilterSelect
            label="Module"
            value={tableFilter}
            onChange={setTableFilter}
            options={[
              ["", "All modules"],
              ...tableOptions.map(
                (value) => [value, value] as [string, string]
              ),
            ]}
          />
          <FilterSelect
            label="Entry Type"
            value={entryTypeFilter}
            onChange={setEntryTypeFilter}
            options={[
              ["", "All entry types"],
              ...entryTypeOptions.map(
                (value) => [value, value] as [string, string]
              ),
            ]}
          />
          <Field label="Corrected By">
            <Input
              value={correctedBy}
              placeholder="Planner/Admin Name"
              onChange={(event) => setCorrectedBy(event.target.value)}
            />
          </Field>
        </div>
        {filteredRows.length ? (
          <div className="min-w-0 rounded-lg border">
            <OperationalTable containerClassName="max-h-[72vh]">
              <TableHeader className="sticky top-0 z-10 bg-background">
                <TableRow>
                  <TableHead className="min-w-40">Production Unit</TableHead>
                  <TableHead className="min-w-44">Module</TableHead>
                  <TableHead className="min-w-80">Entry</TableHead>
                  <TableHead className="min-w-44">Created</TableHead>
                  <TableHead className="min-w-80">Reason</TableHead>
                  <TableHead className="min-w-36">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.map((row) => {
                  const targetId = displayValue(row.targetId)
                  const reason = reasonById[targetId] ?? ""
                  return (
                    <TableRow
                      key={`${displayValue(row.targetTable)}-${targetId}`}
                    >
                      <TableCell>
                        {correctionProductionUnitLabel(row)}
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">
                          {displayValue(row.targetTable)}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {displayValue(row.entryType)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">
                          {displayValue(row.targetLabel)}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {displayValue(row.targetKey)}
                        </div>
                      </TableCell>
                      <TableCell>{displayValue(row.createdAt)}</TableCell>
                      <TableCell>
                        <Input
                          value={reason}
                          placeholder="Mandatory Correction Reason"
                          onChange={(event) =>
                            setReasonById((current) => ({
                              ...current,
                              [targetId]: event.target.value,
                            }))
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void reverseRow(row)}
                          disabled={!str(reason)}
                        >
                          <Undo2 className="size-4" />
                          Reverse
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </OperationalTable>
          </div>
        ) : (
          <EmptyRowsMessage>
            No Active Entries Match The Current Filters
          </EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function correctionProductionUnitLabel(row: DashboardPayload) {
  const floorCode = str(row.productionFloorCode)
  return (
    productionFloors.find((floor) => floor.code === floorCode)?.shortLabel ??
    "Unassigned"
  )
}

type LegacyField = {
  name: string
  label: string
  placeholder?: string
  type?: "text" | "date" | "number" | "time"
  options?: string[]
  optionLabels?: Record<string, string>
  /** Fields whose change clears this one. */
  dependsOn?: string[]
  defaultValue?: string
  required?: boolean
  min?: string
  step?: string
  readOnly?: boolean
}

function LegacyActionForm({
  title,
  fields,
  defaults = {},
  buttonLabel,
  onSubmit,
  deriveValues,
  resolveFields,
  children,
}: {
  title: string
  fields: LegacyField[]
  defaults?: Record<string, unknown>
  buttonLabel: string
  onSubmit: (body: Record<string, unknown>) => void | Promise<void>
  deriveValues?: (values: Record<string, unknown>) => Record<string, string>
  resolveFields?: (values: Record<string, unknown>) => LegacyField[]
  children?: ReactNode
}) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [values, setValues] = useState(defaults)
  const [formError, setFormError] = useState("")
  const derivedValues = deriveValues?.(values) ?? {}
  const displayedFields = resolveFields?.(values) ?? fields

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSubmitting) return
    const form = event.currentTarget
    setIsSubmitting(true)
    setFormError("")
    try {
      await onSubmit({
        ...formPayload(new FormData(form), displayedFields),
        ...derivedValues,
      })
      form.reset()
      setValues(defaults)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Entry could not be saved.")
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form
      aria-busy={isSubmitting}
      className="grid w-full max-w-5xl gap-3 rounded-xl border bg-background p-3"
      onSubmit={(event) => void submit(event)}
    >
      {formError ? <StandardState variant="error" title="Entry not saved" description={formError} /> : null}
      <fieldset className="contents" disabled={isSubmitting}>
        <div>
          <div className="text-sm font-medium">{title}</div>
        </div>
        <div
          className={
            displayedFields.length === 1
              ? "grid gap-3"
              : displayedFields.length <= 4
                ? "grid gap-3 sm:grid-cols-2"
                : "grid gap-3 sm:grid-cols-2 @5xl/main:grid-cols-3"
          }
        >
          {displayedFields.map((field) => (
            <Field key={field.name} label={field.label}>
              {field.options && field.readOnly ? (
                <input type="hidden" name={field.name} value={str(defaults[field.name]) || field.defaultValue || field.options[0]} />
              ) : null}
              {field.options ? (
                <SearchableSelect
                  key={[...field.options, ...(field.dependsOn ?? []).map((name) => str(values[name]))].join("|")}
                  className="h-9 rounded-md border bg-background px-3 text-sm"
                  name={field.name}
                  disabled={field.readOnly}
                  defaultValue={
                    (field.options.includes(str(values[field.name])) ? str(values[field.name]) : "") ||
                    field.defaultValue ||
                    field.options[0]
                  }
                  required={field.required}
                  onChange={(event) => {
                    setValues((current) => ({
                        ...current,
                        ...Object.fromEntries(displayedFields
                          .filter((other) => other.dependsOn?.includes(field.name))
                          .map((other) => [other.name, ""])),
                        [field.name]: event.target.value,
                      }))
                  }}
                >
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {field.optionLabels?.[option]
                        ? field.optionLabels[option]
                        : !option && field.placeholder
                        ? field.placeholder
                        : field.name === "shift" && option === "All"
                          ? "All shifts"
                          : field.name === "productionFloorCode"
                        ? (productionFloors.find(
                            (floor) => floor.code === option
                          )?.label ?? option)
                        : option
                          ? option.replaceAll("_", " ")
                          : ["setupName", "machineFamily"].includes(field.name)
                            ? `Select ${field.label}`
                            : ["fixture", "tooling", "foamTool"].includes(
                                  field.name
                                )
                              ? "Select Store Asset Code"
                              : field.name === "jobCardNumber" || field.name === "originalJobCardNumber" || field.name === "jcNo" ? "Select Job Card / Activity" : "Normal"}
                    </option>
                  ))}
                </SearchableSelect>
              ) : (
                <Input
                  key={field.name in derivedValues ? "derived" : `typed-${field.defaultValue ?? ""}`}
                  name={field.name}
                  type={field.type ?? "text"}
                  placeholder={field.placeholder}
                  required={field.required}
                  min={field.min}
                  step={field.step}
                  readOnly={field.readOnly}
                  {...(field.name in derivedValues
                    ? { value: derivedValues[field.name] }
                    : { defaultValue: str(defaults[field.name]) || field.defaultValue })}
                />
              )}
            </Field>
          ))}
        </div>
        {children}
        <Button className="w-fit" type="submit" disabled={isSubmitting}>
          <Wrench className="size-4" />
          {isSubmitting ? "Processing..." : buttonLabel}
        </Button>
      </fieldset>
    </form>
  )
}

function ActionLogTable({ rows }: { rows: DashboardPayload[] }) {
  return (
    <DataRowsCard
      title="Planner Action Log"
      rows={plannerActionHistoryRows(rows)}
      rowLimit={rows.length}
      empty="No planner actions saved yet"
    />
  )
}

function MachinePlanningBoard({
  rows,
  plannedRows,
}: {
  rows: DashboardPayload[]
  plannedRows: DashboardPayload[]
}) {
  const [query, setQuery] = useState("")
  const [searchField, setSearchField] = useState("all")
  const boardRows = useMemo(
    () => machineBoardRows(rows, plannedRows),
    [plannedRows, rows]
  )
  const machineTypes = useMemo(
    () =>
      uniqueValues(
        boardRows
          .map((row) => machineValue(row, "machineType"))
          .filter((value) => value !== "-")
      ),
    [boardRows]
  )
  const [machineType, setMachineType] = useState("all")
  const [machineFilter, setMachineFilter] = useState("")
  const [jobCardFilter, setJobCardFilter] = useState("")
  const [itemCodeFilter, setItemCodeFilter] = useState("")
  const [runningFilter, setRunningFilter] = useState("all")
  const [selectedMachine, setSelectedMachine] = useState("")
  // A machine a setup was moved off, with nothing left to make, is not planned work there.
  const plannedByMachine = useMemo(
    () =>
      groupPlannedRowsByMachine(
        plannedRows.filter((row) => !shopFloorRowIsProducedHistory(row))
      ),
    [plannedRows]
  )
  const jobCardOptions = useMemo(
    () =>
      uniqueValues(
        plannedRows.map(jobCardNumber).filter((value) => value !== "-")
      ),
    [plannedRows]
  )
  const itemCodeOptions = useMemo(
    () =>
      uniqueValues(plannedRows.map(itemCode).filter((value) => value !== "-")),
    [plannedRows]
  )
  const machineOptions = useMemo(
    () => plannedMachineOptions(plannedRows, boardRows),
    [boardRows, plannedRows]
  )
  const filteredRows = useMemo(
    () =>
      boardRows.filter((row) => {
        const machine = machineValue(row, "machine")
        const isRunning = machineIsRunning(machine, plannedByMachine)
        return (
          rowMatchesMachineQuery(row, query, searchField, plannedByMachine) &&
          typedFilterMatches(machine, machineFilter) &&
          machineMatchesJobCard(machine, jobCardFilter, plannedByMachine) &&
          machineMatchesItemCode(machine, itemCodeFilter, plannedByMachine) &&
          (machineType === "all" ||
            machineValue(row, "machineType") === machineType) &&
          (runningFilter === "all" ||
            (runningFilter === "running" ? isRunning : !isRunning))
        )
      }),
    [
      boardRows,
      itemCodeFilter,
      jobCardFilter,
      machineFilter,
      machineType,
      plannedByMachine,
      query,
      runningFilter,
      searchField,
    ]
  )
  const runningRows = boardRows.filter((row) =>
    machineIsRunning(machineValue(row, "machine"), plannedByMachine)
  ).length
  const selectedPlans = selectedMachine
    ? (plannedByMachine.get(machineKey(selectedMachine)) ?? [])
    : []

  function clearMachineFilters() {
    setQuery("")
    setSearchField("all")
    setMachineType("all")
    setMachineFilter("")
    setJobCardFilter("")
    setItemCodeFilter("")
    setRunningFilter("all")
    setSelectedMachine("")
  }

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Machine Planning Board</CardTitle>
        <CardDescription>
          {boardRows.length
            ? `${formatNumber(filteredRows.length)} of ${formatNumber(boardRows.length)} machines shown`
            : "No Machine Planning Board Rows Returned"}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {boardRows.length ? (
          <>
            <TrackingSummary
              tones={["information", "positive", "brand", "accent"]}
              items={[
                ["Machine types", formatNumber(machineTypes.length)],
                ["Running", formatNumber(runningRows)],
                ["Planned parts", formatNumber(plannedRows.length)],
                ["Visible", formatNumber(filteredRows.length)],
              ]}
            />
            <TrackingFilters
              query={query}
              queryPlaceholder="Search machine, type, operator, job card..."
              onQueryChange={setQuery}
              searchFieldLabel="Search in"
              searchFieldValue={searchField}
              onSearchFieldChange={setSearchField}
              searchFieldOptions={[
                ["all", "All fields"],
                ["machine", "Machine"],
                ["machineType", "Machine type"],
                ["operator", "Operator"],
                ["jobCard", "Job card"],
                ["part", "Part"],
              ]}
              selectLabel="Machine type"
              selectValue={machineType}
              onSelectChange={setMachineType}
              options={[
                ["all", "All machine types"],
                ...machineTypes.map(
                  (value) => [value, value] as [string, string]
                ),
              ]}
              secondarySelectLabel="Running"
              secondarySelectValue={runningFilter}
              onSecondarySelectChange={setRunningFilter}
              secondaryOptions={[
                ["all", "All machines"],
                ["running", "Running only"],
                ["not-running", "Not running"],
              ]}
            />
            <ExcelStyleFilters
              filters={[
                {
                  id: "machine-number-filter",
                  label: "Machine No.",
                  value: machineFilter,
                  placeholder: "Type or select planned/running machine",
                  options: machineOptions,
                  onChange: setMachineFilter,
                },
                {
                  id: "machine-job-card-filter",
                  label: "Job Card No.",
                  value: jobCardFilter,
                  placeholder: "Type or select job card",
                  options: jobCardOptions,
                  onChange: setJobCardFilter,
                },
                {
                  id: "machine-item-code-filter",
                  label: "Item Code",
                  value: itemCodeFilter,
                  placeholder: "Type or select item code",
                  options: itemCodeOptions,
                  onChange: setItemCodeFilter,
                },
              ]}
            />
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearMachineFilters}
              >
                Clear Filters
              </Button>
            </div>
            {filteredRows.length ? (
              <div className="grid max-h-[42rem] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 @5xl/main:grid-cols-3 @7xl/main:grid-cols-4">
                {filteredRows.map((row, index) => (
                  <MachinePlanningTile
                    key={`${machineValue(row, "machine")}-${index}`}
                    row={row}
                    plannedRows={
                      plannedByMachine.get(
                        machineKey(machineValue(row, "machine"))
                      ) ?? []
                    }
                    isRunning={machineIsRunning(
                      machineValue(row, "machine"),
                      plannedByMachine
                    )}
                    selected={
                      machineKey(selectedMachine) ===
                      machineKey(machineValue(row, "machine"))
                    }
                    onSelect={() =>
                      setSelectedMachine(machineValue(row, "machine"))
                    }
                  />
                ))}
              </div>
            ) : (
              <EmptyRowsMessage>
                No Machines Match The Current Filters
              </EmptyRowsMessage>
            )}
            <MachinePlannedPartsPanel
              machine={selectedMachine}
              rows={selectedPlans}
            />
          </>
        ) : (
          <EmptyRowsMessage>
            No Machine Planning Board Rows Returned
          </EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function MachinePlanningTile({
  row,
  plannedRows,
  isRunning,
  selected,
  onSelect,
}: {
  row: DashboardPayload
  plannedRows: DashboardPayload[]
  isRunning: boolean
  selected: boolean
  onSelect: () => void
}) {
  const machine = machineValue(row, "machine")
  const machineType = machineValue(row, "machineType")
  const status = machineMasterStatusText(row)
  const machineWorkRows = plannedRows.filter((plan) => !shopFloorRowIsProducedHistory(plan))
  const plannedCount = machineWorkRows.length
  const planningStatus = machinePlanningStatus(machineWorkRows)
  const currentSetup = currentShopFloorItem(machineWorkRows)
  const nextSetup = nextShopFloorItem(machineWorkRows, currentSetup)
  const focusSetup =
    currentSetup ?? nextSetup ?? machineTileFocusSetup(machineWorkRows)
  const focusIsCurrent = Boolean(
    currentSetup &&
    focusSetup &&
    shopFloorPlanKey(focusSetup) === shopFloorPlanKey(currentSetup)
  )

  return (
    <button
      type="button"
      className={`grid gap-2 rounded-md border bg-background p-2 text-left transition hover:border-primary/60 hover:bg-muted/30 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 ${selected ? "border-primary bg-muted/40" : ""}`}
      onClick={onSelect}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold break-words">{machine}</div>
          <div className="text-xs break-words text-muted-foreground">
            {machineType}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <MachineStateBadge
            label="Run"
            value={isRunning ? "Running" : "Not running"}
            tone={isRunning ? "positive" : "neutral"}
          />
          <MachineStateBadge
            label="Plan"
            value={planningStatus}
            tone={machinePlanningTone(planningStatus)}
          />
          <MachineStateBadge
            label="Master"
            value={status}
            tone={
              status === "Active"
                ? "positive"
                : status === "Inactive"
                  ? "danger"
                  : "warning"
            }
          />
        </div>
      </div>
      <div className="grid gap-x-2 gap-y-1.5 sm:grid-cols-2">
        <TileField
          label="Location"
          value={row.location || row.LOCATION || row.Location}
        />
        <TileField
          label="Operator"
          value={row.operator || row.operatorName || row["OPERATOR NAME"]}
        />
        <TileField label="Planned Setups" value={plannedCount} numeric />
        <TileField label="Priority" value={row.priority || row.PRIORITY} />
        <TileField
          label={focusIsCurrent ? "Current Job Card" : "Next Job Card"}
          value={focusSetup?.jcNo}
        />
        <TileField
          label={focusIsCurrent ? "Current Part" : "Next Part To Setup"}
          value={
            focusSetup?.partCode
          }
        />
        <TileField
          label="Setup"
          value={
            focusSetup
              ? `${displayValue(focusSetup.setupNo)} / Option ${displayValue(focusSetup.optionNumber)}`
              : "-"
          }
        />
        <TileField
          label={
            focusIsCurrent ? "Setup Completion Date" : "Setup Planned Date"
          }
          value={
            focusIsCurrent
              ? focusSetup?.setupCompletionDate || focusSetup?.completionDate
              : focusSetup?.setupPlannedDate || focusSetup?.plannedDate
          }
        />
        <TileField
          label="Remarks"
          value={row.remark || row.remarks || row.REMARKS}
          important
        />
      </div>
    </button>
  )
}

function MachinePlannedPartsPanel({
  machine,
  rows,
}: {
  machine: string
  rows: DashboardPayload[]
}) {
  return (
    <section className="grid gap-3 rounded-lg border bg-muted/20 p-3">
      <div>
        <div className="text-sm font-semibold">
          {machine
            ? `Planned parts on ${machine}`
            : "Select A Machine To See Planned Parts"}
        </div>
        <div className="text-xs text-muted-foreground">
          {machine
            ? `${formatNumber(rows.length)} planned setup rows`
            : "Click Any Machine Tile Above To Open Its Route-Level Part Plan."}
        </div>
      </div>
      {machine ? (
        rows.length ? (
          <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
            {rows.map((row, index) => (
              <article
                key={`${displayValue(row.jcNo)}-${displayValue(row.setupNo)}-${index}`}
                className="grid gap-2 rounded-lg border bg-background p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold break-words">
                      {displayValue(row.partCode)}
                    </div>
                    <div className="text-xs break-words text-muted-foreground">
                      {displayValue(row.description)}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <StatusBadge value={row.runningStatus} />
                    <StatusBadge value={row.rmStatus} />
                    {row.earlyDownstreamWipException ? (
                      <StatusBadge value="Early WIP exception" tone="information" />
                    ) : null}
                    {row.rmReplanRequired ? (
                      <StatusBadge value="Replacement RM replan" />
                    ) : null}
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 @6xl/main:grid-cols-4">
                  <TileField label="Job Card" value={row.jcNo} />
                  <TileField label="Fg Po" value={row.fgPoNo} />
                  <TileField label="Option" value={row.optionNumber} />
                  <TileField
                    label="Setup"
                    value={`${displayValue(row.setupNo)} ${displayValue(row.setupName) !== "-" ? displayValue(row.setupName) : ""}`}
                  />
                  <TileField
                    label="Customer Order Pcs"
                    value={row.customerOrderPcs}
                    numeric
                  />
                  <TileField
                    label="Planned Good Pcs"
                    value={row.orderPcs}
                    numeric
                  />
                  <TileField
                    label="Remaining Planned Pcs"
                    value={row.pendingGoodQty}
                    numeric
                  />
                  <TileField
                    label="Available Setup WIP"
                    value={row.physicalWipQty}
                    numeric
                  />
                  <TileField
                    label="Tooling Code · Make/Model"
                    value={shopFloorToolingLabel(row)}
                  />
                  {setupTwoToolingLabel(row) ? (
                    <TileField
                      label="Setup 2 Tooling (not used now)"
                      value={setupTwoToolingLabel(row)}
                    />
                  ) : null}
                  <TileField
                    label="Tooling availability"
                    value={row.toolingAvailability || "Not required"}
                  />
                  <TileField
                    label="Tooling plan"
                    value={row.toolingPlanStatus || "Ready"}
                  />
                  <TileField
                    label="Actual / Output"
                    value={`${displayValue(row.rawActualQty, true)} / ${displayValue(row.rawOutputQty, true)}`}
                  />
                  <TileField
                    label="Setup Planned Date"
                    value={row.setupPlannedDate || row.plannedDate}
                  />
                  {row.rmReplanRequired ? (
                    <TileField
                      label="RM Replan"
                      value={`Setup 1 remaining quantity from ${displayValue(row.rmReplanDate)}; prior actuals retained`}
                    />
                  ) : null}
                  <TileField
                    label="Setup Completion Date"
                    value={row.setupCompletionDate || row.completionDate}
                  />
                  <TileField
                    label="Planned Production Start"
                    value={row.plannedProductionStartDate}
                  />
                  <TileField
                    label="Estimated Setup Finish"
                    value={formatPlanningFinish(
                      row.plannedProductionEndDate,
                      row.plannedProductionEndWorkingHours
                    )}
                  />
                  <TileField
                    label="Actual Production Start"
                    value={row.actualProductionStartDate}
                  />
                  <TileField
                    label="Actual Production End"
                    value={row.actualProductionEndDate}
                  />
                  <TileField label="Plan Vs Actual" value={row.planVsActual} />
                  <TileField label="Cycle" value={row.cycleStatus} />
                  <TileField label="Tooling" value={row.toolingStatus} />
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyRowsMessage>
            No Planned Parts Found For This Machine
          </EmptyRowsMessage>
        )
      ) : null}
    </section>
  )
}

function TrackingSummary({
  items,
  tones,
}: {
  items: Array<[string, string, (() => void)?]>
  tones?: MetricCardTone[]
}) {
  return (
    <MetricSummary
      scope="Current view"
      items={items.map(([label, value, onClick], index) => ({
        label,
        onClick,
        tone: tones?.[index] ?? "information",
        value,
      }))}
    />
  )
}

function TrackingFilters({
  query,
  queryPlaceholder,
  onQueryChange,
  searchFieldLabel,
  searchFieldValue,
  onSearchFieldChange,
  searchFieldOptions,
  selectLabel,
  selectValue,
  onSelectChange,
  options,
  secondarySelectLabel,
  secondarySelectValue,
  onSecondarySelectChange,
  secondaryOptions,
}: {
  query: string
  queryPlaceholder: string
  onQueryChange: (value: string) => void
  searchFieldLabel: string
  searchFieldValue: string
  onSearchFieldChange: (value: string) => void
  searchFieldOptions: Array<[string, string]>
  selectLabel: string
  selectValue: string
  onSelectChange: (value: string) => void
  options: Array<[string, string]>
  secondarySelectLabel?: string
  secondarySelectValue?: string
  onSecondarySelectChange?: (value: string) => void
  secondaryOptions?: Array<[string, string]>
}) {
  return (
    <div className="grid gap-3 @4xl/main:grid-cols-[minmax(0,1fr)_180px_220px_180px]">
      <Label className="grid gap-1 text-xs font-medium text-muted-foreground">
        <span>Search</span>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            value={query}
            placeholder={queryPlaceholder}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
      </Label>
      <FilterSelect
        label={searchFieldLabel}
        value={searchFieldValue}
        onChange={onSearchFieldChange}
        options={searchFieldOptions}
      />
      <FilterSelect
        label={selectLabel}
        value={selectValue}
        onChange={onSelectChange}
        options={options}
      />
      {secondarySelectLabel &&
      secondarySelectValue &&
      onSecondarySelectChange &&
      secondaryOptions ? (
        <FilterSelect
          label={secondarySelectLabel}
          value={secondarySelectValue}
          onChange={onSecondarySelectChange}
          options={secondaryOptions}
        />
      ) : null}
    </div>
  )
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<[string, string]>
}) {
  return (
    <Label className="grid gap-1 text-xs font-medium text-muted-foreground">
      <span>{label}</span>
      <SearchableSelect
        className="h-9 rounded-3xl border border-input bg-background px-3 text-sm shadow-xs transition-colors outline-none hover:border-primary/45 focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20 dark:bg-input/20"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SearchableSelect>
    </Label>
  )
}

function ExcelStyleFilters({
  filters,
}: {
  filters: Array<{
    id: string
    label: string
    value: string
    placeholder: string
    options: string[]
    onChange: (value: string) => void
  }>
}) {
  return (
    <div className="grid gap-3 @4xl/main:grid-cols-3">
      {filters.map((filter) => (
        <Label
          key={filter.id}
          className="grid gap-1 text-xs font-medium text-muted-foreground"
        >
          <span>{filter.label}</span>
          <SearchableSelect
            className="h-9 rounded-3xl border border-input bg-background px-3 text-sm shadow-xs transition-colors outline-none hover:border-primary/45 focus-visible:border-primary focus-visible:ring-3 focus-visible:ring-primary/20 dark:bg-input/20"
            value={filter.value}
            onChange={(event) => filter.onChange(event.target.value)}
          >
            <option value="">All {filter.label.toLowerCase()}</option>
            {filter.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </SearchableSelect>
        </Label>
      ))}
    </div>
  )
}

function TileField({
  label,
  value,
  numeric,
  important,
}: {
  label: string
  value: unknown
  numeric?: boolean
  important?: boolean
}) {
  const text = displayValue(value, numeric)
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <div
        className={
          important ? "text-sm font-medium break-words" : "text-sm break-words"
        }
      >
        {text}
      </div>
    </div>
  )
}

function MachineStateBadge({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone: "positive" | "information" | "warning" | "danger" | "neutral"
}) {
  return (
    <StatusBadge tone={tone} className="gap-1">
      <span className="text-xs font-semibold opacity-75">{label}</span>
      <span>{value}</span>
    </StatusBadge>
  )
}

function EmptyRowsMessage({ children }: { children: ReactNode }) {
  return (
    <Empty className="h-28 flex-none p-4 text-sm text-muted-foreground">
      {children}
    </Empty>
  )
}

function DataRowsCard({
  title,
  rows,
  empty,
  renderRowActions,
  rowLimit = 12,
}: {
  title: string
  rows: DashboardPayload[]
  empty: string
  renderRowActions?: (row: DashboardPayload, index: number) => ReactNode
  rowLimit?: number
}) {
  const columns = tableColumns(rows)

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {rows.length
            ? `${formatNumber(rows.length)} ${rows.length === 1 ? "row" : "rows"}`
            : empty}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length && columns.length ? (
          <div className="min-w-0">
            <OperationalTable>
              <TableHeader>
                <TableRow>
                  {renderRowActions ? <TableHead>Action</TableHead> : null}
                  {columns.map((column) => (
                    <TableHead key={column}>{column}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.slice(0, rowLimit).map((row, index) => (
                  <TableRow key={`${title}-${index}`}>
                    {renderRowActions ? (
                      <TableCell>{renderRowActions(row, index)}</TableCell>
                    ) : null}
                    {columns.map((column) => (
                      <TableCell
                        key={column}
                        className="max-w-[18rem] truncate"
                      >
                        {formatCell(row[column])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </OperationalTable>
          </div>
        ) : (
          <EmptyRowsMessage>{empty}</EmptyRowsMessage>
        )}
      </CardContent>
    </SectionCard>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Label className="grid gap-1 text-xs font-medium text-muted-foreground">
      <span>{label}</span>
      {children}
    </Label>
  )
}

async function postDashboardApi(
  path: string,
  body: Record<string, unknown>
): Promise<DashboardApiResult> {
  const bodyPayload = asRecord(body.payload)
  const productionFloorCode = normalizeProductionFloorCode(
    body.productionFloorCode ??
      bodyPayload.productionFloorCode ??
      productionFloorFromLocation()
  )
  const scopedBody = {
    ...body,
    productionFloorCode,
    ...(Object.keys(bodyPayload).length
      ? { payload: { ...bodyPayload, productionFloorCode } }
      : {}),
  }
  const response = await fetch(`/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scopedBody),
  })
  const payload = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  if (!response.ok) {
    throw new Error(
      str(payload.error) || `Request failed with status ${response.status}`
    )
  }
  return {
    code: optionalText(payload.code),
    message: str(payload.message || payload.savedText) || "Import complete.",
    queued: payload.queued === true,
    skipped: payload.skipped === true,
  }
}

function formPayload(form: FormData, fields: LegacyField[]) {
  const payload: Record<string, unknown> = {}
  for (const field of fields) {
    const value = String(form.get(field.name) ?? "").trim()
    if (!value) continue
    payload[field.name] = field.type === "number" ? Number(value) : value
  }
  return payload
}

function text(value: unknown) {
  return str(value)
}

function optionalText(value: unknown) {
  const cleaned = text(value)
  return cleaned || undefined
}

function optionalNumber(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function routeOptionText(option: DashboardPayload, fallback: string) {
  return [
    `Option ${str(option.optionNumber) || fallback}`,
    str(option.machineUsed || option.machine || option.machineFamily),
    str(option.setupName),
    str(option.setupCount || option.numberOfSetups)
      ? `${str(option.setupCount || option.numberOfSetups)} setups`
      : "",
  ]
    .filter(Boolean)
    .join(" / ")
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ""))
    reader.onerror = () =>
      reject(reader.error || new Error("Could not read selected file"))
    reader.readAsDataURL(file)
  })
}

function DashboardSkeleton() {
  return <DashboardLoadingSkeleton />
}

function formatDate(value: Date | string) {
  return formatIstDateTime(value)
}

function asRecord(value: unknown): DashboardPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {}
  }
  return value as DashboardPayload
}

function asArray(value: unknown): DashboardPayload[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item) =>
        typeof item === "object" && item !== null && !Array.isArray(item)
    )
    .map((item) => item as DashboardPayload)
}

function str(value: unknown) {
  if (typeof value === "string") return value.trim()
  if (value === null || value === undefined) return ""
  return String(value)
}

function displayValue(value: unknown, numeric = false) {
  const textValue = str(value)
  if (!textValue) return "-"
  if (numeric && typeof value === "number") return formatNumber(value)
  if (numeric && Number.isFinite(Number(textValue)))
    return formatNumber(Number(textValue))
  return formatCell(value)
}

type MachineConstraintQueuePlacementPayload = {
  targetJcNo: string
  targetPartCode: string
  targetSetupNo: string
  targetSourceMachine: string
  targetMachine: string
  queueBeforeSetups: Array<{ jcNo: string; setupNo: string; machine: string }>
}

const machineConstraintPlacementSeparator = "::after::"

function machineConstraintMovableRows(
  rows: DashboardPayload[],
  rescheduleAction: string
) {
  if (machineKey(rescheduleAction) === "delay") return []
  return rows.filter(
    (row) =>
      machineIssueRowNeedsProducedQty(row) || !machineIssueRowIsLocked(row)
  )
}

function machineConstraintQueuePlacements(
  groups: MachineConstraintQueueReviewGroup[],
  movableRows: DashboardPayload[],
  queueAfterByRow: Record<string, string>
): MachineConstraintQueuePlacementPayload[] {
  const destinationGroups = groups.filter(
    (group) => group.kind === "destination"
  )
  const defaultDestinationMachine = destinationGroups[0]?.machine ?? ""
  if (!defaultDestinationMachine) return []
  const placements: MachineConstraintQueuePlacementPayload[] = []
  const seen = new Set<string>()
  for (const row of movableRows) {
    const rowKey = machineIssueRowKey(row)
    const placement = machineConstraintPlacementParts(
      queueAfterByRow[rowKey],
      defaultDestinationMachine
    )
    const group = destinationGroups.find(
      (candidate) => machineKey(candidate.machine) === placement.machineKey
    )
    if (!group) continue
    const placementIndex = machineConstraintQueuePlacementIndex(
      group.rows,
      placement.afterKey
    )
    const queueBeforeSetups = group.rows
      .slice(0, placementIndex)
      .map((queueRow) => ({
        jcNo: jobCardNumber(queueRow),
        setupNo: displayValue(queueRow.setupNo),
        machine: machineValue(queueRow, "machine"),
      }))
      .filter(
        (queueRow) => queueRow.jcNo && queueRow.setupNo && queueRow.machine
      )
    const payload = {
      targetJcNo: jobCardNumber(row),
      targetPartCode: itemCode(row),
      targetSetupNo: displayValue(row.setupNo),
      targetSourceMachine: machineValue(row, "machine"),
      targetMachine: group.machine,
      queueBeforeSetups,
    }
    const key = [
      payload.targetJcNo,
      payload.targetSetupNo,
      payload.targetSourceMachine,
      payload.targetMachine,
    ]
      .map(machineKey)
      .join("|")
    if (
      !payload.targetJcNo ||
      !payload.targetSetupNo ||
      !payload.targetMachine ||
      seen.has(key)
    )
      continue
    seen.add(key)
    placements.push(payload)
  }
  return placements
}

function partMachineSwitchPreSaveConflicts(
  rows: DashboardPayload[],
  proposed: {
    target: string
    selectedItem: string
    setupNo: string
    toMachine: string
    queuePlacements: MachineConstraintQueuePlacementPayload[]
    resolvedIds: Set<string>
  }
) {
  const targetKey = machineKey(proposed.target)
  const itemKey = machineKey(proposed.selectedItem)
  const setupKey = machineKey(proposed.setupNo)
  const proposedSignature = partMachineSwitchDecisionSignature(
    proposed.toMachine,
    proposed.queuePlacements
  )
  if (!targetKey || !setupKey || !proposedSignature) return []
  return rows
    .filter((row) => {
      const targetId = displayValue(row._id || row.targetId)
      if (proposed.resolvedIds.has(targetId)) return false
      const rowTargetKey = machineKey(displayValue(row.target))
      if (rowTargetKey !== targetKey && (!itemKey || rowTargetKey !== itemKey))
        return false
      const rowSetupKey = machineKey(displayValue(row.setupNo))
      if (rowSetupKey && rowSetupKey !== setupKey) return false
      const existingSignature = partMachineSwitchDecisionSignature(
        displayValue(row.toMachine),
        asArray(row.queuePlacements) as MachineConstraintQueuePlacementPayload[]
      )
      return Boolean(
        existingSignature && existingSignature !== proposedSignature
      )
    })
    .map((row) => ({
      ...row,
      targetTable: "planOverrides",
      targetId: displayValue(row._id || row.targetId),
      targetKey: [
        displayValue(row.target),
        displayValue(row.setupNo),
        displayValue(row.fromMachine),
        displayValue(row.toMachine),
      ]
        .filter((value) => value !== "-")
        .join(" / "),
      targetLabel: `Existing switch to ${displayValue(row.toMachine)}`,
      createdAt: displayValue(row.createdAt),
    }))
}

function partMachineSwitchDecisionSignature(
  toMachine: string,
  queuePlacements: MachineConstraintQueuePlacementPayload[]
) {
  const targetMachine = machineKey(toMachine)
  if (!targetMachine) return ""
  const placementSignature = queuePlacements
    .map((placement) => ({
      targetMachine: machineKey(placement.targetMachine || toMachine),
      before: asArray(placement.queueBeforeSetups)
        .map((row) =>
          [
            displayValue(row.jcNo),
            displayValue(row.setupNo),
            displayValue(row.machine),
          ]
            .map(machineKey)
            .join("/")
        )
        .sort()
        .join(","),
    }))
    .sort((left, right) =>
      `${left.targetMachine}|${left.before}`.localeCompare(
        `${right.targetMachine}|${right.before}`
      )
    )
    .map((placement) => `${placement.targetMachine}:${placement.before}`)
    .join("|")
  return `${targetMachine}|${placementSignature}`
}
function plannerPriorityPreSaveConflicts(
  rows: DashboardPayload[],
  proposed: {
    target: string
    jcNo: string
    partCode: string
    priority: string
    queueBeforeSetups: Array<{
      targetSetupNo: string
      jcNo: string
      setupNo: string
      machine: string
    }>
    resolvedIds: Set<string>
  }
) {
  const targetKeys = new Set(
    [proposed.target, proposed.jcNo, proposed.partCode]
      .map(machineKey)
      .filter(Boolean)
  )
  const proposedSignature = plannerPriorityDecisionSignature(
    proposed.priority,
    proposed.queueBeforeSetups
  )
  if (!targetKeys.size || !proposedSignature) return []
  return rows
    .filter((row) => {
      const targetId = displayValue(row._id || row.targetId)
      if (proposed.resolvedIds.has(targetId)) return false
      const rowKeys = [row.target, row.jcNo, row.partCode]
        .map((value) => machineKey(displayValue(value)))
        .filter(Boolean)
      if (!rowKeys.some((key) => targetKeys.has(key))) return false
      const existingSignature = plannerPriorityDecisionSignature(
        displayValue(row.priority),
        asArray(row.queueBeforeSetups).map((queueRow) => ({
          targetSetupNo: displayValue(queueRow.targetSetupNo),
          jcNo: displayValue(queueRow.jcNo),
          setupNo: displayValue(queueRow.setupNo),
          machine: displayValue(queueRow.machine),
        }))
      )
      return Boolean(
        existingSignature && existingSignature !== proposedSignature
      )
    })
    .map((row) => ({
      ...row,
      targetTable: "plannerPriorities",
      targetId: displayValue(row._id || row.targetId),
      targetKey: [
        displayValue(row.target),
        displayValue(row.jcNo),
        displayValue(row.partCode),
        displayValue(row.priority),
      ]
        .filter((value) => value !== "-")
        .join(" / "),
      targetLabel: `Existing priority ${displayValue(row.priority)} for ${displayValue(row.target)}`,
      createdAt: displayValue(row.createdAt),
    }))
}

function plannerPriorityDecisionSignature(
  priority: string,
  queueBeforeSetups: Array<{
    targetSetupNo: string
    jcNo: string
    setupNo: string
    machine: string
  }>
) {
  const priorityKey = machineKey(priority || "Normal")
  const queueSignature = queueBeforeSetups
    .map((row) =>
      [row.targetSetupNo, row.jcNo, row.setupNo, row.machine]
        .map(machineKey)
        .join("/")
    )
    .sort()
    .join(",")
  return `${priorityKey}|${queueSignature}`
}

function machineConstraintPreSaveConflicts(
  rows: DashboardPayload[],
  proposed: {
    machineNo: string
    unavailableFrom: string
    unavailableTo: string
    rescheduleAction: string
    planningMode: string
    queuePlacements: MachineConstraintQueuePlacementPayload[]
    resolvedIds: Set<string>
  }
) {
  const machine = machineKey(proposed.machineNo)
  const proposedSignature = machineConstraintDecisionSignature(
    proposed.rescheduleAction,
    proposed.planningMode,
    proposed.queuePlacements
  )
  if (!machine || !proposed.unavailableFrom || !proposedSignature) return []
  return openMachineIssues(rows)
    .filter((row) => {
      const targetId = displayValue(row._id || row.targetId)
      if (proposed.resolvedIds.has(targetId)) return false
      if (machineKey(displayValue(row.machineNo)) !== machine) return false
      if (
        !dateRangesOverlap(
          proposed.unavailableFrom,
          proposed.unavailableTo || proposed.unavailableFrom,
          displayValue(row.unavailableFrom),
          displayValue(row.unavailableTo || row.unavailableFrom)
        )
      )
        return false
      const existingSignature = machineConstraintDecisionSignature(
        displayValue(row.rescheduleAction),
        displayValue(row.planningMode),
        asArray(row.queuePlacements) as MachineConstraintQueuePlacementPayload[]
      )
      return Boolean(
        existingSignature && existingSignature !== proposedSignature
      )
    })
    .map((row) => ({
      ...row,
      targetTable: "machineConstraints",
      targetId: displayValue(row._id || row.targetId),
      targetKey: [
        displayValue(row.machineNo),
        displayValue(row.unavailableFrom),
        displayValue(row.unavailableTo),
        displayValue(row.rescheduleAction),
      ]
        .filter((value) => value !== "-")
        .join(" / "),
      targetLabel: `Existing ${displayValue(row.rescheduleAction || "machine action")} on ${displayValue(row.machineNo)}`,
      createdAt: displayValue(row.createdAt),
    }))
}

function machineConstraintDecisionSignature(
  rescheduleAction: string,
  planningMode: string,
  queuePlacements: MachineConstraintQueuePlacementPayload[]
) {
  const actionKey = machineKey(rescheduleAction || "shift_required")
  const modeKey = machineKey(planningMode || "system_recalculate")
  const placementSignature = queuePlacements
    .map((placement) =>
      [
        placement.targetJcNo,
        placement.targetSetupNo,
        placement.targetSourceMachine,
        placement.targetMachine,
        ...(placement.queueBeforeSetups ?? []).map(
          (row) => `${row.jcNo}/${row.setupNo}/${row.machine}`
        ),
      ]
        .map(machineKey)
        .join("/")
    )
    .sort()
    .join("|")
  return `${actionKey}|${modeKey}|${placementSignature}`
}

function dateRangesOverlap(
  leftFrom: string,
  leftTo: string,
  rightFrom: string,
  rightTo: string
) {
  if (!leftFrom || !rightFrom) return false
  const leftEnd = leftTo || leftFrom
  const rightEnd = rightTo || rightFrom
  return leftFrom <= rightEnd && rightFrom <= leftEnd
}
function machineConstraintPlacementValue(machine: string, afterKey: string) {
  return `${machineKey(machine)}${machineConstraintPlacementSeparator}${afterKey}`
}

function machineConstraintPlacementParts(
  value: string | undefined,
  defaultMachine: string
) {
  const [machineValuePart = "", ...afterParts] = (value || "").split(
    machineConstraintPlacementSeparator
  )
  return {
    machineKey: machineValuePart || machineKey(defaultMachine),
    afterKey: afterParts.join(machineConstraintPlacementSeparator),
  }
}

function machineConstraintQueuePlacementIndex(
  rows: DashboardPayload[],
  afterKey: string
) {
  if (!afterKey) return 0
  const rowIndex = rows.findIndex(
    (row) => machineConstraintQueueRowKey(row) === afterKey
  )
  return rowIndex < 0 ? 0 : rowIndex + 1
}

function machineConstraintQueueRowKey(row: DashboardPayload) {
  return [
    jobCardNumber(row),
    displayValue(row.setupNo),
    machineValue(row, "machine"),
  ]
    .map(machineKey)
    .join("|")
}

function machineIssueRowIsLocked(row: DashboardPayload) {
  const stage = str(row.shopFloorStage)
  const runningStatus = str(row.runningStatus).toLowerCase()
  return (
    shopFloorItemIsCurrent(row) ||
    runningStatus === "setup complete" ||
    [
      "raw_material_at_machine",
      "presetting",
      "setting",
      "quality_approval",
      "trial_pieces",
      "trial_approval",
    ].includes(stage)
  )
}
function parallelTargetRowIsActive(row: DashboardPayload) {
  return !shopFloorItemIsFinished(row) &&
    !shopFloorRowIsExplicitlyStopped(row) &&
    !planningRowIsBreakdownStopped(row) &&
    !planningRowIsShiftedAfterBreakdown(row) &&
    machineIssueRowIsLocked(row)
}
function machineIssueRowNeedsProducedQty(row: DashboardPayload) {
  if (shopFloorItemIsFinished(row)) return false
  const runningStatus = str(row.runningStatus).toLowerCase()
  const stage = str(row.shopFloorStage)
  return (
    runningStatus === "running" ||
    ["operator_started", "worker_start"].includes(stage) ||
    Number(row.rawRows) > 0 ||
    Number(row.rawOutputQty) > 0 ||
    Number(row.rawActualQty) > 0
  )
}

function machineIssueRowKey(row: DashboardPayload) {
  return [
    jobCardNumber(row),
    displayValue(row.setupNo),
    machineValue(row, "machine"),
  ]
    .map(machineKey)
    .join("|")
}

function partMachineSwitchAffectedRows(
  rows: DashboardPayload[],
  issue: { target: string; setupNo: string; fromMachine: string }
) {
  const setupKey = machineKey(issue.setupNo)
  const fromMachineKey = machineKey(issue.fromMachine)
  if (!machineKey(issue.target) || !setupKey || !fromMachineKey) return []
  return rows
    .filter((row) => partMachineSwitchTargetMatches(row, issue.target))
    .filter((row) => machineKey(displayValue(row.setupNo)) === setupKey)
    .filter(
      (row) => machineKey(machineValue(row, "machine")) === fromMachineKey
    )
    .sort(machinePlanDisplaySort)
}

function partMachineSwitchTargetMatches(row: DashboardPayload, target: string) {
  const targetKey = machineKey(target)
  if (!targetKey) return true
  return (
    machineKey(jobCardNumber(row)) === targetKey ||
    machineKey(itemCode(row)) === targetKey
  )
}

function machineValue(row: DashboardPayload, type: "machine" | "machineType") {
  if (type === "machine") {
    return displayValue(
      row.machine ||
        row.machineNo ||
        row["MACHINE NO"] ||
        row["M/C NO"] ||
        row["MACHINE NO."]
    )
  }
  return displayValue(
    row.machineType || row["MACHINE TYPE"] || row.type || row.TYPE
  )
}

function machineMasterLocationValue(row: DashboardPayload) {
  return displayValue(row.location || row.Location || row.LOCATION)
}

function machineBoardRows(
  machineRows: DashboardPayload[],
  plannedRows: DashboardPayload[]
) {
  const rowsByMachine = new Map<string, DashboardPayload>()
  for (const row of machineRows) {
    const key = machineKey(machineValue(row, "machine"))
    if (!key) continue
    rowsByMachine.set(key, row)
  }
  for (const row of plannedRows) {
    const machine = machineValue(row, "machine")
    const key = machineKey(machine)
    if (!key || rowsByMachine.has(key)) continue
    rowsByMachine.set(key, {
      machine,
      machineNo: machine,
      machineType: machineValue(row, "machineType"),
      status: "Planned",
      remarks: "Machine is planned but missing from machine master",
    })
  }

  return [...rowsByMachine.values()].sort((a, b) =>
    machineValue(a, "machine").localeCompare(
      machineValue(b, "machine"),
      undefined,
      { numeric: true }
    )
  )
}

function jobCardNumber(row: DashboardPayload) {
  return displayValue(row.jcNo || row.JobCardNo || row.jobCard)
}

function itemCode(row: DashboardPayload) {
  return displayValue(row.partCode || row["PART CODE"] || row.itemCode)
}

function machineMasterStatusText(row: DashboardPayload) {
  const rawStatus = str(
    row.status ||
      row.STATUS ||
      row.activeStatus ||
      row.isActive ||
      row.ACTIVE ||
      row.active ||
      row.Active
  )
  const normalized = rawStatus.toLowerCase()
  if (!rawStatus) return "Active"
  if (normalized === "planned") return "Not in master"
  if (["active", "yes", "true", "running", "available"].includes(normalized))
    return "Active"
  if (
    [
      "inactive",
      "no",
      "false",
      "deactive",
      "deactivated",
      "disabled",
      "unavailable",
    ].includes(normalized)
  )
    return "Inactive"
  return rawStatus
}

function jobCardTrackingState(
  row: DashboardPayload,
  setupRows: DashboardPayload[] = []
) {
  const dispatchStatus = str(row.dispatchStatus).toLowerCase()
  if (dispatchStatus === "partially dispatched") return "Partially dispatched"
  if (["shifted to dispatch", "dispatched", "dispatch approved"].includes(dispatchStatus)) return "Dispatched"

  const statuses = [
    row.planningBlocker,
    row.routeStatus,
    row.cycleStatus,
    row.toolingStatus,
    row.optionSource,
    row.rmStatus,
  ].map((value) => str(value).toLowerCase())

  if (
    statuses.some(
      (value) =>
        value.includes("missing") ||
        value.includes("waiting") ||
        value.includes("required")
    )
  ) {
    return "Needs action"
  }

  if (jobCardHasProduction(row, setupRows)) {
    return "In production"
  }

  if (
    statuses.some(
      (value) => value.includes("ready") || value.includes("all checks")
    )
  ) {
    return "Ready"
  }

  return "Pending"
}

function jobCardHasProduction(
  row: DashboardPayload,
  setupRows: DashboardPayload[] = []
) {
  return shopFloorItemIsCurrent(row) || setupRows.some(shopFloorItemIsCurrent)
}

function rowMatchesMachineQuery(
  row: DashboardPayload,
  query: string,
  field: string,
  plannedByMachine: Map<string, DashboardPayload[]>
) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true
  const machinePlans =
    plannedByMachine.get(machineKey(machineValue(row, "machine"))) ?? []
  const machineText = rowFieldSearchText(row, field)
  const planText = machinePlans
    .map((plan) => rowFieldSearchText(plan, field))
    .join(" ")
  return `${machineText} ${planText}`.includes(normalizedQuery)
}

function rowFieldSearchText(
  row: DashboardPayload,
  field: string,
  setupRows: DashboardPayload[] = []
) {
  const values =
    field === "jobCard"
      ? [row.jcNo, row.JobCardNo, row.jobCard]
      : field === "part"
        ? [
            row.partCode,
            row["PART CODE"],
            row.itemCode,
            row.description,
            row.DESCRIPTION,
          ]
        : field === "po"
          ? [row.fgPoNo, row["FG PO NO."]]
          : field === "route"
            ? [
                row.optionNumber,
                row.selectedOption,
                row.option,
                row.routeStatus,
                row.cycleStatus,
                row.toolingStatus,
                row.setupNo,
                row.setupName,
              ]
            : field === "status"
              ? [
                  jobCardTrackingState(row, setupRows),
                  row.rmStatus,
                  row.dispatchStatus,
                  row.runningStatus,
                  row.routeStatus,
                  row.cycleStatus,
                  row.toolingStatus,
                ]
              : field === "machine"
                ? [
                    row.machine,
                    row.machineNo,
                    row["MACHINE NO"],
                    row["M/C NO"],
                    row["MACHINE NO."],
                  ]
                : field === "machineType"
                  ? [row.machineType, row["MACHINE TYPE"], row.type, row.TYPE]
                  : field === "operator"
                    ? [
                        row.operator,
                        row.operatorName,
                        row["OPERATOR NAME"],
                        row.operatorId,
                      ]
                    : Object.values(row)
  return values
    .map((value) => formatCell(value))
    .join(" ")
    .toLowerCase()
}

function groupPlannedRowsByMachine(rows: DashboardPayload[]) {
  const grouped = new Map<string, DashboardPayload[]>()
  for (const row of rows) {
    const machine = machineValue(row, "machine")
    const key = machineKey(machine)
    if (!key) continue
    const machineRowsForKey = grouped.get(key) ?? []
    machineRowsForKey.push(row)
    grouped.set(key, machineRowsForKey)
  }
  return sortGroupedRows(grouped, machinePlanDisplaySort)
}

function sortGroupedRows(
  grouped: Map<string, DashboardPayload[]>,
  sorter: (a: DashboardPayload, b: DashboardPayload) => number
) {
  for (const [key, rows] of grouped) {
    grouped.set(key, [...rows].sort(sorter))
  }
  return grouped
}

function machinePlanDisplaySort(a: DashboardPayload, b: DashboardPayload) {
  return (
    shopFloorDisplayBucket(a) - shopFloorDisplayBucket(b) ||
    shopFloorPlanSort(a, b)
  )
}

function shopFloorDisplayBucket(row: DashboardPayload) {
  if (shopFloorItemIsFinished(row)) return 2
  if (shopFloorItemIsCurrent(row)) return 0
  return 1
}

// Accepts "2", "Setup 2" and "P2"; NaN for anything else.
function plannerSetupNumber(value: unknown) {
  return Number(str(value).match(/^(?:setup\s*|p)?(\d+)$/i)?.[1])
}

function shopFloorItemIsFinished(row: DashboardPayload) {
  return (
    str(row.shopFloorStage) === "item_complete" ||
    str(row.runningStatus).toLowerCase() === "complete"
  )
}

function plannedMachineOptions(
  rows: DashboardPayload[],
  machineRows: DashboardPayload[] = []
) {
  const boardOptions = machineRows
    .map((row) => machineValue(row, "machine"))
    .filter((value) => value !== "-")
  if (boardOptions.length) return uniqueValues(boardOptions)
  return uniqueValues(
    rows
      .map((row) => machineValue(row, "machine"))
      .filter((value) => value !== "-")
  )
}

function typedFilterMatches(value: string, filter: string) {
  const normalizedFilter = filter.trim().toLowerCase()
  if (!normalizedFilter) return true
  return value.toLowerCase() === normalizedFilter
}

function shopFloorItemLabel(row: DashboardPayload) {
  return [
    itemCode(row),
    jobCardNumber(row),
    `Setup ${displayValue(row.setupNo)}`,
    `Option ${displayValue(row.optionNumber)}`,
  ]
    .filter((value) => value && value !== "-")
    .join(" / ")
}

function shopFloorItemMatchesFilter(
  row: DashboardPayload | undefined,
  filter: string
) {
  const normalizedFilter = filter.trim().toLowerCase()
  if (!normalizedFilter) return true
  if (!row)
    return ["empty", "no running item", "no plan"].includes(normalizedFilter)
  return shopFloorItemLabel(row).toLowerCase() === normalizedFilter
}

function correctionRowMatchesQuery(row: DashboardPayload, query: string) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true
  return [
    row.targetTable,
    row.entryType,
    row.targetKey,
    row.targetLabel,
    row.createdAt,
    JSON.stringify(row.details ?? {}),
  ]
    .map((value) => formatCell(value))
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery)
}

function shopFloorRowStatus(
  current: DashboardPayload | undefined,
  next: DashboardPayload | undefined,
  productionCardRows: DashboardPayload[] = []
) {
  if (current) return shopFloorCurrentStatusLabel(current, productionCardRows)
  if (!next) return "No plan"
  return shopFloorWorkflowLabel(next) || "Setup required"
}

function shopFloorWorkflowLabel(row: DashboardPayload) {
  if (
    !shopFloorStageIdsForMachine(row.machineType).includes("setting") &&
    nextShopFloorStage(row)?.id === "operator_started"
  ) {
    return "Machine start pending"
  }
  if (normalizeShopFloorStage(row.shopFloorStage) === "presetting") {
    return "Setting pending"
  }
  return str(row.shopFloorStageLabel)
}

function shopFloorCurrentStatusLabel(
  row: DashboardPayload,
  productionCardRows: DashboardPayload[] = []
) {
  if (
    shopFloorItemIsProductionCurrent(row) ||
    shopFloorItemHasActiveProductionCard(row, productionCardRows)
  )
    return "Running"
  return (
    shopFloorWorkflowLabel(row) || str(row.runningStatus) || "Setup complete"
  )
}

function machineMatchesJobCard(
  machine: string,
  jobCardFilter: string,
  plannedByMachine: Map<string, DashboardPayload[]>
) {
  const normalizedFilter = jobCardFilter.trim().toLowerCase()
  if (!normalizedFilter) return true
  const plannedRows = plannedByMachine.get(machineKey(machine)) ?? []
  return plannedRows.some(
    (plannedRow) => jobCardNumber(plannedRow).toLowerCase() === normalizedFilter
  )
}

function machineMatchesItemCode(
  machine: string,
  itemCodeFilter: string,
  plannedByMachine: Map<string, DashboardPayload[]>
) {
  const normalizedFilter = itemCodeFilter.trim().toLowerCase()
  if (!normalizedFilter) return true
  const plannedRows = plannedByMachine.get(machineKey(machine)) ?? []
  return plannedRows.some(
    (plannedRow) => itemCode(plannedRow).toLowerCase() === normalizedFilter
  )
}

function machineIsRunning(
  machine: string,
  plannedByMachine: Map<string, DashboardPayload[]>
) {
  const rows = plannedByMachine.get(machineKey(machine)) ?? []
  return rows.some((row) => {
    if (
      planningRowIsBreakdownStopped(row) ||
      planningRowIsShiftedAfterBreakdown(row) ||
      planningRowHasUnavailableBreakdown(row)
    )
      return false
    return shopFloorRowIsProductionCurrent(row)
  })
}

function currentShopFloorItem(rows: DashboardPayload[]) {
  return rows
    .filter((row) => str(row.shopFloorStage) !== "item_complete")
    .filter((row) => shopFloorItemIsProductionCurrent(row))
    .sort(shopFloorPlanSort)[0]
}

function nextShopFloorItem(
  rows: DashboardPayload[],
  current: DashboardPayload | undefined
) {
  const currentKey = current ? shopFloorPlanKey(current) : ""
  return rows
    .filter((row) => shopFloorPlanKey(row) !== currentKey)
    .filter((row) => !shopFloorRowIsProducedHistory(row))
    .filter((row) => str(row.shopFloorStage) !== "item_complete")
    .filter((row) => !shopFloorItemIsProductionCurrent(row))
    .sort(shopFloorPlanSort)[0]
}

function currentShopFloorStatusItem(
  rows: DashboardPayload[],
  productionCardRows: DashboardPayload[] = []
) {
  return rows
    .filter((row) => !shopFloorRowIsProducedHistory(row))
    .filter((row) => str(row.shopFloorStage) !== "item_complete")
    .filter(
      (row) =>
        shopFloorItemIsStatusCurrent(row) ||
        shopFloorItemHasActiveProductionCard(row, productionCardRows)
    )
    .sort(shopFloorPlanSort)[0]
}

function nextShopFloorStatusItem(
  rows: DashboardPayload[],
  current: DashboardPayload | undefined,
  productionCardRows: DashboardPayload[] = []
) {
  const currentKey = current ? shopFloorPlanKey(current) : ""
  return rows
    .filter((row) => !shopFloorRowIsProducedHistory(row))
    .filter((row) => shopFloorPlanKey(row) !== currentKey)
    .filter((row) => str(row.shopFloorStage) !== "item_complete")
    .filter(
      (row) =>
        !shopFloorItemIsStatusCurrent(row) &&
        !shopFloorItemHasActiveProductionCard(row, productionCardRows)
    )
    .sort(shopFloorPlanSort)[0]
}

function shopFloorQueueRows(productionControl: DashboardPayload) {
  const plannedRows = asArray(productionControl.machinePlanDetailRows)
  const boardRows = machineBoardRows(
    asArray(productionControl.machinePlanningRows),
    plannedRows
  )
  const plannedByMachine = groupPlannedRowsByMachine(plannedRows)
  return boardRows
    .map((machineRow) => {
      const machine = machineValue(machineRow, "machine")
      const plans = plannedByMachine.get(machineKey(machine)) ?? []
      const current = currentShopFloorItem(plans)
      const next = nextShopFloorItem(plans, current)
      return {
        machineRow,
        machine,
        location: machineMasterLocationValue(machineRow),
        current,
        next,
      }
    })
    .filter(
      (
        row
      ): row is {
        machineRow: DashboardPayload
        machine: string
        location: string
        current: DashboardPayload | undefined
        next: DashboardPayload
      } => Boolean(row.next)
    )
}

function roleTaskMatches(
  row: { current: DashboardPayload | undefined; next: DashboardPayload },
  role: RoleTaskKind
) {
  const nextStage = nextShopFloorStage(row.next)
  if (!nextStage) return false
  // Waiting to start (e.g. no good pieces from the previous setup yet): the
  // machinist still sees the task, with the reason instead of Start machine.
  if (row.next.shopFloorTaskReady === false)
    return (
      role === "machinist" &&
      (nextStage.id === "operator_started" || nextStage.id === "trial_pieces")
    )
  if (role === "shopFloor") {
    return nextStage.id === "raw_material_at_machine" && !row.current
  }
  if (role === "quality")
    return (
      nextStage.id === "quality_approval" || nextStage.id === "trial_approval"
    )
  return (
    nextStage.id === "setting" ||
    nextStage.id === "trial_pieces" ||
    nextStage.id === "operator_started"
  )
}

function pendingFirstPieceTasks(productionControl: DashboardPayload) {
  return shopFloorQueueRows(productionControl)
    .filter((row) => roleTaskMatches(row, "quality"))
    .map((row) => row.next)
    // The 20 pieces are approved on Quality Control Tasks, without a first-piece report.
    .filter((row) => nextShopFloorStage(row)?.id === "quality_approval")
}

function nextShopFloorStage(row: DashboardPayload) {
  const nextId = nextShopFloorStageId(
    row.shopFloorStage,
    row.machineType,
    normalizeProductionFloorCode(
      row.productionFloorCode ?? productionFloorFromLocation()
    ),
    row.shopFloorUpdatedAt
  )
  return shopFloorStages.find((stage) => stage.id === nextId)
}

function pendingTaskLabel(row: DashboardPayload) {
  return nextShopFloorStage(row)?.label ?? "No pending task"
}

function shopFloorItemHasActiveProductionCard(
  row: DashboardPayload,
  productionCardRows: DashboardPayload[] = []
) {
  const stage = normalizeShopFloorStage(row.shopFloorStage)
  if (stage && !shopFloorRowIsProductionCurrent(row)) return false
  return productionCardRows.some((card) => {
    const role = optionalText(card.cardRole) ?? ""
    const entryKind =
      optionalText(card.cardEntryKind) || inferredProductionCardEntryKind(card)
    if (role && !sameProductionCardText(role, "shopFloor")) return false
    if (entryKind !== "production") return false
    if (!optionalText(card.startTime)) return false
    if (optionalText(card.endTime)) return false
    if (!sameProductionCardText(card.machine, displayValue(row.machine)))
      return false
    if (!sameProductionCardText(card.partCode || card.partNo, itemCode(row)))
      return false
    if (!sameProductionCardText(card.jobCard || card.jcNo, jobCardNumber(row)))
      return false
    return sameProductionCardText(card.setupNo, displayValue(row.setupNo))
  })
}
function shopFloorItemIsCurrent(row: DashboardPayload) {
  return shopFloorItemIsProductionCurrent(row)
}

function shopFloorItemIsProductionCurrent(row: DashboardPayload) {
  if (
    shopFloorRowIsExplicitlyStopped(row) ||
    planningRowIsBreakdownStopped(row) ||
    planningRowIsShiftedAfterBreakdown(row)
  )
    return false
  return shopFloorRowIsProductionCurrent(row)
}

function shopFloorItemIsStatusCurrent(row: DashboardPayload) {
  if (shopFloorItemIsProductionCurrent(row)) return true
  const stageIndex = shopFloorStageIndex(str(row.shopFloorStage))
  const qualityApprovedIndex = shopFloorStageIndex("quality_approval")
  return stageIndex >= qualityApprovedIndex
}

function shopFloorStageIndex(stage: string) {
  const normalizedStage =
    {
      shop_floor_rm: "raw_material_at_machine",
      presetting: "raw_material_at_machine",
      tools_drawing: "raw_material_at_machine",
      qc_approval: "quality_approval",
      worker_start: "operator_started",
    }[stage] ?? stage
  return shopFloorStages.findIndex((item) => item.id === normalizedStage)
}

function shopFloorPlanSort(a: DashboardPayload, b: DashboardPayload) {
  return (
    dateSortValue(plannedSetupDate(a)) - dateSortValue(plannedSetupDate(b)) ||
    displayValue(a.setupNo).localeCompare(displayValue(b.setupNo), undefined, {
      numeric: true,
    }) ||
    itemCode(a).localeCompare(itemCode(b), undefined, { numeric: true })
  )
}

function shopFloorPlanKey(row: DashboardPayload) {
  return [
    jobCardNumber(row),
    itemCode(row),
    displayValue(row.optionNumber),
    displayValue(row.setupNo),
    displayValue(row.machine),
  ]
    .map(machineKey)
    .join("|")
}

function machinePlanningStatus(rows: DashboardPayload[]) {
  if (!rows.length) return "No plan"
  if (
    rows.some(
      (row) =>
        planningRowIsBreakdownStopped(row) ||
        planningRowHasUnavailableBreakdown(row)
    )
  )
    return "Breakdown"
  if (
    rows.some(
      (row) => str(row.runningStatus).toLowerCase() === "setup complete"
    )
  )
    return "Setup complete"
  return "Planned"
}

function machineTileFocusSetup(rows: DashboardPayload[]) {
  const completed = rows.filter(
    (row) =>
      str(row.runningStatus).toLowerCase() === "setup complete" ||
      displayValue(row.completionDate) !== "-"
  )
  if (completed.length)
    return completed.sort(
      (a, b) =>
        dateSortValue(completedSetupDate(b)) -
          dateSortValue(completedSetupDate(a)) ||
        dateSortValue(plannedSetupDate(b)) - dateSortValue(plannedSetupDate(a))
    )[0]
  const pending = rows.filter((row) => displayValue(row.completionDate) === "-")
  return (pending.length ? pending : rows).sort(
    (a, b) =>
      dateSortValue(plannedSetupDate(a)) - dateSortValue(plannedSetupDate(b)) ||
      displayValue(a.setupNo).localeCompare(
        displayValue(b.setupNo),
        undefined,
        { numeric: true }
      )
  )[0]
}

function LabeledInput({
  label,
  value,
  onChange,
  type = "text",
  readOnly = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  readOnly?: boolean
}) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <Input
        value={value}
        type={type}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function LabeledSelect({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<string | { value: string; label: string }>
  placeholder?: string
}) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <SearchableSelect
        className="h-9 rounded-md border bg-background px-3 text-sm text-foreground"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => {
          const optionValue = typeof option === "string" ? option : option.value
          const optionLabel = typeof option === "string" ? option : option.label
          return (
            <option key={optionValue} value={optionValue}>
              {optionLabel}
            </option>
          )
        })}
      </SearchableSelect>
    </label>
  )
}

function AlertMessage({
  tone,
  children,
}: {
  tone: NonNullable<ActionStatus>["tone"]
  children: ReactNode
}) {
  return (
    <Badge
      variant={tone === "destructive" ? "destructive" : "outline"}
      className="h-auto w-fit max-w-full shrink justify-start rounded-md py-1 text-left whitespace-normal"
    >
      {children}
    </Badge>
  )
}

function ProcessingNotice({ message }: { message: string }) {
  return (
    <div
      aria-atomic="true"
      aria-live="polite"
      className="flex w-fit items-center gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
      role="status"
    >
      <span aria-hidden="true" className="animate-spin text-primary">
        <RefreshCw className="size-4" />
      </span>
      <div>
        <div className="font-medium">{message}</div>
        <div className="text-xs text-muted-foreground">
          Please Wait. Data-Entry Controls Are Locked Until Processing Finishes.
        </div>
      </div>
    </div>
  )
}

function dashboardActionProcessingMessage(
  path: string,
  body: Record<string, unknown>
) {
  if (path === "data-import") return "Importing entered data..."
  if (path === "reverse-entry") return "Applying the correction..."
  if (path === "data-entry") {
    const entryType = str(body.entryType)
    const title = dataEntrySpecs.find(
      (spec) => spec.entryType === entryType
    )?.title
    return title ? `Saving ${title.toLowerCase()}...` : "Saving entered data..."
  }
  return "Processing entered data..."
}

function hourSlotOptions() {
  return Array.from({ length: 24 }, (_, hour) => {
    const start = `${String(hour).padStart(2, "0")}:00`
    const end = `${String((hour + 1) % 24).padStart(2, "0")}:00`
    return `${start}-${end}`
  })
}

function currentHourSlot() {
  const hour = Number(formatIstTime(new Date()).slice(0, 2))
  return `${String(hour).padStart(2, "0")}:00-${String((hour + 1) % 24).padStart(2, "0")}:00`
}

function qualityParameterCode(row: DashboardPayload) {
  return str(row.code || row.parameterCode || row["CODE"])
}

function qualityParameterName(row: DashboardPayload) {
  return str(
    row.parameterName ||
      row.description ||
      row["PARAMETER"] ||
      row["DESCRIPTION"] ||
      row.specification ||
      qualityParameterCode(row)
  )
}

function qualityParameterTolerance(row: DashboardPayload) {
  const plus = str(row.tolerancePlus || row["TOLERANCE +"] || row["TOL +"])
  const minus = str(row.toleranceMinus || row["TOLERANCE -"] || row["TOL -"])
  if (!plus && !minus) return "-"
  return `+${plus || "0"} / -${minus || "0"}`
}

function qualityParameterMatchesSetup(
  parameter: DashboardPayload,
  row: DashboardPayload
) {
  if (str(parameter.status).toLowerCase() === "inactive") return false
  const parameterPart = machineKey(
    parameter.partNo ||
      parameter.partCode ||
      parameter["PART NO"] ||
      parameter["PART CODE"]
  )
  const parameterOption = machineKey(
    parameter.optionNumber ||
      parameter["OPTION NUMBER"] ||
      parameter["OPTION NO"]
  )
  const parameterSetup = machineKey(
    parameter.setupNo ||
      parameter["SETUP NO."] ||
      parameter["SETUP NO"] ||
      parameter["SET UP"]
  )
  return (
    parameterPart === machineKey(itemCode(row)) &&
    parameterOption === machineKey(displayValue(row.optionNumber)) &&
    parameterSetup === machineKey(displayValue(row.setupNo))
  )
}

function normalizeQualityReadingInput(value: unknown) {
  const reading = str(value)
  return reading.toLowerCase() === "ng" ? "Not OK" : reading
}

function qualityResultTone(result: unknown) {
  const normalized = str(result).toLowerCase()
  if (normalized === "not ok" || normalized === "ng") return "bad"
  if (normalized === "ok") return "good"
  return "neutral"
}

function qualityReadingInputClass(result: unknown) {
  const tone = qualityResultTone(result)
  if (tone === "bad")
    return "border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] focus-visible:border-[var(--color-danger)]/30 focus-visible:ring-[var(--color-danger)]/25 "
  if (tone === "good")
    return "border-[var(--color-positive)]/30 bg-[var(--color-positive-bg)] text-[var(--color-positive-text)] "
  return ""
}

function hourlyQualityCheckId(
  row: DashboardPayload,
  prodDate: string,
  shift: string,
  hourSlot: string
) {
  return [
    "hourly-quality",
    prodDate,
    shift,
    hourSlot,
    displayValue(row.machine),
    itemCode(row),
    displayValue(row.optionNumber),
    displayValue(row.setupNo),
  ]
    .map(machineKey)
    .join("|")
}

function hourlyQualityCheckPayload(
  row: DashboardPayload,
  parameters: DashboardPayload[],
  readings: Record<string, string>,
  remarks: Record<string, string>,
  meta: { prodDate: string; shift: string; hourSlot: string; checkedBy: string }
) {
  const readingRows = parameters.map((parameter) => {
    const code = qualityParameterCode(parameter)
    const actualReading = str(readings[code])
    const result = qualityReadingResult(parameter, actualReading)
    return {
      code,
      parameterName: qualityParameterName(parameter),
      specification: str(parameter.specification),
      tolerancePlus: str(parameter.tolerancePlus),
      toleranceMinus: str(parameter.toleranceMinus),
      instrumentUsed: str(parameter.instrumentUsed),
      actualReading,
      result,
      remark: str(remarks[code]),
    }
  })
  return {
    checkId: hourlyQualityCheckId(
      row,
      meta.prodDate,
      meta.shift,
      meta.hourSlot
    ),
    prodDate: meta.prodDate,
    shift: meta.shift,
    hourSlot: meta.hourSlot,
    machine: displayValue(row.machine),
    machineType: displayValue(row.machineType),
    partCode: itemCode(row),
    jobCard: jobCardNumber(row),
    jcNo: jobCardNumber(row),
    optionNumber: displayValue(row.optionNumber),
    setupNo: displayValue(row.setupNo),
    setupName: displayValue(row.setupName),
    checkedBy: meta.checkedBy.trim(),
    okCount: readingRows.filter((reading) => reading.result === "OK").length,
    ngCount: readingRows.filter(
      (reading) => qualityResultTone(reading.result) === "bad"
    ).length,
    readings: readingRows,
    savedAt: new Date().toISOString(),
  }
}
function plannedSetupDate(row: DashboardPayload | undefined) {
  return (
    row?.plannedProductionStartDate || row?.setupPlannedDate || row?.plannedDate
  )
}

function completedSetupDate(row: DashboardPayload | undefined) {
  return row?.setupCompletionDate || row?.completionDate
}

function machinePlanningTone(
  status: string
): "positive" | "information" | "warning" | "danger" | "neutral" {
  if (status === "Breakdown") return "danger"
  if (status === "Setup complete") return "positive"
  if (status === "Planned") return "information"
  return "neutral"
}

function planningRowIsBreakdownStopped(row: DashboardPayload) {
  return str(row.runningStatus).toLowerCase() === "breakdown stopped"
}

function planningRowIsShiftedAfterBreakdown(row: DashboardPayload) {
  const status = str(row.runningStatus).toLowerCase()
  return status === "plan shifted" || status === "plan delayed"
}

function planningRowHasUnavailableBreakdown(row: DashboardPayload) {
  const text = [row.machineUnavailableReason, row.plannerActionRequired]
    .map(str)
    .join(" ")
    .toLowerCase()
  return text.includes("breakdown") || text.includes("unavailable")
}

function machineKey(value: unknown) {
  return str(value).toLowerCase()
}

function dataEntryKey(entryType: string, payload: Record<string, unknown>) {
  if (entryType === "first_piece_inspection_master") {
    return [
      payload.jcNo,
      payload.partNo,
      payload.uid,
      payload.optionNumber,
      payload.setupNo,
      payload.description,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "first_piece_inspection_report") {
    return [
      payload.jcNo,
      payload.partCode,
      payload.optionNumber,
      payload.setupNo,
      payload.machine,
      "fpi",
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "quality_parameter_master") {
    return [
      payload.partNo || payload.partCode,
      payload.optionNumber,
      payload.setupNo,
      payload.code || payload.parameterCode,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "hourly_quality_check") {
    return (
      str(payload.checkId) ||
      [
        payload.prodDate || payload.date,
        payload.shift,
        payload.hourSlot,
        payload.machine || payload.machineNo,
        payload.partCode || payload.partNo,
        payload.optionNumber,
        payload.setupNo,
      ]
        .map((value) => str(value).toLowerCase())
        .join("|")
    )
  }
  if (entryType === "production_card" || entryType === "software_raw") {
    return [
      payload.cardId,
      payload.prodDate,
      payload.jobCard || payload.jcNo,
      payload.partCode,
      payload.setupNo,
      payload.machine,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "setup_checklist_master") {
    return [payload.checklistCode || payload.version, payload.sequence]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "setup_checklist_session") {
    return (
      str(payload.sessionId) ||
      [
        payload.jcNo,
        payload.partCode,
        payload.optionNumber,
        payload.setupNo,
        payload.machine,
      ]
        .map((value) => str(value).toLowerCase())
        .join("|")
    )
  }
  if (entryType === "setup_checklist") {
    return [
      payload.jcNo,
      payload.partNo,
      payload.optionNumber,
      payload.setupNo,
      payload.machineNo,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "shop_floor_status") {
    return [
      payload.jcNo,
      payload.partCode,
      payload.optionNumber,
      payload.setupNo,
      payload.machine,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "maintenance_master") {
    return str(payload.maintenanceCode || payload.code).toLowerCase()
  }
  if (entryType === "maintenance_checklist_master") {
    return [payload.checklistCode, payload.sequence]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "maintenance_schedule") {
    return [payload.machineNo || payload.machine, payload.maintenanceCode]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "maintenance_task") {
    return (
      str(payload.taskId) ||
      [
        payload.machineNo || payload.machine,
        payload.maintenanceType,
        payload.maintenanceCode,
        payload.completedDate,
        payload.completedAt,
      ]
        .map((value) => str(value).toLowerCase())
        .join("|")
    )
  }
  if (
    entryType === "downtime_reason_master" ||
    entryType === "rejection_type_master" ||
    entryType === "rejection_reason_master" ||
    entryType === "rejection_remark_master"
  )
    return str(payload.code).toLowerCase()
  if (entryType === "work_order" || entryType === "rm_inward")
    return str(payload.jcNo)
  if (
    entryType === "route" ||
    entryType === "cycle" ||
    entryType === "tooling"
  ) {
    return [payload.partNo, payload.optionNumber, payload.setupNo]
      .map((value) => str(value).toLowerCase())
      .join("|")
  }
  if (entryType === "setup_name_master")
    return str(payload.setupName).toLowerCase()
  if (
    entryType === "parameter_master" ||
    entryType === "measuring_instrument_master"
  )
    return str(payload.name).toLowerCase()
  if (entryType === "machine_master") return str(payload.machineNo)
  if (entryType === "employee") return str(payload.empId)
  return ""
}

function qualityParameterRowsFromDataEntry(
  dataEntry: DashboardPayload | undefined
) {
  const record = asRecord(dataEntry)
  return mergeQualityParameterRows([
    ...asArray(record.qualityParameterMasterRows),
    ...asArray(record.rows).filter(
      (row) => str(row.entryType) === "quality_parameter_master"
    ),
    ...asArray(record.templates).filter(
      (row) => str(row.entryType) === "quality_parameter_master"
    ),
  ])
}

function qualityParameterSetupKey(row: DashboardPayload) {
  return [row.partNo || row.partCode, row.optionNumber, row.setupNo]
    .map((value) => machineKey(value))
    .join("|")
}

function qualityParameterMasterKey(row: DashboardPayload) {
  return [
    row.partNo || row.partCode,
    row.optionNumber,
    row.setupNo,
    row.code || row.parameterCode,
  ]
    .map((value) => machineKey(value))
    .join("|")
}

function sortQualityParameterRows(rows: DashboardPayload[]) {
  return [...rows].sort(
    (a, b) =>
      (optionalNumber(a.sequence) ?? 9999) -
        (optionalNumber(b.sequence) ?? 9999) ||
      qualityParameterCode(a).localeCompare(
        qualityParameterCode(b),
        undefined,
        { numeric: true }
      ) ||
      qualityParameterName(a).localeCompare(
        qualityParameterName(b),
        undefined,
        { numeric: true }
      )
  )
}

function mergeQualityParameterRows(rows: DashboardPayload[]) {
  const byKey = new Map<string, DashboardPayload>()
  for (const row of rows) {
    const key = qualityParameterMasterKey(row)
    if (!key.replaceAll("|", "")) continue
    byKey.set(key, row)
  }
  return sortQualityParameterRows([...byKey.values()])
}

function qualityParameterRowsSignature(rows: DashboardPayload[]) {
  return rows
    .map((row) =>
      [
        qualityParameterMasterKey(row),
        row.sequence,
        qualityParameterName(row),
        row.specification,
        row.instrumentUsed,
        row.tolerancePlus,
        row.toleranceMinus,
        qualityParameterInputType(row),
        row.status,
        row.remark,
      ]
        .map((value) => str(value))
        .join("|")
    )
    .join("||")
}

function newQualityParameterDraft(sequence: number): QualityParameterDraft {
  return {
    draftId: `quality-param-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    sequence: String(sequence),
    parameterName: "",
    specification: "",
    instrumentUsed: "",
    tolerancePlus: "",
    toleranceMinus: "",
    inputType: "number",
    remark: "",
  }
}

function qualityParameterDraftFromRow(
  row: DashboardPayload
): QualityParameterDraft {
  return {
    draftId:
      qualityParameterMasterKey(row) ||
      `quality-param-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    persisted: true,
    parameterCode: qualityParameterCode(row),
    sequence:
      displayValue(row.sequence) !== "-" ? displayValue(row.sequence) : "",
    parameterName: qualityParameterName(row),
    specification: str(row.specification),
    instrumentUsed: str(row.instrumentUsed),
    tolerancePlus: str(row.tolerancePlus),
    toleranceMinus: str(row.toleranceMinus),
    inputType: qualityParameterInputType(row),
    remark: str(row.remark),
  }
}

function qualityParameterAutoCode(
  draft: QualityParameterDraft | DashboardPayload
) {
  const existingCode = str(
    (draft as DashboardPayload).code || draft.parameterCode
  )
  if (existingCode) return existingCode
  const sequence = optionalNumber(draft.sequence) ?? 1
  return `P${sequence}`
}

function qualityParameterPayload(
  draft: QualityParameterDraft | DashboardPayload,
  setupFields: DashboardPayload,
  status: string
): DashboardPayload {
  const draftRecord = draft as QualityParameterDraft & DashboardPayload
  return {
    partNo: str(setupFields.partNo || setupFields.partCode),
    optionNumber: str(setupFields.optionNumber),
    setupNo: str(setupFields.setupNo),
    code: qualityParameterAutoCode(draft),
    sequence: optionalNumber(draft.sequence) ?? str(draft.sequence),
    parameterName: str(draftRecord.parameterName || draftRecord.description),
    specification: str(draft.specification),
    instrumentUsed: str(draft.instrumentUsed),
    tolerancePlus: str(draft.tolerancePlus),
    toleranceMinus: str(draft.toleranceMinus),
    inputType: qualityParameterInputType(draft),
    required: "Yes",
    status,
    remark: str(draft.remark),
  }
}

function combinedQualityInspectionMasterRows(
  productionControl: DashboardPayload
) {
  return mergeQualityInspectionParameterRows(
    [...asArray(productionControl.qualityParameterMasterRows), ...asArray(productionControl.jobReworkInspectionRows)],
    asArray(productionControl.firstPieceInspectionMasterRows)
  )
}

function qualityParameterRouteLines(rows: DashboardPayload[]) {
  const byKey = new Map<
    string,
    {
      partNo: string
      optionNumber: string
      setupNo: string
      measuringProgramAvailable: boolean
    }
  >()
  for (const row of rows) {
    const line = {
      partNo: displayValue(row.partNo || row.partCode),
      optionNumber: displayValue(row.optionNumber),
      setupNo: displayValue(row.setupNo),
    }
    if (Object.values(line).some((value) => value === "-")) continue
    byKey.set(qualityParameterSetupKey(line), {
      ...line,
      measuringProgramAvailable: row.measuringProgramAvailable === true,
    })
  }
  return [...byKey.values()].sort((a, b) =>
    qualityParameterSetupKey(a).localeCompare(
      qualityParameterSetupKey(b),
      undefined,
      { numeric: true }
    )
  )
}

function automaticMasterCodePrefix(entryType: string) {
  return (
    {
      rejection_type_master: "RT",
      rejection_remark_master: "RR",
      rejection_reason_master: "DC",
    }[entryType] ?? ""
  )
}

function nextAutomaticMasterCode(entryType: string, rows: DashboardPayload[]) {
  const prefix = automaticMasterCodePrefix(entryType)
  if (!prefix) return ""
  const expression = new RegExp(`^${prefix}(\\d+)$`, "i")
  const max = rows.reduce((highest, row) => {
    const match = expression.exec(displayValue(row.code))
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `${prefix}${String(max + 1).padStart(3, "0")}`
}

function setupChecklistCode(row: DashboardPayload) {
  const explicitCode = displayValue(row.checklistCode)
  if (explicitCode !== "-") return explicitCode
  const version = displayValue(row.version)
  return version === "-"
    ? ""
    : /^(SC\d+|SETUP-)/i.test(version)
      ? version
      : `SETUP-${version}`
}

function setupChecklistRowKey(row: DashboardPayload) {
  return [setupChecklistCode(row), row.sequence]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function mergeSetupChecklistRows(rows: DashboardPayload[]) {
  const byKey = new Map<string, DashboardPayload>()
  for (const row of rows) {
    const key = setupChecklistRowKey(row)
    if (!key.replaceAll("|", "")) continue
    byKey.set(key, row)
  }
  return [...byKey.values()]
    .filter((row) => str(row.status || "Active").toLowerCase() !== "inactive")
    .sort(
      (a, b) =>
        setupChecklistCode(a).localeCompare(setupChecklistCode(b), undefined, {
          numeric: true,
        }) ||
        (optionalNumber(a.sequence) ?? 0) - (optionalNumber(b.sequence) ?? 0)
    )
}

function setupChecklistRowsForCode(
  rows: DashboardPayload[],
  checklistCode: unknown
) {
  const code = machineKey(checklistCode)
  return code
    ? rows.filter((row) => machineKey(setupChecklistCode(row)) === code)
    : []
}

function setupChecklistOptions(rows: DashboardPayload[]) {
  const byCode = new Map<
    string,
    { code: string; title: string; steps: number }
  >()
  for (const row of rows) {
    const code = setupChecklistCode(row)
    if (!code) continue
    const existing = byCode.get(machineKey(code))
    if (existing) existing.steps += 1
    else
      byCode.set(machineKey(code), {
        code,
        title: displayValue(
          row.checklistTitle || row.title || "Setup checklist"
        ),
        steps: 1,
      })
  }
  return [...byCode.values()].sort((a, b) =>
    a.code.localeCompare(b.code, undefined, { numeric: true })
  )
}

function newSetupChecklistDraft(sequence: number): SetupChecklistStepDraft {
  return {
    draftId: `setup-checklist-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    sequence: String(sequence),
    checkPoint: "",
    inputType: "checkbox",
    required: "Yes",
    section: "Setting",
    remark: "",
  }
}

function setupChecklistDraftFromRow(
  row: DashboardPayload
): SetupChecklistStepDraft {
  return {
    draftId:
      setupChecklistRowKey(row) ||
      `setup-checklist-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    persisted: true,
    sequence:
      displayValue(row.sequence) !== "-" ? displayValue(row.sequence) : "",
    checkPoint: str(row.checkPoint),
    inputType: str(row.inputType || "checkbox"),
    required: str(row.required || "Yes"),
    section: "Setting",
    remark: str(row.remark),
  }
}

function setupChecklistPayload(
  draft: SetupChecklistStepDraft,
  checklistCode: string,
  checklistTitle: string,
  effectiveFrom: string,
  status: string
): DashboardPayload {
  return {
    checklistCode,
    checklistTitle,
    version: checklistCode,
    title: checklistTitle,
    sequence: optionalNumber(draft.sequence) ?? str(draft.sequence),
    checkPoint: str(draft.checkPoint),
    inputType: str(draft.inputType || "checkbox"),
    required: str(draft.required || "Yes"),
    section: "Setting",
    effectiveFrom,
    status,
    remark: str(draft.remark),
  }
}
function maintenanceMasterRowsFromDataEntry(
  dataEntry: DashboardPayload | undefined
) {
  return asArray(asRecord(dataEntry).maintenanceMasterRows).filter(
    (row) => displayValue(row.maintenanceCode || row.code) !== "-"
  )
}

function maintenanceMasterKey(row: DashboardPayload) {
  return machineKey(row.maintenanceCode || row.code)
}

function nextMaintenanceMasterCode(rows: DashboardPayload[]) {
  const max = rows.reduce((highest, row) => {
    const code = displayValue(row.maintenanceCode || row.code)
    const match = /^MM(\d+)$/i.exec(code)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `MM${String(max + 1).padStart(3, "0")}`
}
function maintenanceScheduleFields(): LegacyField[] {
  return [
    { name: "maintenanceCode", label: "Maintenance Code", required: true },
    {
      name: "maintenanceTitle",
      label: "Maintenance Schedule Title",
      required: true,
    },
    { name: "checklistCode", label: "Checklist Code" },
    {
      name: "frequencyDays",
      label: "Frequency Days",
      type: "number",
      min: "1",
      required: true,
    },
    {
      name: "firstDueDate",
      label: "First Due Date",
      type: "date",
      required: true,
    },
    {
      name: "estimatedMinutes",
      label: "Estimated Minutes",
      type: "number",
      min: "0",
    },
    { name: "status", label: "Status" },
    { name: "remark", label: "Remark" },
  ]
}

function activeMaintenanceMasterRows(rows: DashboardPayload[]) {
  return rows
    .filter((row) => str(row.status || "Active").toLowerCase() !== "inactive")
    .sort(
      (a, b) =>
        displayValue(a.maintenanceTitle).localeCompare(
          displayValue(b.maintenanceTitle),
          undefined,
          { numeric: true }
        ) ||
        displayValue(a.maintenanceCode).localeCompare(
          displayValue(b.maintenanceCode),
          undefined,
          { numeric: true }
        )
    )
}
function maintenanceChecklistMasterRowsFromDataEntry(
  dataEntry: DashboardPayload | undefined
) {
  const rows = [
    ...asArray(asRecord(dataEntry).maintenanceChecklistMasterRows),
    ...asArray(asRecord(dataEntry).rows),
    ...asArray(asRecord(dataEntry).templates),
  ]
  return rows.filter(
    (row) =>
      str(row.entryType) === "maintenance_checklist_master" ||
      displayValue(row.checklistCode) !== "-"
  )
}

function nextMaintenanceChecklistCode(rows: DashboardPayload[]) {
  const max = rows.reduce((highest, row) => {
    const code = displayValue(row.checklistCode)
    const match = /^MC(\d+)$/i.exec(code)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `MC${String(max + 1).padStart(3, "0")}`
}

function newMaintenanceChecklistDraft(
  sequence: number
): MaintenanceChecklistStepDraft {
  return {
    draftId: `maintenance-checklist-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    sequence: String(sequence),
    stepDescription: "",
    inputType: "checkbox",
    remark: "",
  }
}

function maintenanceChecklistDraftFromRow(
  row: DashboardPayload
): MaintenanceChecklistStepDraft {
  return {
    draftId:
      maintenanceChecklistStepKey(row) ||
      `maintenance-checklist-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    persisted: true,
    sequence:
      displayValue(row.sequence) !== "-" ? displayValue(row.sequence) : "",
    stepDescription: str(row.stepDescription),
    inputType: str(row.inputType || "checkbox"),
    remark: str(row.remark),
  }
}

function maintenanceChecklistPayload(
  draft: MaintenanceChecklistStepDraft | DashboardPayload,
  checklistCode: string,
  checklistTitle: string,
  status: string
): DashboardPayload {
  const payload: DashboardPayload = {
    checklistCode,
    checklistTitle,
    sequence: optionalNumber(draft.sequence) ?? str(draft.sequence),
    stepDescription: str(draft.stepDescription),
    inputType: str(draft.inputType || "checkbox"),
    remark: str(draft.remark),
  }
  if (status.toLowerCase() === "inactive") payload.status = status
  return payload
}

function mergeMaintenanceChecklistRows(rows: DashboardPayload[]) {
  const byKey = new Map<string, DashboardPayload>()
  for (const row of rows) {
    const key = maintenanceChecklistStepKey(row)
    if (!key.replaceAll("|", "")) continue
    byKey.set(key, row)
  }
  return activeMaintenanceChecklistRows([...byKey.values()])
}
function maintenanceChecklistMasterDefaults(returnTab = "maintenanceTab") {
  return {
    checklistCode: "",
    checklistTitle: "Preventive maintenance",
    sequence: "1",
    stepDescription: "",
    inputType: "checkbox",
    __returnTab: returnTab,
  }
}

function activeMaintenanceChecklistRows(rows: DashboardPayload[]) {
  return rows
    .filter((row) => str(row.status || "Active").toLowerCase() !== "inactive")
    .sort(
      (a, b) =>
        displayValue(a.checklistCode).localeCompare(
          displayValue(b.checklistCode),
          undefined,
          { numeric: true }
        ) ||
        (optionalNumber(a.sequence) ?? 0) - (optionalNumber(b.sequence) ?? 0) ||
        displayValue(a.stepDescription).localeCompare(
          displayValue(b.stepDescription),
          undefined,
          { numeric: true }
        )
    )
}

function maintenanceChecklistOptions(rows: DashboardPayload[]) {
  const byCode = new Map<
    string,
    { code: string; title: string; steps: number }
  >()
  for (const row of rows) {
    const code = displayValue(row.checklistCode)
    if (code === "-") continue
    const existing = byCode.get(machineKey(code))
    if (existing) {
      existing.steps += 1
    } else {
      byCode.set(machineKey(code), {
        code,
        title: displayValue(row.checklistTitle),
        steps: 1,
      })
    }
  }
  return [...byCode.values()].sort((a, b) =>
    a.code.localeCompare(b.code, undefined, { numeric: true })
  )
}

function maintenanceChecklistRowsForCode(
  rows: DashboardPayload[],
  checklistCode: unknown
) {
  const code = machineKey(checklistCode)
  if (!code) return []
  return rows.filter((row) => machineKey(row.checklistCode) === code)
}

function maintenanceChecklistTitle(
  rows: DashboardPayload[],
  checklistCode: unknown
) {
  const checklistRow = maintenanceChecklistRowsForCode(rows, checklistCode)[0]
  return displayValue(checklistRow?.checklistTitle) !== "-"
    ? displayValue(checklistRow?.checklistTitle)
    : ""
}

function maintenanceChecklistStepKey(row: DashboardPayload) {
  return [row.checklistCode, row.sequence]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function maintenanceMachineRows(rows: DashboardPayload[]) {
  const byMachine = new Map<string, DashboardPayload>()
  for (const row of rows) {
    const machineNo = displayValue(
      row.machineNo ||
        row.machine ||
        row["MACHINE NO"] ||
        row["M/C NO"] ||
        row["MACHINE NO."]
    )
    if (machineNo === "-") continue
    if (str(row.status || "Active").toLowerCase() === "inactive") continue
    const key = machineKey(machineNo)
    if (byMachine.has(key)) continue
    byMachine.set(key, {
      ...row,
      machineNo,
      machineFamily: displayValue(row.machineFamily || row["MACHINE FAMILY"]),
      machineType: displayValue(row.machineType || row["MACHINE TYPE"]),
      machineName: displayValue(row.machineName || row["MACHINE NAME"]),
      location: displayValue(
        row.location || row["MACHINE LOCATION"] || row["LOCATION"]
      ),
    })
  }
  return [...byMachine.values()].sort((a, b) =>
    displayValue(a.machineNo).localeCompare(
      displayValue(b.machineNo),
      undefined,
      { numeric: true }
    )
  )
}

function machineProductionUnitLabel(row: DashboardPayload) {
  const floorCode = normalizeProductionFloorCode(row.productionFloorCode)
  return (
    productionFloors.find((floor) => floor.code === floorCode)?.label ??
    floorCode
  )
}

function maintenanceScheduleKey(row: DashboardPayload) {
  if (row.assetScheduleId) return `asset|${str(row.assetScheduleId)}`
  return [row.machineNo || row.machine, row.maintenanceCode]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function maintenanceTaskId(row: DashboardPayload, completedDate: string) {
  return [
    "planned",
    row.machineNo || row.machine,
    row.maintenanceCode,
    completedDate,
  ]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function runningIssueTaskId(machineNo: unknown, reportedAt: string) {
  return ["running-issue", machineNo, reportedAt, Date.now()]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function breakdownMaintenanceTaskId(machineNo: unknown, completedDate: string) {
  return ["breakdown", machineNo, completedDate, Date.now()]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function maintenanceRecordKey(row: DashboardPayload) {
  return (
    str(row.taskId) ||
    [
      row.maintenanceType || "Planned",
      row.machineNo || row.machine,
      row.maintenanceCode,
      row.completedDate,
      row.completedAt,
    ]
      .map((value) => str(value).toLowerCase())
      .join("|")
  )
}

function maintenanceSchedulesForMachine(
  rows: DashboardPayload[],
  machineNo: unknown
) {
  const key = machineKey(machineNo)
  return rows
    .filter((row) => machineKey(row.machineNo || row.machine) === key)
    .sort((a, b) =>
      displayValue(a.maintenanceCode).localeCompare(
        displayValue(b.maintenanceCode),
        undefined,
        { numeric: true }
      )
    )
}

function maintenanceHistoryRowsForMachine(
  rows: DashboardPayload[],
  machineNo: unknown
) {
  const key = machineKey(machineNo)
  return rows
    .filter(
      (row) =>
        machineKey(row.machineNo || row.machine) === key &&
        str(row.status).toLowerCase() !== "in progress"
    )
    .sort(
      (a, b) =>
        dateSortValue(isoDateValue(b.completedDate || b.completedAt)) -
        dateSortValue(isoDateValue(a.completedDate || a.completedAt))
    )
}

function maintenanceChangedItems(row: DashboardPayload) {
  const items = Array.isArray(row.changedItems)
    ? row.changedItems
    : str(row.partsChanged).split(",")
  return items.map(str).filter(Boolean)
}

function maintenanceDurationMinutes(startedAt: string, endedAt: string) {
  if (!startedAt || !endedAt) return null
  const minutes = (Date.parse(endedAt) - Date.parse(startedAt)) / 60_000
  return Number.isFinite(minutes) && minutes >= 0
    ? Math.round(minutes)
    : null
}

function maintenanceHistoryMatches(
  row: DashboardPayload,
  query: string,
  typeFilter: string,
  codeFilter: string,
  partFilter: string,
  resultFilter: string
) {
  const type = displayValue(row.maintenanceType || "Planned")
  const code = displayValue(row.maintenanceCode)
  const result = displayValue(row.result)
  const haystack = [
    row.machineNo,
    type,
    code,
    row.maintenanceTitle,
    row.completedDate,
    row.completedBy,
    maintenanceChangedItems(row).join(" "),
    row.workDone,
    row.breakdownReason,
    row.remark,
  ]
    .map(str)
    .join(" ")
    .toLowerCase()
  const queryMatch = !str(query) || haystack.includes(str(query).toLowerCase())
  return (
    queryMatch &&
    typedFilterMatches(type, typeFilter) &&
    typedFilterMatches(code, codeFilter) &&
    (!partFilter ||
      maintenanceChangedItems(row).some(
        (item) => item.toLowerCase() === partFilter.toLowerCase()
      )) &&
    typedFilterMatches(result, resultFilter)
  )
}

function maintenanceDueRows(
  scheduleRows: DashboardPayload[],
  completionRows: DashboardPayload[],
  machineRows: DashboardPayload[],
  checklistRows: DashboardPayload[],
  productionRunRows: DashboardPayload[]
): DashboardPayload[] {
  const machinesByKey = new Map(
    machineRows.map((row) => [machineKey(row.machineNo), row])
  )
  const today = todayIsoDate()
  return scheduleRows
    .filter((row) => str(row.status || "Active").toLowerCase() !== "inactive")
    .map((row) => {
      const machine = machinesByKey.get(machineKey(row.machineNo))
      const latestCompletion = latestMaintenanceCompletion(row, completionRows)
      const scheduleChecklistRows = maintenanceChecklistRowsForCode(
        checklistRows,
        row.checklistCode
      )
      const lastCompletedDate = isoDateValue(
        latestCompletion?.completedDate ||
          latestCompletion?.completedAt ||
          row.lastCompletedDate
      )
      const firstDueDate = isoDateValue(
        row.firstDueDate || row.nextDueDate || today
      )
      const frequencyDays = optionalNumber(row.frequencyDays) ?? 0
      const frequencyBasis = maintenanceFrequencyBasis(row)
      const dueInfo =
        frequencyBasis === "running"
          ? runningMaintenanceDueInfo(
              row,
              productionRunRows,
              lastCompletedDate || firstDueDate,
              frequencyDays,
              today
            )
          : calendarMaintenanceDueInfo(
              latestCompletion,
              lastCompletedDate,
              firstDueDate,
              frequencyDays,
              today
            )
      return {
        ...row,
        machineType: displayValue(row.machineType || machine?.machineType),
        machineName: displayValue(row.machineName || machine?.machineName),
        location: displayValue(row.location || machine?.location),
        checklistTitle:
          displayValue(row.checklistTitle) !== "-"
            ? displayValue(row.checklistTitle)
            : maintenanceChecklistTitle(checklistRows, row.checklistCode),
        checklistSteps: scheduleChecklistRows,
        frequencyDays,
        frequencyBasis,
        nextDueDate: dueInfo.nextDueDate,
        dueProgress: dueInfo.dueProgress,
        runningDaysSinceMaintenance: dueInfo.runningDaysSinceMaintenance,
        runningDaysRemaining: dueInfo.runningDaysRemaining,
        lastCompletedDate,
        status: dueInfo.status,
      } as DashboardPayload
    })
    .sort(
      (a, b) =>
        maintenanceStatusRank(a.status) - maintenanceStatusRank(b.status) ||
        dateSortValue(a.nextDueDate) - dateSortValue(b.nextDueDate) ||
        displayValue(a.machineNo).localeCompare(
          displayValue(b.machineNo),
          undefined,
          { numeric: true }
        ) ||
        displayValue(a.maintenanceCode).localeCompare(
          displayValue(b.maintenanceCode),
          undefined,
          { numeric: true }
        )
    )
}

function calendarMaintenanceDueInfo(
  latestCompletion: DashboardPayload | undefined,
  lastCompletedDate: string,
  firstDueDate: string,
  frequencyDays: number,
  today: string
) {
  const nextDueDate =
    isoDateValue(latestCompletion?.nextDueDate) ||
    (lastCompletedDate && frequencyDays > 0
      ? addIsoDays(lastCompletedDate, frequencyDays)
      : firstDueDate)
  const status = !nextDueDate
    ? "Unscheduled"
    : nextDueDate < today
      ? "Overdue"
      : nextDueDate === today
        ? "Due today"
        : "Upcoming"
  return {
    nextDueDate,
    status,
    dueProgress: "",
    runningDaysSinceMaintenance: 0,
    runningDaysRemaining: 0,
  }
}

function runningMaintenanceDueInfo(
  schedule: DashboardPayload,
  productionRunRows: DashboardPayload[],
  startDate: string,
  frequencyDays: number,
  today: string
) {
  if (!frequencyDays)
    return {
      nextDueDate: "",
      status: "Unscheduled",
      dueProgress: "",
      runningDaysSinceMaintenance: 0,
      runningDaysRemaining: 0,
    }
  const runningDates = runningDatesForMachine(
    productionRunRows,
    schedule.machineNo,
    startDate,
    today
  )
  const runningDaysSinceMaintenance = runningDates.length
  const runningDaysRemaining = Math.max(
    frequencyDays - runningDaysSinceMaintenance,
    0
  )
  const dueDate = runningDates[frequencyDays - 1] || ""
  const status =
    runningDaysSinceMaintenance >= frequencyDays
      ? dueDate && dueDate < today
        ? "Overdue"
        : "Due today"
      : "Upcoming"
  return {
    nextDueDate: dueDate || `After ${runningDaysRemaining} running days`,
    status,
    dueProgress: `${runningDaysSinceMaintenance}/${frequencyDays} running days`,
    runningDaysSinceMaintenance,
    runningDaysRemaining,
  }
}

function runningDatesForMachine(
  rows: DashboardPayload[],
  machineNo: unknown,
  startDate: string,
  today: string
) {
  const machine = machineKey(machineNo)
  const dates = new Set<string>()
  for (const row of rows) {
    if (machineKey(row.machine || row.machineNo) !== machine) continue
    const date = isoDateValue(row.prodDate || row.productionDate || row.date)
    if (!date || date <= startDate || date > today) continue
    dates.add(date)
  }
  return [...dates].sort()
}

function maintenanceFrequencyBasis(row: DashboardPayload | undefined) {
  const value = str(
    row?.frequencyBasis || row?.frequencyType || row?.frequencyMode
  ).toLowerCase()
  return value.includes("running") ? "running" : "calendar"
}

function maintenanceFrequencyLabel(row: DashboardPayload | undefined) {
  const days = formatNumber(optionalNumber(row?.frequencyDays) ?? 0)
  return maintenanceFrequencyBasis(row) === "running"
    ? `${days} running days`
    : `${days} calendar days`
}
function latestMaintenanceCompletion(
  schedule: DashboardPayload,
  completionRows: DashboardPayload[]
) {
  return completionRows
    .filter(
      (row) =>
        maintenanceScheduleKey(row) === maintenanceScheduleKey(schedule) &&
        str(row.status || row.result).toLowerCase() === "completed" &&
        !row.legacyHistory
    )
    .sort(
      (a, b) =>
        dateSortValue(isoDateValue(b.completedDate || b.completedAt)) -
        dateSortValue(isoDateValue(a.completedDate || a.completedAt))
    )[0]
}

function maintenanceStatusRank(status: unknown) {
  const value = str(status).toLowerCase()
  if (value.includes("overdue")) return 0
  if (value.includes("due")) return 1
  if (value.includes("unscheduled")) return 2
  return 3
}

function todayIsoDate() {
  return istDateValue()
}

function addIsoDays(date: string, days: number) {
  const parsed = new Date(`${date}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return ""
  parsed.setUTCDate(parsed.getUTCDate() + days)
  return parsed.toISOString().slice(0, 10)
}

function isoDateValue(value: unknown) {
  const text = str(value)
  if (!text || text === "-") return ""
  const isoMatch = text.match(/^\d{4}-\d{2}-\d{2}/)
  if (isoMatch) return isoMatch[0]
  const calendar = parseCalendarDateInput(formatCalendarDate(text))
  if (calendar) return calendar
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? "" : istDateValue(parsed)
}

function inferredProductionCardEntryKind(card: DashboardPayload) {
  if (optionalText(card.rejectionReasonCode) || optionalNumber(card.rejectQty))
    return "rejection"
  if (optionalText(card.downtimeCode) || optionalNumber(card.downtimeMinutes))
    return "downtime"
  if (optionalText(card.bulkDowntime)) return "bulk_downtime"
  return "production"
}

function sameProductionCardText(left: unknown, right: unknown) {
  return str(left).toLowerCase() === str(right).toLowerCase()
}

function storedSetupChecklistSessionKey(sessionId: string) {
  return `mrmpl:setup-checklist:fresh-2026-08-11:${sessionId}`
}

function readStoredFirstPieceInspectionDraft(
  reportId: string
): FirstPieceInspectionDraft | undefined {
  if (typeof window === "undefined" || !reportId) return undefined
  return readFirstPieceInspectionDraftFromStorage(window.localStorage, reportId)
}

function writeStoredFirstPieceInspectionDraft(
  reportId: string,
  draft: FirstPieceInspectionDraft
) {
  if (typeof window === "undefined" || !reportId) return
  writeFirstPieceInspectionDraftToStorage(window.localStorage, reportId, draft)
}

function removeStoredFirstPieceInspectionDraft(reportId: string) {
  if (typeof window === "undefined" || !reportId) return
  removeFirstPieceInspectionDraftFromStorage(window.localStorage, reportId)
}

function readStoredSetupChecklistSession(sessionId: string) {
  if (typeof window === "undefined" || !sessionId) return undefined
  try {
    const stored = asRecord(
      JSON.parse(
        window.localStorage.getItem(
          storedSetupChecklistSessionKey(sessionId)
        ) || "null"
      )
    )
    return str(stored.sessionId) ? stored : undefined
  } catch {
    return undefined
  }
}

function writeStoredSetupChecklistSession(session: DashboardPayload) {
  const sessionId = str(session.sessionId)
  if (typeof window === "undefined" || !sessionId) return
  window.localStorage.setItem(
    storedSetupChecklistSessionKey(sessionId),
    JSON.stringify(session)
  )
}
function setupChecklistPageHref(
  row: DashboardPayload,
  doneBy = ""
) {
  const params = new URLSearchParams({
    sessionId: setupChecklistSessionId(row),
    phase: "end",
    jcNo: jobCardNumber(row),
    partCode: itemCode(row),
    optionNumber: displayValue(row.optionNumber),
    setupNo: displayValue(row.setupNo),
    setupName: displayValue(row.setupName),
    machine: displayValue(row.machine),
    machineType: displayValue(row.machineType),
    doneBy,
    floor: normalizeProductionFloorCode(
      row.productionFloorCode ?? productionFloorFromLocation()
    ),
    returnTab: "machinistTasksTab",
  })
  return `/dashboard/setup-checklist?${params.toString()}`
}

function setupChecklistSessionId(row: DashboardPayload) {
  if (str(row.setupChecklistSessionKey)) return str(row.setupChecklistSessionKey)
  return [
    jobCardNumber(row),
    itemCode(row),
    displayValue(row.optionNumber),
    displayValue(row.setupNo),
    displayValue(row.machine),
  ]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function setupChecklistSessionPayload(
  row: DashboardPayload,
  session: DashboardPayload
) {
  return {
    jcNo: jobCardNumber(row),
    partCode: itemCode(row),
    optionNumber: displayValue(row.optionNumber),
    setupNo: displayValue(row.setupNo),
    setupName: displayValue(row.setupName),
    machine: displayValue(row.machine),
    machineType: displayValue(row.machineType),
    productionFloorCode: normalizeProductionFloorCode(
      row.productionFloorCode ?? productionFloorFromLocation()
    ),
    sessionId: setupChecklistSessionId(row),
    ...session,
  }
}

function setupChecklistSessionForRow(
  sessions: DashboardPayload[],
  row: DashboardPayload
) {
  const sessionId = setupChecklistSessionId(row)
  if (str(row.setupChecklistSessionKey)) {
    return sessions.find((session) => str(session.sessionId) === sessionId)
  }
  return (
    sessions.find((session) => str(session.sessionId) === sessionId) ??
    sessions.find((session) => setupChecklistSessionId(session) === sessionId)
  )
}

function mostCompleteSetupChecklistSession(
  snapshotSession: DashboardPayload | undefined,
  localSession: DashboardPayload | undefined,
  stageId: string | undefined
) {
  if (stageId !== "setting") return snapshotSession ?? localSession
  if (
    localSession &&
    setupChecklistValuesComplete(asArray(localSession.items), {})
  )
    return localSession
  return snapshotSession ?? localSession
}
function activeSetupChecklistMasterRows(rows: DashboardPayload[]) {
  const activeRows = rows.filter(
    (row) => str(row.status || "Active").toLowerCase() !== "inactive"
  )
  const latestChecklistCode = activeRows
    .map((row) => setupChecklistCode(row))
    .sort(
      (a, b) =>
        Number(/^SC\d+$/i.test(a)) - Number(/^SC\d+$/i.test(b)) ||
        a.localeCompare(b, undefined, { numeric: true })
    )
    .at(-1)
  return activeRows
    .filter((row) => setupChecklistCode(row) === latestChecklistCode)
    .sort(
      (a, b) =>
        (optionalNumber(a.sequence) ?? 0) - (optionalNumber(b.sequence) ?? 0)
    )
}

function setupChecklistItemsFromMaster(rows: DashboardPayload[]) {
  return rows.map((row, index) => ({
    checklistCode: setupChecklistCode(row),
    checklistTitle: displayValue(
      row.checklistTitle || row.title || "Setup checklist"
    ),
    version: setupChecklistCode(row),
    sequence: optionalNumber(row.sequence) ?? index + 1,
    checkPoint: displayValue(row.checkPoint),
    inputType: displayValue(row.inputType || "checkbox"),
    required: displayValue(row.required || "Yes"),
    section: "Setting",
    masterCreatedAt: displayValue(row.createdAt),
  }))
}

function setupChecklistItemKey(item: DashboardPayload, fallbackIndex = 0) {
  return [
    item.checklistCode || item.version,
    item.sequence ?? fallbackIndex + 1,
    item.checkPoint,
  ]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function setupChecklistItemRequired(item: DashboardPayload) {
  return !["no", "false", "0", "optional"].includes(
    str(item.required ?? "Yes")
      .trim()
      .toLowerCase()
  )
}

function setupChecklistExistingValue(item: DashboardPayload) {
  return displayValue(item.endValue) === "-"
    ? ""
    : displayValue(item.endValue)
}

function setupChecklistExistingItemRemark(item: DashboardPayload) {
  return str(item.endItemRemark)
}

function setupChecklistValuesComplete(
  items: DashboardPayload[],
  values: Record<string, string>
) {
  if (!items.length) return false
  return items.every((item, index) => {
    if (!setupChecklistItemRequired(item)) return true
    const value =
      values[setupChecklistItemKey(item, index)] ??
      setupChecklistExistingValue(item)
    return Boolean(str(value))
  })
}

function setupChecklistSessionForSetting({
  row,
  values,
  itemRemarks,
  items,
  masterRows,
  existingSession,
  doneBy,
  remark,
  completedAt,
}: {
  row: DashboardPayload
  values: Record<string, string>
  itemRemarks: Record<string, string>
  items: DashboardPayload[]
  masterRows: DashboardPayload[]
  existingSession?: DashboardPayload
  doneBy: string
  remark: string
  completedAt: string
}) {
  const masterVersion = str(
    existingSession?.masterVersion ||
      items[0]?.version ||
      masterRows[0]?.version ||
      "1"
  )
  const sessionItems = items.map((item, index) => {
    const itemKey = setupChecklistItemKey(item, index)
    const value = values[itemKey] ?? setupChecklistExistingValue(item)
    const itemRemark =
      itemRemarks[itemKey] ?? setupChecklistExistingItemRemark(item)
    return { ...item, endValue: value, endItemRemark: itemRemark }
  })
  const complete = setupChecklistValuesComplete(sessionItems, {})
  return {
    ...(existingSession ?? {}),
    sessionId: setupChecklistSessionId(row),
    masterVersion,
    masterEffectiveFrom: displayValue(
      masterRows[0]?.effectiveFrom || existingSession?.masterEffectiveFrom
    ),
    status: complete ? "Completed" : "In progress",
    endedAt: complete ? completedAt : null,
    completedAt: complete ? completedAt : null,
    endedBy: doneBy,
    endRemark: remark,
    items: sessionItems,
  }
}

function setupChecklistMasterDefaults() {
  return {
    checklistCode: "",
    checklistTitle: "",
    sequence: "",
    checkPoint: "",
    inputType: "checkbox",
    required: "Yes",
    section: "Setting",
    effectiveFrom: istDateValue(),
    status: "Active",
  }
}
function firstPieceMasterDefaults(row: DashboardPayload) {
  return {
    partNo: itemCode(row) !== "-" ? itemCode(row) : "",
    optionNumber:
      displayValue(row.optionNumber) !== "-"
        ? displayValue(row.optionNumber)
        : "",
    setupNo: displayValue(row.setupNo) !== "-" ? displayValue(row.setupNo) : "",
    parameterName: "",
    instrumentUsed: "",
    specification: "",
    tolerancePlus: "",
    toleranceMinus: "",
    inputType: "number",
    __returnTab: "firstPieceInspectionTab",
  }
}

function matchingFirstPieceInspectionMasters(
  masters: DashboardPayload[],
  row: DashboardPayload
) {
  const sharedRows = sortQualityParameterRows(
    masters.filter((master) => qualityParameterMatchesSetup(master, row))
  )
  if (sharedRows.length) return sharedRows
  const part = machineKey(itemCode(row))
  const jcNo = machineKey(jobCardNumber(row))
  const option = machineKey(row.optionNumber)
  const setup = machineKey(row.setupNo)
  return masters
    .filter((master) => {
      const masterJcNo = machineKey(
        master.jcNo || master.jobCard || master.jobCardNumber
      )
      const masterPart = machineKey(
        master.uid || master.partNo || master.partCode
      )
      return (
        !qualityParameterCode(master) &&
        (!masterJcNo || masterJcNo === jcNo) &&
        masterPart === part &&
        machineKey(master.optionNumber) === option &&
        machineKey(master.setupNo) === setup
      )
    })
    .sort(
      (a, b) =>
        displayValue(a.uid).localeCompare(displayValue(b.uid), undefined, {
          numeric: true,
        }) ||
        displayValue(a.description).localeCompare(
          displayValue(b.description),
          undefined,
          { numeric: true }
        )
    )
}

function firstPieceMasterKey(master: DashboardPayload) {
  return [
    master._id,
    master.jcNo || master.jobCard || master.jobCardNumber,
    master.partNo || master.partCode || master.uid,
    master.optionNumber,
    master.setupNo,
    qualityParameterCode(master) || master.uid,
    qualityParameterName(master) || master.description,
  ]
    .map((value) => str(value).toLowerCase())
    .filter(Boolean)
    .join("|")
}

function firstPieceReportKey(row: DashboardPayload) {
  return [
    jobCardNumber(row),
    itemCode(row),
    displayValue(row.optionNumber),
    displayValue(row.setupNo),
    displayValue(row.machine),
    "fpi",
  ]
    .map((value) => str(value).toLowerCase())
    .join("|")
}

function firstPieceReadingsFor(
  readings: Record<string, string[]>,
  master: DashboardPayload
) {
  return (
    readings[firstPieceMasterKey(master)] ?? Array.from({ length: 5 }, () => "")
  )
}

function uniqueValues(values: string[]) {
  return [...new Set(values.map(str).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  )
}

function tableColumns(rows: DashboardPayload[]) {
  const priority = [
    "type",
    "date",
    "month",
    "jcNo",
    "target",
    "machineNo",
    "machine",
    "machineType",
    "optionNumber",
    "setupNo",
    "operatorId",
    "name",
    "manager",
    "fromMachine",
    "toMachine",
    "action",
    "reason",
    "recommendedTraining",
    "trainingStatus",
    "flags",
    "keyIssue",
    "machineIssue",
    "trainingNeed",
    "targetRealistic",
    "efficiencyIdea",
    "motivation",
    "output",
    "efficiency",
    "rejectRate",
    "remark",
    "createdAt",
  ]
  const seen = new Set<string>()

  for (const key of priority) {
    if (rows.some((row) => row[key] !== undefined && row[key] !== "")) {
      seen.add(key)
    }
  }

  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (key === "_id" || key === "_creationTime" || key === "ownerId")
        continue
      seen.add(key)
      if (seen.size >= 12) return [...seen]
    }
  }

  return [...seen]
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-"
  if (Array.isArray(value)) return value.map(formatCell).join(", ") || "-"
  if (typeof value === "number") return formatNumber(value)
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (typeof value === "string") {
    return /^\d{4}-\d{2}-\d{2}T/.test(value) ? formatDate(value) : formatCalendarDate(value)
  }
  return JSON.stringify(value)
}
