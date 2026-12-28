"use server"

import { createArtifactService, createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { productionFloors } from "@workspace/db/production-floors"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { accountableStoreHref, accountableStorePermission, departmentStoreHref, type StoreAccess } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { signedInPerformerLabel } from "@/lib/auth/signed-in-machinist"
import { requireStoreAction } from "@/lib/auth/store-action-access"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { isPastOrTodayIstDate } from "@/lib/date-time"
import { createArtifactStorage } from "@/lib/artifact-storage-providers"
import { challanHref } from "@/lib/store/challan-labels"
import { storeIssuedPurchaseOrderPdf } from "@/lib/store/issued-purchase-order-pdf"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { readMasterCsv } from "@/lib/master-data-csv"

export type DepartmentStoreActionState = { error: string | null }

function required(formData: FormData, key: string) {
  const value = formData.get(key)?.toString().trim()
  if (!value) throw new Error(`${key.replaceAll("_", " ")} is required.`)
  return value
}

function optional(formData: FormData, key: string) {
  return formData.get(key)?.toString().trim() || null
}

function quantity(formData: FormData) {
  const value = Number(required(formData, "quantity"))
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Quantity must be greater than zero.")
  }
  return value
}

async function requireStoreAccess(storeCode: string, accesses: StoreAccess[], path: string) {
  const session = await requireAuthenticatedSession(path)
  const granted = await listGrantedCapabilities(session.user.id,
    accesses.map((access) => accountableStorePermission(storeCode, access)))
  if (!granted.length) redirect("/unauthorized")
  return session
}

async function mrmplOrganizationId() {
  const store = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
  try {
    return await store.organizationIdForCode("MRMPL")
  } finally {
    await store.close()
  }
}

async function withStoreWrite(
  formData: FormData,
  operation: (
    repository: ReturnType<typeof createDepartmentStoreRepository>,
    context: { actorUserId: string; movedBy: string; organizationId: string; storeCode: string }
  ) => Promise<unknown>,
  mainCapability: "store.asset_movement.write" | "store.asset_repair.write" = "store.asset_movement.write",
  mainReturnPath?: "/store/movement" | "/store/stock" | "/store/orders",
  requireMainStockRead = false,
  redirectOnSuccess = true,
  /** Narrower permission that may run this operation without full store write. */
  alsoAllowed: StoreAccess[] = []
): Promise<DepartmentStoreActionState> {
  const storeCode = required(formData, "store_code")
  const storePath = accountableStoreHref(storeCode)
  const path = storeCode === "MAIN" && mainReturnPath ? mainReturnPath
    : mainReturnPath === "/store/orders" ? `${storePath}/repairs` : storePath
  const session = storeCode === "MAIN"
    ? await requireStoreAction(mainCapability, path)
    : await requireStoreAccess(storeCode, ["write", ...alsoAllowed], path)
  if (storeCode === "MAIN" && requireMainStockRead) {
    await requireStoreAccess("MAIN", ["read"], path)
  }
  const organizationId = await mrmplOrganizationId()
  const repository = createDepartmentStoreRepository({ pool: getWebPostgresPool() })
  try {
    await operation(repository, {
      actorUserId: session.user.id,
      movedBy: session.user.name?.trim() || session.user.email,
      organizationId,
      storeCode,
    })
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The Store operation could not be saved." }
  }
  for (const destination of [
    "/store/stock",
    "/store/movement",
    "/store/orders",
    "/store/challans",
    "/quality-control/store",
    "/quality-control/store/movement",
    "/quality-control/store/repairs",
    ...productionFloors.map(({ code }) => departmentStoreHref(code)),
    ...productionFloors.map(({ code }) => `${departmentStoreHref(code)}/movement`),
    ...productionFloors.map(({ code }) => `${departmentStoreHref(code)}/repairs`),
  ]) revalidatePath(destination)
  if (!redirectOnSuccess) return { error: null }
  redirect(`${path}?saved=1`)
}

export async function transferDepartmentQuantityAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) =>
    repository.transferQuantity({
      ...context,
      sourceStoreCode: context.storeCode,
      destinationStoreCode: required(formData, "destination_store_code"),
      destinationLocationId: optional(formData, "destination_location_id"),
      itemTypeId: required(formData, "item_type_id"),
      quantity: quantity(formData),
      remark: optional(formData, "remark"),
    }), "store.asset_movement.write", "/store/movement", true
  )
}

export async function consumeDepartmentQuantityAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, async (repository, context) => {
    if (context.storeCode === "MAIN") throw new Error("Consumption must be recorded by the receiving Store.")
    const consumedOn = required(formData, "consumed_on")
    if (!isPastOrTodayIstDate(consumedOn)) {
      throw new Error("Used on must be a valid date and cannot be in the future.")
    }
    const itemTypeIds = formData.getAll("item_type_id")
      .map((value) => value.toString().trim()).filter(Boolean)
    return repository.consumeQuantities({
      ...context,
      items: itemTypeIds.map((itemTypeId) => ({
        itemTypeId,
        quantity: Number(required(formData, `quantity_${itemTypeId}`)),
      })),
      consumedOn,
      movedBy: await signedInPerformerLabel({
        connectionString: readAuthEnvironment().connectionString,
        organizationId: context.organizationId,
        userId: context.actorUserId,
        userName: context.movedBy,
      }),
      remark: optional(formData, "remark"),
    })
  }, "store.asset_movement.write", "/store/movement", false, true, ["record_use"])
}

export async function recordDepartmentAssetLossAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) =>
    repository.recordAssetLoss({
      ...context,
      assetCode: required(formData, "asset_code"),
      remark: required(formData, "remark"),
    }), "store.asset_movement.write", "/store/stock", true, true, ["record_loss"])
}

export async function transferDepartmentAssetAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) =>
    repository.transferAssetAccountability({
      ...context,
      sourceStoreCode: context.storeCode,
      destinationStoreCode: required(formData, "destination_store_code"),
      destinationLocationId: optional(formData, "destination_location_id"),
      assetCode: required(formData, "asset_code"),
      remark: optional(formData, "remark"),
    }), "store.asset_movement.write", "/store/movement", true
  )
}

export async function transferStockResponsibilityAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) => {
    if (context.storeCode !== "MAIN") throw new Error("Start this transfer from Main Store Stock.")
    const itemTypeIds = formData.getAll("item_type_id").map((value) => value.toString().trim())
    const assetCodes = formData.getAll("asset_code").map((value) => value.toString().trim())
    return repository.transferStockResponsibility({
      ...context,
      sourceStoreCode: context.storeCode,
      destinationStoreCode: required(formData, "destination_store_code"),
      items: [
        ...itemTypeIds.map((itemTypeId) => ({
          itemTypeId, quantity: Number(required(formData, `quantity_${itemTypeId}`)),
        })),
        ...assetCodes.map((assetCode) => ({ assetCode })),
      ],
      remark: optional(formData, "remark"),
    })
  }, "store.asset_movement.write", "/store/stock", true)
}

function movementDestination(formData: FormData) {
  const holderType = required(formData, "holder_type")
  if (!["STORE", "DEPARTMENT", "MACHINE", "VENDOR"].includes(holderType)) {
    throw new Error("Choose a valid destination type.")
  }
  return {
    holderType: holderType as "STORE" | "DEPARTMENT" | "MACHINE" | "VENDOR",
    holderReference: required(formData, "holder_reference"),
    vendorId: optional(formData, "vendor_id"),
  }
}

export async function assignDepartmentAssetStorageAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) =>
    repository.assignAssetStorageLocation({
      ...context,
      assetCode: required(formData, "asset_code"),
      locationId: required(formData, "storage_location_id"),
      remark: optional(formData, "remark"),
    }), "store.asset_movement.write", "/store/stock"
  )
}

export async function importStoreStorageLocationsAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const result = await withStoreWrite(formData, async (repository, context) => {
      const rows = await readMasterCsv(formData.get("master_csv_file"), "Location CSV")
      await repository.assignStorageLocationsBulk({
        ...context,
        rows: rows.flatMap((row, index) => row.location_code ? [{
          unitId: row.unit_id ?? "",
          typeCode: row.asset_code ?? "",
          locationCode: row.location_code,
          remark: row.note ?? "",
          rowNumber: index + 2,
        }] : []),
      })
    }, "store.asset_movement.write", "/store/stock", true, false)
    if (result.error) {
      throw new Error(`${result.error} No locations were changed. Correct the file and upload it again.`)
    }
  }, "Location import failed. No locations were changed.")
}

export async function moveAssetsWithVendorAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  let challanId: string | undefined
  const result = await withStoreWrite(formData, async (repository, context) => {
    const vendorCode = required(formData, "direction") === "send"
      ? required(formData, "vendor_code") : null
    const moved = await repository.moveAssetsWithVendors({
      ...context,
      rows: formData.getAll("asset_code").map((value) => ({
        assetCode: value.toString(), vendorCode,
      })),
      remark: optional(formData, "remark"),
    })
    challanId = moved.challanIds[0]
  }, "store.asset_movement.write", "/store/stock", true, false)
  if (result.error) return result
  if (challanId) redirect(challanHref(challanId))
  const storeCode = required(formData, "store_code")
  redirect(`${storeCode === "MAIN" ? "/store/stock" : accountableStoreHref(storeCode)}?saved=1`)
}

export async function importVendorMovementsAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const result = await withStoreWrite(formData, async (repository, context) => {
      const rows = await readMasterCsv(formData.get("master_csv_file"), "Vendor CSV")
      const moves = rows.flatMap((row, index) => row.vendor_code ? [{
        assetCode: row.unit_id ?? "",
        vendorCode: /^return$/i.test(row.vendor_code) ? null : row.vendor_code,
        remark: row.note || null,
        rowNumber: index + 2,
      }] : [])
      if (!moves.length) {
        throw new Error("Fill vendor_code (or RETURN) for at least one Unit ID.")
      }
      await repository.moveAssetsWithVendors({ ...context, rows: moves })
    }, "store.asset_movement.write", "/store/stock", true, false)
    if (result.error) {
      throw new Error(`${result.error} Nothing was moved. Correct the file and upload it again.`)
    }
  }, "Vendor upload failed. Nothing was moved.")
}

export async function createQualityGaugeSetAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) => {
    if (context.storeCode !== "QUALITY") throw new Error("Gauge sets are managed by Quality Store.")
    return repository.createGaugeSet({
      actorUserId: context.actorUserId,
      organizationId: context.organizationId,
      storeCode: context.storeCode,
      name: required(formData, "set_name"),
      assetCodes: [required(formData, "first_asset_code"), required(formData, "second_asset_code")],
    })
  }, "store.asset_movement.write", "/store/movement")
}

export async function moveQualityGaugeSetAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) => {
    if (context.storeCode !== "QUALITY") throw new Error("Gauge sets are managed by Quality Store.")
    return repository.moveGaugeSet({
      ...context,
      setId: required(formData, "set_id"),
      ...movementDestination(formData),
      remark: optional(formData, "remark"),
    })
  }, "store.asset_movement.write", "/store/movement")
}

export async function replaceQualityGaugeSetMemberAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) => {
    if (context.storeCode !== "QUALITY") throw new Error("Gauge sets are managed by Quality Store.")
    return repository.replaceGaugeSetMember({
      actorUserId: context.actorUserId,
      organizationId: context.organizationId,
      storeCode: context.storeCode,
      setId: required(formData, "set_id"),
      oldAssetCode: required(formData, "old_asset_code"),
      newAssetCode: required(formData, "new_asset_code"),
    })
  }, "store.asset_movement.write", "/store/movement")
}

export async function disbandQualityGaugeSetAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, (repository, context) => {
    if (context.storeCode !== "QUALITY") throw new Error("Gauge sets are managed by Quality Store.")
    return repository.disbandGaugeSet({
      actorUserId: context.actorUserId,
      organizationId: context.organizationId,
      setId: required(formData, "set_id"),
      storeCode: context.storeCode,
    })
  }, "store.asset_movement.write", "/store/movement")
}

export async function createDepartmentRepairOrderAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, async (departmentRepository, context) => {
    const assetCodes = formData.getAll("asset_code")
      .map((value) => value.toString().trim())
      .filter(Boolean)
    if (!assetCodes.length) throw new Error("Select at least one Unit ID for repair.")
    const accountableStore = await departmentRepository.getStoreByCode(
      context.organizationId, context.storeCode
    )
    const store = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
    const artifacts = createArtifactService({
      connectionString: readAuthEnvironment().connectionString,
      provider: createArtifactStorage(),
    })
    try {
      return await store.createRepairPurchaseOrdersFromSelection({
        accountableStoreId: accountableStore.id,
        actorUserId: context.actorUserId,
        billToCompanyId: optional(formData, "bill_to_company_id"),
        issuanceId: required(formData, "issuance_id"),
        items: assetCodes.map((assetCode) => ({
          assetCode,
          serviceDescription: required(formData, `service_description_${assetCode}`),
          servicePrice: required(formData, `service_price_${assetCode}`),
          supplierId: required(formData, `supplier_${assetCode}`),
          reassignmentDepartmentId: context.storeCode === "MAIN" &&
            formData.get(`reassignment_requested_${assetCode}`)
            ? required(formData, `reassignment_department_${assetCode}`)
            : null,
        })),
        orderDate: optional(formData, "order_date"),
        organizationId: context.organizationId,
        remark: optional(formData, "remark"),
        storeIssuedPdf: storeIssuedPurchaseOrderPdf(artifacts, context.actorUserId),
      })
    } finally {
      await artifacts.close()
      await store.close()
    }
  }, "store.asset_repair.write", "/store/orders")
}

export async function completeDepartmentRepairOrderAction(
  _state: DepartmentStoreActionState,
  formData: FormData
) {
  return withStoreWrite(formData, async (departmentRepository, context) => {
    const accountableStore = await departmentRepository.getStoreByCode(
      context.organizationId, context.storeCode
    )
    const store = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
    try {
      return await store.completeRepairPurchaseOrder({
        accountableStoreId: accountableStore.id,
        actorUserId: context.actorUserId,
        assetCode: required(formData, "asset_code"),
        organizationId: context.organizationId,
        purchaseOrderId: required(formData, "purchase_order_id"),
      })
    } finally {
      await store.close()
    }
  }, "store.asset_repair.write", "/store/orders")
}

/** Item choice meaning "not in the list": the request carries typed text instead. */
const newStoreRequestItem = "new"

function storeRequestsPath(storeCode: string) {
  return `${accountableStoreHref(storeCode)}/requests`
}

export async function createStoreItemRequestAction(
  _state: DepartmentStoreActionState,
  formData: FormData
): Promise<DepartmentStoreActionState> {
  const storeCode = required(formData, "store_code")
  const path = storeRequestsPath(storeCode)
  const session = await requireStoreAccess(storeCode, ["raise_request"], path)
  const repository = createDepartmentStoreRepository({ pool: getWebPostgresPool() })
  try {
    await repository.createItemRequest({
      actorUserId: session.user.id,
      item: required(formData, "item_type_id") === newStoreRequestItem
        ? { itemText: required(formData, "item_text") }
        : { itemTypeId: required(formData, "item_type_id") },
      note: optional(formData, "note"),
      organizationId: await mrmplOrganizationId(),
      quantity: quantity(formData),
      requestedBy: session.user.name?.trim() || session.user.email,
      storeCode,
    })
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The request could not be saved." }
  }
  revalidatePath(path)
  redirect(`${path}?saved=1`)
}

export async function setStoreItemRequestStatusAction(formData: FormData) {
  const storeCode = required(formData, "store_code")
  const path = storeRequestsPath(storeCode)
  const session = await requireStoreAccess(storeCode, ["write"], path)
  const status = required(formData, "status")
  if (status !== "ORDERED" && status !== "CANCELLED") throw new Error("Choose Ordered or Cancelled.")
  const repository = createDepartmentStoreRepository({ pool: getWebPostgresPool() })
  await repository.setItemRequestStatus({
    actorUserId: session.user.id,
    changedBy: session.user.name?.trim() || session.user.email,
    organizationId: await mrmplOrganizationId(),
    requestId: required(formData, "request_id"),
    status,
    storeCode,
  })
  revalidatePath(path)
}
