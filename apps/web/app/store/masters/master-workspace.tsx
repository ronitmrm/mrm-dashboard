"use client"

import { MasterEntryForm } from "@/components/master-entry-form"

import { useState } from "react"
import { useMasterAccess } from "@/components/master-access-provider"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Pencil, Trash2 } from "lucide-react"
import { Button } from "@workspace/ui/components/button"
import { StatusBadge } from "@workspace/ui/components/badge"
import { StandardState } from "@workspace/ui/components/standard-state"
import { FormGrid, MetricSummary } from "@/components/ui/golden-patterns"
import {
 SectionCard,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import {
 OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { storeAssetWorkspaceHref } from "@/lib/store-asset-workspace"
import { masterSelectionFromContext } from "@/lib/master-module"

import {
  createStoreAssetCategoryAction,
  createStoreAssetNameAction,
  createStoreAssetSubcategoryAction,
  createStoreMakeModelAction,
  createStoreItemTypeAction,
  createStoreLocationAction,
  createStoreSupplierPriceAction,
  createStoreSupplierAction,
  createStoreVendorAction,
  saveStoreBillToCompanyAction,
  deleteStoreMasterAction,
} from "../actions"
import {
  findExistingStoreItem,
  normalizeStoreMasterKey,
  storeMasterShowsCode,
  storeMasterOptions,
  type StoreMasterKey,
} from "@/lib/store-master-selection"

import { STORE_UNIT_OPTIONS } from "@/lib/store-units"

type StoreMasterRow = {
  code?: string
  details: string
  editable: boolean
  editDefaults: Record<string, string>
  key: string
  kind: string
  name: string
}

export type StoreMasterData = {
  itemDrawings: Array<{
    fileName: string
    id: string
    itemTypeId: string
  }>
  items: Array<{
    assetCategory: string
    assetCategoryId: string
    assetName: string
    assetNameId: string
    assetSubcategory: string
    assetSubcategoryId: string
    assetType: string
    drawingNumber?: string | null
    id: string
    identificationName: string
    makeModel: string
    makeModelId: string
    minimumStock?: string
    modelNumber: string | null
    ratedLoad: string | null
    typeCode: string
    unit: string
  }>
  locations: Array<{
    code: string
    id: string
    locationType: string
    name: string
    storeCode: string
    storeName: string
  }>
  masters: {
    assetNames: Array<{
      categoryName: string
      id: string
      name: string
      subcategoryId: string
      subcategoryName: string
    }>
    categories: Array<{ id: string; name: string }>
    makeModels: Array<{ id: string; name: string }>
    subcategories: Array<{
      categoryId: string
      categoryName: string
      id: string
      name: string
    }>
  }
  suppliers: Array<{
    address: string | null
    code: string
    contactDetails: string | null
    email: string | null
    gstNumber: string | null
    id: string
    name: string
  }>
  supplierPrices: Array<{
    active: boolean
    id: string
    itemName: string
    itemTypeId: string
    priceType: "PURCHASE" | "RENEWAL"
    quoteReference: string | null
    supplierId: string
    supplierName: string
    typeCode: string
    unitPrice: string
    validFrom: string
  }>
  vendors: Array<{
    address: string | null
    code: string
    contactDetails: string | null
    gstNumber: string | null
    id: string
    name: string
  }>
  billToCompanies: Array<{
    address: string | null
    gstNumber: string | null
    id: string
    isDefault: boolean
    name: string
  }>
}

export function StoreMasterWorkspace({
  canManage,
  data,
  mode = "combined",
}: {
  canManage: boolean
  data: StoreMasterData
  mode?: "combined" | "entry" | "table"
}) {
  const searchParams = useSearchParams()
  const selectionLocked =
    mode === "table" || Boolean(masterSelectionFromContext(searchParams))
  const selectedMaster = normalizeStoreMasterKey(
    searchParams.get("storeMaster")
  )
  const canUseMaster = useMasterAccess()
  // Bill To companies are edited, never deleted: issued POs still point at them.
  const canDelete = selectedMaster !== "BILL_TO" &&
    canUseMaster("store_masters", "delete", undefined, selectedMaster)
  const [editRow, setEditRow] = useState<StoreMasterRow | null>(null)
  const [deleteRow, setDeleteRow] = useState<StoreMasterRow | null>(null)
  const selectedLabel =
    storeMasterOptions.find(([key]) => key === selectedMaster)?.[1] ?? "Master"
  const rows = masterRows(selectedMaster, data)
  const showsCode = storeMasterShowsCode(selectedMaster)
  const showsName = selectedMaster !== "LOCATION" ||
    data.locations.some((location) => location.locationType !== "STORE")

  function selectMaster(master: StoreMasterKey) {
    const url = new URL(window.location.href)
    url.searchParams.set("storeMaster", master)
    window.location.assign(url)
  }

  return (
    <div className="grid gap-6">
      {selectedMaster === "ITEM_TYPE" ? <p className="text-sm text-muted-foreground">To change many items at once, download CSV from View Records, change Identification or Asset Name and upload from Data Entry. Keep Asset Code unchanged. For existing codes only Identification and Asset Name are updated; the Asset Name must already exist in the item’s current Subcategory, and a blank Identification keeps the saved one. Rows you did not change are skipped. Up to 100 changed codes per upload. Blank Asset Code creates a new item. To set Identification on single pieces, upload a CSV with only Unit ID (for example NC1634-0001) and Identification.</p> : null}
      {!selectionLocked ? (
 <SectionCard width="compact">
          <CardHeader>
            <CardTitle>Select Store Master</CardTitle>
          </CardHeader>
          <CardContent>
            <Field className="max-w-xl">
              <FieldLabel htmlFor="store-master-selector">Master</FieldLabel>
              <NativeSelect
                id="store-master-selector"
                onChange={(event) =>
                  selectMaster(event.target.value as StoreMasterKey)
                }
                value={selectedMaster}
              >
                {storeMasterOptions.filter(([value]) => canUseMaster("store_masters", "read", undefined, value)).map(([value, label]) => (
                  <NativeSelectOption key={value} value={value}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </CardContent>
 </SectionCard>
      ) : null}

      {canManage && mode !== "table" ? (
 <SectionCard width={selectedMaster === "CATEGORY" ? "compact" : ["SUBCATEGORY", "ASSET_NAME", "LOCATION"].includes(selectedMaster) ? "standard" : "wide"}>
          <CardHeader>
            <CardTitle>{selectedLabel} Data Entry</CardTitle>
          </CardHeader>
          <CardContent>{masterForm(selectedMaster, data)}</CardContent>
 </SectionCard>
      ) : null}

      {mode !== "entry" ? (
        <MetricSummary
          scope={`${selectedLabel} master · before table filters`}
          items={[
            {
              label: "Master Records",
              value: rows.length,
              tone: "information"
            }
          ]}
        />
      ) : null}
      {mode !== "entry" ? (
 <SectionCard>
          <CardHeader>
            <CardTitle>Saved {selectedLabel} Records</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0">
            {selectedMaster === "ITEM_TYPE" ? (
 <OperationalTable>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset Code</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Subcategory</TableHead>
                    <TableHead>Asset Name</TableHead>
                    <TableHead>Make/Model</TableHead>
                    <TableHead>Asset Type</TableHead>
                    <TableHead>Identification</TableHead>
                    <TableHead>Rated Load / Capacity</TableHead>
                    <TableHead>Drawing</TableHead>
                    <TableHead>Unit</TableHead>
                    {canManage || canDelete ? (
                      <TableHead className="text-right">Actions</TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((item) => {
                    const row = rows.find(
                      (candidate) => candidate.key === item.id
                    )!
                    const drawing = data.itemDrawings.find(
                      (candidate) => candidate.itemTypeId === item.id
                    )
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="font-medium">
                          <Link
                            className="underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground"
                            href={storeAssetWorkspaceHref(item.typeCode)}
                          >
                            {item.typeCode}
                          </Link>
                        </TableCell>
                        <TableCell>{item.assetCategory}</TableCell>
                        <TableCell>{item.assetSubcategory}</TableCell>
                        <TableCell>{item.assetName}</TableCell>
                        <TableCell>{item.makeModel}</TableCell>
                        <TableCell>
                          {item.assetType === "NON_CONSUMABLE"
                            ? "Non Consumable"
                            : "Consumable"}
                        </TableCell>
                        <TableCell>{item.identificationName}</TableCell>
                        <TableCell>{item.ratedLoad || "—"}</TableCell>
                        <TableCell>
                          {drawing ? (
                            <Button asChild size="sm" variant="outline">
                              <a
                                href={`/store/items/${item.id}/drawings/${drawing.id}`}
                              >
                                {drawing.fileName}
                              </a>
                            </Button>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>{item.unit}</TableCell>
                        {canManage || canDelete ? (
                          <TableCell>
                            <div>
                              <div className="flex justify-end gap-1">
                                {canManage ? <Button
                                  onClick={() => setEditRow(row)}
                                  size="sm"
                                  type="button"
                                  variant="outline"
                                >
                                  <Pencil className="size-3.5" /> Edit
                                </Button> : null}
                                {canDelete ? <Button
                                  onClick={() => setDeleteRow(row)}
                                  size="sm"
                                  type="button"
                                  variant="outline"
                                >
                                  <Trash2 className="size-3.5" /> Delete
                                </Button> : null}
                              </div>
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    )
                  })}
                </TableBody>
 </OperationalTable>
            ) : (
 <OperationalTable>
                <TableHeader>
                  <TableRow>
                    {showsCode ? <TableHead>Code</TableHead> : null}
                    {showsName ? <TableHead>Name</TableHead> : null}
                    <TableHead>Details</TableHead>
                    {canManage || canDelete ? (
                      <TableHead className="text-right">Actions</TableHead>
                    ) : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.key}>
                      {showsCode ? (
                        <TableCell className="font-medium">
                          {row.code}
                        </TableCell>
                      ) : null}
                      {showsName ? (
                        <TableCell>
                          {row.editDefaults.location_type === "STORE" ? "" : row.name}
                        </TableCell>
                      ) : null}
                      <TableCell>{row.details}</TableCell>
                      {canManage || canDelete ? (
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            {canManage && row.editable ? (
                              <Button
                                onClick={() => setEditRow(row)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Pencil className="size-3.5" /> Edit
                              </Button>
                            ) : null}
                            {canDelete ? <Button
                              onClick={() => setDeleteRow(row)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              <Trash2 className="size-3.5" /> Delete
                            </Button> : null}
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                  {!rows.length ? (
                    <TableRow>
                      <TableCell
                        className="h-24 text-center text-muted-foreground"
                        colSpan={1 + Number(showsCode) + Number(showsName) + Number(canManage || canDelete)}
                      >
                        No saved records for this master.
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
 </OperationalTable>
            )}
          </CardContent>
 </SectionCard>
      ) : null}
      <Dialog
        open={Boolean(editRow)}
        onOpenChange={(open) => {
          if (!open) setEditRow(null)
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Edit {selectedLabel}</DialogTitle>
            <DialogDescription>
              Codes remain fixed. Changes apply everywhere this master is
              referenced.
            </DialogDescription>
          </DialogHeader>
          {editRow
            ? masterForm(selectedMaster, data, editRow.editDefaults)
            : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(deleteRow)}
        onOpenChange={(open) => {
          if (!open) setDeleteRow(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {selectedLabel}</DialogTitle>
            <DialogDescription>
              Unused records delete immediately. If this record is used, choose
              a replacement before deleting it.
            </DialogDescription>
          </DialogHeader>
          {deleteRow ? (
            <form action={deleteStoreMasterAction} className="grid gap-4">
              <input name="master_id" type="hidden" value={deleteRow.key} />
              <input name="master_kind" type="hidden" value={deleteRow.kind} />
              <div className="rounded-md border bg-muted/40 p-3 text-sm">
                {masterRowLabel(deleteRow)}
              </div>
              <SelectField
                label="Replacement (Required Only If Used)"
                name="replacement_master_id"
                required={false}
                options={rows
                  .filter((row) => row.key !== deleteRow.key)
                  .map((row) => ({
                    label: masterRowLabel(row),
                    value: row.key,
                  }))}
                placeholder="No replacement — record must be unused"
              />
              <TextField
                label="Reason For Deletion"
                name="deletion_reason"
                required
              />
              <DialogFooter>
                <Button
                  onClick={() => setDeleteRow(null)}
                  type="button"
                  variant="outline"
                >
                  Cancel
                </Button>
                <Button type="submit" variant="destructive">
                  Delete
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function masterRows(
  selectedMaster: StoreMasterKey,
  data: StoreMasterData
): StoreMasterRow[] {
  switch (selectedMaster) {
    case "ITEM_TYPE":
      return data.items.map((item) => ({
        code: item.typeCode,
        details: `${item.assetType === "NON_CONSUMABLE" ? "Non Consumable" : "Consumable"} · ${item.assetCategory} / ${item.assetSubcategory} / ${item.assetName} / ${item.makeModel} · ${item.unit}`,
        key: item.id,
        kind: "store_item_type",
        name: item.identificationName,
        editable: true,
        editDefaults: {
          asset_category_id: item.assetCategoryId,
          asset_name_id: item.assetNameId,
          asset_subcategory_id: item.assetSubcategoryId,
          asset_type: item.assetType,
          drawing_number: item.drawingNumber ?? "",
          identification_name: item.identificationName,
          make_model_id: item.makeModelId,
          master_id: item.id,
          minimum_stock: item.minimumStock ?? "0",
          model_number: item.modelNumber ?? "",
          rated_load: item.ratedLoad ?? "",
          type_code: item.typeCode,
          unit: item.unit,
        },
      }))
    case "CATEGORY":
      return data.masters.categories.map((category) => ({
        details: "Asset Category",
        key: category.id,
        kind: "store_category",
        name: category.name,
        editable: true,
        editDefaults: {
          asset_category_name: category.name,
          master_id: category.id,
        },
      }))
    case "SUBCATEGORY":
      return data.masters.subcategories.map((subcategory) => ({
        details: `Category: ${subcategory.categoryName}`,
        key: subcategory.id,
        kind: "store_subcategory",
        name: subcategory.name,
        editable: true,
        editDefaults: {
          asset_category_id: subcategory.categoryId,
          asset_subcategory_name: subcategory.name,
          master_id: subcategory.id,
        },
      }))
    case "ASSET_NAME":
      return data.masters.assetNames.map((assetName) => ({
        details: `${assetName.categoryName} / ${assetName.subcategoryName}`,
        key: assetName.id,
        kind: "store_asset_name",
        name: assetName.name,
        editable: true,
        editDefaults: {
          asset_name: assetName.name,
          asset_subcategory_id: assetName.subcategoryId,
          master_id: assetName.id,
        },
      }))
    case "MAKE_MODEL":
      return data.masters.makeModels.map((makeModel) => ({
        details: "Make/Model",
        key: makeModel.id,
        kind: "store_make_model",
        name: makeModel.name,
        editable: true,
        editDefaults: {
          make_model: makeModel.name,
          master_id: makeModel.id,
        },
      }))
    case "LOCATION":
      return data.locations.map((location) => ({
        code: location.code,
        details: `${location.storeName} · ${location.locationType}`,
        key: location.id,
        kind: "store_location",
        name: location.locationType === "STORE" ? location.code : location.name,
        editable: true,
        editDefaults: {
          location_code: location.code,
          location_name: location.name,
          location_type: location.locationType,
          store_code: location.storeCode,
          master_id: location.id,
        },
      }))
    case "SUPPLIER":
      return data.suppliers.map((supplier) => ({
        code: supplier.code,
        details:
          [
            supplier.gstNumber,
            supplier.email,
            supplier.contactDetails,
            supplier.address,
          ]
            .filter(Boolean)
            .join(" · ") || "No contact details",
        key: supplier.id,
        kind: "store_supplier",
        name: supplier.name,
        editable: true,
        editDefaults: {
          contact_details: supplier.contactDetails ?? "",
          gst_number: supplier.gstNumber ?? "",
          master_id: supplier.id,
          supplier_address: supplier.address ?? "",
          supplier_code: supplier.code,
          supplier_email: supplier.email ?? "",
          supplier_name: supplier.name,
        },
      }))
    case "SUPPLIER_PRICE":
      return data.supplierPrices.map((price) => ({
        code: price.typeCode,
        details: `${price.supplierName} · ${price.priceType === "RENEWAL" ? "Renewal price" : "Purchase price"} ₹ ${price.unitPrice} · Effective ${price.validFrom} · ${price.active ? "Active" : "History"}${price.quoteReference ? ` · ${price.quoteReference}` : ""}`,
        key: price.id,
        kind: "store_supplier_price",
        name: price.itemName,
        editable: false,
        editDefaults: {},
      }))
    case "VENDOR":
      return data.vendors.map((vendor) => ({
        code: vendor.code,
        details:
          [vendor.gstNumber, vendor.contactDetails, vendor.address]
            .filter(Boolean)
            .join(" · ") || "No contact details",
        key: vendor.id,
        kind: "store_vendor",
        name: vendor.name,
        editable: true,
        editDefaults: {
          contact_details: vendor.contactDetails ?? "",
          gst_number: vendor.gstNumber ?? "",
          master_id: vendor.id,
          vendor_address: vendor.address ?? "",
          vendor_code: vendor.code,
          vendor_name: vendor.name,
        },
      }))
    case "BILL_TO":
      return data.billToCompanies.map((company) => ({
        details:
          [
            company.isDefault ? "Default" : null,
            company.gstNumber ? `GST No. ${company.gstNumber}` : null,
            company.address,
          ]
            .filter(Boolean)
            .join(" · ") || "No details",
        key: company.id,
        kind: "store_bill_to",
        name: company.name,
        editable: true,
        editDefaults: {
          bill_to_address: company.address ?? "",
          bill_to_gst_number: company.gstNumber ?? "",
          bill_to_is_default: company.isDefault ? "true" : "",
          bill_to_name: company.name,
          master_id: company.id,
        },
      }))
  }
}

function masterForm(
  selectedMaster: StoreMasterKey,
  data: StoreMasterData,
  defaults: Record<string, string> = {}
) {
  const editing = Boolean(defaults.master_id)
  switch (selectedMaster) {
    case "ITEM_TYPE":
      return <StoreItemTypeForm data={data} defaults={defaults} />
    case "CATEGORY":
      return (
        <MasterEntryForm action={createStoreAssetCategoryAction}>
          <input
            name="master_id"
            type="hidden"
            value={defaults.master_id ?? ""}
          />
          <TextField
            defaultValue={defaults.asset_category_name}
            label="Category Name"
            name="asset_category_name"
            required
          />
          <Button className="mt-5" type="submit">
            Save Category
          </Button>
        </MasterEntryForm>
      )
    case "SUBCATEGORY":
      return (
        <MasterEntryForm action={createStoreAssetSubcategoryAction}>
          <input
            name="master_id"
            type="hidden"
            value={defaults.master_id ?? ""}
          />
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <SelectField
              defaultValue={defaults.asset_category_id}
              label="Parent Category"
              name="asset_category_id"
              options={data.masters.categories.map((row) => ({
                label: row.name,
                value: row.id,
              }))}
            />
            <TextField
              defaultValue={defaults.asset_subcategory_name}
              label="Subcategory Name"
              name="asset_subcategory_name"
              required
            />
          </FieldGroup>
          <Button
            className="mt-5"
            disabled={!data.masters.categories.length}
            type="submit"
          >
            Save Subcategory
          </Button>
        </MasterEntryForm>
      )
    case "ASSET_NAME":
      return (
        <MasterEntryForm action={createStoreAssetNameAction}>
          <input
            name="master_id"
            type="hidden"
            value={defaults.master_id ?? ""}
          />
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <SelectField
              defaultValue={defaults.asset_subcategory_id}
              label="Subcategory"
              name="asset_subcategory_id"
              options={data.masters.subcategories.map((row) => ({
                label: `${row.categoryName} — ${row.name}`,
                value: row.id,
              }))}
            />
            <TextField
              defaultValue={defaults.asset_name}
              label="Asset Name"
              name="asset_name"
              required
            />
          </FieldGroup>
          <Button
            className="mt-5"
            disabled={!data.masters.subcategories.length}
            type="submit"
          >
            Save Asset Name
          </Button>
        </MasterEntryForm>
      )
    case "MAKE_MODEL":
      return (
        <MasterEntryForm action={createStoreMakeModelAction}>
          <input name="master_id" type="hidden" value={defaults.master_id ?? ""} />
          <TextField
            defaultValue={defaults.make_model}
            label="Make/Model"
            name="make_model"
            required
          />
          <Button className="mt-5" type="submit">Save Make/Model</Button>
        </MasterEntryForm>
      )
    case "LOCATION":
      return <StoreLocationForm key={defaults.master_id ?? "new"} data={data} defaults={defaults} />
    case "SUPPLIER":
      return (
        <MasterEntryForm action={createStoreSupplierAction}>
          <input
            name="master_id"
            type="hidden"
            value={defaults.master_id ?? ""}
          />
          <p className="mb-4 text-sm text-muted-foreground">
            Supplier Code is generated automatically when the record is saved.
          </p>
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <TextField
              defaultValue={defaults.supplier_name}
              label="Supplier Name"
              name="supplier_name"
              required
            />
            <TextField
              defaultValue={defaults.gst_number}
              label="GST Number"
              name="gst_number"
            />
            <TextField
              defaultValue={defaults.supplier_email}
              label="Supplier Email"
              name="supplier_email"
              type="email"
            />
            <TextField
              defaultValue={defaults.contact_details}
              label="Contact Details"
              name="contact_details"
            />
            <TextField
              defaultValue={defaults.supplier_address}
              label="Supplier Address"
              name="supplier_address"
            />
          </FieldGroup>
          <Button className="mt-5" type="submit">
            Save Supplier
          </Button>
        </MasterEntryForm>
      )
    case "SUPPLIER_PRICE":
      return <StoreSupplierPriceForm data={data} />
    case "VENDOR":
      return (
        <MasterEntryForm action={createStoreVendorAction}>
          <input
            name="master_id"
            type="hidden"
            value={defaults.master_id ?? ""}
          />
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <TextField
              defaultValue={defaults.vendor_code}
              label="Vendor Code"
              name="vendor_code"
              readOnly={editing}
              required
            />
            <TextField
              defaultValue={defaults.vendor_name}
              label="Vendor Name"
              name="vendor_name"
              required
            />
            <TextField
              defaultValue={defaults.vendor_address}
              label="Address"
              name="vendor_address"
            />
            <TextField
              defaultValue={defaults.gst_number}
              label="GST Number"
              name="gst_number"
            />
            <TextField
              defaultValue={defaults.contact_details}
              label="Contact Details"
              name="contact_details"
            />
          </FieldGroup>
          <Button className="mt-5" type="submit">
            Save Vendor
          </Button>
        </MasterEntryForm>
      )
    case "BILL_TO":
      return (
        <MasterEntryForm action={saveStoreBillToCompanyAction}>
          <input name="master_id" type="hidden" value={defaults.master_id ?? ""} />
          <FieldGroup className="grid gap-4 md:grid-cols-2">
            <TextField
              defaultValue={defaults.bill_to_name}
              label="Company Name"
              name="bill_to_name"
              required
            />
            <TextField
              defaultValue={defaults.bill_to_gst_number}
              label="GST Number"
              name="bill_to_gst_number"
            />
            <TextField
              defaultValue={defaults.bill_to_address}
              label="Address"
              name="bill_to_address"
            />
            <label className="flex items-center gap-2 self-end text-sm">
              <input
                defaultChecked={defaults.bill_to_is_default === "true"}
                name="bill_to_is_default"
                type="checkbox"
                value="true"
              />
              Default on new Purchase Orders
            </label>
          </FieldGroup>
          <Button className="mt-5" type="submit">
            Save Bill To Company
          </Button>
        </MasterEntryForm>
      )
  }
}

function masterRowLabel(row: StoreMasterRow) {
  return row.code && row.code !== row.name
    ? `${row.code} — ${row.name}`
    : row.name
}

function StoreLocationForm({
  data,
  defaults,
}: {
  data: StoreMasterData
  defaults: Record<string, string>
}) {
  const editing = Boolean(defaults.master_id)
  const [locationType, setLocationType] = useState(defaults.location_type ?? "STORE")
  return (
    <MasterEntryForm action={createStoreLocationAction}>
      <input name="master_id" type="hidden" value={defaults.master_id ?? ""} />
      <FormGrid className="xl:grid-cols-2">
        <SelectField
          defaultValue={defaults.store_code ?? "MAIN"}
          disabled={editing}
          label="Accountable Store"
          name="store_code"
          options={Array.from(new Map(data.locations.map((location) => [
            location.storeCode, { label: location.storeName, value: location.storeCode },
          ])).values())}
        />
        <TextField
          defaultValue={defaults.location_code}
          label="Code"
          name="location_code"
          readOnly={editing}
          required
        />
        <SelectField
          label="Type"
          name="location_type"
          onChange={(event) => setLocationType(event.target.value)}
          value={locationType}
          options={[
            { label: "Store", value: "STORE" },
            { label: "Unit", value: "UNIT" },
            { label: "Department", value: "DEPARTMENT" },
          ]}
        />
        {locationType !== "STORE" ? (
          <TextField
            defaultValue={defaults.location_name}
            label="Name"
            name="location_name"
            required
          />
        ) : null}
      </FormGrid>
      <Button className="mt-5" type="submit">Save Location</Button>
    </MasterEntryForm>
  )
}

function storeItemOptions(
  items: StoreMasterData["items"],
  value: (item: StoreMasterData["items"][number]) => string,
  label: (item: StoreMasterData["items"][number]) => string
) {
  const options = new Map<string, { label: string; value: string }>()
  for (const item of items) {
    const id = value(item)
    if (id && !options.has(id)) options.set(id, { label: label(item), value: id })
  }
  return [...options.values()].sort((left, right) => left.label.localeCompare(right.label))
}

function StoreSupplierPriceForm({ data }: { data: StoreMasterData }) {
  const [categoryId, setCategoryId] = useState("")
  const [subcategoryId, setSubcategoryId] = useState("")
  const [assetNameId, setAssetNameId] = useState("")
  const [makeModelId, setMakeModelId] = useState("")
  const [itemTypeId, setItemTypeId] = useState("")
  const categoryItems = categoryId
    ? data.items.filter((item) => item.assetCategoryId === categoryId)
    : data.items
  const subcategoryItems = subcategoryId
    ? categoryItems.filter((item) => item.assetSubcategoryId === subcategoryId)
    : categoryItems
  const assetNameItems = assetNameId
    ? subcategoryItems.filter((item) => item.assetNameId === assetNameId)
    : subcategoryItems
  const visibleItems = makeModelId
    ? assetNameItems.filter((item) => item.makeModelId === makeModelId)
    : assetNameItems

  function selectItem(nextItemTypeId: string) {
    setItemTypeId(nextItemTypeId)
    const item = data.items.find((candidate) => candidate.id === nextItemTypeId)
    if (item) {
      setCategoryId(item.assetCategoryId)
      setSubcategoryId(item.assetSubcategoryId)
      setAssetNameId(item.assetNameId)
      setMakeModelId(item.makeModelId)
    }
  }

  return (
    <MasterEntryForm
      action={createStoreSupplierPriceAction}
      onSuccess={() => {
        setCategoryId("")
        setSubcategoryId("")
        setAssetNameId("")
        setMakeModelId("")
        setItemTypeId("")
      }}
      uploads={[
        {
          field: "supplier_quote",
          intent: { kind: "store-supplier-quote" },
          intentFields: { itemTypeId: "item_type_id", supplierId: "supplier_id" },
        },
      ]}
      encType="multipart/form-data"
    >
      <FormGrid className="xl:grid-cols-4">
        <SelectField
          label="Category"
          name="filter_category_id"
          onChange={(event) => {
            setCategoryId(event.target.value)
            setSubcategoryId("")
            setAssetNameId("")
            setMakeModelId("")
            setItemTypeId("")
          }}
          options={storeItemOptions(data.items, (item) => item.assetCategoryId, (item) => item.assetCategory)}
          placeholder="All Categories"
          required={false}
          value={categoryId}
        />
        <SelectField
          label="Subcategory"
          name="filter_subcategory_id"
          onChange={(event) => {
            setSubcategoryId(event.target.value)
            setAssetNameId("")
            setMakeModelId("")
            setItemTypeId("")
          }}
          options={storeItemOptions(
            categoryItems,
            (item) => item.assetSubcategoryId,
            (item) => categoryId ? item.assetSubcategory : `${item.assetCategory} — ${item.assetSubcategory}`
          )}
          placeholder="All Subcategories"
          required={false}
          value={subcategoryId}
        />
        <SelectField
          label="Asset Name"
          name="filter_asset_name_id"
          onChange={(event) => {
            setAssetNameId(event.target.value)
            setMakeModelId("")
            setItemTypeId("")
          }}
          options={storeItemOptions(
            subcategoryItems,
            (item) => item.assetNameId,
            (item) => subcategoryId ? item.assetName : `${item.assetSubcategory} — ${item.assetName}`
          )}
          placeholder="All Asset Names"
          required={false}
          value={assetNameId}
        />
        <SelectField
          label="Make/Model"
          name="filter_make_model_id"
          onChange={(event) => {
            setMakeModelId(event.target.value)
            setItemTypeId("")
          }}
          options={storeItemOptions(assetNameItems, (item) => item.makeModelId, (item) => item.makeModel)}
          placeholder="All Make/Models"
          required={false}
          value={makeModelId}
        />
      </FormGrid>
      <FormGrid className="mt-4">
        <SelectField
          label="Store Item"
          name="item_type_id"
          onChange={(event) => selectItem(event.target.value)}
          options={visibleItems.map((item) => ({
            label: `${item.typeCode} — ${item.assetName} · ${item.makeModel}${item.identificationName ? ` · ${item.identificationName}` : ""}`,
            value: item.id,
          }))}
          placeholder="Select Store Item"
          value={itemTypeId}
        />
        <SelectField
          label="Supplier"
          name="supplier_id"
          options={data.suppliers.map((supplier) => ({
            label: `${supplier.code} — ${supplier.name}`,
            value: supplier.id,
          }))}
        />
        <SelectField
          defaultValue="PURCHASE"
          label="Price For"
          name="price_type"
          options={[
            { label: "New purchase", value: "PURCHASE" },
            { label: "Renewal", value: "RENEWAL" },
          ]}
        />
        <TextField
          label="Unit Price"
          min="0"
          name="unit_price"
          required
          step="0.01"
          type="number"
        />
        <TextField label="Effective From" name="valid_from" type="date" />
        <TextField label="Quote Reference" name="quote_reference" />
        <Field>
          <FieldLabel htmlFor="master-supplier-quote">Quote PDF</FieldLabel>
          <Input
            accept="application/pdf"
            id="master-supplier-quote"
            name="supplier_quote"
            type="file"
          />
        </Field>
      </FormGrid>
      <Button
        className="mt-5"
        disabled={!itemTypeId || !data.suppliers.length}
        type="submit"
      >
        Save Supplier Price
      </Button>
    </MasterEntryForm>
  )
}

function StoreItemTypeForm({
  data,
  defaults,
}: {
  data: StoreMasterData
  defaults: Record<string, string>
}) {
  const editing = Boolean(defaults.master_id)
  const initialAssetType = defaults.asset_type ?? ""
  const initialCategoryId = defaults.asset_category_id ?? ""
  const initialSubcategoryId = defaults.asset_subcategory_id ?? ""
  const initialAssetNameId = defaults.asset_name_id ?? ""
  const initialMakeModelId = defaults.make_model_id ?? ""
  const [assetType, setAssetType] = useState(initialAssetType)
  const [categoryId, setCategoryId] = useState(initialCategoryId)
  const [subcategoryId, setSubcategoryId] = useState(initialSubcategoryId)
  const [assetNameId, setAssetNameId] = useState(initialAssetNameId)
  const [makeModelId, setMakeModelId] = useState(initialMakeModelId)
  const [saved, setSaved] = useState<{ typeCode?: string } | null>(null)
  const selectedUnit = defaults.unit ?? ""
  const unitOptions = !selectedUnit || STORE_UNIT_OPTIONS.some(
    (option) => option.value === selectedUnit
  )
    ? [...STORE_UNIT_OPTIONS]
    : [{ label: selectedUnit, value: selectedUnit }, ...STORE_UNIT_OPTIONS]
  const subcategories = data.masters.subcategories.filter(
    (row) => row.categoryId === categoryId
  )
  const assetNames = data.masters.assetNames.filter(
    (row) => row.subcategoryId === subcategoryId
  )
  const existingItem = findExistingStoreItem(
    data.items,
    {
      assetCategoryId: categoryId,
      assetNameId,
      assetSubcategoryId: subcategoryId,
      assetType,
      makeModelId,
    },
    defaults.master_id
  )

  function selectCategory(nextCategoryId: string) {
    setCategoryId(nextCategoryId)
    setSubcategoryId("")
    setAssetNameId("")
  }

  function selectSubcategory(nextSubcategoryId: string) {
    setSubcategoryId(nextSubcategoryId)
    setAssetNameId("")
  }

  return (
    <MasterEntryForm
      action={createStoreItemTypeAction}
      onSuccess={(result) => {
        if (!editing) {
          setAssetType("")
          setCategoryId("")
          setSubcategoryId("")
          setAssetNameId("")
          setMakeModelId("")
        }
        setSaved(result)
      }}
      onChange={() => setSaved(null)}
      uploads={[
        {
          field: "asset_drawing",
          intent: { kind: "store-item-drawing" },
          intentFields: { itemTypeId: "master_id" },
        },
      ]}
      encType="multipart/form-data"
    >
      <input name="master_id" type="hidden" value={defaults.master_id ?? ""} />
      <FieldGroup className="grid gap-4 md:grid-cols-2">
        {editing ? (
          <TextField
            defaultValue={defaults.type_code}
            label="Asset Code"
            name="type_code"
            readOnly
          />
        ) : null}
        <Field>
          <FieldLabel htmlFor="master-identification_name">
            Identification (optional)
          </FieldLabel>
          <Input
            defaultValue={defaults.identification_name}
            id="master-identification_name"
            name="identification_name"
            placeholder="e.g. Bosch GWS 600, 100 mm"
          />
          <FieldDescription>
            Enter any other distinguishing specification for this item.
          </FieldDescription>
        </Field>
        {editing ? (
          <input name="model_number" type="hidden" value={defaults.model_number ?? ""} />
        ) : null}
        <TextField
          defaultValue={defaults.rated_load}
          label="Rated Load / Capacity (optional, include unit)"
          name="rated_load"
          placeholder="e.g. 15 kW or 1000 kg"
        />
        {editing ? (
          <input name="asset_type" type="hidden" value={defaults.asset_type} />
        ) : null}
        <SelectField
          disabled={editing}
          label="Asset Type"
          placeholder="Select Asset Type"
          name={editing ? "asset_type_display" : "asset_type"}
          onChange={(event) => setAssetType(event.target.value)}
          options={[
            { label: "Non Consumable", value: "NON_CONSUMABLE" },
            { label: "Consumable", value: "CONSUMABLE" },
          ]}
          value={assetType}
        />
        <SelectField
          label="Category"
          name="asset_category_id"
          placeholder="Select Category"
          onChange={(event) => selectCategory(event.target.value)}
          options={data.masters.categories.map((row) => ({
            label: row.name,
            value: row.id,
          }))}
          value={categoryId}
        />
        <SelectField
          label="Subcategory"
          name="asset_subcategory_id"
          placeholder="Select Subcategory"
          onChange={(event) => selectSubcategory(event.target.value)}
          options={subcategories.map((row) => ({
            label: row.name,
            value: row.id,
          }))}
          value={subcategoryId}
        />
        <SelectField
          label="Asset Name"
          name="asset_name_id"
          placeholder="Select Asset Name"
          onChange={(event) => setAssetNameId(event.target.value)}
          options={assetNames.map((row) => ({
            label: row.name,
            value: row.id,
          }))}
          value={assetNameId}
        />
        <SelectField
          label="Make/Model"
          name="make_model_id"
          placeholder="Select Make/Model"
          onChange={(event) => setMakeModelId(event.target.value)}
          options={data.masters.makeModels.map((row) => ({
            label: row.name,
            value: row.id,
          }))}
          value={makeModelId}
        />
        <TextField
          defaultValue={editing ? defaults.type_code : undefined}
          label="Drawing Number"
          name="drawing_number_display"
          placeholder="Generated with Asset Code"
          readOnly
        />
        <SelectField
          defaultValue={selectedUnit}
          label="Unit"
          name="unit"
          placeholder="Select Unit"
          options={unitOptions}
        />
        <TextField
          defaultValue={defaults.minimum_stock ?? ""}
          label="Minimum Stock Alert"
          name="minimum_stock"
          type="number"
        />
        <Field>
          <FieldLabel htmlFor="master-asset-drawing">
            Asset Drawing (PDF, JPG, or PNG)
          </FieldLabel>
          <Input
            accept="application/pdf,image/jpeg,image/png"
            id="master-asset-drawing"
            name="asset_drawing"
            type="file"
          />
        </Field>
      </FieldGroup>
      {saved ? (
        <p className="mt-5 flex flex-wrap items-center gap-2 text-sm" role="status">
          <StatusBadge value="Saved" tone="positive" />
          {editing
            ? "Changes saved."
            : `Asset Code ${saved.typeCode} created. Fill the form again to add another item.`}
        </p>
      ) : null}
      {!editing && existingItem ? (
        <StandardState
          className="mt-5"
          variant="error"
          title={`Existing Asset Code: ${existingItem.typeCode}`}
          description="This entry already exists. Please edit the existing record."
        />
      ) : null}
      <Button
        className="mt-5"
        disabled={!assetNameId || !makeModelId || Boolean(existingItem)}
        type="submit"
      >
        {editing
          ? "Save Changes"
          : existingItem
            ? `Existing Code ${existingItem.typeCode}`
            : "Create & Generate Asset Code"}
      </Button>
    </MasterEntryForm>
  )
}

function TextField({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  const id = `master-${name}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} name={name} {...props} />
    </Field>
  )
}

function SelectField({
  defaultValue,
  disabled = false,
  label,
  name,
  onChange,
  options,
  placeholder,
  required = true,
  value,
}: {
  defaultValue?: string
  disabled?: boolean
  label: string
  name: string
  onChange?: React.ChangeEventHandler<HTMLSelectElement>
  options: Array<{ label: string; value: string }>
  placeholder?: string
  required?: boolean
  value?: string
}) {
  const id = `master-${name}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <NativeSelect
        defaultValue={defaultValue}
        disabled={disabled}
        id={id}
        name={name}
        onChange={onChange}
        required={required}
        value={value}
      >
        {placeholder ? (
          <NativeSelectOption value="">{placeholder}</NativeSelectOption>
        ) : null}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  )
}
