import { createCustomerCertificateRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { FilePlus2 } from "lucide-react"
import Link from "next/link"

import { CustomerCertificateRegister } from "@/components/customer-certificates/certificate-register"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { customerCertificateDefinitions } from "@/lib/customer-certificates/definitions"

export default async function CustomerCertificatesPage() {
  const session = await requireCapability(
    customerCertificatePageAccess.readPermissionKey,
    customerCertificatePageAccess.href
  )
  const repository = createCustomerCertificateRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const [rows, granted] = await Promise.all([
    (async () => repository.list(await repository.organizationIdForCode("MRMPL")))()
      .finally(() => repository.close()),
    listGrantedCapabilities(session.user.id, [customerCertificatePageAccess.writePermissionKey]),
  ])
  const canCreate = granted.length > 0
  const definitions = Object.values(customerCertificateDefinitions)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={customerCertificatePageAccess.label}
        description="Every certificate made for a customer, with its PDF."
        actions={canCreate ? definitions.map((definition) => (
          <Button asChild key={definition.kind} size="sm">
            <Link href={`${customerCertificatePageAccess.href}/new?kind=${definition.kind}`}>
              <FilePlus2 /> New {definition.title}
            </Link>
          </Button>
        )) : undefined}
      />
      <MetricSummary
        scope="All certificates · before table filters"
        items={[
          { label: "Certificates Made", value: rows.length, tone: "information" },
          ...(definitions.length > 1
            ? definitions.map((definition) => ({
                label: definition.title,
                value: rows.filter((row) => row.kind === definition.kind).length,
                tone: "information" as const,
              }))
            : []),
        ]}
      />
      <CustomerCertificateRegister rows={rows} canCreate={canCreate} />
    </div>
  )
}
