import type { ReactNode } from "react"
import { redirect } from "next/navigation"
import { CommercialShell } from "@/components/commercial/commercial-shell"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"

export const dynamic = "force-dynamic"

export default async function RegistersLayout({
  children,
}: {
  children: ReactNode
}) {
  const session = await requireAuthenticatedSession("/registers")
  const navigationAccess = await getUnifiedNavigationAccess(session.user.id)
  if (navigationAccess.selfServiceOnly) redirect("/account/salary")
  return (
    <CommercialShell
      navigationAccess={navigationAccess}
      user={{ email: session.user.email, name: session.user.name }}
    >
      {children}
    </CommercialShell>
  )
}
