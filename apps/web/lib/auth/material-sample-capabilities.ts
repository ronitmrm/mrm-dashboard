import { rawMaterialSampleList } from "../iso-documents"
import { sidebarModuleLabels } from "../sidebar-module-labels"
import type { PageAccessDefinition } from "./page-access-types"

export const materialSampleUpdatePermission = "iso.material_samples.update"

export const materialSamplePageAccess = {
  href: rawMaterialSampleList.href,
  id: "iso.material_samples",
  label: rawMaterialSampleList.title,
  module: sidebarModuleLabels.isoDocument,
  submodule: rawMaterialSampleList.title,
  navigation: true,
  readPermissionKey: "iso.material_samples.read",
} satisfies PageAccessDefinition
