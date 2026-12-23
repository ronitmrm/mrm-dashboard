"use server"

import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"

import { withDocumentRequests } from "@/lib/document-requests"
import { documentRequests } from "@/lib/iso-documents"

type Context = Parameters<Parameters<typeof withDocumentRequests>[0]>[0]

async function run(
  operation: (context: Context) => Promise<void>
): Promise<{ error?: string }> {
  try {
    await withDocumentRequests(operation)
    revalidatePath(documentRequests.href)
    return {}
  } catch (error) {
    unstable_rethrow(error)
    return {
      error:
        error instanceof Error && !("code" in error)
          ? error.message
          : "The request could not be saved. Please try again.",
    }
  }
}

export async function createDocumentRequest(input: {
  revisesDocumentId?: string
  type: string
  title: string
  department: string
  details: string
}) {
  return run(({ repository, organizationId, userId, userName, seesAll }) =>
    repository.create({
      revisesDocumentId: input.revisesDocumentId,
      type: input.type,
      title: input.title,
      department: input.department,
      details: input.details,
      organizationId,
      userId,
      userName,
      seesAll,
    })
  )
}

export async function declineDocumentRequest(input: {
  requestId: string
  reason: string
}) {
  return run(async ({ repository, organizationId, userName, canMake }) => {
    if (!canMake) throw new Error("Only the document maker can decline.")
    await repository.decline({
      requestId: input.requestId,
      reason: input.reason,
      organizationId,
      userName,
    })
  })
}
