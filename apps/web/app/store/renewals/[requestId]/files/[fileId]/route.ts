import { createStoreRenewalRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import {
  artifactDeliveryErrorResponse,
  createArtifactDeliveryResponse,
} from "@/lib/artifact-delivery"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalHref } from "@/lib/store/renewal-labels"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ requestId: string; fileId: string }> }
) {
  const { requestId, fileId } = await params
  const session = await requireAuthenticatedSession(renewalHref(requestId))
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  try {
    const organizationId = await renewals.organizationIdForCode("MRMPL")
    const renewal = await renewals.getRenewalRequest(organizationId, requestId)
    if (!renewal) return new Response("Renewal request not found.", { status: 404 })
    if (!(await readRenewalAccess(session.user.id, renewal.storeCode)).canView) {
      redirect("/unauthorized")
    }
    const file = await renewals.getRenewalFile({ fileId, organizationId, requestId })
    if (!file) return new Response("File not found.", { status: 404 })
    return await createArtifactDeliveryResponse(request, file, {
      download: new URL(request.url).searchParams.has("download"),
    })
  } catch (error) {
    const delivery = artifactDeliveryErrorResponse(error, {
      failed: "File could not be loaded. Please try again.",
      unavailable: "File is unavailable.",
    })
    if (delivery) return delivery
    throw error
  }
}
