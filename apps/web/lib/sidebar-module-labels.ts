import { productionFloors } from "@workspace/db/production-floors"

export const sidebarModuleLabels = {
  branding: "Document Templates",
  brandKit: "Branding",
  qualityControl: "Quality Control",
  accessAdministration: "Access Administration",
  costing: "Costing",
  dashboard: "Dashboard",
  hr: "HR & Recruitment",
  machines: "Machines",
  masterData: "Master Data",
  maintenance: "Maintenance",
  operationalEntry: "Operational Entry",
  productionDashboard: "Production Dashboard",
  store: "Store",
  isoDocument: "ISO Document",
} as const

const masterDataPermissionPrefixes = [
  "pricing.customer_default_terms.",
  "pricing.customers.",
  "pricing.masters.",
  "pricing.website_products.",
  "hr.approved_posts.",
  "hr.candidate_entry.",
  "hr.candidates.assign",
  "hr.candidates.save",
  "hr.combined_roles.",
  "hr.employees.",
  "hr.job_templates.",
  "hr.masters.",
  "store.masters.",
  "quality.parameters.",
] as const

const operationalEntryPermissionPrefixes = [
  "pricing.enquiries.",
  "pricing.proforma_invoices.",
  "pricing.purchase_orders.",
  "operations.attendance.",
  "operations.training.",
] as const

function startsWithAny(permissionKey: string, prefixes: readonly string[]) {
  return prefixes.some((prefix) => permissionKey.startsWith(prefix))
}

export function sidebarModuleForPermission(
  permissionKey: string,
  storedModule: string
) {
  // Store transfers to a unit or Quality store are raised on Store > Request Item.
  if (isStoreTransferRequest(permissionKey)) return sidebarModuleLabels.store
  if (permissionKey.startsWith("iso.documents."))
    return sidebarModuleLabels.branding
  if (
    permissionKey.startsWith("iso.calibration_plan.") ||
    permissionKey.startsWith("iso.material_samples.") ||
    permissionKey.startsWith("pricing.drawing_history.")
  )
    return sidebarModuleLabels.isoDocument
  if (permissionKey.startsWith("quality.store."))
    return sidebarModuleLabels.qualityControl
  const floorStore = productionFloors.find((floor) =>
    permissionKey.startsWith(`operations.floors.${floor.code}.store.`)
  )
  if (floorStore) return floorStore.label
  if (permissionKey.startsWith("quality.control."))
    return sidebarModuleLabels.qualityControl
  if (permissionKey.startsWith("quality.rejection_register."))
    return sidebarModuleLabels.isoDocument
  if (startsWithAny(permissionKey, masterDataPermissionPrefixes)) {
    return sidebarModuleLabels.masterData
  }
  if (startsWithAny(permissionKey, operationalEntryPermissionPrefixes)) {
    return sidebarModuleLabels.operationalEntry
  }

  switch (storedModule) {
    case "branding":
      return sidebarModuleLabels.branding
    case "administration":
    case "artifacts":
      return sidebarModuleLabels.accessAdministration
    case "hr":
    case "recruitment":
      return sidebarModuleLabels.hr
    case "maintenance":
      return sidebarModuleLabels.maintenance
    case "operations":
    case "planning":
    case "quality":
      return sidebarModuleLabels.productionDashboard
    case "pricing":
      return sidebarModuleLabels.costing
    case "store":
      return sidebarModuleLabels.store
    default:
      return storedModule
  }
}

function isStoreTransferRequest(permissionKey: string) {
  return /^(quality\.store|operations\.floors\.[^.]+\.store)\.request$/.test(
    permissionKey
  )
}

export function sidebarSubmoduleForPermission(
  permissionKey: string,
  fallbackLabel: string
) {
  if (isStoreTransferRequest(permissionKey)) return "Request Item"
  // Candidate assignment sits on the HR master, next to its master rows.
  if (["hr.candidates.assign", "hr.candidates.save"].includes(permissionKey)) {
    return "Universal / HR"
  }
  if (startsWithAny(permissionKey, masterDataPermissionPrefixes)) {
    return "Data Entry"
  }
  if (startsWithAny(permissionKey, operationalEntryPermissionPrefixes)) {
    return "Data Entry"
  }

  const mappings = [
    ["iso.calibration_plan.", "Calibration Plan"],
    ["iso.material_samples.", "Raw Material Sample List"],
    ["quality.control.calibration.", "Calibration"],
    ["quality.store.", "Quality Store"],
    ["iso.documents.", "All Document Types"],
    ["quality.control.", "Rejection Entry"],
    ["quality.rejection_register.", "Rejection Register"],
    ["branding.sop.", "Controlled Documents"],
    ["branding.controlled-document.", "Controlled Documents"],
    ["branding.notice.", "Notices"],
    ["branding.policy.", "Controlled Documents"],
    ["branding.work-instruction.", "Controlled Documents"],
    ["administration.", "Access Administration"],
    ["artifacts.", "Artifacts"],
    ["pricing.dashboard.", "Commercial Overview"],
    ["pricing.pricing.", "Pricing"],
    ["pricing.products.", "Product Portfolio"],
    ["pricing.assemblies.", "Product Portfolio"],
    ["pricing.costing.", "Product Parameter Costing"],
    ["pricing.quotes.prepare", "Customer Parameter Costing"],
    ["pricing.quotes.return_to_costing", "Customer Parameter Costing"],
    ["pricing.quotes.", "Sales"],
    ["pricing.sales.", "Sales"],
    ["pricing.technical_review.", "Technical Review"],
    ["pricing.design.", "Design Tasks"],
    ["pricing.product_costing.", "Product Parameter Costing"],
    ["pricing.customer_costing.", "Customer Parameter Costing"],
    ["pricing.product_bulk_revision.", "Product Bulk Revision"],
    ["pricing.customer_bulk_revision.", "Customer Bulk Revision"],
    ["pricing.price_revisions.", "Product Bulk Revision"],
    ["pricing.ecns.", "Engineering Changes"],
    ["pricing.corrections.", "Engineering Changes"],
    ["pricing.engineering_changes.", "Engineering Changes"],
    ["pricing.drawing_history.", "Master List of Drawings"],
    ["store.overview.", "Store Overview"],
    ["store.requests.submit", "Request Item"],
    ["store.requests.", "Requests & Issues"],
    ["store.new_item_requests.", "New Item Requests"],
    ["store.purchase_register.", "Purchase Register"],
    ["store.purchase_orders.", "Purchase Register"],
    ["store.asset_movement.", "Movement"],
    ["store.receipts.", "Purchase Register"],
    ["store.asset_", "Stock"],
    ["store.stock.", "Stock"],
    ["maintenance.requests.manage", "Manager Approval"],
    ["maintenance.trade.electrical", "Electrical"],
    ["maintenance.trade.plumbing", "Plumbing"],
    ["maintenance.", "Mechanical"],
    ["hr.jobs.", "Job Posts"],
    ["hr.candidate_search.", "Search Candidate"],
    ["hr.conversations.", "Conversation History"],
    ["hr.candidates.events.", "Conversation History"],
    ["hr.candidates.applications.", "Conversation History"],
    ["hr.candidates.appointments.", "Interview Workspace"],
    ["hr.candidates.save", "Data Entry"],
    ["hr.candidates.assign", "Data Entry"],
    ["hr.interview_schedule.", "Interview Schedule"],
    ["hr.interviews.schedule", "Interview Schedule"],
    ["hr.interviews.record", "Interview Workspace"],
    ["hr.interview_workspace.", "Interview Workspace"],
    ["operations.", "Production Dashboard"],
    ["planning.", "Production Dashboard"],
    ["quality.", "Production Dashboard"],
  ] as const
  if (
    productionFloors.some((floor) =>
      permissionKey.startsWith(`operations.floors.${floor.code}.store.`)
    )
  )
    return "Store"
  return (
    mappings.find(([prefix]) => permissionKey.startsWith(prefix))?.[1] ??
    fallbackLabel
  )
}
