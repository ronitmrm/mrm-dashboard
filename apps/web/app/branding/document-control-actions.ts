"use server"

import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"
import {
  isBrandingType,
  type BrandingType,
} from "@workspace/db/branding-domain"
import { parseDocumentControlMetadata } from "@workspace/db/document-control-domain"
import { generateBrandingPdf } from "@/lib/branding/pdf"
import { withDocumentControl } from "@/lib/branding/document-control"

function actionType(value: string): BrandingType {
  if (!isBrandingType(value)) throw new Error("Document type is invalid.")
  return value
}

function message(error: unknown) {
  unstable_rethrow(error)
  return error instanceof Error && !("code" in error)
    ? error.message
    : "The document could not be updated. Please try again."
}

function revalidateDocument(type: BrandingType, documentId: string) {
  revalidatePath(`/branding/${type}`)
  revalidatePath(`/branding/${type}/${documentId}`)
  revalidatePath(`/registers/${type}`)
}

export async function saveDocumentControlMetadata(input: {
  documentId: string
  version: number
  metadata: unknown
}) {
  try {
    await withDocumentControl(
      "manage",
      ({ repository, organizationId, userId }) =>
        repository.saveControlMetadata({
          organizationId,
          documentId: input.documentId,
          version: input.version,
          metadata: parseDocumentControlMetadata(input.metadata),
          userId,
        })
    )
    revalidatePath("/branding", "layout")
    revalidatePath("/registers", "layout")
    return { success: true }
  } catch (error) {
    return { error: message(error) }
  }
}

export async function submitDocumentRevision(input: {
  type: string
  documentId: string
  revisionId: string
  version: number
}) {
  const type = actionType(input.type)
  try {
    await withDocumentControl(
      "manage",
      ({ repository, organizationId, userId }) =>
        repository.submitForApproval({
          organizationId,
          type,
          documentId: input.documentId,
          revisionId: input.revisionId,
          version: input.version,
          userId,
        })
    )
    revalidateDocument(type, input.documentId)
    return { success: true }
  } catch (error) {
    return { error: message(error) }
  }
}

export async function decideDocumentApproval(input: {
  documentId: string
  revisionId: string
  version: number
  approve: boolean
  remarks: string
  type: string
}) {
  const type = actionType(input.type)
  try {
    await withDocumentControl(
      "approve",
      ({ repository, organizationId, userId }) =>
        repository.decideApproval(
          {
            organizationId,
            type,
            documentId: input.documentId,
            revisionId: input.revisionId,
            version: input.version,
            userId,
            approve: input.approve,
            remarks: input.remarks,
          },
          generateBrandingPdf
        )
    )
    revalidateDocument(type, input.documentId)
    return { success: true }
  } catch (error) {
    return { error: message(error) }
  }
}
