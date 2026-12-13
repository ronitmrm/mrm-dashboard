import "server-only"

import {
  createCatalogMasterRepository,
  createCustomerRepository,
  type CustomerCertificateValues,
} from "@workspace/db"

import { readAuthEnvironment } from "../auth/auth"
import {
  customerCertificateDefinitions,
  fieldsOf,
  masterFieldSources,
  type DefinedCertificateKind,
  type MasterFieldType,
} from "./definitions"

export type MasterOptions = Partial<Record<MasterFieldType, string[]>>

async function loadNames(type: MasterFieldType): Promise<string[]> {
  const connectionString = readAuthEnvironment().connectionString
  if (type === "customer") {
    const repository = createCustomerRepository({ connectionString })
    try {
      return await repository.listCompanyNames(await repository.organizationIdForCode("MRMPL"))
    } finally {
      await repository.close()
    }
  }
  const repository = createCatalogMasterRepository({ connectionString, kind: "materialGrade" })
  try {
    const rows = await repository.listForOrganization("MRMPL")
    return rows.map((row) => row.name).sort((a, b) => a.localeCompare(b))
  } finally {
    await repository.close()
  }
}

function masterTypesOf(kind: DefinedCertificateKind) {
  const types = fieldsOf(customerCertificateDefinitions[kind]).flatMap((field) =>
    field.type && field.type in masterFieldSources ? [field.type as MasterFieldType] : []
  )
  return [...new Set(types)]
}

/** Option names for each master-backed field type the kind uses. */
export async function masterOptionsFor(kind: DefinedCertificateKind): Promise<MasterOptions> {
  const types = masterTypesOf(kind)
  const lists = await Promise.all(types.map(loadNames))
  return Object.fromEntries(types.map((type, index) => [type, lists[index]]))
}

/** Rejects a master-backed value that is not in its master. */
export async function assertValuesInMasters(
  kind: DefinedCertificateKind,
  values: CustomerCertificateValues
) {
  const fields = fieldsOf(customerCertificateDefinitions[kind]).filter(
    (field) => field.type && field.type in masterFieldSources && values[field.key]
  )
  if (!fields.length) return
  const options = await masterOptionsFor(kind)
  for (const field of fields) {
    const type = field.type as MasterFieldType
    if (!options[type]?.includes(values[field.key]!))
      throw new Error(`${field.label} must be chosen from ${masterFieldSources[type]}.`)
  }
}
