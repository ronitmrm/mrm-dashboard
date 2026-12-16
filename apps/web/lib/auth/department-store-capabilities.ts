import { productionFloors, type ProductionFloorCode } from "@workspace/db/production-floors"

import { productionStoreNavigation } from "../unified-navigation"
import type { PageAccessDefinition } from "./page-access-types"

/** `request` asks Main Store for stock; `raise_request` adds to this store's own request list. */
export type StoreAccess = "read" | "write" | "request" | "record_use" | "record_loss" | "raise_request"

export function departmentStoreCapability(floor: ProductionFloorCode, access: StoreAccess) {
  return `operations.floors.${floor}.store.${access}`
}

export function departmentStoreHref(floor: ProductionFloorCode) {
  return `/production-store/${floor}`
}

export function accountableStorePermission(storeCode: string, access: StoreAccess) {
  if (storeCode === "MAIN") {
    if (access === "record_use" || access === "record_loss" || access === "raise_request") {
      throw new Error("Main Store has no floor-only permissions.")
    }
    return access === "read" ? "store.stock.read"
      : access === "request" ? "store.requests.submit" : "store.asset_movement.write"
  }
  if (storeCode === "QUALITY") return `quality.store.${access}`
  const floor = productionFloors.find(({ code }) => code === storeCode)
  if (!floor) throw new Error("Accountable Store is invalid.")
  return departmentStoreCapability(floor.code, access)
}

export function accountableStoreHref(storeCode: string) {
  if (storeCode === "MAIN") return "/store/movement"
  if (storeCode === "QUALITY") return "/quality-control/store"
  const floor = productionFloors.find(({ code }) => code === storeCode)
  if (!floor) throw new Error("Accountable Store is invalid.")
  return departmentStoreHref(floor.code)
}

export const departmentStoreWriteButtons =
  "Transfer consumable stock / Set storage location / Transfer Unit ID responsibility / Record use / Record Unit ID loss / Make Repair PO / Upload Locations CSV / Mark request Ordered or Cancelled"

export const departmentStorePageAccess = productionFloors.map((floor) => ({
  href: departmentStoreHref(floor.code),
  id: `production.${floor.code}.store`,
  label: "Store",
  module: floor.label,
  navigation: true,
  readPermissionKey: departmentStoreCapability(floor.code, "read"),
  writePermissionKey: departmentStoreCapability(floor.code, "write"),
  writeActionLabel: departmentStoreWriteButtons,
  screens: productionStoreNavigation.map(({ label }) => label),
  // One permission opens all three store menu items.
  submodule: productionStoreNavigation.map(({ label }) => label).join(" / "),
})) satisfies PageAccessDefinition[]
