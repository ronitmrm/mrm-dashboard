import { createStoreRepository } from "@workspace/db"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { masterCsvResponse } from "@/lib/master-data-csv"
import { normalizeStoreMasterKey } from "@/lib/store-master-selection"
import { masterCapability } from "@/lib/auth/master-capabilities"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const master = normalizeStoreMasterKey(
    new URL(request.url).searchParams.get("storeMaster")
  )
  await requireCapability(masterCapability(master, "read"), "/store/masters")
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    if (master === "CATEGORY") {
      const rows = (
        await repository.listAssetClassificationMasters(organizationId)
      ).categories
      return masterCsvResponse(
        rows.map((row) => ({ Name: row.name })),
        "store-category-master.csv"
      )
    }
    if (master === "SUBCATEGORY") {
      const rows = (
        await repository.listAssetClassificationMasters(organizationId)
      ).subcategories
      return masterCsvResponse(
        rows.map((row) => ({
          Category: row.categoryName,
          Name: row.name,
        })),
        "store-subcategory-master.csv"
      )
    }
    if (master === "ASSET_NAME") {
      const rows = (
        await repository.listAssetClassificationMasters(organizationId)
      ).assetNames
      return masterCsvResponse(
        rows.map((row) => ({
          Category: row.categoryName,
          Subcategory: row.subcategoryName,
          Name: row.name,
        })),
        "store-asset-name-master.csv"
      )
    }
    if (master === "MAKE_MODEL") {
      const rows = (
        await repository.listAssetClassificationMasters(organizationId)
      ).makeModels
      return masterCsvResponse(
        rows.map((row) => ({ Name: row.name })),
        "store-make-model-master.csv"
      )
    }
    if (master === "LOCATION") {
      const rows = await repository.listLocations(organizationId, { allStores: true })
      return masterCsvResponse(
        rows.map((row) => ({
          Code: row.code,
          Name: row.name,
          Type: row.locationType,
          Store_Code: row.storeCode,
        })),
        "store-location-master.csv"
      )
    }
    if (master === "SUPPLIER") {
      const rows = await repository.listSuppliers(organizationId)
      return masterCsvResponse(
        rows.map((row) => ({
          Code: row.code,
          Name: row.name,
          "GST Number": row.gstNumber,
          Email: row.email,
          "Contact Details": row.contactDetails,
          Address: row.address,
        })),
        "store-supplier-master.csv"
      )
    }
    if (master === "SUPPLIER_PRICE") {
      const rows = await repository.listSupplierPrices(organizationId)
      return masterCsvResponse(
        rows.map((row) => ({
          "Asset Code": row.typeCode,
          Supplier: row.supplierName,
          "Price For": row.priceType === "RENEWAL" ? "Renewal" : "New purchase",
          "Unit Price": row.unitPrice,
          "Valid From": row.validFrom,
          "Quote Reference": row.quoteReference,
        })),
        "store-supplier-price-master.csv"
      )
    }
    if (master === "VENDOR") {
      const rows = await repository.listVendors(organizationId)
      return masterCsvResponse(
        rows.map((row) => ({
          Code: row.code,
          Name: row.name,
          "GST Number": row.gstNumber,
          "Contact Details": row.contactDetails,
          Address: row.address,
        })),
        "store-vendor-master.csv"
      )
    }
    if (master === "BILL_TO") {
      const rows = await repository.listBillToCompanies(organizationId)
      return masterCsvResponse(
        rows.map((row) => ({
          Name: row.name,
          "GST Number": row.gstNumber,
          Address: row.address,
          Default: row.isDefault ? "Yes" : "No",
        })),
        "store-bill-to-company-master.csv"
      )
    }
    const rows = await repository.listItemTypes(organizationId)
    return masterCsvResponse(
      rows.map((row) => ({
        "Asset Code": row.typeCode,
        "Asset Category": row.assetCategory,
        "Asset Subcategory": row.assetSubcategory,
        "Asset Name": row.assetName,
        "Make/Model": row.makeModel,
        "Asset Type": row.assetType,
        Identification: row.identificationName,
        "Rated Load / Capacity": row.ratedLoad,
        "Drawing Number": row.drawingNumber,
        Unit: row.unit,
        "Minimum Stock": row.minimumStock,
      })),
      "store-item-type-master.csv"
    )
  } finally {
    await repository.close()
  }
}
