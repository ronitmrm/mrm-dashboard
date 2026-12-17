import { createStoreRepository } from "@workspace/db"

import {
  artifactDeliveryErrorResponse,
  createArtifactDeliveryResponse,
} from "@/lib/artifact-delivery"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(
  request: Request,
  { params }: { params: Promise<{ photoId: string; requestId: string }> }
) {
  const { photoId, requestId } = await params
  await requireCapability(
    "store.new_item_requests.read",
    "/store/new-item-requests"
  )
  if (!uuidPattern.test(photoId) || !uuidPattern.test(requestId)) {
    return new Response("Item photo was not found.", { status: 404 })
  }
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const photo = await repository.getCodeRequestPhoto({
      codeRequestId: requestId,
      organizationId,
      photoId,
    })
    return await createArtifactDeliveryResponse(request, photo, {
      download: false,
    })
  } catch (error) {
    const delivery = artifactDeliveryErrorResponse(error, {
      failed: "Item photo could not be loaded. Please try again.",
      unavailable: "Item photo is unavailable.",
    })
    if (delivery) return delivery
    if (error instanceof Error && error.message === "Item photo was not found.") {
      return new Response(error.message, { status: 404 })
    }
    throw error
  } finally {
    await repository.close()
  }
}
