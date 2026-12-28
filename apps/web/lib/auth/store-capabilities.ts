import type { PageAccessDefinition } from "./page-access-types"
import { sidebarModuleLabels } from "../sidebar-module-labels"

export const storeCapabilities = {
  assetHistory: {
    read: "store.asset_history.read",
  },
  assetLifecycle: { write: "store.asset_lifecycle.write" },
  assetMaintenance: { write: "store.asset_maintenance.write" },
  assetMovement: { write: "store.asset_movement.write" },
  assetRepair: { write: "store.asset_repair.write" },
  challans: { read: "store.challans.read" },
  masters: {
    read: "store.masters.read",
  },
  masterManage: { write: "store.masters.write" },
  newItemRequests: {
    read: "store.new_item_requests.read",
  },
  newItemRequestResolve: { write: "store.new_item_requests.resolve" },
  newItemRequestSubmit: { write: "store.new_item_requests.submit" },
  overview: { read: "store.overview.read" },
  renewals: {
    read: "store.asset_renewal.read",
    write: "store.asset_renewal.inspect",
  },
  purchaseRegister: {
    read: "store.purchase_register.read",
  },
  purchaseOrderCreate: { write: "store.purchase_orders.create" },
  receiptReceive: { write: "store.receipts.receive" },
  requests: {
    read: "store.requests.read",
  },
  requestIssue: { write: "store.requests.issue" },
  requestSubmit: { write: "store.requests.submit" },
  stock: {
    read: "store.stock.read",
  },
} as const

export const storePageAccess = [
  page(
    "store.overview",
    "Store Overview",
    "/store",
    storeCapabilities.overview
  ),
  page("store.request_item", "Request Item", "/store/requests/new", {
    read: "store.requests.submit",
  }),
  page(
    "store.requests",
    "Requests & Issues",
    "/store/requests",
    storeCapabilities.requests
  ),
  page(
    "store.new_item_requests",
    "New Item Requests",
    "/store/new-item-requests",
    storeCapabilities.newItemRequests
  ),
  page(
    "store.purchase_register",
    "Purchase Register",
    "/store/orders",
    storeCapabilities.purchaseRegister
  ),
  page("store.stock", "Stock", "/store/stock", storeCapabilities.stock),
  page(
    "store.movement",
    "Movement",
    "/store/movement",
    storeCapabilities.assetHistory
  ),
  page(
    "store.renewals",
    "Renewals",
    "/store/renewals",
    storeCapabilities.renewals
  ),
  page("store.challans", "Challans", "/store/challans", storeCapabilities.challans),
  page(
    "store.asset_history",
    "Asset Movement & Maintenance History",
    "/store/assets/:assetCode",
    storeCapabilities.assetHistory,
    false
  ),
] satisfies readonly PageAccessDefinition[]

export const storeNavigationAccess = storePageAccess
  .filter(({ navigation }) => navigation)
  .map(({ href, readPermissionKey }) => [href, readPermissionKey] as const)

function page(
  id: string,
  label: string,
  href: string,
  capabilities: { read: string; write?: string },
  navigation = true,
  module = sidebarModuleLabels.store
): PageAccessDefinition {
  return {
    href,
    id,
    label,
    module,
    navigation,
    readPermissionKey: capabilities.read,
    // Pages outside the menu sit under the Stock menu item.
    ...(navigation ? {} : { submodule: "Stock" }),
    ...(capabilities.write ? { writePermissionKey: capabilities.write } : {}),
  }
}
