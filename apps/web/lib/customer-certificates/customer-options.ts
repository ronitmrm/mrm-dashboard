import "server-only"

import { createCustomerRepository, type CustomerCertificateValues } from "@workspace/db"

import { readAuthEnvironment } from "../auth/auth"
import { fieldsOf, type DefinedCertificateKind, customerCertificateDefinitions } from "./definitions"

/** Customer Master company names for "customer" fields; none when the kind has no such field. */
export async function customerOptionsFor(kind: DefinedCertificateKind) {
  const usesCustomers = fieldsOf(customerCertificateDefinitions[kind]).some(
    (field) => field.type === "customer"
  )
  if (!usesCustomers) return []
  const repository = createCustomerRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    return await repository.listCompanyNames(await repository.organizationIdForCode("MRMPL"))
  } finally {
    await repository.close()
  }
}

/** Rejects a "customer" value that is not in Customer Master. */
export async function assertCustomersInMaster(
  kind: DefinedCertificateKind,
  values: CustomerCertificateValues
) {
  const fields = fieldsOf(customerCertificateDefinitions[kind]).filter(
    (field) => field.type === "customer" && values[field.key]
  )
  if (!fields.length) return
  const names = new Set(await customerOptionsFor(kind))
  for (const field of fields)
    if (!names.has(values[field.key]!))
      throw new Error(`${field.label} must be chosen from Customer Master.`)
}
