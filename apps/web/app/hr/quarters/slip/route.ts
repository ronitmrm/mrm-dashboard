import { createRecruitmentRepository, createStaffQuartersRepository } from "@workspace/db"

import { attachmentContentDisposition } from "@/lib/attachment-viewer"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { employeeDirectory } from "@/lib/hr/quarters"
import { buildQuartersSlipPdf, quartersSlipNumber } from "@/lib/hr/quarters-slip-pdf"

/** Entry or exit slip for everyone who came into or left one room on one day. */
export async function GET(request: Request) {
  await requireCapability("hr.quarters.manage", "/hr/quarters")
  const params = new URL(request.url).searchParams
  const direction = params.get("direction") === "out" ? "out" : "in"
  const roomNo = params.get("room") ?? ""
  const date = params.get("date") ?? ""
  if (!roomNo || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Response("Slip not found.", { status: 404 })
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const roomStays = (await quarters.listStays(organizationId, { withWaiting: true })).filter((stay) => stay.roomNo === roomNo)
    const members = roomStays
      .filter((stay) => direction === "in" ? stay.inDate === date : stay.outDate === date)
      .sort((left, right) => Number(!left.employeeCode) - Number(!right.employeeCode) || left.personName.localeCompare(right.personName))
    if (!members.length) return new Response("Slip not found.", { status: 404 })
    // Nobody is left in the room after that day: the out slip then carries the room check points.
    const roomEmptied = !roomStays.some((stay) => stay.inDate <= date && (!stay.outDate || stay.outDate > date))
    const directory = employeeDirectory(await recruitment.listEmployeeAssignments(organizationId))
    const employeeNames = new Map([...directory].map(([code, employee]) => [code, employee.name]))
    const bytes = await buildQuartersSlipPdf({ direction, roomNo, date, members, employeeNames, roomEmptied })
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": attachmentContentDisposition(request.url, `${quartersSlipNumber(direction, roomNo, date)}.pdf`),
        "Content-Length": String(bytes.byteLength),
        "Content-Type": "application/pdf",
      },
    })
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
}
