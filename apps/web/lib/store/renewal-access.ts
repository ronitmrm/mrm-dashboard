import "server-only"

import { accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities } from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"

export const renewalCapabilities = {
  inspect: "store.asset_renewal.inspect",
  read: "store.asset_renewal.read",
} as const

/**
 * Renewal rights for one Unit ID's store:
 * handle = the die's own store team or Main Store (raise, send, receive, complete, cancel);
 * inspect = Design & Engineering sample checks.
 */
export async function readRenewalAccess(userId: string, storeCode: string | null) {
  const storeKeys = storeCode
    ? [accountableStorePermission(storeCode, "read"), accountableStorePermission(storeCode, "write")]
    : []
  const [granted, storeActions] = await Promise.all([
    listGrantedCapabilities(userId, [
      renewalCapabilities.read,
      renewalCapabilities.inspect,
      "store.stock.read",
      ...storeKeys,
    ]),
    listGrantedStoreActions(userId),
  ])
  const canInspect = granted.includes(renewalCapabilities.inspect)
  const canHandle =
    storeActions.has("store.asset_movement.write") ||
    Boolean(storeKeys[1] && granted.includes(storeKeys[1]))
  const canView =
    canInspect ||
    canHandle ||
    granted.includes(renewalCapabilities.read) ||
    granted.includes("store.stock.read") ||
    Boolean(storeKeys[0] && granted.includes(storeKeys[0]))
  return { canHandle, canInspect, canView }
}
