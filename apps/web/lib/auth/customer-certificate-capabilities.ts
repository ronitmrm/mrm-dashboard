import { sidebarModuleLabels } from "../sidebar-module-labels"
import type { PageAccessDefinition } from "./page-access-types"

export const customerCertificatePageAccess = {
  href: "/iso-document/customer-certificates",
  id: "iso.customer_certificates",
  label: "Customer Certificates",
  module: sidebarModuleLabels.isoDocument,
  submodule: "Customer Certificates",
  navigation: true,
  readPermissionKey: "iso.customer_certificates.read",
  writePermissionKey: "iso.customer_certificates.write",
  writeActionLabel: "New Certificate / Create Similar",
} satisfies PageAccessDefinition
