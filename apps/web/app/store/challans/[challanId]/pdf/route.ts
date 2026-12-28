import { createStoreChallanRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readChallanStores } from "@/lib/store/challan-access"
import { challanHref } from "@/lib/store/challan-labels"
import { buildStoreChallanPdf } from "@/lib/store/challan-pdf"

export async function GET(_request: Request, { params }: { params: Promise<{ challanId: string }> }) {
  const { challanId } = await params
  const session = await requireAuthenticatedSession(challanHref(challanId))
  const challans = createStoreChallanRepository({ pool: getWebPostgresPool() })
  const challan = await challans.getChallan(await challans.organizationIdForCode("MRMPL"), challanId)
  if (!challan) return new Response("Challan not found.", { status: 404 })
  if (!(await readChallanStores(session.user.id)).view.includes(challan.storeCode)) redirect("/unauthorized")
  if (!challan.finishedAt) return new Response("Finish the challan before printing it.", { status: 409 })
  return new Response(Buffer.from(await buildStoreChallanPdf(challan)), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename="${challan.number.replaceAll("/", "-")}.pdf"`,
      "Content-Type": "application/pdf",
    },
  })
}
