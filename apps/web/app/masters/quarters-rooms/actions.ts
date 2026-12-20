"use server"

import { createRecruitmentRepository, createStaffQuartersRepository } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { masterCapability, type MasterAction } from "@/lib/auth/master-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { quartersRoomsMasterHref } from "@/lib/hr/quarters"

const field = (formData: FormData, name: string, max: number) => (formData.get(name)?.toString() ?? "").trim().slice(0, max)

/** Runs a room change and returns to the master page with a success or error message. */
async function withRoomFeedback(
  action: MasterAction,
  view: "dataEntry" | "masterTables",
  change: (context: { quarters: ReturnType<typeof createStaffQuartersRepository>; organizationId: string; actorUserId: string }) => Promise<string>,
) {
  const href = quartersRoomsMasterHref(view)
  const session = await requireCapability(masterCapability("quarters_rooms", action), href)
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    outcome = { success: await change({ quarters, organizationId, actorUserId: session.user.id }) }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : "Nothing was saved." }
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
  revalidatePath("/masters/quarters-rooms")
  revalidatePath("/hr/quarters")
  redirect(`${href}&${new URLSearchParams(outcome)}`)
}

export async function saveQuartersRoomAction(formData: FormData) {
  const isNew = formData.get("isNew") === "1"
  await withRoomFeedback("save", isNew ? "dataEntry" : "masterTables", async ({ quarters, organizationId, actorUserId }) => {
    const roomNo = field(formData, "roomNo", 20)
    await quarters.saveRoom({
      organizationId,
      room: { roomNo, floor: field(formData, "floor", 40), category: field(formData, "category", 100), capacity: Number(field(formData, "capacity", 4)) },
      isNew,
      actorUserId,
    })
    return isNew ? `Room ${roomNo} added.` : `Room ${roomNo} saved.`
  })
}

export async function deleteQuartersRoomAction(formData: FormData) {
  await withRoomFeedback("delete", "masterTables", async ({ quarters, organizationId, actorUserId }) => {
    const roomNo = field(formData, "roomNo", 20)
    await quarters.deleteRoom({ organizationId, roomNo, actorUserId })
    return `Room ${roomNo} deleted.`
  })
}
