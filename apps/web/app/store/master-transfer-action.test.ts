import { beforeEach, expect, test, vi } from "vitest"

const { save, saveUnits } = vi.hoisted(() => ({
  saveUnits: vi.fn(async (units: { unitId: string }[]) => ({
    missingUnitIds: units.map((unit) => unit.unitId).filter((id) => id.startsWith("NC9")),
  })),
  save: vi.fn<(data: FormData) => Promise<void | { error: string }>>(),
}))
vi.mock("@/lib/master-data-csv", () => import("../../lib/master-data-csv"))
vi.mock("@/lib/csv-date", () => import("../../lib/csv-date"))
vi.mock("@/lib/store-master-selection", () => import("../../lib/store-master-selection"))
vi.mock("@/lib/store-units", () => import("../../lib/store-units"))
vi.mock("@/lib/auth/master-capabilities", () => ({ masterCapability: () => "store.import" }))
vi.mock("@/lib/auth/auth", () => ({ readAuthEnvironment: () => ({ connectionString: "test" }) }))
vi.mock("@/lib/csv-import-transaction", () => ({
  withCsvImportTransaction: (operation: () => Promise<unknown>) => operation(),
}))
vi.mock("@workspace/db", () => ({
  createStoreRepository: () => ({
    organizationIdForCode: async () => "organization",
    close: async () => {},
    listSuppliers: async () => [{ id: "supplier-id", name: "Tool Supplier", code: "SUP-001" }],
    listItemTypes: async () => ["NC001", "NC002"].map((typeCode, index) => ({
      id: index ? "item-two" : "item-id", typeCode, assetCategoryId: "category-id",
      assetSubcategoryId: "subcategory-id", assetType: "NON_CONSUMABLE", identificationName: "Keep identification",
      assetName: "Fixture", assetNameId: "name-id",
      makeModelId: "appm11-id", minimumStock: "2", modelNumber: "Keep model", ratedLoad: "10 kg", unit: "No.",
    })),
    listAssetClassificationMasters: async () => ({
      categories: [{ id: "category-id", name: "Production Tooling" }],
      subcategories: [
        { id: "subcategory-id", categoryId: "category-id", name: "Tools" },
        { id: "other-subcategory", categoryId: "other-category", name: "Tools" },
      ],
      assetNames: [
        { id: "new-name-one", subcategoryId: "subcategory-id", name: "Main Die" },
        { id: "new-name-two", subcategoryId: "subcategory-id", name: "Trimming Punch" },
        { id: "other-name-id", subcategoryId: "other-subcategory", name: "Fixture" },
        { id: "name-id", subcategoryId: "subcategory-id", name: "Fixture" },
      ],
      makeModels: [
        { id: "unspecified-id", name: "Unspecified" },
        { id: "appm11-id", name: "APPM 11" },
      ],
    }),
  }),
}))
vi.mock("./actions", () => ({
  createStoreAssetCategoryAction: save,
  createStoreAssetNameAction: save,
  createStoreAssetSubcategoryAction: save,
  createStoreItemTypeAction: save,
  createStoreMakeModelAction: save,
  createStoreLocationAction: save,
  createStoreSupplierAction: save,
  createStoreSupplierPriceAction: save,
  createStoreVendorAction: save,
  saveStoreBillToCompanyAction: save,
  updateStoreUnitIdentificationsAction: saveUnits,
}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn() }))
vi.mock("@/lib/auth/require-capability", () => ({ requireCapability: vi.fn() }))

import { importStoreMasterCsvAction } from "./master-transfer-action"

function upload(rows: string) {
  const data = new FormData()
  data.set("store_master", "ITEM_TYPE")
  data.set(
    "master_csv_file",
    new File([`asset_category_id,asset_subcategory_id,asset_name_id,asset_type,identification_name\n${rows.split("\n").map((row) => `Production Tooling,Tools,Fixture,${row}`).join("\n")}`], "items.csv", {
      type: "text/csv",
    })
  )
  return data
}

beforeEach(() => save.mockReset())

test("updates different Asset Names by existing code while preserving item details", async () => {
  expect(await importCsv("ITEM_TYPE", "Asset Code,Asset Name,Make/Model,Unit\nNC001,Main Die,Changed,kg\nNC002,Trimming Punch,Changed,kg")).toBeUndefined()
  expect(save.mock.calls.map(([data]) => [data.get("master_id"), data.get("asset_name_id")])).toEqual([
    ["item-id", "new-name-one"], ["item-two", "new-name-two"],
  ])
  expect(save.mock.calls[0]?.[0].get("make_model_id")).toBe("appm11-id")
  expect(save.mock.calls[0]?.[0].get("unit")).toBe("No.")
  expect(save.mock.calls[0]?.[0].get("identification_name")).toBe("Keep identification")
})

test("updates Identification by existing code and skips unchanged rows", async () => {
  expect(await importCsv("ITEM_TYPE", "Asset Code,Asset Name,Identification\nNC001,Fixture,100 mm\nNC002,Fixture,")).toBeUndefined()
  expect(save.mock.calls.map(([data]) => [data.get("master_id"), data.get("asset_name_id"), data.get("identification_name")]))
    .toEqual([["item-id", "name-id", "100 mm"]])
})

test("rejects unknown or repeated Asset Codes without creating another item", async () => {
  expect((await importCsv("ITEM_TYPE", "Asset Code,Asset Name\nNC999,Main Die"))?.error).toContain("was not found")
  expect(save).not.toHaveBeenCalled()
  expect((await importCsv("ITEM_TYPE", "Asset Code,Asset Name\nNC001,Main Die\nnc001,Trimming Punch"))?.error).toContain("more than once")
  expect(save).not.toHaveBeenCalled()
})

test("sets Identification on single pieces by Unit ID and refuses an unknown one", async () => {
  expect(await importCsv("ITEM_TYPE", "Unit ID,Identification\nNC001-0001,M36\nNC001-0002,M64")).toBeUndefined()
  expect(saveUnits.mock.lastCall?.[0]).toEqual([
    { identification: "M36", unitId: "NC001-0001" }, { identification: "M64", unitId: "NC001-0002" },
  ])
  expect((await importCsv("ITEM_TYPE", "Unit ID,Identification\nNC001-0001,M36\nNC999-0001,M64"))?.error)
    .toContain('Row 3: Unit ID "NC999-0001" was not found')
  expect(save).not.toHaveBeenCalled()
})

async function importCsv(master: string, csv: string) {
  const data = new FormData()
  data.set("store_master", master)
  data.set("master_csv_file", new File([csv], "master.csv"))
  return importStoreMasterCsvAction(data)
}

test("resolves readable references across Store master CSVs and form labels", async () => {
  expect(await importCsv("SUBCATEGORY", "asset_category,asset_subcategory_name\nproduction tooling,Fixtures")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("asset_category_id")).toBe("category-id")
  expect(await importCsv("ASSET_NAME", "asset_name,asset_category,asset_subcategory\nNew Fixture,Production Tooling,Tools")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("asset_subcategory_id")).toBe("subcategory-id")
  expect(await importCsv("SUPPLIER_PRICE", "supplier,asset_code,unit_price,valid_from\nTool Supplier,NC001,100,20-09-2026\nSUP-001,NC001,110,21-09-2026")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("supplier_id")).toBe("supplier-id")
  expect(save.mock.lastCall?.[0].get("item_type_id")).toBe("item-id")
  expect(await importCsv("LOCATION", "location_code,location_name,location_type\nSTR,Main Store,Store")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("location_type")).toBe("STORE")
  expect(await importCsv("ITEM_TYPE", "asset_category,asset_subcategory,asset_name,asset_type,unit\nProduction Tooling,Tools,Fixture,Non Consumable,Number (No.)")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("unit")).toBe("No.")
  expect(save.mock.lastCall?.[0].get("make_model_id")).toBe("unspecified-id")
  expect(await importCsv("ITEM_TYPE", "asset_category,asset_subcategory,asset_name,make_model,asset_type,unit\nProduction Tooling,Tools,Fixture,APPM 11,Non Consumable,No.")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("make_model_id")).toBe("appm11-id")
  expect(await importCsv("ITEM_TYPE", "asset_category,asset_subcategory,asset_name,make,asset_type,unit,applicable_item_code\nProduction Tooling,Tools,Fixture,Kaishan,Non Consumable,No.,M100")).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("make_model_id")).toBe("unspecified-id")
  expect(save.mock.lastCall?.[0].has("manufacturer_make")).toBe(false)
  expect(save.mock.lastCall?.[0].has("applicable_item_code")).toBe(false)
})

test("normalizes day-first Supplier Price dates before saving", async () => {
  save.mockImplementationOnce(async (data) => {
    if (data.get("valid_from") !== "2026-09-19") {
      return { error: 'date/time field value out of range: "19-09-2026"' }
    }
  })

  const result = await importCsv(
    "SUPPLIER_PRICE",
    "supplier,asset_code,unit_price,valid_from\nTool Supplier,NC001,100,19-09-2026"
  )

  expect(result).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("valid_from")).toBe("2026-09-19")
})

test("imports Supplier Price CSV using the visible form labels", async () => {
  const result = await importCsv(
    "SUPPLIER_PRICE",
    "Store Item,Supplier,Unit Price,Effective From,Quote Reference\nNC001,Tool Supplier,100,19-09-2026,QUOTE-001"
  )

  expect(result).toBeUndefined()
  expect(save.mock.lastCall?.[0].get("item_type_id")).toBe("item-id")
  expect(save.mock.lastCall?.[0].get("supplier_id")).toBe("supplier-id")
  expect(save.mock.lastCall?.[0].get("valid_from")).toBe("2026-09-19")
  expect(save.mock.lastCall?.[0].get("quote_reference")).toBe("QUOTE-001")
})

test("saves a Supplier Price as renewal or purchase from the Price For column", async () => {
  expect(await importCsv("SUPPLIER_PRICE", "Asset Code,Supplier,Price For,Unit Price\nNC001,Tool Supplier,Renewal,100\nNC002,Tool Supplier,New purchase,200")).toBeUndefined()
  expect(save.mock.calls.map(([data]) => data.get("price_type"))).toEqual(["RENEWAL", "PURCHASE"])
  expect(await importCsv("SUPPLIER_PRICE", "Asset Code,Supplier,Price For,Unit Price\nNC001,Tool Supplier,Renewl,100")).toMatchObject({ error: expect.stringContaining("Price For") })
})

test("rejects invalid calendar dates before saving any supplier prices", async () => {
  const result = await importCsv(
    "SUPPLIER_PRICE",
    "supplier,asset_code,unit_price,valid_from\nTool Supplier,NC001,100,19-09-2026\nTool Supplier,NC001,110,31-02-2026"
  )
  expect(result?.error).toContain('CSV row 3: valid_from "31-02-2026" must be a valid date in DD-MM-YYYY')
  expect(save).not.toHaveBeenCalled()
})

test("rejects an ambiguous Subcategory without choosing a parent arbitrarily", async () => {
  const result = await importCsv("ASSET_NAME", "asset_name,asset_subcategory_id\nNew Fixture,Tools")
  expect(result?.error).toContain('Row 2: Asset Subcategory "Tools" is ambiguous.')
  expect(save).not.toHaveBeenCalled()
})

test("imports readable classification and Asset Type labels using canonical form values", async () => {
  await importStoreMasterCsvAction(
    upload("Non Consumable,Chair\nConsumable,Oil")
  )
  expect(
    save.mock.calls.map(([data]) => data.get("asset_type"))
  ).toEqual(["NON_CONSUMABLE", "CONSUMABLE"])
  expect(save.mock.calls[0]?.[0].get("asset_category_id")).toBe("category-id")
  expect(save.mock.calls[0]?.[0].get("asset_subcategory_id")).toBe("subcategory-id")
  expect(save.mock.calls[0]?.[0].get("asset_name_id")).toBe("name-id")
})

test("rejects an unknown classification before saving the row", async () => {
  const data = upload("Non Consumable,")
  data.set("master_csv_file", new File([
    "asset_category,asset_subcategory,asset_name,asset_type\nProduction Tooling,Missing,Fixture,Non Consumable",
  ], "items.csv"))
  const result = await importStoreMasterCsvAction(data)
  expect(result?.error).toContain('Row 2: Asset Subcategory "Missing" was not found')
  expect(save).not.toHaveBeenCalled()
})

test("reports a rejected row with whole-file retry feedback", async () => {
  save
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ error: "This entry already exists." })
  const result = await importStoreMasterCsvAction(
    upload("Non Consumable,Chair\nNon Consumable,Chair\nConsumable,Oil")
  )
  expect(result?.error).toBe(
    "Row 3: This entry already exists. No rows were imported. Correct the file and upload it again."
  )
  expect(save).toHaveBeenCalledTimes(2)
})
