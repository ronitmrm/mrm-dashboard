import { cache } from "react"
import { brandKitPageAccess } from "./brand-kit-capabilities"
import { brandingPageAccess } from "./branding-capabilities"
import { documentControlCapabilities } from "./document-control-capabilities"
import { qualityControlPageAccess } from "./quality-control-capabilities"
import { departmentStoreCapability } from "./department-store-capabilities"
import { isoCalibrationPlanPageAccess } from "./iso-calibration-plan-capabilities"
import { materialSamplePageAccess } from "./material-sample-capabilities"
import { customerCertificatePageAccess } from "./customer-certificate-capabilities"
import {
  hrMasterForPanel,
  masterCapability,
  masterPermissionOptions,
} from "./master-capabilities"
import { operationalEntryPermissionOptions } from "./operational-entry-capabilities"

import { commercialNavigationAccess } from "./commercial-capabilities"
import { storeNavigationAccess } from "./store-capabilities"
import { resolveStoreActionCapabilities } from "./store-action-access"
import { listGrantedCapabilities } from "./require-capability"
import { hodDepartments } from "./hod-departments"
import { hrMasterNavigation, hrNavigation, hrPayrollNavigation, hrQuartersNavigation } from "../unified-navigation"
import { productionModuleIsEnabled } from "../production-module"
import { productionPageCapabilities } from "./production-capabilities"
import { maintenanceNavigationAccess } from "./maintenance-capabilities"
import {
  isProductionFloorTab,
  productionFloorPageCapabilities,
} from "./production-floor-capabilities"
import type { DashboardTabId } from "../unified-navigation"
import { productionFloors, type ProductionFloorCode } from "@workspace/db/production-floors"

const operationsCapability = "operations.dashboard.read"
const administrationCapability = "administration.access.read"
const artifactCapability = "artifacts.read"

export type UnifiedNavigationAccess = {
  existingStockEntry?: boolean
  qualityControlHrefs?: string[]
  isoCalibrationPlan?: boolean
  isoCustomerCertificates?: boolean
  isoRawMaterialSamples?: boolean
  documentRequests?: boolean
  productionStoreFloorCodes?: ProductionFloorCode[]
  brandKitHrefs?: string[]
  brandingHrefs?: string[]
  masterReadKeys?: string[]
  operationalEntryReadKeys?: string[]
  administration: boolean
  artifacts?: boolean
  commercialHrefs: string[]
  hrHrefs: string[]
  maintenanceHrefs?: string[]
  operations: boolean
  productionFloorTabIds?: Partial<Record<ProductionFloorCode, DashboardTabId[]>>
  productionTabIds?: DashboardTabId[]
  /** Worker access: only own salary, calendar and password. */
  selfServiceOnly?: boolean
  store: boolean
  storeHrefs?: string[]
}

async function readUnifiedNavigationAccess(
  userId: string
): Promise<UnifiedNavigationAccess> {
  const capabilities = [
    "store.receipts.receive", "store.purchase_register.write", "store.manage",
    ...qualityControlPageAccess.map(({ readPermissionKey }) => readPermissionKey),
    isoCalibrationPlanPageAccess.readPermissionKey,
    materialSamplePageAccess.readPermissionKey,
    customerCertificatePageAccess.readPermissionKey,
    ...brandKitPageAccess.map(({ readPermissionKey }) => readPermissionKey),
    ...brandingPageAccess.map(({ readPermissionKey }) => readPermissionKey),
    ...Object.values(documentControlCapabilities),
    ...masterPermissionOptions
      .filter(({ key }) => key.endsWith(".read"))
      .map(({ key }) => key),
    ...operationalEntryPermissionOptions
      .filter(({ key }) => key.endsWith(".read"))
      .map(({ key }) => key),
    operationsCapability,
    "hr.recruitment.read",
    hrPayrollNavigation.requiredCapability,
    hrQuartersNavigation.requiredCapability,
    administrationCapability,
    artifactCapability,
    ...Object.values(productionPageCapabilities),
    ...Object.values(productionFloorPageCapabilities).flatMap(Object.values),
    ...productionFloors.map((floor) => departmentStoreCapability(floor.code, "read")),
    ...storeNavigationAccess.map(([, capability]) => capability),
    ...[...hrMasterNavigation, ...hrNavigation].map(
      ({ requiredCapability }) => requiredCapability
    ),
    ...commercialNavigationAccess.map(([, capability]) => capability),
    ...maintenanceNavigationAccess.map(([, capability]) => capability),
  ]
  const [granted, ownDepartments] = await Promise.all([
    listGrantedCapabilities(userId, [...new Set(capabilities)]),
    hodDepartments(userId),
  ])
  const grantedCapabilities = new Set(granted)
  const selfServiceOnly = granted.length === 0 && ownDepartments.length === 0
  const universalProductionTabIds = Object.entries(productionPageCapabilities)
    .filter(
      ([tab]) => tab !== "operationalEntryTab" && tab !== "operationalTablesTab"
    )
    .filter(([tab]) => !isProductionFloorTab(tab as DashboardTabId))
    .filter(([, capability]) => grantedCapabilities.has(capability))
    .map(([tab]) => tab as DashboardTabId)
  const productionFloorTabIds = Object.fromEntries(
    Object.entries(productionFloorPageCapabilities).map(
      ([floor, floorCapabilities]) => {
        const tabs = Object.entries(floorCapabilities)
          .filter(([, capability]) => grantedCapabilities.has(capability))
          .map(([tab]) => tab as DashboardTabId)
        return [floor, tabs]
      }
    )
  ) as Partial<Record<ProductionFloorCode, DashboardTabId[]>>
  const productionStoreFloorCodes = productionFloors
    .filter((floor) => grantedCapabilities.has(departmentStoreCapability(floor.code, "read")))
    .map((floor) => floor.code)
  const productionTabIds = [
    ...new Set([
      ...universalProductionTabIds,
      ...(operationalEntryPermissionOptions.some(
        ({ key }) => key.endsWith(".read") && grantedCapabilities.has(key)
      )
        ? (["operationalEntryTab", "operationalTablesTab"] as DashboardTabId[])
        : []),
      ...Object.values(productionFloorTabIds).flatMap((tabs) => tabs ?? []),
    ]),
  ]
  const hasGranularHrAccess = [...hrMasterNavigation, ...hrNavigation].some(
    ({ requiredCapability }) =>
      requiredCapability !== "hr.employees.read" &&
      grantedCapabilities.has(requiredCapability)
  )

  return {
    existingStockEntry: grantedCapabilities.has("store.stock.read") && resolveStoreActionCapabilities([...grantedCapabilities]).has("store.receipts.receive"),
    qualityControlHrefs: qualityControlPageAccess.filter(({ readPermissionKey }) => grantedCapabilities.has(readPermissionKey)).map(({ href }) => href),
    isoCustomerCertificates: grantedCapabilities.has(customerCertificatePageAccess.readPermissionKey),
    isoRawMaterialSamples: grantedCapabilities.has(materialSamplePageAccess.readPermissionKey),
    documentRequests:
      ownDepartments.length > 0 ||
      Object.values(documentControlCapabilities).some((key) =>
        grantedCapabilities.has(key)
      ),
    isoCalibrationPlan:
      grantedCapabilities.has(isoCalibrationPlanPageAccess.readPermissionKey) ||
      grantedCapabilities.has("store.stock.read") ||
      grantedCapabilities.has("quality.control.calibration.read"),
    productionStoreFloorCodes,
    brandKitHrefs: brandKitPageAccess
      .filter(({ readPermissionKey }) => grantedCapabilities.has(readPermissionKey))
      .map(({ href }) => href),
    brandingHrefs: brandingPageAccess
      .filter(({ readPermissionKey }) =>
        grantedCapabilities.has(readPermissionKey) || Object.values(documentControlCapabilities).some((key) => grantedCapabilities.has(key))
      )
      .map(({ href }) => href),
    masterReadKeys: [...grantedCapabilities].filter(
      (key) => key.startsWith("masters.") && key.endsWith(".read")
    ),
    operationalEntryReadKeys: [...grantedCapabilities].filter(
      (key) => key.startsWith("entries.") && key.endsWith(".read")
    ),
    administration: grantedCapabilities.has(administrationCapability),
    artifacts: grantedCapabilities.has(artifactCapability),
    commercialHrefs: commercialNavigationAccess
      .filter(([, capability]) => grantedCapabilities.has(capability))
      .map(([href]) => href),
    hrHrefs: [...hrMasterNavigation, ...hrNavigation]
      .filter(({ panelId, requiredCapability }) => {
        const master = hrMasterForPanel(panelId)
        if (master)
          return grantedCapabilities.has(masterCapability(master, "read"))
        return (
          grantedCapabilities.has(requiredCapability) ||
          (!hasGranularHrAccess &&
            requiredCapability !== "hr.employees.read" &&
            grantedCapabilities.has("hr.recruitment.read"))
        )
      })
      .map(({ href }): string => href)
      .concat([hrPayrollNavigation, hrQuartersNavigation].filter((item) => grantedCapabilities.has(item.requiredCapability)).map((item) => item.href)),
    selfServiceOnly,
    maintenanceHrefs: [
      ...(selfServiceOnly ? [] : ["/maintenance/requests"]),
      ...maintenanceNavigationAccess
        .filter(([, capability]) => grantedCapabilities.has(capability))
        .map(([href]) => href),
    ],
    operations: productionModuleIsEnabled() && (productionTabIds.length > 0 || productionStoreFloorCodes.length > 0),
    productionFloorTabIds,
    productionTabIds,
    store: storeNavigationAccess.some(([, capability]) =>
      grantedCapabilities.has(capability)
    ),
    storeHrefs: storeNavigationAccess
      .filter(([, capability]) => grantedCapabilities.has(capability))
      .map(([href]) => href),
  }
}

export const getUnifiedNavigationAccess = cache(readUnifiedNavigationAccess)
