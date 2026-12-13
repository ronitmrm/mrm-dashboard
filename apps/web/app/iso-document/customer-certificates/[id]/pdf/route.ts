import { createCustomerCertificateRepository } from "@workspace/db"

import { attachmentContentDisposition } from "@/lib/attachment-viewer"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await requireCapability(
    customerCertificatePageAccess.readPermissionKey,
    customerCertificatePageAccess.href
  )
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Certificate not found.", { status: 404 })
  const repository = createCustomerCertificateRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const pdf = await repository.getPdf(id, await repository.organizationIdForCode("MRMPL"))
    return new Response(new Uint8Array(pdf.bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": attachmentContentDisposition(request.url, pdf.fileName),
        "Content-Length": String(pdf.bytes.byteLength),
        "Content-Type": "application/pdf",
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes("not found"))
      return new Response(error.message, { status: 404 })
    throw error
  } finally {
    await repository.close()
  }
}
