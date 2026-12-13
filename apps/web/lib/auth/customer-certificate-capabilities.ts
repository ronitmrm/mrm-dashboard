import { customerCertificateDefinitions } from "../customer-certificates/definitions"
import { sidebarModuleLabels } from "../sidebar-module-labels"
import type { PageAccessDefinition } from "./page-access-types"

export const customerCertificatePageAccess = {
  href: "/iso-document/customer-certificates",
  id: "iso.customer_certificates",
  label: "Customer Certificates",
  module: sidebarModuleLabels.isoDocument,
  // One permission opens every certificate register (CoC, PFAS, ...).
  submodule: Object.values(customerCertificateDefinitions)
    .map((definition) => definition.registerTitle)
    .join(" / "),
  navigation: true,
  readPermissionKey: "iso.customer_certificates.read",
  writePermissionKey: "iso.customer_certificates.write",
  writeActionLabel: "Generate Certificate",
} satisfies PageAccessDefinition
