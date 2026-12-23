import {
  brandingTypes,
  brandingTypeLabels,
  isUploadedDocumentType,
  type BrandingType,
} from "@workspace/db/branding-domain"
import type { PageAccessDefinition } from "./page-access-types"
import { sidebarModuleLabels } from "../sidebar-module-labels"

export function brandingCapability(
  type: BrandingType,
  action: "read" | "write"
) {
  return `branding.${type}.${action}`
}
export const brandingPageAccess = brandingTypes.map((type) => ({
  href: `/branding/${type}`,
  id: `branding.${type}`,
  label: brandingTypeLabels[type],
  module: sidebarModuleLabels.branding,
  // Every uploaded type is on the Controlled Documents page.
  submodule:
    brandingTypeLabels[
      isUploadedDocumentType(type) ? "controlled-document" : type
    ],
  navigation: true,
  readPermissionKey: brandingCapability(type, "read"),
  writePermissionKey: brandingCapability(type, "write"),
  writeActionLabel: "Save Draft / Create Revision",
})) satisfies PageAccessDefinition[]
