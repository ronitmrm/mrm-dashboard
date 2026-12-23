"use server"
import { revalidatePath } from "next/cache"
import { unstable_rethrow } from "next/navigation"
import { brandingType, withBranding } from "@/lib/branding/server"
import {
  isUploadedDocumentType,
  parseBrandingContent,
  parseUploadedDocumentContent,
} from "@workspace/db/branding-domain"
import { generateBrandingPdf } from "@/lib/branding/pdf"
import { requireCapability } from "@/lib/auth/require-capability"
import { documentControlCapabilities } from "@/lib/auth/document-control-capabilities"
function message(error: unknown) {
  unstable_rethrow(error)
  return error instanceof Error && !("code" in error)
    ? error.message
    : "The document could not be saved. Please try again."
}
/** SOPs, Policies, Work Instructions and Controlled Documents: details + PDF. */
export async function saveUploadedDocument(form: FormData) {
  const type = brandingType(String(form.get("type")))
  try {
    if (!isUploadedDocumentType(type))
      throw new Error("Notices are written in the app.")
    await requireCapability(
      documentControlCapabilities.manage,
      `/branding/${type}`
    )
    const id = await withBranding(
      type,
      "write",
      async ({ repository, ...context }) => {
        const file = form.get("pdf")
        let uploadedPdf: Uint8Array | undefined
        if (file instanceof File && file.size) {
          if (file.size > 5242880)
            throw new Error("Upload a PDF no larger than 5 MB.")
          uploadedPdf = new Uint8Array(await file.arrayBuffer())
          const { PDFDocument } = await import("pdf-lib")
          try {
            const pdf = await PDFDocument.load(uploadedPdf)
            if (!pdf.getPageCount()) throw new Error("Empty PDF")
          } catch {
            throw new Error("Upload a valid, unencrypted PDF.")
          }
        }
        return repository.save({
          ...context,
          type,
          documentId: String(form.get("documentId") || "") || undefined,
          version: Number(form.get("version")),
          uploadedPdf,
          number: String(form.get("number") ?? ""),
          revision: form.has("revision")
            ? Number(form.get("revision"))
            : undefined,
          content: parseUploadedDocumentContent({
            title: form.get("title"),
            department: form.get("department"),
            changeReason: form.get("changeReason") ?? "",
          }),
        })
      }
    )
    revalidatePath(`/branding/${type}`)
    revalidatePath(`/branding/${type}/${id}`)
    return { id }
  } catch (error) {
    return { error: message(error) }
  }
}
/** Notices are the only documents still written in the app. */
export async function saveNoticeDraft(input: {
  documentId?: string
  version?: number
  content: unknown
}) {
  const type = "notice"
  try {
    await requireCapability(documentControlCapabilities.manage, `/branding/${type}`)
    const id = await withBranding(type, "write", ({ repository, ...context }) =>
      repository.save({
        ...context,
        type,
        documentId: input.documentId,
        version: input.version,
        content: parseBrandingContent(input.content, type),
      })
    )
    revalidatePath(`/branding/${type}`)
    revalidatePath(`/branding/${type}/${id}`)
    return { id }
  } catch (error) {
    return { error: message(error) }
  }
}
export async function reviseBrandingDocument(input: {
  type: string
  documentId: string
}) {
  const type = brandingType(input.type)
  try {
    await requireCapability(
      documentControlCapabilities.manage,
      `/branding/${type}/${input.documentId}`
    )
    await withBranding(type, "write", ({ repository, ...context }) =>
      repository.revise({ ...context, type, documentId: input.documentId })
    )
    revalidatePath(`/branding/${type}/${input.documentId}`)
    return { success: true }
  } catch (error) {
    return { error: message(error) }
  }
}
export async function issueBrandingDocument(input: {
  type: string
  documentId: string
  revisionId: string
  version: number
}) {
  const type = brandingType(input.type)
  try {
    await requireCapability(
      documentControlCapabilities.release,
      `/branding/${type}/${input.documentId}`
    )
    await withBranding(type, "write", ({ repository, ...context }) =>
      repository.issue(
        {
          ...context,
          type,
          documentId: input.documentId,
          revisionId: input.revisionId,
          version: input.version,
        },
        generateBrandingPdf
      )
    )
    revalidatePath(`/branding/${type}`)
    revalidatePath(`/branding/${type}/${input.documentId}`)
    revalidatePath(`/registers/${type}`)
    return { success: true }
  } catch (error) {
    return { error: message(error) }
  }
}
