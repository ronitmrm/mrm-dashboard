import { createPayrollRepository, createRecruitmentRepository } from "@workspace/db"

import { attachmentContentDisposition } from "@/lib/attachment-viewer"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { buildSalarySlipPdf } from "@/lib/hr/salary-slip-pdf"

/** HR with View Salary opens any slip; an employee opens only their own slips from Final months. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireAuthenticatedSession("/account/salary")
  const { id } = await params
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const [slip, granted, ownCode] = await Promise.all([
      payroll.getSlip(organizationId, id),
      listGrantedCapabilities(session.user.id, ["hr.payroll.read"]),
      payroll.employeeCodeForUser(organizationId, session.user.id),
    ])
    const allowed = slip && (granted.includes("hr.payroll.read") ||
      (slip.status === "FINAL" && ownCode !== null && slip.employeeCode === ownCode))
    if (!slip || !allowed) return new Response("Salary slip not found.", { status: 404 })
    const bytes = await buildSalarySlipPdf(slip)
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": attachmentContentDisposition(request.url, `Salary Slip ${slip.employeeCode} ${slip.month}.pdf`),
        "Content-Length": String(bytes.byteLength),
        "Content-Type": "application/pdf",
      },
    })
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
}
