import type { PageAccessDefinition } from "./page-access-types"
import { sidebarModuleLabels } from "../sidebar-module-labels"
import { hrMasterNavigation, hrNavigation, hrPayrollNavigation, hrQuartersNavigation } from "../unified-navigation"

export const hrPageAccess = [
  ...hrMasterNavigation.map((item) => ({
    href: item.href,
    id: `hr.${item.panelId}`,
    label: item.label,
    module: sidebarModuleLabels.masterData,
    navigation: true,
    readPermissionKey: item.requiredCapability,
    submodule: "Data Entry",
  })),
  ...hrNavigation.map((item) => ({
    href: item.href,
    id: `hr.${item.panelId}`,
    label: item.label,
    module: sidebarModuleLabels.hr,
    navigation: true,
    readPermissionKey: item.requiredCapability,
    submodule: item.label,
  })),
  {
    href: hrPayrollNavigation.href,
    id: "hr.payroll",
    label: hrPayrollNavigation.label,
    module: sidebarModuleLabels.hr,
    navigation: true,
    readPermissionKey: hrPayrollNavigation.requiredCapability,
    submodule: hrPayrollNavigation.label,
    writePermissionKey: "hr.payroll.manage",
    writeActionLabel: "Upload, Finalise and Reopen Salary Months",
  },
  {
    href: hrQuartersNavigation.href,
    id: "hr.quarters",
    label: hrQuartersNavigation.label,
    module: sidebarModuleLabels.hr,
    navigation: true,
    readPermissionKey: hrQuartersNavigation.requiredCapability,
    submodule: hrQuartersNavigation.label,
  },
] satisfies PageAccessDefinition[]
