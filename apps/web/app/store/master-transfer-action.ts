"use server"

import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"
import { createStoreRepository } from "@workspace/db"
import { storeUnitValue } from "@/lib/store-units"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { withCsvImportTransaction } from "@/lib/csv-import-transaction"
import { csvDateValue } from "@/lib/csv-date"

import {
  csvValue,
  readMasterCsv,
  type MasterCsvRow,
} from "@/lib/master-data-csv"
import {
  normalizeStoreMasterKey,
  type StoreMasterKey,
} from "@/lib/store-master-selection"
import { masterCapability } from "@/lib/auth/master-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"

import {
  createStoreAssetCategoryAction,
  createStoreAssetNameAction,
  createStoreAssetSubcategoryAction,
  createStoreItemTypeAction,
  createStoreLocationAction,
  createStoreMakeModelAction,
  createStoreSupplierAction,
  createStoreSupplierPriceAction,
  createStoreVendorAction,
  saveStoreBillToCompanyAction,
  updateStoreUnitIdentificationsAction,
} from "./actions"

function form(row: MasterCsvRow, fields: Record<string, string[]>) {
  const formData = new FormData()
  for (const [field, aliases] of Object.entries(fields)) {
    formData.set(field, csvValue(row, field, ...aliases))
  }
  return formData
}

export async function importStoreMasterCsvAction(formData: FormData) {
  const master = normalizeStoreMasterKey(formData.get("store_master"))
  await requireCapability(masterCapability(master, "import"), "/masters")
  let rowNumber = 2
  try {
    const rows = await readMasterCsv(formData.get("master_csv_file"))
    if (master === "ITEM_TYPE") {
      const codes = new Set<string>()
      for (const [index, row] of rows.entries()) {
        rowNumber = index + 2
        const code = csvValue(row, "asset_code", "type_code").toLowerCase()
        if (!code) continue
        if (codes.has(code)) throw new Error(`Asset Code "${code}" occurs more than once.`)
        codes.add(code)
      }
    }
    await withCsvImportTransaction(async () => {
      if (master === "ITEM_TYPE" && rows.some((row) => csvValue(row, "unit_id"))) {
        const units = new Map<string, { identification: string; unitId: string; row: number }>()
        for (const [index, row] of rows.entries()) {
          rowNumber = index + 2
          const unitId = csvValue(row, "unit_id")
          const identification = csvValue(row, "identification", "identification_name")
          if (!unitId) throw new Error("Unit ID is required on every row of a Unit ID file.")
          if (!identification) throw new Error(`Identification is required for Unit ID "${unitId}".`)
          if (units.has(unitId.toLowerCase())) throw new Error(`Unit ID "${unitId}" occurs more than once.`)
          units.set(unitId.toLowerCase(), { identification, unitId, row: rowNumber })
        }
        const { missingUnitIds } = await updateStoreUnitIdentificationsAction(
          [...units.values()].map(({ identification, unitId }) => ({ identification, unitId }))
        )
        const missing = missingUnitIds[0]
        if (missing) {
          rowNumber = units.get(missing.toLowerCase())!.row
          throw new Error(`Unit ID "${missing}" was not found.`)
        }
        return
      }
      const references = await readReferences(master)
      let updates = 0
      for (const [index, row] of rows.entries()) {
        rowNumber = index + 2
        const resolved = resolveReferences(master, row, references)
        if (!resolved) continue
        if (master === "ITEM_TYPE" && resolved.master_id && ++updates > 100) {
          throw new Error("Change at most 100 existing Asset Codes per upload.")
        }
        const result = await importRow(master, resolved, rowNumber)
        if (result && "error" in result) throw new Error(result.error)
      }
    })
  } catch (error) {
    unstable_rethrow(error)
    const message = error instanceof Error ? error.message : "Import failed."
    return {
      error: `${message.startsWith("CSV row ") ? "" : `Row ${rowNumber}: `}${message} No rows were imported. Correct the file and upload it again.`,
    }
  }
  revalidatePath("/store/masters")
  revalidatePath("/store/stock")
  revalidatePath("/store/assets", "layout")
  revalidatePath("/masters/store/existing-stock")
  revalidatePath("/")
}

async function readReferences(master: StoreMasterKey) {
  if (!["ITEM_TYPE", "SUBCATEGORY", "ASSET_NAME", "MAKE_MODEL", "SUPPLIER_PRICE"].includes(master)) return null
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    if (master === "SUPPLIER_PRICE") {
      const [suppliers, items] = await Promise.all([
        repository.listSuppliers(organizationId),
        repository.listItemTypes(organizationId),
      ])
      return { kind: "prices" as const, suppliers, items }
    }
    return { kind: "classification" as const,
      ...await repository.listAssetClassificationMasters(organizationId),
      items: master === "ITEM_TYPE" ? await repository.listItemTypes(organizationId) : [],
    }
  } finally {
    await repository.close()
  }
}

function referenceId(
  value: string,
  options: { id: string; name: string; code?: string }[],
  label: string
) {
  const normalized = value.trim().toLowerCase()
  if (!normalized) throw new Error(`${label} is required.`)
  const matches = options.filter(
    (option) => option.id.toLowerCase() === normalized || option.name.trim().toLowerCase() === normalized || option.code?.toLowerCase() === normalized
  )
  if (matches.length !== 1) {
    throw new Error(
      matches.length
        ? `${label} "${value}" is ambiguous. Specify its parent Category, unique code, or master ID.`
        : `${label} "${value}" was not found in the selected master records. Check the name/code and parent classification.`
    )
  }
  return matches[0]!.id
}

function resolveReferences(
  master: StoreMasterKey,
  row: MasterCsvRow,
  masters: Awaited<ReturnType<typeof readReferences>>
) {
  if (!masters) return row
  if (masters.kind === "prices") {
    return {
      ...row,
      supplier_id: referenceId(
        csvValue(row, "supplier", "supplier_name", "supplier_code", "supplier_id"),
        masters.suppliers,
        "Supplier"
      ),
      item_type_id: referenceId(
        csvValue(row, "store_item", "asset_code", "item_code", "item_type_id"),
        masters.items.map((item) => ({ id: item.id, name: item.typeCode })),
        "Asset Code"
      ),
    }
  }
  if (master === "MAKE_MODEL") return row
  if (master === "ITEM_TYPE") {
    const code = csvValue(row, "asset_code", "type_code")
    if (code) {
      const item = masters.items.find(item => item.typeCode.toLowerCase() === code.toLowerCase())
      if (!item) throw new Error(`Asset Code "${code}" was not found. Existing-code updates never create another item.`)
      const assetName = csvValue(row, "asset_name", "asset_name_id")
      const assetNameId = !assetName || assetName.toLowerCase() === item.assetName.trim().toLowerCase()
        ? item.assetNameId
        : referenceId(assetName,
          masters.assetNames.filter(name => name.subcategoryId === item.assetSubcategoryId), "Asset Name in the current Subcategory")
      // A blank Identification keeps the saved one; clearing it is done with Edit.
      const identificationName = csvValue(row, "identification", "identification_name") || item.identificationName
      // Unchanged rows are skipped so the full downloaded list can be uploaded back.
      if (assetNameId === item.assetNameId && identificationName === item.identificationName) return null
      return {
        master_id: item.id,
        asset_category_id: item.assetCategoryId,
        asset_subcategory_id: item.assetSubcategoryId,
        asset_name_id: assetNameId,
        asset_type: item.assetType,
        identification_name: identificationName,
        make_model_id: item.makeModelId,
        minimum_stock: item.minimumStock,
        model_number: item.modelNumber ?? "",
        rated_load: item.ratedLoad ?? "",
        unit: item.unit,
      }
    }
    row = { ...row, master_id: "" }
  }
  const category = csvValue(row, "asset_category", "asset_category_name", "category", "asset_category_id", "category_id")
  if (master === "ASSET_NAME") {
    const categoryId = category ? referenceId(category, masters.categories, "Asset Category") : null
    return {
      ...row,
      asset_subcategory_id: referenceId(
        csvValue(row, "asset_subcategory", "asset_subcategory_name", "subcategory", "asset_subcategory_id", "subcategory_id"),
        masters.subcategories.filter((option) => !categoryId || option.categoryId === categoryId),
        "Asset Subcategory"
      ),
    }
  }
  const categoryId = referenceId(
    category,
    masters.categories,
    "Asset Category"
  )
  if (master === "SUBCATEGORY") return { ...row, asset_category_id: categoryId }
  const subcategoryId = referenceId(
    csvValue(row, "asset_subcategory", "asset_subcategory_name", "subcategory", "asset_subcategory_id"),
    masters.subcategories.filter((option) => option.categoryId === categoryId),
    "Asset Subcategory"
  )
  const assetNameId = referenceId(
    csvValue(row, "asset_name", "asset_name_id"),
    masters.assetNames.filter((option) => option.subcategoryId === subcategoryId),
    "Asset Name"
  )
  return {
    ...row,
    asset_category_id: categoryId,
    asset_subcategory_id: subcategoryId,
    asset_name_id: assetNameId,
    make_model_id: referenceId(
      csvValue(row, "make_model", "make_model_id", "model_number", "model") || "Unspecified",
      masters.makeModels,
      "Make/Model"
    ),
  }
}

function storePriceTypeValue(value: string) {
  const text = value.toLowerCase()
  if (text === "renewal") return "RENEWAL"
  if (!text || text === "new purchase" || text === "purchase") return "PURCHASE"
  throw new Error(`Price For "${value}" must be Renewal or New purchase.`)
}

async function importRow(master: StoreMasterKey, row: MasterCsvRow, rowNumber: number) {
  switch (master) {
    case "CATEGORY":
      return createStoreAssetCategoryAction(
        form(row, { asset_category_name: ["name", "category"] })
      )
    case "SUBCATEGORY":
      return createStoreAssetSubcategoryAction(
        form(row, {
          asset_category_id: ["category_id"],
          asset_subcategory_name: ["name", "subcategory", "asset_subcategory"],
        })
      )
    case "ASSET_NAME":
      return createStoreAssetNameAction(
        form(row, {
          asset_name: ["name"],
          asset_subcategory_id: ["subcategory_id"],
        })
      )
    case "MAKE_MODEL":
      return createStoreMakeModelAction(
        form(row, { make_model: ["name", "model", "make"] })
      )
    case "LOCATION":
      return createStoreLocationAction(
        form({ ...row, location_type: csvValue(row, "location_type", "type").toUpperCase() }, {
          location_code: ["code"],
          location_name: ["name"],
          location_type: ["type"],
          store_code: ["accountable_store_code"],
        })
      )
    case "SUPPLIER":
      return createStoreSupplierAction(
        form(row, {
          contact_details: [],
          gst_number: [],
          supplier_address: ["address"],
          supplier_email: ["email"],
          supplier_name: ["name"],
        })
      )
    case "SUPPLIER_PRICE":
      return createStoreSupplierPriceAction(
        form(
          {
            ...row,
            price_type: storePriceTypeValue(csvValue(row, "price_for", "price_type")),
            valid_from: csvDateValue(
              csvValue(row, "effective_from", "valid_from"),
              rowNumber,
              "Valid From"
            ),
          },
          {
            item_type_id: [],
            price_type: [],
            quote_reference: [],
            supplier_id: [],
            unit_price: [],
            valid_from: [],
          }
        )
      )
    case "VENDOR":
      return createStoreVendorAction(
        form(row, {
          contact_details: [],
          gst_number: [],
          vendor_address: ["address"],
          vendor_code: ["code"],
          vendor_name: ["name"],
        })
      )
    case "BILL_TO":
      return saveStoreBillToCompanyAction(
        form(row, {
          bill_to_address: ["address"],
          bill_to_gst_number: ["gst_number"],
          bill_to_name: ["name"],
        })
      )
    case "ITEM_TYPE":
      return createStoreItemTypeAction(
        form(
          {
            ...row,
            unit: storeUnitValue(csvValue(row, "unit")),
            asset_type: csvValue(row, "asset_type")
              .toUpperCase()
              .replace(/[\s-]+/g, "_"),
          },
          {
            master_id: [],
            asset_category_id: [],
            asset_name_id: [],
            asset_subcategory_id: [],
            asset_type: [],
            identification_name: ["name", "identification"],
            make_model_id: [],
            minimum_stock: [],
            model_number: ["model"],
            rated_load: ["rated_load_capacity", "rated_load"],
            unit: [],
          }
        )
      )
  }
}
