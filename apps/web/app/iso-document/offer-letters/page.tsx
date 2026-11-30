import { createRecruitmentRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import { OfferLetterRegister } from "@/components/hr/offer-letter-register"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import {
  appointmentLetterRegister,
  canOpenLetterRegister,
  offerLetterRegister,
} from "@/lib/iso-documents"

export default async function OfferLetterRegisterPage() {
  const session = await requireAuthenticatedSession(offerLetterRegister.href)
  const { hrHrefs } = await getUnifiedNavigationAccess(session.user.id)
  if (!canOpenLetterRegister(offerLetterRegister, hrHrefs)) redirect("/unauthorized")
  const repository = createRecruitmentRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const rows = await (async () =>
    repository.listOfferOutcomes(await repository.organizationIdForCode("MRMPL"))
  )().finally(() => repository.close())

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={offerLetterRegister.title}
        description="Every Offer Letter given to a candidate, with their response and joining."
      />
      <MetricSummary
        scope="Offer decisions · before table filters"
        items={[
          { label: "Offer Letters Given", value: rows.filter((row) => row.offerId).length, tone: "information" },
          { label: "Joined", value: rows.filter((row) => row.outcome === "Joined").length, tone: "positive" },
        ]}
      />
      <OfferLetterRegister
        rows={rows}
        canViewOfferLetters={canOpenLetterRegister(appointmentLetterRegister, hrHrefs)}
      />
    </div>
  )
}
