import { createCustomerCertificateRepository } from "@workspace/db"
import { notFound } from "next/navigation"

import { CustomerCertificateForm } from "@/components/customer-certificates/certificate-form"
import { PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { customerCertificatePageAccess } from "@/lib/auth/customer-certificate-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import {
  certificateDefinition,
  initialCertificateValues,
} from "@/lib/customer-certificates/definitions"
import { istDateValue } from "@/lib/date-time"

export default async function NewCustomerCertificatePage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; from?: string }>
}) {
  await requireCapability(
    customerCertificatePageAccess.writePermissionKey,
    customerCertificatePageAccess.href
  )
  const { kind = "", from } = await searchParams
  const definition = certificateDefinition(kind)
  if (!definition) notFound()

  let copyFrom: Record<string, string> | undefined
  if (from && /^[0-9a-f-]{36}$/i.test(from)) {
    const repository = createCustomerCertificateRepository({
      connectionString: readAuthEnvironment().connectionString,
    })
    const source = await (async () =>
      repository.getValues(from, await repository.organizationIdForCode("MRMPL"))
    )().finally(() => repository.close())
    if (source?.kind === definition.kind) copyFrom = source.details
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={`New ${definition.title}`}
        description={copyFrom
          ? "Copied from an earlier certificate. Order details are cleared; check everything before creating."
          : "Fill in the details, preview the PDF, then create the certificate."}
      />
      <CustomerCertificateForm
        kind={definition.kind}
        initialValues={initialCertificateValues(definition, istDateValue(), copyFrom)}
      />
    </div>
  )
}
