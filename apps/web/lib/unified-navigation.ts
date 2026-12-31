import {
  ArrowRightLeft,
  BedDouble,
  Boxes,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  ClipboardList,
  Database,
  DraftingCompass,
  Factory,
  FilePenLine,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FileClock,
  FileBadge,
  Gauge,
  Globe2,
  Palette,
  PenLine,
  IdCard,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  MessageSquareText,
  PackageCheck,
  PackageSearch,
  RefreshCcw,
  RefreshCw,
  Route,
  ScrollText,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  TableProperties,
  Truck,
  UsersRound,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { uploadedDocumentTypes } from "@workspace/db/branding-domain"
import type { ProductionFloorCode } from "@workspace/db/production-floors"
import { customerCertificateDefinitions } from "./customer-certificates/definitions"
import { appointmentLetterRegister, calibrationPlan, documentRequests, machineMaintenancePlan, machineMaintenanceRegister, masterListOfDrawings, measuringInstrumentRegister, offerLetterRegister, rawMaterialSampleList } from "./iso-documents"

export type DashboardTabId =
  | "productionDashboardTab"
  | "productionSessionsTab"
  | "productionControlTab"
  | "jobCardStatusTab"
  | "machineDetailTab"
  | "machineMasterTab"
  | "masterGapsTab"
  | "masterTablesTab"
  | "dataEntryTab"
  | "operationalEntryTab"
  | "operationalTablesTab"
  | "setupChecklistMasterTab"
  | "maintenanceMastersTab"
  | "qualityMastersTab"
  | "maintenanceTab"
  | "planningControlTab"
  | "shopFloorStatusTab"
  | "shopFloorTasksTab"
  | "machinistTasksTab"
  | "qualityControlTasksTab"
  | "firstPieceInspectionTab"
  | "correctionsTab"

type DashboardNavigationItem = {
  href: string
  icon: LucideIcon
  id: DashboardTabId
  subtitle: string
  title: string
}

export const personalDashboardNavigation = {
  href: "/home",
  icon: LayoutDashboard,
  label: "Dashboard",
} as const

export const brandKitNavigation = [
  { href: "/brand-kit/signature", icon: PenLine, label: "Signature" },
  { href: "/brand-kit/guide", icon: Palette, label: "Brand Guide" },
] as const

/** SOPs, Policies, Work Instructions and Controlled Documents share one page. */
export const documentTypeHrefs = uploadedDocumentTypes.map(
  (type) => `/branding/${type}`
)
export const documentsHref = "/branding/controlled-document"
export const brandingNavigation = [
  { href: documentsHref, icon: FileSpreadsheet, label: "Controlled Documents" },
  { href: "/branding/notice", icon: FilePenLine, label: "Notices" },
] as const

/** Every document type's list and records belong to the Controlled Documents entry. */
export function brandingMenuPath(pathname: string) {
  const type = documentTypeHrefs.find(
    (href) => pathname === href || pathname.startsWith(`${href}/`)
  )
  return type ? pathname.replace(type, documentsHref) : pathname
}

export const publishedRegisterNavigation = [
  { href: "/registers/controlled-document", type: "controlled-document", icon: FileSpreadsheet, label: "Controlled Document Register" },
  {
    href: "/registers/sop",
    type: "sop",
    icon: ListChecks,
    label: "SOP Register",
  },
  {
    href: "/registers/work-instruction",
    type: "work-instruction",
    icon: ListChecks,
    label: "Work Instruction Register",
  },
  {
    href: "/registers/policy",
    type: "policy",
    icon: ScrollText,
    label: "Policies Register",
  },
] as const

export const isoDocumentNavigation = [
  {
    href: "/iso-document/rejections",
    icon: ShieldCheck,
    label: "Rejection Register",
  },
  {
    href: measuringInstrumentRegister.href,
    icon: Gauge,
    label: measuringInstrumentRegister.title,
  },
  { href: masterListOfDrawings.href, icon: DraftingCompass, label: masterListOfDrawings.title },
  { href: rawMaterialSampleList.href, icon: Boxes, label: rawMaterialSampleList.title },
  { href: documentRequests.href, icon: FilePlus2, label: documentRequests.title },
  ...publishedRegisterNavigation,
  { href: machineMaintenanceRegister.href, icon: Wrench, label: machineMaintenanceRegister.title },
  { href: machineMaintenancePlan.href, icon: CalendarDays, label: machineMaintenancePlan.title },
  { href: calibrationPlan.href, icon: Gauge, label: calibrationPlan.title },
  ...Object.values(customerCertificateDefinitions).map(
    (definition) => ({ href: definition.href, icon: FileBadge, label: definition.registerTitle }) as const
  ),
  { href: offerLetterRegister.href, icon: FileText, label: offerLetterRegister.title },
  { href: appointmentLetterRegister.href, icon: FileText, label: appointmentLetterRegister.title },
] as const

export const qualityControlNavigation = [
  { href: "/quality-control", icon: ShieldCheck, label: "Rejection Entry" },
  { href: "/quality-control/calibration", icon: Gauge, label: "Calibration" },
  { href: "/quality-control/store", icon: Boxes, label: "Quality Store" },
  { href: "/quality-control/store/movement", icon: ArrowRightLeft, label: "Store Movement" },
  { href: "/quality-control/store/repairs", icon: Wrench, label: "Store Repairs" },
  { href: "/quality-control/store/requests", icon: ClipboardList, label: "Store Requests" },
] as const

/** Menu items under each production unit's store, relative to its store href. */
export const productionStoreNavigation = [
  { path: "", icon: Boxes, label: "Store Stock" },
  { path: "/movement", icon: ArrowRightLeft, label: "Store Movement" },
  { path: "/repairs", icon: Wrench, label: "Store Repairs" },
  { path: "/requests", icon: ClipboardList, label: "Store Requests" },
] as const

export function dashboardTabHref(
  tab: DashboardTabId,
  productionFloorCode?: ProductionFloorCode
) {
  const params = new URLSearchParams({ tab })
  if (productionFloorCode) params.set("floor", productionFloorCode)
  return `/?${params.toString()}`
}

const legacyMasterEntryByDashboardTab: Partial<Record<DashboardTabId, string>> =
  {
    maintenanceMastersTab: "maintenance_master",
    qualityMastersTab: "quality_parameter_master",
    setupChecklistMasterTab: "setup_checklist_master",
  }

export function legacyMasterEntryForDashboardTab(tab?: string) {
  return tab
    ? legacyMasterEntryByDashboardTab[tab as DashboardTabId]
    : undefined
}

export function jobCardWorkspaceHref(
  jobCardNumber: string,
  productionFloorCode: ProductionFloorCode
) {
  return `/dashboard/job-cards/${encodeURIComponent(jobCardNumber)}?${new URLSearchParams(
    {
      floor: productionFloorCode,
    }
  ).toString()}`
}

export function dashboardNavigationDestination(
  tab: DashboardTabId,
  productionFloorCode: ProductionFloorCode
): { href: string; interaction: "dashboard" | "route" } {
  if (tab === "productionSessionsTab") {
    return {
      href: `/dashboard/production-sessions?${new URLSearchParams({
        floor: productionFloorCode,
      }).toString()}`,
      interaction: "route",
    }
  }
  if (tab === "firstPieceInspectionTab") {
    return {
      href: `/dashboard/first-piece-inspection?${new URLSearchParams({
        floor: productionFloorCode,
      }).toString()}`,
      interaction: "route",
    }
  }
  const isCompanyWide = [
    "machineMasterTab",
    "maintenanceTab",

    "productionDashboardTab",
  ].includes(tab)
  return {
    href: dashboardTabHref(
      tab,
      isCompanyWide ? undefined : productionFloorCode
    ),
    interaction: "dashboard",
  }
}

export function navigationHrefMatches(
  pathname: string,
  searchParams: Pick<URLSearchParams, "get">,
  href: string
) {
  const destination = new URL(href, "http://mrmpl.local")
  if (
    destination.pathname === "/commercial/enquiries" &&
    pathname.startsWith("/commercial/enquiries/excel-view")
  ) {
    return false
  }
  if (
    pathname.startsWith("/hr/jobs/") &&
    destination.pathname === "/hr" &&
    destination.searchParams.get("panel") === "jobsPanel"
  ) {
    return true
  }
  if (
    pathname.startsWith("/hr/candidates/") &&
    destination.pathname === "/hr" &&
    destination.searchParams.get("panel") === "candidatesPanel"
  ) {
    return true
  }
  if (
    pathname.startsWith("/hr/employees/") &&
    destination.pathname === "/hr" &&
    destination.searchParams.get("panel") === "employeeDataPanel"
  ) {
    return true
  }
  const pathMatches =
    destination.pathname === "/" || destination.pathname === "/commercial"
      ? pathname === destination.pathname
      : pathname.startsWith(destination.pathname)

  return (
    pathMatches &&
    [...destination.searchParams.entries()].every(
      ([key, value]) => searchParams.get(key) === value
    )
  )
}

/** Among sibling links whose paths nest (e.g. `/store` and `/store/stock`), only the deepest match is the active page. */
export function activeNavigationHref(
  items: readonly { href: string }[],
  pathname: string,
  searchParams: Pick<URLSearchParams, "get">
) {
  return items
    .filter(({ href }) => navigationHrefMatches(pathname, searchParams, href))
    .reduce<string | undefined>(
      (best, { href }) => (best && best.length >= href.length ? best : href),
      undefined
    )
}

export const dashboardNavigation: readonly DashboardNavigationItem[] = [
  {
    href: dashboardTabHref("productionDashboardTab"),
    icon: LayoutDashboard,
    id: "productionDashboardTab",
    subtitle: "Orders And Dispatch Dates",
    title: "Production Dashboard",
  },
  {
    href: "/dashboard/production-sessions",
    icon: FileClock,
    id: "productionSessionsTab",
    subtitle: "Start, Register, Events",
    title: "Production Sessions",
  },
  {
    href: dashboardTabHref("productionControlTab"),
    icon: ClipboardList,
    id: "productionControlTab",
    subtitle: "Priority, Route, Dispatch",
    title: "Planner Actions",
  },
  {
    href: dashboardTabHref("planningControlTab"),
    icon: Route,
    id: "planningControlTab",
    subtitle: "Route And Plan Checks",
    title: "Planning Control",
  },
  {
    href: dashboardTabHref("jobCardStatusTab"),
    icon: PackageCheck,
    id: "jobCardStatusTab",
    subtitle: "Running And Completed",
    title: "Job Cards",
  },
  {
    href: dashboardTabHref("machineDetailTab"),
    icon: Factory,
    id: "machineDetailTab",
    subtitle: "Setup Planning",
    title: "Machine Detail",
  },
  {
    href: dashboardTabHref("shopFloorStatusTab"),
    icon: Factory,
    id: "shopFloorStatusTab",
    subtitle: "Machine Queue",
    title: "Shop Floor Status",
  },
  {
    href: dashboardTabHref("shopFloorTasksTab"),
    icon: PackageCheck,
    id: "shopFloorTasksTab",
    subtitle: "Raw Material At Machine",
    title: "Shop Floor Tasks",
  },
  {
    href: dashboardTabHref("machinistTasksTab"),
    icon: Wrench,
    id: "machinistTasksTab",
    subtitle: "Pre Setting, Setting, Start",
    title: "Machinist",
  },
  {
    href: dashboardTabHref("qualityControlTasksTab"),
    icon: ShieldCheck,
    id: "qualityControlTasksTab",
    subtitle: "Inspections And Downtime",
    title: "Quality Control",
  },
  {
    href: dashboardTabHref("maintenanceTab"),
    icon: Settings2,
    id: "maintenanceTab",
    subtitle: "Scheduled And Request Work",
    title: "Mechanical",
  },

  {
    href: dashboardTabHref("dataEntryTab"),
    icon: ListChecks,
    id: "dataEntryTab",
    subtitle: "Imports And Manual Entry",
    title: "Data Entry",
  },
  {
    href: dashboardTabHref("masterTablesTab"),
    icon: Database,
    id: "masterTablesTab",
    subtitle: "Search Saved Masters",
    title: "View Records",
  },
  {
    href: "/operational-entry",
    icon: ClipboardList,
    id: "operationalEntryTab",
    subtitle: "Select An Operational Form",
    title: "Data Entry",
  },
  {
    href: "/operational-entry?view=masterTables",
    icon: Database,
    id: "operationalTablesTab",
    subtitle: "Search And Export Saved Entries",
    title: "View Records",
  },
  {
    href: dashboardTabHref("masterGapsTab"),
    icon: Database,
    id: "masterGapsTab",
    subtitle: "Missing Planning Data",
    title: "Part Readiness",
  },
  {
    href: dashboardTabHref("machineMasterTab"),
    icon: Factory,
    id: "machineMasterTab",
    subtitle: "History And Maintenance",
    title: "Machines",
  },
  {
    href: dashboardTabHref("setupChecklistMasterTab"),
    icon: ListChecks,
    id: "setupChecklistMasterTab",
    subtitle: "Setup And Maintenance",
    title: "Checklists",
  },
  {
    href: dashboardTabHref("maintenanceMastersTab"),
    icon: Settings2,
    id: "maintenanceMastersTab",
    subtitle: "Maintenance Schedules",
    title: "Maintenance Masters",
  },
  {
    href: dashboardTabHref("qualityMastersTab"),
    icon: ShieldCheck,
    id: "qualityMastersTab",
    subtitle: "Inspection Lines And Codes",
    title: "Quality Masters",
  },
]

export const machineMasterNavigation = dashboardNavigation.find(
  (item) => item.id === "machineMasterTab"
)!

const universalProductionNavigationOrder: DashboardTabId[] = [
  "productionDashboardTab",
  "machineMasterTab",
]
const universalProductionNavigationIds = new Set(
  universalProductionNavigationOrder
)

export const consolidatedProductionNavigation = [] as const

export const universalProductionNavigation = dashboardNavigation
  .filter((item) => universalProductionNavigationIds.has(item.id))
  .sort(
    (left, right) =>
      universalProductionNavigationOrder.indexOf(left.id) -
      universalProductionNavigationOrder.indexOf(right.id)
  )

const masterDataNavigationIds = new Set<DashboardTabId>([
  "dataEntryTab",
  "masterTablesTab",
])

export const masterDataNavigation = dashboardNavigation.filter((item) =>
  masterDataNavigationIds.has(item.id)
)

const operationalEntryNavigationIds = new Set<DashboardTabId>([
  "operationalEntryTab",
  "operationalTablesTab",
])

export const operationalEntryNavigation = dashboardNavigation.filter((item) =>
  operationalEntryNavigationIds.has(item.id)
)

export const productionFloorNavigation = dashboardNavigation
  .filter(
    (item) =>
      !universalProductionNavigationIds.has(item.id) &&
      ![
        "dataEntryTab",
        "masterTablesTab",
        "operationalEntryTab",
        "operationalTablesTab",
        "maintenanceTab",
        "machineMasterTab",
        "setupChecklistMasterTab",
        "maintenanceMastersTab",
        "qualityMastersTab",
      ].includes(item.id)
  )
  .sort(
    (left, right) =>
      Number(right.id === "masterGapsTab") - Number(left.id === "masterGapsTab")
  )

export const commercialNavigation = [
  {
    href: "/commercial",
    icon: LayoutDashboard,
    label: "Commercial Overview",
  },
  {
    href: "/commercial/customers",
    icon: UsersRound,
    label: "Customers",
  },
  {
    href: "/commercial/enquiries",
    icon: ClipboardList,
    label: "Enquiries",
  },
  {
    href: "/commercial/enquiries/excel-view",
    icon: FileSpreadsheet,
    label: "Excel View",
  },
  {
    href: "/commercial/pricing",
    icon: TableProperties,
    label: "Pricing",
  },
  {
    href: "/commercial/sales",
    icon: MessageSquareText,
    label: "Sales",
  },
  {
    href: "/commercial/technical-review",
    icon: Wrench,
    label: "Technical Review",
  },
  {
    href: "/commercial/design",
    icon: Factory,
    label: "Design Tasks",
  },
  {
    href: "/commercial/products",
    icon: PackageSearch,
    label: "Product Portfolio",
  },
  {
    href: "/commercial/assemblies",
    icon: Boxes,
    label: "Assembly / Bom",
  },
  {
    href: "/commercial/website-products",
    icon: Globe2,
    label: "Website Products",
  },
  {
    href: "/commercial/product-costing",
    icon: SlidersHorizontal,
    label: "Product Parameter Costing",
  },
  {
    href: "/commercial/customer-costing",
    icon: Calculator,
    label: "Customer Parameter Costing",
  },
  {
    href: "/commercial/quotes",
    icon: ScrollText,
    label: "Quote Register",
  },
  {
    href: "/commercial/orders",
    icon: ShoppingCart,
    label: "Purchase Orders",
  },
  {
    href: "/commercial/product-bulk-revision",
    icon: RefreshCcw,
    label: "Product Bulk Revision",
  },
  {
    href: "/commercial/customer-bulk-revision",
    icon: RefreshCcw,
    label: "Customer Bulk Revision",
  },
  {
    href: "/commercial/ecns",
    icon: FilePenLine,
    label: "Engineering Changes",
  },
  {
    href: "/commercial/revisions",
    icon: RefreshCcw,
    label: "Price Revisions",
  },
] as const

export const commercialMasterDataWorkspaceNavigation =
  commercialNavigation.filter(
    ({ href }) =>
      href === "/commercial/customers" ||
      href === "/commercial/website-products"
  )

export const commercialOperationalEntryNavigation = commercialNavigation.filter(
  ({ href }) => ["/commercial/enquiries", "/commercial/orders"].includes(href)
)

export const commercialCostingNavigation = commercialNavigation.filter(
  ({ href }) =>
    !commercialMasterDataWorkspaceNavigation.some(
      (item) => item.href === href
    ) &&
    !commercialOperationalEntryNavigation.some((item) => item.href === href) &&
    ![
      "/commercial",
      "/commercial/assemblies",
      "/commercial/quotes",
      "/commercial/revisions",
    ].includes(href)
)

export const commercialMasterNavigation = {
  href: "/commercial/masters",
  icon: Database,
  label: "Pricing Masters",
} as const

export const storeNavigation = [
  {
    href: "/store",
    icon: LayoutDashboard,
    label: "Store Overview",
  },
  {
    href: "/store/requests/new",
    icon: ClipboardList,
    label: "Request Item",
  },
  {
    href: "/store/requests",
    icon: ClipboardList,
    label: "Requests & Issues",
  },
  {
    href: "/store/new-item-requests",
    icon: PackageSearch,
    label: "New Item Requests",
  },
  {
    href: "/store/orders",
    icon: ShoppingCart,
    label: "Purchase Register",
  },
  {
    href: "/store/stock",
    icon: Boxes,
    label: "Stock",
  },
  {
    href: "/store/movement",
    icon: Route,
    label: "Movement",
  },
  {
    href: "/store/renewals",
    icon: RefreshCw,
    label: "Renewals",
  },
  {
    href: "/store/challans",
    icon: Truck,
    label: "Challans",
  },
] as const

export const maintenanceNavigation = [
  {
    href: "/maintenance/approval",
    icon: ShieldCheck,
    label: "Manager Approval",
  },
  {
    href: "/maintenance/requests",
    icon: ClipboardList,
    label: "All Requests",
  },
  {
    href: "/maintenance/electrical",
    icon: Settings2,
    label: "Electrical",
  },
  {
    href: "/maintenance/plumbing",
    icon: Wrench,
    label: "Plumbing",
  },
  {
    href: dashboardTabHref("maintenanceTab"),
    icon: Settings2,
    label: "Mechanical",
  },
] as const

export type StoreOrderLine = {
  itemTypeId: string
  quantity: string
  requestNumber: string
}

/** One `orderLine` search param: `itemTypeId:quantity:requestNumber`. */
export function storeOrderLineValue(line: StoreOrderLine) {
  return [line.itemTypeId, line.quantity, line.requestNumber].join(":")
}

export function storePurchaseOrderHref(line: StoreOrderLine) {
  return `/store/stock?${new URLSearchParams({
    mode: "order",
    orderLine: storeOrderLineValue(line),
  }).toString()}`
}

const hrEmployeeMasterNavigation = {
  href: "/hr?panel=employeeMasterPanel",
  icon: UsersRound,
  label: "Employee Master",
  panelId: "employeeMasterPanel",
  requiredCapability: "hr.employees.read",
} as const

export const hrMasterNavigation = [
  {
    href: "/hr?panel=mastersPanel",
    icon: Database,
    label: "Masters",
    panelId: "mastersPanel",
    requiredCapability: "hr.masters.read",
  },
  {
    href: "/hr?panel=postMasterPanel",
    icon: ClipboardList,
    label: "Job Description Templates",
    panelId: "postMasterPanel",
    requiredCapability: "hr.job_templates.read",
  },
  hrEmployeeMasterNavigation,
  {
    href: "/hr?panel=approvedPostPanel",
    icon: ListChecks,
    label: "Approved Posts",
    panelId: "approvedPostPanel",
    requiredCapability: "hr.approved_posts.read",
  },
  {
    href: "/hr?panel=combinedRolesPanel",
    icon: ListChecks,
    label: "Combined Approved Posts",
    panelId: "combinedRolesPanel",
    requiredCapability: "hr.approved_posts.read",
  },
  {
    href: "/hr?panel=candidatesPanel",
    icon: UsersRound,
    label: "Candidates",
    panelId: "candidatesPanel",
    requiredCapability: "hr.candidate_entry.read",
  },
] as const

export const hrNavigation = [
  {
    href: "/hr?panel=jobsPanel",
    icon: BriefcaseBusiness,
    label: "Job Posts",
    panelId: "jobsPanel",
    requiredCapability: "hr.jobs.read",
  },
  {
    href: "/hr?panel=employeeDataPanel",
    icon: IdCard,
    label: "Employee Data",
    panelId: "employeeDataPanel",
    requiredCapability: "hr.employees.read",
  },
  {
    href: "/hr?panel=probationRemindersPanel",
    icon: CalendarDays,
    label: "HR Tasks",
    panelId: "probationRemindersPanel",
    requiredCapability: "hr.employees.read",
  },
  {
    href: "/hr?panel=employeeAssignmentHistoryPanel",
    icon: FileClock,
    label: "Assignment History",
    panelId: "employeeAssignmentHistoryPanel",
    requiredCapability: "hr.employees.read",
  },

  {
    href: "/hr?panel=candidateSearchPanel",
    icon: PackageSearch,
    label: "Search Candidate",
    panelId: "candidateSearchPanel",
    requiredCapability: "hr.candidate_search.read",
  },
  {
    href: "/hr?panel=conversationLogsPanel",
    icon: MessageSquareText,
    label: "Conversation History",
    panelId: "conversationLogsPanel",
    requiredCapability: "hr.conversations.read",
  },
  {
    href: "/hr?panel=interviewsPanel",
    icon: CalendarDays,
    label: "Interview Schedule",
    panelId: "interviewsPanel",
    requiredCapability: "hr.interview_schedule.read",
  },
  {
    href: "/hr?panel=interviewWorkspacePanel",
    icon: ClipboardList,
    label: "Interview Workspace",
    panelId: "interviewWorkspacePanel",
    requiredCapability: "hr.interview_workspace.read",
  },
] as const

/** Salary has its own page and permission; it is not an /hr panel. */
export const hrPayrollNavigation = {
  href: "/hr/payroll",
  icon: IndianRupee,
  label: "Salary",
  requiredCapability: "hr.payroll.read",
} as const

/** Staff quarters rooms and in/out register, for HR only. */
export const hrQuartersNavigation = {
  href: "/hr/quarters",
  icon: BedDouble,
  label: "Staff Quarters",
  requiredCapability: "hr.quarters.manage",
} as const

export const hrSidebarNavigation = [
  hrNavigation[0],
  hrEmployeeMasterNavigation,
  ...hrNavigation.slice(1),
  hrPayrollNavigation,
  hrQuartersNavigation,
] as const

export const administrationNavigation = [
  {
    href: "/administration/artifacts",
    icon: Database,
    label: "Artifacts",
  },
  {
    href: "/administration/access",
    icon: ShieldCheck,
    label: "Access Administration",
  },
  {
    href: "/account/password",
    icon: KeyRound,
    label: "Password & Security",
  },
] as const
