import { createCustomerCertificateRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { FilePlus2 } from "lucide-react"
import Link from "next/link"

import { CustomerCertificateForm } from "@/components/customer-certificates/certificate-form"
import { CustomerCertificateRegister } from "@/components/customer-certificates/certificate-register"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import {
  customerCertificateDefinitions,
  initialCertificateValues,
  type DefinedCertificateKind,
} from "@/lib/customer-certificates/definitions"
import { customerOptionsFor } from "@/lib/customer-certificates/customer-options"
import { istDateValue } from "@/lib/date-time"

// Each certificate kind is its own ISO Documents submodule; these two pages
// back every kind's register and "new" route.

export async function CertificateRegisterPage({ kind }: { kind: DefinedCertificateKind }) {
  const definition = customerCertificateDefinitions[kind]
  const session = await requireCapability(customerCertificatePageAccess.readPermissionKey, definition.href)
  const repository = createCustomerCertificateRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const [rows, granted] = await Promise.all([
    (async () => repository.list(await repository.organizationIdForCode("MRMPL")))()
      .finally(() => repository.close()),
    listGrantedCapabilities(session.user.id, [customerCertificatePageAccess.writePermissionKey]),
  ])
  const kindRows = rows.filter((row) => row.kind === kind)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={definition.registerTitle}
        description={`Every ${definition.title} made, with its PDF.`}
        actions={granted.length ? (
          <Button asChild size="sm">
            <Link href={`${definition.href}/new`}>
              <FilePlus2 /> New {definition.title}
            </Link>
          </Button>
        ) : undefined}
      />
      <MetricSummary
        scope="All records · before table filters"
        items={[{ label: `${definition.registerTitle} Made`, value: kindRows.length, tone: "information" }]}
      />
      <CustomerCertificateRegister rows={kindRows} title={definition.registerTitle} />
    </div>
  )
}

export async function NewCertificatePage({ kind }: { kind: DefinedCertificateKind }) {
  const definition = customerCertificateDefinitions[kind]
  await requireCapability(customerCertificatePageAccess.writePermissionKey, definition.href)
  const customerOptions = await customerOptionsFor(kind)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={`New ${definition.title}`}
        description="Fill in the details, preview the PDF, then create it."
      />
      <CustomerCertificateForm
        kind={kind}
        initialValues={initialCertificateValues(definition, istDateValue())}
        customerOptions={customerOptions}
      />
    </div>
  )
}
