"use server"

import {
  createPrintedDrawingHoldingsRepository,
  PrintedDrawingHoldingError,
  type DrawingRegisterChanges,
} from "@workspace/db"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { commercialTaskCapabilities } from "@/lib/auth/task-capabilities"
import { masterListOfDrawings } from "@/lib/iso-documents"

/** Saves only the units and remarks the user changed on one drawing. */
export async function saveDrawingRegisterRowAction(
  changes: DrawingRegisterChanges
): Promise<{ error: string }> {
  const path = masterListOfDrawings.href
  await requireCapability("pricing.drawing_history.read", path)
  const session = await requireCapability(
    commercialTaskCapabilities.updateDrawingHistory,
    path
  )
  const repository = createPrintedDrawingHoldingsRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    await repository.saveForOrganization({
      ...changes,
      organizationCode: "MRMPL",
      actorUserId: session.user.id,
    })
    revalidatePath(path)
    revalidatePath(`${path}/[uid]`, "page")
    return { error: "" }
  } catch (error) {
    unstable_rethrow(error)
    return {
      error:
        error instanceof PrintedDrawingHoldingError
          ? error.message
          : "Could not save this drawing. Try again.",
    }
  } finally {
    await repository.close()
  }
}
