import { createStoreChallanRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import { artifactDeliveryErrorResponse, createArtifactDeliveryResponse } from "@/lib/artifact-delivery"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readChallanStores } from "@/lib/store/challan-access"
import { challanHref } from "@/lib/store/challan-labels"

export async function GET(request: Request, { params }: { params: Promise<{ challanId: string }> }) {
  const { challanId } = await params
  const session = await requireAuthenticatedSession(challanHref(challanId))
  const challans = createStoreChallanRepository({ pool: getWebPostgresPool() })
  const organizationId = await challans.organizationIdForCode("MRMPL")
  const challan = await challans.getChallan(organizationId, challanId)
  if (!challan) return new Response("Challan not found.", { status: 404 })
  if (!(await readChallanStores(session.user.id)).view.includes(challan.storeCode)) redirect("/unauthorized")
  const file = await challans.getSignedCopy(organizationId, challan.id)
  if (!file) return new Response("Signed copy not found.", { status: 404 })
  try {
    return await createArtifactDeliveryResponse(request, file, {
      download: new URL(request.url).searchParams.has("download"),
    })
  } catch (error) {
    const delivery = artifactDeliveryErrorResponse(error, {
      failed: "Signed copy could not be loaded. Please try again.",
      unavailable: "Signed copy is unavailable.",
    })
    if (delivery) return delivery
    throw error
  }
}
