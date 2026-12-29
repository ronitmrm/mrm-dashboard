"use server"

import {
  createPrintedDrawingHoldingsRepository,
  PrintedDrawingHoldingError,
  type DrawingRegisterChanges,
} from "@workspace/db"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { drawingRegisterEditAccess } from "@/lib/auth/drawing-register-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { readDrawingQuantitySheet } from "@/lib/drawing-quantity-sheet"
import { masterListOfDrawings } from "@/lib/iso-documents"
import { loadMasterListOfDrawings } from "@/lib/master-list-of-drawings"

const path = masterListOfDrawings.href

async function editor() {
  const session = await requireCapability("pricing.drawing_history.read", path)
  return {
    actorUserId: session.user.id,
    access: await drawingRegisterEditAccess(session.user.id),
  }
}

async function save(actorUserId: string, drawings: DrawingRegisterChanges[]) {
  const repository = createPrintedDrawingHoldingsRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  await repository
    .saveForOrganization({ organizationCode: "MRMPL", actorUserId, drawings })
    .finally(() => repository.close())
  revalidatePath(path)
  revalidatePath(`${path}/[uid]`, "page")
}

/** Saves only the units and remarks the user changed on one drawing. */
export async function saveDrawingRegisterRowAction(
  changes: DrawingRegisterChanges
): Promise<{ error: string }> {
  try {
    const { access, actorUserId } = await editor()
    if (
      changes.quantities.some(({ unit }) => !access.units.includes(unit)) ||
      (changes.remarks !== undefined && !access.remarks)
    ) {
      return { error: "You can change only your own unit's quantity." }
    }
    await save(actorUserId, [changes])
    return { error: "" }
  } catch (error) {
    unstable_rethrow(error)
    return {
      error:
        error instanceof PrintedDrawingHoldingError
          ? error.message
          : "Could not save this drawing. Try again.",
    }
  }
}

/** Saves the filled list. Columns of units the user may not edit are ignored. */
export async function uploadDrawingQuantitiesAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const { access, actorUserId } = await editor()
    if (!access.units.length) {
      throw new Error("You do not have permission to edit any unit.")
    }
    const file = formData.get("quantity_file")
    if (!(file instanceof File) || !/\.xlsx?$/i.test(file.name)) {
      throw new Error("Choose the filled Excel file (.xlsx).")
    }
    const { changes, units } = readDrawingQuantitySheet(
      Buffer.from(await file.arrayBuffer()),
      access.units,
      await loadMasterListOfDrawings()
    )
    if (changes.length) await save(actorUserId, changes)
    return {
      message: `${changes.length} drawings updated for ${units.join(", ")}.`,
    }
  }, "Could not upload the quantities. Try again.")
}
