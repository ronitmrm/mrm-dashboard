"use server"

import { createHash } from "node:crypto"
import {
  createArtifactService,
  createStoreRenewalRepository,
  createStoreRepository,
  renewalPriceMissing,
  type RenewalPointInput,
} from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import * as XLSX from "xlsx"

import { createArtifactStorage } from "@/lib/artifact-storage-providers"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import {
  consumePendingArtifactUpload,
  pendingUploadAuthorizationForUser,
  pendingUploadId,
  pendingUploadIds,
  preparePendingArtifactUploadForFinalAction,
} from "@/lib/pending-artifact-upload-server"
import type { PendingUploadIntent } from "@/lib/artifact-upload-contract"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { storeIssuedPurchaseOrderPdf } from "@/lib/store/issued-purchase-order-pdf"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalPointColumns } from "@/lib/store/renewal-labels"

const listPath = "/store/renewals"
const maximumPhotoCount = 8

function required(data: FormData, key: string) {
  const value = data.get(key)?.toString().trim()
  if (!value) throw new Error(`${key.replaceAll("_", " ")} is required.`)
  return value
}

function optional(data: FormData, key: string) {
  return data.get(key)?.toString().trim() || null
}

function repository() {
  return createStoreRenewalRepository({ pool: getWebPostgresPool() })
}

function refresh(requestId: string, assetCode: string) {
  revalidatePath(listPath)
  revalidatePath("/store/challans", "layout")
  revalidatePath(`${listPath}/${requestId}`)
  revalidatePath(`/store/assets/${encodeURIComponent(assetCode)}`)
  revalidatePath(`/department-store/assets/${encodeURIComponent(assetCode)}`)
}

async function withRequest(
  data: FormData,
  need: "canHandle" | "canInspect",
  operation: (input: {
    actorUserId: string
    actorName: string
    organizationId: string
    renewals: ReturnType<typeof repository>
    request: NonNullable<Awaited<ReturnType<ReturnType<typeof repository>["getRenewalRequest"]>>>
    requestId: string
  }) => Promise<unknown>
) {
  const requestId = required(data, "request_id")
  const session = await requireAuthenticatedSession(`${listPath}/${requestId}`)
  const renewals = repository()
  const organizationId = await renewals.organizationIdForCode("MRMPL")
  const request = await renewals.getRenewalRequest(organizationId, requestId)
  if (!request) throw new Error("Renewal request was not found.")
  const access = await readRenewalAccess(session.user.id, request.storeCode)
  if (!access[need]) redirect("/unauthorized")
  await operation({
    actorUserId: session.user.id,
    actorName: session.user.name || session.user.email,
    organizationId,
    renewals,
    request,
    requestId,
  })
  refresh(requestId, request.assetCode)
}

type RenewalPoInput = { actorUserId: string; data: FormData; organizationId: string; requestId: string }

async function issueRenewalPurchaseOrder({ actorUserId, data, organizationId, requestId }: RenewalPoInput) {
  const artifacts = createArtifactService({
    connectionString: readAuthEnvironment().connectionString,
    provider: createArtifactStorage(),
  })
  try {
    await createStoreRepository({ pool: getWebPostgresPool() }).createRenewalPurchaseOrder({
      actorUserId,
      billToCompanyId: optional(data, "bill_to_company_id"),
      organizationId,
      requestId,
      storeIssuedPdf: storeIssuedPurchaseOrderPdf(artifacts, actorUserId),
      supplierId: required(data, "supplier_id"),
    })
  } finally {
    await artifacts.close()
  }
  revalidatePath("/store/orders")
}

/** For renewals approved before POs existed, or when the PO could not be made at approval. */
export async function makeRenewalPurchaseOrderAction(data: FormData) {
  return withCsvImportFeedback(
    () => withRequest(data, "canInspect", ({ actorUserId, organizationId, requestId }) =>
      issueRenewalPurchaseOrder({ actorUserId, data, organizationId, requestId })),
    "PO was not made."
  )
}

export async function createRenewalRequestAction(data: FormData) {
  const session = await requireAuthenticatedSession(`${listPath}/new`)
  const unitId = required(data, "unit_id")
  const renewals = repository()
  const organizationId = await renewals.organizationIdForCode("MRMPL")
  const asset = await renewals.assetRenewalState(organizationId, unitId)
  if (!asset) throw new Error("Unit ID was not found.")
  if (!(await readRenewalAccess(session.user.id, asset.storeCode)).canHandle) {
    redirect("/unauthorized")
  }
  const { id } = await renewals.createRenewalRequest({
    actorUserId: session.user.id,
    assetCode: unitId,
    organizationId,
    reason: required(data, "reason"),
    requestedBy: session.user.name || session.user.email,
  })
  refresh(id, unitId)
  redirect(`${listPath}/${id}`)
}

/** Fields are named reading_<sample>_<pointId>. */
function submittedReadings(data: FormData) {
  return [...data.entries()].flatMap(([key, value]) => {
    const [, sample, pointId] = /^reading_(\d+)_(.+)$/.exec(key) ?? []
    return sample && pointId ? [{ pointId, sample: Number(sample), value: value.toString() }] : []
  })
}

/** Checks the uploaded report and photos before the check is saved; `attach` then keeps them on it. */
async function prepareCheckFiles({ actorUserId, data, organizationId, requestId }: {
  actorUserId: string; data: FormData; organizationId: string; requestId: string
}) {
  const reportId = pendingUploadId(data, "renewal_report")
  const photoIds = pendingUploadIds(data, "renewal_photos")
  if (photoIds.length > maximumPhotoCount) {
    throw new Error(`Attach no more than ${maximumPhotoCount} photos.`)
  }
  const uploads: Array<{ intent: PendingUploadIntent; purpose: string; uploadId: string }> = [
    ...(reportId
      ? [{ intent: { kind: "store-renewal-report" as const, requestId }, purpose: "renewal-report", uploadId: reportId }]
      : []),
    ...photoIds.map((uploadId, index) => ({
      intent: { index: index + 1, kind: "store-renewal-photo" as const, requestId },
      purpose: `renewal-photo:${index + 1}`,
      uploadId,
    })),
  ]
  const authorization = uploads.length ? await pendingUploadAuthorizationForUser(actorUserId) : null
  if (authorization) {
    for (const upload of uploads) {
      await preparePendingArtifactUploadForFinalAction({
        authorization,
        expectedIntent: upload.intent,
        uploadId: upload.uploadId,
      })
    }
  }
  return {
    async attach(checkId: string) {
      if (!authorization) return
      const target = { id: checkId, schema: "store", table: "renewal_checks" }
      const artifacts = createArtifactService({
        connectionString: readAuthEnvironment().connectionString,
        provider: createArtifactStorage(),
      })
      try {
        for (const upload of uploads) {
          await consumePendingArtifactUpload({
            authorization,
            expectedIntent: upload.intent,
            finalize: async (file) => {
              const sha256 = createHash("sha256").update(file.bytes).digest("hex")
              const artifact = await artifacts.store({
                actorUserId,
                authorizeTarget: async (client) => {
                  const check = await client.query(
                    `SELECT 1 FROM store.renewal_checks
                     WHERE id = $1 AND organization_id = $2 FOR KEY SHARE`,
                    [checkId, organizationId]
                  )
                  if (!check.rows[0]) throw new Error("Renewal check was not found.")
                },
                bytes: file.bytes,
                fileName: file.fileName,
                idempotencyKey: [upload.purpose, checkId, sha256].join(":"),
                mediaType: file.mediaType,
                organizationId,
                origin: "uploaded",
                pendingUploadId: file.pendingUploadId,
                purpose: upload.purpose,
                target,
              })
              return {
                binding: { artifactId: artifact.id, purpose: upload.purpose, target },
                value: undefined,
              }
            },
            recover: () => undefined,
            uploadId: upload.uploadId,
          })
        }
      } finally {
        await artifacts.close()
      }
    },
  }
}

export async function recordRenewalCheckAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canInspect", async ({ actorName, actorUserId, organizationId, renewals, request, requestId }) => {
    const readings = submittedReadings(data)
    if (data.get("intent") === "draft") {
      await renewals.saveRenewalCheckDraft({
        actorUserId,
        organizationId,
        readings,
        remark: optional(data, "remark"),
        requestId,
        savedBy: actorName,
      })
      return
    }
    // Approving a renewal also makes its PO, so check those fields before saving the approval.
    const makesPo = request.kind === "RENEWAL" && request.status === "REQUESTED" && data.get("result") === "OK"
    if (makesPo) {
      const supplierId = required(data, "supplier_id")
      const prices = await renewals.listRenewalPrices(organizationId, request.itemTypeId)
      if (!prices.some((price) => price.supplierId === supplierId)) throw new Error(renewalPriceMissing)
    }
    const files = await prepareCheckFiles({ actorUserId, data, organizationId, requestId })
    const result = required(data, "result")
    if (result !== "OK" && result !== "NOT_OK") throw new Error("Choose OK or Not OK.")
    const { checkId } = await renewals.recordRenewalCheck({
      actorUserId,
      checkedBy: actorName,
      organizationId,
      readings,
      remark: optional(data, "remark"),
      requestId,
      result,
    })
    if (makesPo) {
      try {
        await issueRenewalPurchaseOrder({ actorUserId, data, organizationId, requestId })
      } catch (error) {
        // The approval is saved; the page then shows "PO Pending" with a Make PO form.
        console.error("Renewal PO was not made at approval.", error)
      }
    }
    await files.attach(checkId)
  }), "Check was not saved.")
}

export async function sendForSamplesAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorName, actorUserId, organizationId, renewals, requestId }) => {
    // The select's values are STORE:<code>, DEPARTMENT:<code> or VENDOR:<id>.
    const [, holderType, holderReference] = /^(DEPARTMENT|STORE|VENDOR):(.+)$/.exec(required(data, "sample_maker")) ?? []
    if (!holderType || !holderReference) throw new Error("Choose the store, department or vendor making the samples.")
    return renewals.sendForSamples({
      actorUserId,
      holderReference,
      holderType: holderType as "DEPARTMENT" | "STORE" | "VENDOR",
      movedBy: actorName,
      organizationId,
      requestId,
    })
  }), "Unit ID was not sent for samples.")
}

export async function sendRenewalToSupplierAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorName, actorUserId, organizationId, renewals, requestId }) =>
    renewals.sendRenewalToSupplier({
      actorUserId,
      movedBy: actorName,
      organizationId,
      requestId,
      supplierId: optional(data, "supplier_id"),
    })
  ), "Unit ID was not sent to the supplier.")
}

export async function receiveRenewalFromSupplierAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorName, actorUserId, organizationId, renewals, requestId }) =>
    renewals.receiveRenewalFromSupplier({ actorUserId, movedBy: actorName, organizationId, requestId })
  ), "Unit ID was not received back.")
}

export async function completeRenewalAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorName, actorUserId, organizationId, renewals, requestId }) =>
    renewals.completeRenewal({
      actorUserId,
      completedBy: actorName,
      completedOn: required(data, "completed_on"),
      organizationId,
      requestId,
    })
  ), "Renewal was not completed.")
}

export async function saveRenewalBillAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorUserId, organizationId, renewals, requestId }) =>
    renewals.saveRenewalBill({
      actorUserId,
      billDate: optional(data, "bill_date"),
      billNumber: required(data, "bill_number"),
      cost: required(data, "cost"),
      organizationId,
      remark: optional(data, "bill_remark"),
      requestId,
    })
  ), "Bill was not saved.")
}

export async function sendBackForCorrectionAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canInspect", async ({ actorName, actorUserId, organizationId, renewals, requestId }) => {
    const fault = required(data, "fault")
    const files = await prepareCheckFiles({ actorUserId, data, organizationId, requestId })
    const { checkId } = await renewals.sendBackForCorrection({
      actorUserId,
      fault,
      foundBy: actorName,
      organizationId,
      readings: submittedReadings(data),
      requestId,
    })
    await files.attach(checkId)
  }), "Unit ID was not sent back for correction.")
}

export async function cancelRenewalAction(data: FormData) {
  return withCsvImportFeedback(() => withRequest(data, "canHandle", ({ actorUserId, organizationId, renewals, requestId }) =>
    renewals.cancelRenewal({ actorUserId, organizationId, requestId })
  ), "Request was not cancelled.")
}

export async function saveRenewalPointsAction(data: FormData) {
  const typeCode = required(data, "type_code")
  const session = await requireAuthenticatedSession(`/store/assets/${encodeURIComponent(typeCode)}`)
  if (!(await readRenewalAccess(session.user.id, null)).canInspect) redirect("/unauthorized")
  const column = (key: string) => data.getAll(key).map((value) => value.toString())
  const [names, specifications, instruments, plus, minus, inputTypes, remarks] = [
    "point_name", "point_specification", "point_instrument", "point_tolerance_plus",
    "point_tolerance_minus", "point_input_type", "point_remark",
  ].map(column)
  const points = (names ?? [])
    .map((name, index) => ({
      inputType: inputTypes?.[index] ?? "number",
      instrument: instruments?.[index] ?? "",
      name,
      remark: remarks?.[index] ?? "",
      specification: specifications?.[index] ?? "",
      toleranceMinus: minus?.[index] ?? "",
      tolerancePlus: plus?.[index] ?? "",
    }))
    .filter((point) => [point.name, point.specification, point.tolerancePlus, point.toleranceMinus]
      .some((value) => value.trim()))
  return withCsvImportFeedback(async () => {
    const renewals = repository()
    const result = await renewals.saveRenewalPoints({
      actorUserId: session.user.id,
      itemTypeId: required(data, "item_type_id"),
      organizationId: await renewals.organizationIdForCode("MRMPL"),
      points,
    })
    revalidatePath(`/store/assets/${encodeURIComponent(typeCode)}`)
    revalidatePath("/department-store/assets/[unitId]", "page")
    return { message: `Saved ${result.saved} parameters.` }
  }, "Parameters were not saved.")
}

/** Bulk update: every Asset Code in the file gets exactly the parameter rows listed for it. */
export async function importRenewalPointsAction(data: FormData) {
  const session = await requireAuthenticatedSession(listPath)
  if (!(await readRenewalAccess(session.user.id, null)).canInspect) redirect("/unauthorized")
  return withCsvImportFeedback(async () => {
    const file = data.get("renewal_points_file")
    if (!(file instanceof File) || !file.size) throw new Error("Choose a CSV or Excel file.")
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) throw new Error("Only CSV, XLSX or XLS files are accepted.")
    const workbook = XLSX.read(Buffer.from(await file.arrayBuffer()), { type: "buffer" })
    const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ""]
    const rows = sheet
      ? XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false })
      : []
    const cell = (row: Record<string, unknown>, column: (typeof renewalPointColumns)[number]) =>
      String(row[column] ?? "").trim()
    const assets = new Map<string, { typeCode: string; points: RenewalPointInput[] }>()
    rows.forEach((row, index) => {
      if (renewalPointColumns.every((column) => !cell(row, column))) return
      const typeCode = cell(row, "Asset Code")
      if (!typeCode) throw new Error(`Row ${index + 2}: Asset Code is required.`)
      const asset = assets.get(typeCode.toLowerCase()) ?? { typeCode, points: [] }
      asset.points.push({
        inputType: cell(row, "Input"),
        instrument: cell(row, "Instrument"),
        name: cell(row, "Parameter"),
        remark: cell(row, "Remark"),
        specification: cell(row, "Spec"),
        toleranceMinus: cell(row, "Tol -"),
        tolerancePlus: cell(row, "Tol +"),
      })
      assets.set(typeCode.toLowerCase(), asset)
    })
    const renewals = repository()
    const result = await renewals.importRenewalPoints({
      actorUserId: session.user.id,
      assets: [...assets.values()],
      organizationId: await renewals.organizationIdForCode("MRMPL"),
    })
    for (const asset of assets.values())
      revalidatePath(`/store/assets/${encodeURIComponent(asset.typeCode)}`)
    return {
      message: `Saved ${result.parameters} parameters for ${result.assetCodes} Asset Code${result.assetCodes === 1 ? "" : "s"}.`,
    }
  }, "Parameter upload failed.")
}
