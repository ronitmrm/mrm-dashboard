import { createStoreRepository } from "@workspace/db"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { istDateValue } from "@/lib/date-time"
import { masterCsvResponse } from "@/lib/master-data-csv"
import { storeStockRows } from "@/lib/store-stock-rows"

export const dynamic = "force-dynamic"

// Full Main Store stock register, same rows as /store/stock in view mode.
export async function GET() {
  await requireCapability("store.stock.read", "/store/stock")
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const { items, physicalUnits } = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const [items, physicalUnits] = await Promise.all([
      repository.listItemTypes(organizationId),
      repository.listStockPhysicalUnits(organizationId, "COMPANY"),
    ])
    return { items, physicalUnits }
  })().finally(() => repository.close())

  const rows = storeStockRows(items, physicalUnits)
    .filter((row) => row.actionItem || (row.physicalUnit?.isMainAccountable &&
      row.physicalUnit.status !== "SCRAPPED" && row.physicalUnit.status !== "LOST"))
    .map((row) => ({
      "Asset Code / Unit ID": row.displayedCode,
      "Asset Code": row.typeCode,
      "Asset Category": row.assetCategory,
      "Asset Subcategory": row.assetSubcategory,
      "Asset Name": row.assetName,
      "Make/Model": row.makeModel,
      Identification: row.identificationName,
      "Main Available": row.availableQuantity,
      "Company On Hand": row.companyQuantity,
      "Asset Type": row.assetType === "NON_CONSUMABLE" ? "Non Consumable" : "Consumable",
      "Company Assigned": row.assignedQuantity,
      "Unit Status": row.physicalUnit?.status ?? "",
      "Responsible Store": row.physicalUnit?.accountableStoreName ?? "",
      "Location / Holder": row.locationHolder === "—" ? "" : row.locationHolder,
      Supplier: (row.physicalUnit ? row.physicalUnit.supplierName : row.currentSupplierName) ?? "",
      "Quote / Purchase Price": (row.physicalUnit ? row.physicalUnit.unitPrice : row.currentUnitPrice) ?? "",
    }))

  return masterCsvResponse(rows, `main-store-stock-${istDateValue()}.csv`)
}
