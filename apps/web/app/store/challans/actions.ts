"use server"

import { createHash } from "node:crypto"
import { createArtifactService, createStoreChallanRepository, signedChallanPurpose } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { createArtifactStorage } from "@/lib/artifact-storage-providers"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import {
  consumePendingArtifactUpload,
  pendingUploadAuthorizationForUser,
  pendingUploadId,
} from "@/lib/pending-artifact-upload-server"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readChallanStores } from "@/lib/store/challan-access"
import { challanHref } from "@/lib/store/challan-labels"

/** Loads the challan and checks that the user may work on it. */
async function handledChallan(data: FormData) {
  const challanId = data.get("challan_id")?.toString() ?? ""
  const session = await requireAuthenticatedSession(challanHref(challanId))
  const challans = createStoreChallanRepository({ pool: getWebPostgresPool() })
  const organizationId = await challans.organizationIdForCode("MRMPL")
  const challan = await challans.getChallan(organizationId, challanId)
  if (!challan) throw new Error("Challan was not found.")
  if (!(await readChallanStores(session.user.id)).handle.includes(challan.storeCode)) redirect("/unauthorized")
  return { actorUserId: session.user.id, challan, challans, organizationId }
}

export async function finishChallanAction(data: FormData) {
  const { actorUserId, challan, challans, organizationId } = await handledChallan(data)
  await challans.finishChallan({ actorUserId, challanId: challan.id, organizationId })
  revalidatePath("/store/challans", "layout")
}

export async function saveSignedChallanAction(data: FormData) {
  return withCsvImportFeedback(async () => {
    const { actorUserId, challan, organizationId } = await handledChallan(data)
    const uploadId = pendingUploadId(data, "signed_copy")
    if (!uploadId) throw new Error("Choose the photo or PDF of the signed challan.")
    if (!challan.finishedAt) throw new Error("Finish the challan first.")
    const target = { id: challan.id, schema: "store", table: "challans" }
    const artifacts = createArtifactService({
      connectionString: readAuthEnvironment().connectionString,
      provider: createArtifactStorage(),
    })
    try {
      await consumePendingArtifactUpload({
        authorization: await pendingUploadAuthorizationForUser(actorUserId),
        expectedIntent: { challanId: challan.id, kind: "store-signed-challan" },
        finalize: async (file) => {
          const sha256 = createHash("sha256").update(file.bytes).digest("hex")
          const artifact = await artifacts.store({
            actorUserId,
            authorizeTarget: async (client) => {
              const row = await client.query(
                `SELECT 1 FROM store.challans WHERE id = $1 AND organization_id = $2 FOR KEY SHARE`,
                [challan.id, organizationId]
              )
              if (!row.rows[0]) throw new Error("Challan was not found.")
            },
            bytes: file.bytes,
            fileName: file.fileName,
            idempotencyKey: [signedChallanPurpose, challan.id, sha256].join(":"),
            mediaType: file.mediaType,
            organizationId,
            origin: "uploaded",
            pendingUploadId: file.pendingUploadId,
            purpose: signedChallanPurpose,
            target,
          })
          return { binding: { artifactId: artifact.id, purpose: signedChallanPurpose, target }, value: undefined }
        },
        recover: () => undefined,
        uploadId,
      })
    } finally {
      await artifacts.close()
    }
    revalidatePath("/store/challans", "layout")
  }, "Signed copy was not saved.")
}
