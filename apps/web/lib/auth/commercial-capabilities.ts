import type { PageAccessDefinition } from "./page-access-types"
import { sidebarModuleLabels } from "../sidebar-module-labels"
import { masterListOfDrawings } from "../iso-documents"
import { masterCapability } from "./master-capabilities"
import {
  commercialMasterSelection,
  commercialMasterWorkspaceKind,
} from "../commercial-master-workspace"

export const commercialCapabilities = {
  corrections: {
    read: "pricing.corrections.read",
  },
  costing: {
    read: "pricing.costing.read",
  },
  customers: {
    read: "pricing.customers.read",
  },
  dashboard: { read: "pricing.dashboard.read" },
  design: {
    read: "pricing.design.read",
  },
  drawingHistory: {
    read: "pricing.drawing_history.read",
  },
  enquiries: {
    read: "pricing.enquiries.read",
  },
  masters: {
    read: "pricing.masters.read",
  },
  pricing: { read: "pricing.pricing.read" },
  products: { read: "pricing.products.read" },
  assemblies: {
    read: "pricing.assemblies.read",
  },
  purchaseOrders: {
    read: "pricing.purchase_orders.read",
  },
  quotes: {
    read: "pricing.quotes.read",
  },
  revisions: {
    read: "pricing.revisions.read",
  },
  sales: {
    read: "pricing.sales.read",
  },
  technicalReview: {
    read: "pricing.technical_review.read",
  },
  websiteProducts: {
    read: "pricing.website_products.read",
  },
} as const

export const commercialPageAccess = [
  page(
    "commercial.overview",
    "Commercial Overview",
    "/commercial",
    commercialCapabilities.dashboard
  ),
  page(
    "commercial.customers",
    "Customers",
    "/commercial/customers",
    commercialCapabilities.customers,
    sidebarModuleLabels.masterData
  ),
  page(
    "commercial.enquiries",
    "Enquiries",
    "/commercial/enquiries",
    commercialCapabilities.enquiries,
    sidebarModuleLabels.operationalEntry,
    "Data Entry"
  ),
  page(
    "commercial.enquiry_excel_view",
    "Excel View",
    "/commercial/enquiries/excel-view",
    commercialCapabilities.enquiries,
    sidebarModuleLabels.costing,
    "Excel View"
  ),
  page(
    "commercial.sales",
    "Sales",
    "/commercial/sales",
    commercialCapabilities.sales
  ),
  page(
    "commercial.technical_review",
    "Technical Review",
    "/commercial/technical-review",
    commercialCapabilities.technicalReview
  ),
  page(
    "commercial.design",
    "Design Tasks",
    "/commercial/design",
    commercialCapabilities.design
  ),
  page(
    "commercial.masters",
    "Pricing Masters",
    "/commercial/masters",
    commercialCapabilities.masters,
    sidebarModuleLabels.masterData
  ),
  page(
    "commercial.products",
    "Product Portfolio",
    "/commercial/products",
    commercialCapabilities.products
  ),
  page(
    "commercial.assemblies",
    "Assembly / BOM",
    "/commercial/assemblies",
    commercialCapabilities.assemblies,
    sidebarModuleLabels.costing,
    "Product Portfolio"
  ),
  page(
    "commercial.drawing_history",
    masterListOfDrawings.title,
    masterListOfDrawings.href,
    commercialCapabilities.drawingHistory,
    sidebarModuleLabels.isoDocument
  ),
  page(
    "commercial.website_products",
    "Website Products",
    "/commercial/website-products",
    commercialCapabilities.websiteProducts,
    sidebarModuleLabels.masterData
  ),
  page(
    "commercial.product-costing",
    "Product Parameter Costing",
    "/commercial/product-costing",
    commercialCapabilities.costing,
    sidebarModuleLabels.costing,
    "Product Parameter Costing"
  ),
  page(
    "commercial.customer-costing",
    "Customer Parameter Costing",
    "/commercial/customer-costing",
    commercialCapabilities.costing,
    sidebarModuleLabels.costing,
    "Customer Parameter Costing"
  ),
  page(
    "commercial.quotes",
    "Quote Register",
    "/commercial/quotes",
    commercialCapabilities.quotes,
    sidebarModuleLabels.costing,
    "Sales"
  ),
  page(
    "commercial.pricing",
    "Pricing",
    "/commercial/pricing",
    commercialCapabilities.pricing
  ),
  page(
    "commercial.orders",
    "Purchase Orders",
    "/commercial/orders",
    commercialCapabilities.purchaseOrders,
    sidebarModuleLabels.operationalEntry,
    "Data Entry"
  ),
  page(
    "commercial.product-bulk-revision",
    "Product Bulk Revision",
    "/commercial/product-bulk-revision",
    commercialCapabilities.revisions,
    sidebarModuleLabels.costing,
    "Product Bulk Revision"
  ),
  page(
    "commercial.customer-bulk-revision",
    "Customer Bulk Revision",
    "/commercial/customer-bulk-revision",
    commercialCapabilities.revisions,
    sidebarModuleLabels.costing,
    "Customer Bulk Revision"
  ),
  page(
    "commercial.ecns",
    "Engineering Change Notes",
    "/commercial/ecns",
    commercialCapabilities.revisions,
    sidebarModuleLabels.costing,
    "Engineering Changes"
  ),
  page(
    "commercial.revisions",
    "Price Revisions",
    "/commercial/revisions",
    commercialCapabilities.revisions,
    sidebarModuleLabels.costing,
    "Product Bulk Revision"
  ),
] satisfies readonly PageAccessDefinition[]

export const commercialNavigationAccess = commercialPageAccess.map(
  ({ href, readPermissionKey }) => {
    const master =
      href === "/commercial/customers"
        ? "commercial_customers"
        : href === "/commercial/website-products"
          ? "commercial_website_products"
          : href === "/commercial/masters"
            ? commercialMasterWorkspaceKind(commercialMasterSelection())
            : null
    return [
      href,
      master ? masterCapability(master, "read") : readPermissionKey,
    ] as const
  }
)

function page(
  id: string,
  label: string,
  href: string,
  capabilities: { read: string; write?: string },
  module: string = sidebarModuleLabels.costing,
  submodule?: string
): PageAccessDefinition {
  return {
    href,
    id,
    label,
    module,
    navigation: true,
    readPermissionKey: capabilities.read,
    ...(submodule ? { submodule } : {}),
    ...(capabilities.write ? { writePermissionKey: capabilities.write } : {}),
  }
}
