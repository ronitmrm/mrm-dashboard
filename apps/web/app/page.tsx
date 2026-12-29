import {
  defaultProductionFloorCode,
  normalizeProductionFloorCode,
} from "@workspace/db/production-floors"
import { createStoreRepository } from "@workspace/db"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import {
  listGrantedCapabilities,
  requireAuthenticatedSession,
  requireCapability,
} from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import { productionModuleIsEnabled } from "@/lib/production-module"
import {
  operationalEntryModuleAccess,
  operationalEntrySelectionHref,
  operationalEntrySelectionMatchesDestination,
  resolveOperationalEntrySelection,
  type OperationalEntryView,
} from "@/lib/operational-entry-module"
import {
  dashboardNavigation,
  legacyMasterEntryForDashboardTab,
  type DashboardTabId,
} from "@/lib/unified-navigation"
import { productionCapabilityForTab } from "@/lib/auth/production-capabilities"
import {
  isProductionFloorTab,
  readableDashboardFloor,
} from "@/lib/auth/production-floor-capabilities"
import { requireProductionPage } from "@/lib/auth/require-production-page"
import {
  masterCapability,
  masterPermissionOptions,
  scopedMasters,
} from "@/lib/auth/master-capabilities"
import {
  qualityParameterControlKey,
  qualityParameterControls,
} from "@/lib/auth/quality-parameter-controls"
import { productionMasterCapability } from "@/lib/auth/production-master-access"
import { normalizeStoreMasterKey } from "@/lib/store-master-selection"
import { MasterAccessProvider } from "@/components/master-access-provider"
import { OperationalEntryAccessProvider } from "@/components/operational-entry-access-provider"
import { operationalEntryCapability, operationalEntryPermissionOptions } from "@/lib/auth/operational-entry-capabilities"
import { selectedStoreMasterData } from "@/lib/auth/store-master-access"

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    floor?: string | string[]
    entry?: string | string[]
    operationalMain?: string | string[]
    operationalSub?: string | string[]
    operationalUnit?: string | string[]
    tab?: string | string[]
    storeMaster?: string | string[]
  }>
}) {
  if (!productionModuleIsEnabled()) redirect("/commercial")

  const { MrmplDashboard } = await import("@/components/mrmpl-dashboard")
  const query = await searchParams
  const value = (input: string | string[] | undefined) =>
    Array.isArray(input) ? input[0] : input
  const returnPath = `/?${new URLSearchParams(
    Object.entries(query).flatMap(([key, input]) =>
      input === undefined ? [] : [[key, value(input) ?? ""]]
    )
  )}`
  const session = await requireAuthenticatedSession(returnPath)
  const navigationAccess = await getUnifiedNavigationAccess(session.user.id)
  if (navigationAccess.selfServiceOnly) redirect("/account/salary")
  const requestedTab = value(query.tab)
  const requestedFloorForMaster = normalizeProductionFloorCode(
    value(query.floor)
  )
  const selectedStoreMaster = normalizeStoreMasterKey(value(query.storeMaster))
  const masterEntry =
    value(query.entry) ?? legacyMasterEntryForDashboardTab(requestedTab)
  const isMasterPage =
    requestedTab === "dataEntryTab" ||
    requestedTab === "masterTablesTab" ||
    Boolean(legacyMasterEntryForDashboardTab(requestedTab))
  const isOperationalPage = requestedTab === "operationalEntryTab" || requestedTab === "operationalTablesTab"
  if (isMasterPage) {
    const readKey =
      masterEntry === "store_masters"
        ? masterCapability(selectedStoreMaster, "read")
        : productionMasterCapability(
            masterEntry ?? "",
            "read",
            requestedFloorForMaster
          )
    if (!readKey) redirect("/masters")
    await requireCapability(readKey, "/masters")
  }
  if (isOperationalPage) {
    const view: OperationalEntryView =
      requestedTab === "operationalTablesTab" ? "masterTables" : "dataEntry"
    const access = operationalEntryModuleAccess(navigationAccess)
    const selection = resolveOperationalEntrySelection(
      {
        main: value(query.operationalMain),
        sub: value(query.operationalSub),
        unit: value(query.operationalUnit),
      },
      access,
      view
    )
    if (
      !selection ||
      !operationalEntrySelectionMatchesDestination(selection, "/", {
        entry: value(query.entry),
        floor: value(query.floor),
        tab: requestedTab,
      })
    ) {
      const legacySelection = resolveOperationalEntrySelection(
        {
          main: "production_entries",
          sub: value(query.entry),
          unit: value(query.floor),
        },
        access,
        view
      )
      const selectionHref = operationalEntrySelectionHref(
        selection ?? legacySelection,
        view
      )
      redirect(selectionHref)
    }
    await requireCapability(operationalEntryCapability(selection.sub, "read", selection.unit), "/operational-entry")
  }
  const capabilities = new Set(
    await listGrantedCapabilities(session.user.id, [
      "operations.corrections.write",
      "maintenance.schedules.manage",
      "maintenance.tasks.write",
      "store.masters.read",
      "store.masters.write",
      ...masterPermissionOptions.map(({ key }) => key),
      ...scopedMasters
        .filter(({ master }) => master === "quality_parameter_master")
        .flatMap(({ unit }) =>
          qualityParameterControls.map((control) =>
            qualityParameterControlKey(unit, control)
          )
        ),
      ...operationalEntryPermissionOptions.map(({ key }) => key),
    ])
  )
  if (requestedTab === "operationalEntryTab" &&
    !(["save", "import"] as const).some((action) => capabilities.has(operationalEntryCapability(value(query.entry) ?? "", action, requestedFloorForMaster)))) {
    const params = new URLSearchParams(Object.entries(query).flatMap(([key, input]) => input === undefined ? [] : [[key, value(input) ?? ""]]))
    params.set("tab", "operationalTablesTab")
    redirect(`/?${params}`)
  }
  if (isMasterPage && requestedTab !== "masterTablesTab") {
    const writeKeys =
      masterEntry === "store_masters"
        ? [
            masterCapability(selectedStoreMaster, "save"),
            masterCapability(selectedStoreMaster, "import"),
          ]
        : [
            productionMasterCapability(
              masterEntry ?? "",
              "save",
              requestedFloorForMaster
            ),
            productionMasterCapability(
              masterEntry ?? "",
              "import",
              requestedFloorForMaster
            ),
          ]
    if (!writeKeys.some((key) => key && capabilities.has(key))) {
      const params = new URLSearchParams(
        Object.entries(query).flatMap(([key, input]) =>
          input === undefined ? [] : [[key, value(input) ?? ""]]
        )
      )
      params.set("tab", "masterTablesTab")
      if (masterEntry) params.set("entry", masterEntry)
      redirect(`/?${params}`)
    }
  }
  const storeMasterData =
    isMasterPage &&
    masterEntry === "store_masters" &&
    capabilities.has(masterCapability(selectedStoreMaster, "read"))
      ? await (async () => {
          const connectionString = readAuthEnvironment().connectionString
          const canSave = capabilities.has(
            masterCapability(selectedStoreMaster, "save")
          )
          const itemReferences =
            selectedStoreMaster === "SUPPLIER_PRICE" && canSave
          const classifications =
            selectedStoreMaster === "ITEM_TYPE" && canSave
          const classificationMasters =
            classifications ||
            ["CATEGORY", "SUBCATEGORY", "ASSET_NAME", "MAKE_MODEL"].includes(
              selectedStoreMaster
            )
          const repository = createStoreRepository({ connectionString })
          try {
            const organizationId =
              await repository.organizationIdForCode("MRMPL")
            const [
              items,
              locations,
              suppliers,
              supplierPrices,
              vendors,
              masters,
              itemDrawings,
              billToCompanies,
            ] = await Promise.all([
              selectedStoreMaster === "ITEM_TYPE" || itemReferences
                ? repository.listItemTypes(organizationId)
                : Promise.resolve([]),
              selectedStoreMaster === "LOCATION"
                ? repository.listLocations(organizationId, { allStores: true })
                : Promise.resolve([]),
              selectedStoreMaster === "SUPPLIER" || itemReferences
                ? repository.listSuppliers(organizationId)
                : Promise.resolve([]),
              selectedStoreMaster === "SUPPLIER_PRICE"
                ? repository.listSupplierPrices(organizationId)
                : Promise.resolve([]),
              selectedStoreMaster === "VENDOR"
                ? repository.listVendors(organizationId)
                : Promise.resolve([]),
              classificationMasters
                ? repository.listAssetClassificationMasters(organizationId)
                : Promise.resolve({
                    assetNames: [],
                    categories: [],
                    makeModels: [],
                    subcategories: [],
                  }),
              selectedStoreMaster === "ITEM_TYPE"
                ? repository.listItemTypeDrawings(organizationId)
                : Promise.resolve([]),
              selectedStoreMaster === "BILL_TO"
                ? repository.listBillToCompanies(organizationId)
                : Promise.resolve([]),
            ])
            return selectedStoreMasterData(
              {
                billToCompanies,
                itemDrawings,
                items,
                locations,
                masters,
                supplierPrices,
                suppliers,
                vendors,
              },
              selectedStoreMaster,
              canSave
            )
          } finally {
            await repository.close()
          }
        })()
      : null
  const legacyMasterEntry = legacyMasterEntryForDashboardTab(requestedTab)
  const requestedDashboardTab = legacyMasterEntry
    ? "dataEntryTab"
    : dashboardNavigation.some((item) => item.id === requestedTab)
      ? (requestedTab as DashboardTabId)
      : "productionControlTab"
  const requestedFloor = readableDashboardFloor(
    normalizeProductionFloorCode(value(query.floor) ?? defaultProductionFloorCode),
    !value(query.floor) ||
    ["machineMasterTab", "maintenanceTab", "productionDashboardTab"].includes(
      requestedDashboardTab
    )
      ? navigationAccess.productionFloorTabIds
      : undefined
  )
  if (!value(query.floor) && isProductionFloorTab(requestedDashboardTab)) {
    const params = new URLSearchParams(returnPath.slice(2))
    params.set("floor", requestedFloor)
    redirect(`/?${params}`)
  }
  const requestedFloorTabs =
    navigationAccess.productionFloorTabIds?.[requestedFloor]
  const allowedDashboardTabs = isProductionFloorTab(requestedDashboardTab)
    ? requestedFloorTabs
    : navigationAccess.productionTabIds
  const initialDashboardTab = isMasterPage || isOperationalPage
    ? requestedDashboardTab
    : allowedDashboardTabs?.includes(requestedDashboardTab)
      ? requestedDashboardTab
      : (allowedDashboardTabs?.[0] ?? requestedDashboardTab)
  const pageCapability = productionCapabilityForTab(
    initialDashboardTab,
    requestedFloor
  )
  if (pageCapability && !isMasterPage && !isOperationalPage) {
    await requireProductionPage(pageCapability, returnPath)
  }
  const requestedEntryFromQuery = Array.isArray(query.entry)
    ? query.entry[0]
    : query.entry
  const requestedEntry = requestedEntryFromQuery ?? legacyMasterEntry

  return (
    <MasterAccessProvider
      permissions={isMasterPage ? [...capabilities] : null}
      stateUrl={
        isMasterPage
          ? `/api/masters/state?${new URLSearchParams({ entry: masterEntry ?? "", floor: requestedFloorForMaster, storeMaster: selectedStoreMaster })}`
          : initialDashboardTab === "maintenanceTab"
            ? `/api/dashboard-state?${new URLSearchParams({ floor: requestedFloor, scope: "maintenance" })}`
            : undefined
      }
    >
      <OperationalEntryAccessProvider
        permissions={isOperationalPage ? [...capabilities].filter((key) => key.startsWith("entries.")) : null}
        stateUrl={isOperationalPage ? `/api/operational-entry/state?${new URLSearchParams({ entry: requestedEntry ?? "", floor: requestedFloor })}` : undefined}
      >
      <MrmplDashboard
        initialDashboardTab={initialDashboardTab}
        initialDataEntryType={requestedEntry}
        initialProductionFloor={requestedFloor}
        navigationAccess={navigationAccess}
        canAssignMaintenanceSchedules={capabilities.has("maintenance.schedules.manage")}
        canRecordMaintenanceWork={capabilities.has("maintenance.tasks.write")}
        canDeleteMasters={
          isMasterPage &&
          Boolean(
            productionMasterCapability(
              masterEntry ?? "",
              "delete",
              requestedFloorForMaster
            ) &&
            capabilities.has(
              productionMasterCapability(
                masterEntry ?? "",
                "delete",
                requestedFloorForMaster
              )!
            )
          )
        }
        canManageStoreMasters={capabilities.has(
          masterCapability(selectedStoreMaster, "save")
        )}
        storeMasterData={storeMasterData}
        user={{ email: session.user.email, name: session.user.name }}
      />
      </OperationalEntryAccessProvider>
    </MasterAccessProvider>
  )
}
