import "server-only"

import { productionFloors } from "@workspace/db/production-floors"

import { accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities } from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"

const storeCodes = ["MAIN", "QUALITY", ...productionFloors.map(({ code }) => code)]

/**
 * Stores whose challans a user can see, and those whose challans they can finish and add
 * signed copies to. Main Store works with every store's challans, as it does with renewals.
 */
export async function readChallanStores(userId: string) {
  const [granted, storeActions] = await Promise.all([
    listGrantedCapabilities(userId, storeCodes.flatMap((code) => [
      accountableStorePermission(code, "read"), accountableStorePermission(code, "write"),
    ])),
    listGrantedStoreActions(userId),
  ])
  const handle = storeActions.has("store.asset_movement.write")
    ? storeCodes
    : storeCodes.filter((code) => granted.includes(accountableStorePermission(code, "write")))
  const view = granted.includes(accountableStorePermission("MAIN", "read"))
    ? storeCodes
    : storeCodes.filter((code) => handle.includes(code) || granted.includes(accountableStorePermission(code, "read")))
  return { handle, view }
}
