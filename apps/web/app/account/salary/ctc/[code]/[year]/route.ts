import {
  createEmployeeDataRepository, createPayrollRepository, createRecruitmentRepository, createStaffQuartersRepository, groupEmployeeTerms,
} from "@workspace/db"

import { attachmentContentDisposition } from "@/lib/attachment-viewer"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { listGrantedCapabilities, requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { buildCtcLetterPdf } from "@/lib/hr/ctc-letter-pdf"
import { ctcSwitchesForMonth } from "@/lib/hr/payroll-cover"
import { ctcInputsForYear, ctcSwitches, FIRST_CTC_MONTH, stayedInMonth } from "@/lib/hr/payroll-rules"

/** CTC letter for one April–March year. HR with View Salary opens anyone's; an employee opens only their own. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string; year: string }> }) {
  const session = await requireAuthenticatedSession("/account/salary")
  const { code, year } = await params
  const employeeCode = decodeURIComponent(code)
  if (!/^\d{4}$/.test(year) || `${year}-04` < FIRST_CTC_MONTH) return new Response("CTC letter not found.", { status: 404 })
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  const employeeData = createEmployeeDataRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const [granted, ownCode] = await Promise.all([
      listGrantedCapabilities(session.user.id, ["hr.payroll.read"]),
      payroll.employeeCodeForUser(organizationId, session.user.id),
    ])
    if (!granted.includes("hr.payroll.read") && ownCode !== employeeCode) return new Response("CTC letter not found.", { status: 404 })
    const slips = await payroll.listSlips(organizationId, {
      fromMonth: `${year}-04`, toMonth: `${Number(year) + 1}-03`, employeeCode, finalOnly: true,
    })
    // Slips come latest month first, so the last one is the first slip of the year: the CTC basis.
    const basis = slips.at(-1)
    if (!basis) return new Response("CTC letter not found.", { status: 404 })
    const terms = groupEmployeeTerms(await recruitment.listEmployeeAssignments(organizationId))
      .filter((term) => term.employeeCode.trim() === employeeCode)
    const cover = (await ctcSwitchesForMonth({ employeeData, organizationId, terms, month: basis.month })).get(employeeCode) ??
      ctcSwitches({ pfStatus: "", esicStatus: "" }, basis.designation)
    const accommodation = stayedInMonth(await quarters.listStays(organizationId, { employeeCode }), basis.month)
    const rates = ctcInputsForYear(await payroll.listCtcSettings(organizationId), Number(year))
    const bytes = await buildCtcLetterPdf(basis, { ...cover, accommodation }, rates)
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": attachmentContentDisposition(request.url, `CTC Letter ${employeeCode} ${year}.pdf`),
        "Content-Length": String(bytes.byteLength),
        "Content-Type": "application/pdf",
      },
    })
  } finally {
    await Promise.all([recruitment.close(), payroll.close(), employeeData.close(), quarters.close()])
  }
}
