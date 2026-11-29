import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { accountableStoreHref, accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { masterCsvResponse } from "@/lib/master-data-csv"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

export const dynamic = "force-dynamic"

// Unit IDs this Store is responsible for; users fill vendor_code (or RETURN).
export async function GET(request: Request) {
  const storeCode = new URL(request.url).searchParams.get("store") ?? "MAIN"
  await requireCapability(accountableStorePermission(storeCode, "read"),
    storeCode === "MAIN" ? "/store/stock" : accountableStoreHref(storeCode))
  const store = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
  const organizationId = await store.organizationIdForCode("MRMPL").finally(() => store.close())
  const workspace = await createDepartmentStoreRepository({ pool: getWebPostgresPool() })
    .listStoreWorkspace({ organizationId, storeCode })
  return masterCsvResponse(
    workspace.assets
      .filter((asset) => asset.status !== "SCRAPPED" && asset.status !== "LOST" && !asset.inGaugeSet)
      .map((asset) => ({
        unit_id: asset.assetCode,
        asset_name: asset.assetName,
        now_with: asset.assignedLocation || asset.holderName || asset.holderType,
        vendor_code: "",
        note: "",
      })),
    `${workspace.store.code.toLowerCase()}-vendor-movements.csv`,
    ["unit_id", "asset_name", "now_with", "vendor_code", "note"]
  )
}
