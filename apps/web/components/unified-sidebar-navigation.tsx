"use client"

import Link from "next/link"
import {
  Children,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react"
import { usePathname, useSearchParams } from "next/navigation"
import {
  BriefcaseBusiness,
  Palette,
  Boxes,
  Calculator,
  ChevronRight,
  Factory,
  Database,
  ListChecks,
  LayoutDashboard,
  Search,
  TableProperties,
  UsersRound,
  Wrench,
  X,
  IndianRupee,
  CalendarDays,
} from "lucide-react"
import {
  defaultProductionFloorCode,
  normalizeProductionFloorCode,
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@workspace/ui/components/sidebar"
import { Input } from "@workspace/ui/components/input"

import type { UnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import { hrDashboardHref } from "@/lib/hr-dashboard"
import { availableDashboardDepartments } from "@/lib/personal-dashboard"
import { departmentStoreHref } from "@/lib/auth/department-store-capabilities"
import { masterDataNavigationLinks } from "@/lib/master-data-navigation"
import { sidebarModuleLabels } from "@/lib/sidebar-module-labels"
import { customerCertificateDefinitions } from "@/lib/customer-certificates/definitions"
import {
  documentRequests,
  appointmentLetterRegister,
  canOpenLetterRegister,
  masterListOfDrawings,
  rawMaterialSampleList,
  offerLetterRegister,
} from "@/lib/iso-documents"
import {
  expandedSidebarSections,
  storedSidebarSections,
  type ExpandedSidebarSections,
  type SidebarSectionId,
} from "@/lib/sidebar-accordion"
import {
  activeNavigationHref,
  administrationNavigation,
  brandKitNavigation,
  brandingMenuPath,
  brandingNavigation,
  documentsHref,
  documentTypeHrefs,
  qualityControlNavigation,
  commercialCostingNavigation,
  commercialMasterDataWorkspaceNavigation,
  commercialOperationalEntryNavigation,
  consolidatedProductionNavigation,
  dashboardNavigationDestination,
  hrSidebarNavigation,
  maintenanceNavigation,
  navigationHrefMatches,
  operationalEntryNavigation,
  personalDashboardNavigation,
  productionFloorNavigation,
  productionStoreNavigation,
  storeNavigation,
  isoDocumentNavigation,
  universalProductionNavigation,
  type DashboardTabId,
} from "@/lib/unified-navigation"

const customerCertificateHrefs: readonly string[] = Object.values(customerCertificateDefinitions).map(
  (definition) => definition.href
)

const storageKey = "mrmpl:sidebar:expanded-modules"
const stateChangedEvent = "mrmpl:sidebar:expanded-modules-changed"
const topLevelButtonClassName =
  "h-10 rounded-lg px-3 font-medium text-sidebar-foreground/85 transition-[transform,background-color,color,box-shadow] duration-[var(--dur-fast)] hover:translate-x-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-[var(--color-brand-tint)] data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:shadow-[inset_3px_0_0_var(--sidebar-primary)] data-[active=true]:hover:bg-[var(--color-brand-tint)]"
const submoduleButtonClassName =
  "group/submodule h-8 rounded-md px-2.5 text-sidebar-foreground/70 transition-[transform,background-color,color,box-shadow] duration-[var(--dur-fast)] hover:translate-x-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-[var(--color-brand-tint)] data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:shadow-[inset_3px_0_0_var(--sidebar-primary)] data-[active=true]:hover:bg-[var(--color-brand-tint)]"

type SectionId = SidebarSectionId
const cncDepartmentIcons = {
  production: Factory,
  machinist: Wrench,
  quality: ListChecks,
  "shop-floor": Boxes,
  maintenance: Wrench,
  planning: TableProperties,
  hr: UsersRound,
}
type ExpandedSections = ExpandedSidebarSections

const productionSectionIds: Record<ProductionFloorCode, SectionId> = {
  conventional: "productionConventional",
  "conventional-02": "productionConventional02",
  cnc: "productionCnc",
  forging: "productionForging",
}
function defaultExpandedSections(
  pathname: string,
  activeProductionFloor: ProductionFloorCode,
  activeDashboardTab?: DashboardTabId
): ExpandedSections {
  const onProduction = pathname === "/" || pathname.startsWith("/dashboard")
  const productionStoreFloor = productionFloors.find(
    (floor) => pathname === departmentStoreHref(floor.code) ||
      pathname.startsWith(`${departmentStoreHref(floor.code)}/`)
  )?.code
  const onCommercialMasterData = commercialMasterDataWorkspaceNavigation.some(
    ({ href }) => pathname === href || pathname.startsWith(`${href}/`)
  )
  const onCommercialOperationalEntry =
    commercialOperationalEntryNavigation.some(
      ({ href }) => pathname === href || pathname.startsWith(`${href}/`)
    )
  return {
    dashboard: pathname.startsWith("/home"),
    branding: pathname.startsWith("/branding"),
    brandKit: pathname.startsWith("/brand-kit"),
    qualityControl: pathname.startsWith("/quality-control"),
    costing:
      pathname.startsWith("/commercial") &&
      !onCommercialMasterData &&
      !onCommercialOperationalEntry,
    hr: pathname.startsWith("/hr"),
    masterData:
      pathname.startsWith("/masters") ||
      activeDashboardTab === "dataEntryTab" ||
      activeDashboardTab === "masterTablesTab" ||
      onCommercialMasterData,
    operationalEntry:
      pathname.startsWith("/operational-entry") ||
      activeDashboardTab === "operationalEntryTab" ||
      activeDashboardTab === "operationalTablesTab" ||
      onCommercialOperationalEntry,
    maintenance:
      pathname.startsWith("/maintenance") ||
      activeDashboardTab === "maintenanceTab",
    store: pathname.startsWith("/store"),
    isoDocument: isoDocumentNavigation.some((item) => pathname.startsWith(item.href)),
    productionConventional:
      (onProduction && activeProductionFloor === "conventional") ||
      productionStoreFloor === "conventional",
    productionConventional02:
      (onProduction && activeProductionFloor === "conventional-02") ||
      productionStoreFloor === "conventional-02",
    productionCnc:
      (onProduction && activeProductionFloor === "cnc") ||
      productionStoreFloor === "cnc",
    productionForging:
      (onProduction && activeProductionFloor === "forging") ||
      productionStoreFloor === "forging",
  }
}

function subscribeToExpandedSections(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange)
  window.addEventListener(stateChangedEvent, onStoreChange)

  return () => {
    window.removeEventListener("storage", onStoreChange)
    window.removeEventListener(stateChangedEvent, onStoreChange)
  }
}

function expandedSectionsSnapshot() {
  return window.localStorage.getItem(storageKey) ?? ""
}

function serverExpandedSectionsSnapshot() {
  return ""
}

// Links within the current page still reload it: many pages read their starting
// tab or filter once, so a client-side change would leave the old one showing.
function SidebarLink({ href, ...props }: ComponentProps<"a"> & { href: string }) {
  const pathname = usePathname()
  const { setOpenMobile } = useSidebar()
  if (href.split("?")[0] === pathname) return <a href={href} {...props} />
  return (
    <Link
      href={href}
      onNavigate={() => setOpenMobile(false)}
      prefetch={false}
      {...props}
    />
  )
}

export function UnifiedSidebarNavigation({
  activeDashboardTab,
  activeProductionFloor = defaultProductionFloorCode,
  navigationAccess,
  onDashboardTabSelect,
}: {
  activeDashboardTab?: DashboardTabId
  activeMasterEntryType?: string
  activeProductionFloor?: ProductionFloorCode
  navigationAccess: UnifiedNavigationAccess
  onDashboardTabSelect?: (
    tab: DashboardTabId,
    productionFloor: ProductionFloorCode
  ) => void
}) {
  const pathname = usePathname()
  const { setOpenMobile } = useSidebar()
  const searchParams = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [menuSearch, setMenuSearch] = useState("")
  const storedSections = useSyncExternalStore(
    subscribeToExpandedSections,
    expandedSectionsSnapshot,
    serverExpandedSectionsSnapshot
  )
  const expandedSections = storedSidebarSections(
    storedSections,
    defaultExpandedSections(
      pathname,
      normalizeProductionFloorCode(
        searchParams.get("floor") ?? activeProductionFloor
      ),
      activeDashboardTab
    )
  )
  const visibleCommercialNavigation = commercialCostingNavigation.filter(
    (item) => navigationAccess.commercialHrefs.includes(item.href)
  )
  const visibleCommercialOperationalEntryNavigation =
    commercialOperationalEntryNavigation.filter((item) =>
      navigationAccess.commercialHrefs.includes(item.href)
    )
  const onCommercialOperationalEntry =
    visibleCommercialOperationalEntryNavigation.some((item) =>
      navigationHrefMatches(pathname, searchParams, item.href)
    )
  const visibleHrNavigation = hrSidebarNavigation.filter((item) =>
    navigationAccess.hrHrefs.includes(item.href)
  )
  const visibleStoreNavigation = navigationAccess.storeHrefs
    ? storeNavigation.filter((item) =>
        navigationAccess.storeHrefs?.includes(item.href)
      )
    : navigationAccess.store
      ? storeNavigation
      : []
  const activeStoreHref = activeNavigationHref(
    visibleStoreNavigation,
    pathname,
    searchParams
  )
  const visibleMaintenanceNavigation = maintenanceNavigation.filter((item) =>
    (navigationAccess.maintenanceHrefs ?? ["/maintenance/requests"]).includes(
      item.href
    )
  )
  const visibleAdministrationNavigation = administrationNavigation.filter(
    (item) =>
      (item.href !== "/administration/access" ||
        navigationAccess.administration) &&
      (item.href !== "/administration/artifacts" || navigationAccess.artifacts)
  )
  const normalizedMenuSearch = menuSearch.trim().toLowerCase()
  const filteredCommercialNavigation = filterNavigationItems(
    visibleCommercialNavigation,
    normalizedMenuSearch,
    "costing commercial"
  )

  const filteredHrNavigation = filterNavigationItems(
    visibleHrNavigation,
    normalizedMenuSearch,
    "hr recruitment"
  )
  // Opens on the first document type this person can see.
  const firstDocumentsHref = documentTypeHrefs.find((href) =>
    navigationAccess.brandingHrefs?.includes(href)
  )
  const filteredBrandingNavigation = filterNavigationItems(
    brandingNavigation.filter((item) =>
      item.href === documentsHref
        ? firstDocumentsHref !== undefined
        : navigationAccess.brandingHrefs?.includes(item.href)
    ),
    normalizedMenuSearch,
    "branding sop notice policy work instruction controlled documents"
  )
  const filteredBrandKitNavigation = filterNavigationItems(
    brandKitNavigation.filter((item) =>
      navigationAccess.brandKitHrefs?.includes(item.href)
    ),
    normalizedMenuSearch,
    "branding brand signature email guide logo colours"
  )
  const filteredIsoDocumentNavigation = filterNavigationItems(
    isoDocumentNavigation.filter((item) =>
      navigationAccess.selfServiceOnly
        ? false
        : item.href === "/iso-document/rejections"
          ? navigationAccess.qualityControlHrefs?.includes(item.href)
          : item.href === "/iso-document/calibration-plan"
            ? navigationAccess.isoCalibrationPlan
          : item.href === masterListOfDrawings.href
            ? navigationAccess.commercialHrefs.includes(item.href)
          : item.href === rawMaterialSampleList.href
            ? navigationAccess.isoRawMaterialSamples
          : item.href === documentRequests.href
            ? navigationAccess.documentRequests
          : customerCertificateHrefs.includes(item.href)
            ? navigationAccess.isoCustomerCertificates
          : item.href === offerLetterRegister.href
            ? canOpenLetterRegister(offerLetterRegister, navigationAccess.hrHrefs)
          : item.href === appointmentLetterRegister.href
            ? canOpenLetterRegister(appointmentLetterRegister, navigationAccess.hrHrefs)
          : item.href.startsWith("/iso-document/machine-maintenance")
            ? navigationAccess.maintenanceHrefs?.includes(
                "/?tab=maintenanceTab"
              )
            : !item.href.startsWith("/iso-document") ||
              visibleStoreNavigation.some(
                (storeItem) => storeItem.href === "/store/stock"
              )
    ),
    normalizedMenuSearch,
    "iso document published documents registers"
  )
  const filteredStoreNavigation = filterNavigationItems(
    visibleStoreNavigation,
    normalizedMenuSearch,
    "store inventory assets requests receipts"
  )
  const filteredQualityControlNavigation = filterNavigationItems(
    qualityControlNavigation.filter((item) => navigationAccess.qualityControlHrefs?.includes(item.href) ||
      (item.href.startsWith("/quality-control/store/") &&
        navigationAccess.qualityControlHrefs?.includes("/quality-control/store"))),
    normalizedMenuSearch, "quality control rejection checking assembly"
  )
  const filteredMaintenanceNavigation = filterNavigationItems(
    visibleMaintenanceNavigation,
    normalizedMenuSearch,
    "maintenance requests manager approval electrical plumbing mechanical"
  )
  const filteredProductionNavigation = navigationAccess.operations
    ? productionFloors
        .map((floor) => ({
          floor,
          showStore:
            (navigationAccess.productionStoreFloorCodes?.includes(floor.code) ?? false) &&
            (!normalizedMenuSearch ||
              `${floor.label} ${floor.shortLabel} production store stock inventory movement repairs`.toLowerCase().includes(normalizedMenuSearch)),
          items: filterProductionItems(
            productionFloorNavigation.filter(
              (item) =>
                !navigationAccess.productionFloorTabIds ||
                navigationAccess.productionFloorTabIds[floor.code]?.includes(
                  item.id
                )
            ),
            normalizedMenuSearch,
            `${floor.label} ${floor.shortLabel} production`.toLowerCase()
          ),
        }))
        .filter(({ items, showStore }) => items.length || showStore)
    : []
  const filteredUniversalProductionNavigation = navigationAccess.operations
    ? filterProductionItems(
        [
          ...universalProductionNavigation,
          ...consolidatedProductionNavigation,
        ].filter(
          (item) =>
            !navigationAccess.productionTabIds ||
            navigationAccess.productionTabIds.includes(item.id)
        ),
        normalizedMenuSearch,
        "universal production corrections reverse wrong entries data entry master tables machine master checklists maintenance quality masters"
      )
    : []
  const masterDataLinks = masterDataNavigationLinks(navigationAccess)
  const visibleMasterDataNavigation = masterDataLinks.length
    ? [
        {
          destination: "/masters",
          icon: Database,
          id: "masterSelection" as const,
          title: "Data Entry" as const,
        },
        ...masterDataLinks.map((item) => ({ ...item, icon: TableProperties })),
      ]
    : []
  const filteredMasterDataNavigation = visibleMasterDataNavigation.filter(
    (item) =>
      !normalizedMenuSearch ||
      item.title.toLowerCase().includes(normalizedMenuSearch) ||
      "company master data masters customers website products".includes(
        normalizedMenuSearch
      )
  )
  const canSelectProductionEntry =
    navigationAccess.operations &&
    (navigationAccess.operationalEntryReadKeys?.length ?? 0) > 0
  const canSelectProductionTable =
    navigationAccess.operations &&
    (navigationAccess.operationalEntryReadKeys?.length ?? 0) > 0
  const canSelectCommercialEntry =
    visibleCommercialOperationalEntryNavigation.length > 0
  const canSelectCommercialTable =
    visibleCommercialOperationalEntryNavigation.some(
      ({ href }) => href === "/commercial/enquiries"
    )
  const visibleOperationalEntryNavigation = operationalEntryNavigation
    .filter((item) =>
      item.id === "operationalEntryTab"
        ? canSelectProductionEntry || canSelectCommercialEntry
        : canSelectProductionTable || canSelectCommercialTable
    )
    .map((item) => ({
      dashboardTabId: item.id,
      destination: item.href,
      icon: item.icon,
      id: item.id,
      title: item.title,
    }))
  const filteredOperationalEntryNavigation =
    visibleOperationalEntryNavigation.filter(
      (item) =>
        !normalizedMenuSearch ||
        item.title.toLowerCase().includes(normalizedMenuSearch) ||
        "operational entry work orders rm inward production output enquiries purchase orders tables".includes(
          normalizedMenuSearch
        )
    )
  const filteredAdministrationNavigation = filterNavigationItems(
    visibleAdministrationNavigation,
    normalizedMenuSearch,
    "administration artifacts files access account password security"
  )
  const departmentDashboards = availableDashboardDepartments(
    navigationAccess
  ).filter(
    ({ label }) =>
      !normalizedMenuSearch ||
      `${label.toLowerCase()} dashboard`.includes(normalizedMenuSearch)
  )
  const dashboardMatchesSearch =
    !navigationAccess.selfServiceOnly &&
    (!normalizedMenuSearch ||
      "dashboard home my dashboard".includes(normalizedMenuSearch) ||
      departmentDashboards.length > 0)
  const calendarMatchesSearch =
    !normalizedMenuSearch || "company calendar holiday weekly off vacation shift".includes(normalizedMenuSearch)
  const salaryRecordMatchesSearch =
    !normalizedMenuSearch || "salary record slips ctc pay".includes(normalizedMenuSearch)
  const dashboardFilters = new URLSearchParams()
  // HR opens on the whole month and has no shift, so its dates stay its own.
  if (pathname.startsWith("/home") && pathname !== hrDashboardHref) {
    for (const key of ["from", "to", "shift"]) {
      const value = searchParams.get(key)
      if (value) dashboardFilters.set(key, value)
    }
  }
  const dashboardQuery = dashboardFilters.size ? `?${dashboardFilters}` : ""
  useEffect(() => {
    function focusMenuSearch(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
    }

    window.addEventListener("keydown", focusMenuSearch)
    return () => window.removeEventListener("keydown", focusMenuSearch)
  }, [])

  function setSectionOpen(section: SectionId, open: boolean) {
    const next = expandedSidebarSections(open ? section : undefined)
    window.localStorage.setItem(storageKey, JSON.stringify(next))
    window.dispatchEvent(new Event(stateChangedEvent))
  }

  return (
    <>
      <div className="sticky top-0 z-10 bg-sidebar px-3 pt-1 pb-2">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Search navigation menu"
            className="h-10 rounded-lg border-sidebar-border bg-background pr-16 pl-9 shadow-none"
            onChange={(event) => setMenuSearch(event.target.value)}
            placeholder="Search menu…"
            ref={searchInputRef}
            type="search"
            value={menuSearch}
          />
          {menuSearch ? (
            <button
              aria-label="Clear menu search"
              className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
              onClick={() => {
                setMenuSearch("")
                searchInputRef.current?.focus()
              }}
              type="button"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-sidebar-border bg-sidebar-accent/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              Ctrl K
            </kbd>
          )}
        </div>
      </div>

      {dashboardMatchesSearch ? (
        <NavigationSection
          icon={LayoutDashboard}
          isActive={pathname.startsWith("/home")}
          label="Dashboard"
          open={normalizedMenuSearch ? true : expandedSections.dashboard}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("dashboard", open)
          }}
        >
          <SidebarMenuSubItem>
            <SidebarMenuSubButton
              asChild
              className={submoduleButtonClassName}
              isActive={pathname === personalDashboardNavigation.href}
            >
              <Link
                aria-current={
                  pathname === personalDashboardNavigation.href
                    ? "page"
                    : undefined
                }
                href={personalDashboardNavigation.href + dashboardQuery}
                onNavigate={() => setOpenMobile(false)}
              >
                <LayoutDashboard aria-hidden="true" />
                <span>My Dashboard</span>
              </Link>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
          {departmentDashboards.map(({ id, label, href }) => {
            const Icon = cncDepartmentIcons[id] ?? LayoutDashboard
            return (
              <SidebarMenuSubItem key={id}>
                <SidebarMenuSubButton
                  asChild
                  className={submoduleButtonClassName}
                  isActive={pathname === href}
                >
                  <Link
                    aria-current={pathname === href ? "page" : undefined}
                    href={id === "hr" ? href : href + dashboardQuery}
                    onNavigate={() => setOpenMobile(false)}
                  >
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )
          })}
        </NavigationSection>
      ) : null}

      {filteredMasterDataNavigation.length ? (
        <NavigationSection
          icon={Database}
          isActive={
            visibleMasterDataNavigation.some(
              (item) =>
                activeDashboardTab === item.id ||
                navigationHrefMatches(pathname, searchParams, item.destination)
            ) ||
            commercialMasterDataWorkspaceNavigation.some((item) =>
              navigationHrefMatches(pathname, searchParams, item.href)
            )
          }
          label={sidebarModuleLabels.masterData}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("masterData", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.masterData}
        >
          {filteredMasterDataNavigation.map((item) => (
            <SidebarMenuSubItem key={item.id}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={
                  activeDashboardTab === item.id ||
                  navigationHrefMatches(
                    pathname,
                    searchParams,
                    item.destination
                  )
                }
              >
                <SidebarLink href={item.destination}>
                  <item.icon aria-hidden="true" />
                  <span>{item.title}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredOperationalEntryNavigation.length ? (
        <NavigationSection
          icon={ListChecks}
          isActive={
            onCommercialOperationalEntry ||
            visibleOperationalEntryNavigation.some(
              (item) =>
                (item.dashboardTabId !== undefined &&
                  activeDashboardTab === item.dashboardTabId) ||
                navigationHrefMatches(pathname, searchParams, item.destination)
            )
          }
          label={sidebarModuleLabels.operationalEntry}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("operationalEntry", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.operationalEntry}
        >
          {filteredOperationalEntryNavigation.map((item) => (
            <SidebarMenuSubItem key={item.id}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={
                  (item.dashboardTabId === "operationalEntryTab" &&
                    onCommercialOperationalEntry) ||
                  (item.dashboardTabId !== undefined &&
                    activeDashboardTab === item.dashboardTabId) ||
                  navigationHrefMatches(
                    pathname,
                    searchParams,
                    item.destination
                  )
                }
              >
                <SidebarLink href={item.destination}>
                  <item.icon aria-hidden="true" />
                  <span>{item.title}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredHrNavigation.length ? (
        <NavigationSection
          icon={BriefcaseBusiness}
          isActive={visibleHrNavigation.some((item) =>
            navigationHrefMatches(pathname, searchParams, item.href)
          )}
          label={sidebarModuleLabels.hr}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("hr", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.hr}
        >
          {filteredHrNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={navigationHrefMatches(
                  pathname,
                  searchParams,
                  item.href
                )}
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredMaintenanceNavigation.length ? (
        <NavigationSection
          icon={Wrench}
          isActive={
            activeDashboardTab === "maintenanceTab" ||
            visibleMaintenanceNavigation.some((item) =>
              navigationHrefMatches(pathname, searchParams, item.href)
            )
          }
          label={sidebarModuleLabels.maintenance}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("maintenance", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.maintenance}
        >
          {filteredMaintenanceNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={
                  (item.href.includes("maintenanceTab") &&
                    activeDashboardTab === "maintenanceTab") ||
                  navigationHrefMatches(pathname, searchParams, item.href)
                }
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredStoreNavigation.length ? (
        <NavigationSection
          icon={Boxes}
          isActive={Boolean(activeStoreHref)}
          label={sidebarModuleLabels.store}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("store", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.store}
        >
          {filteredStoreNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={item.href === activeStoreHref}
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredIsoDocumentNavigation.length ? (
        <NavigationSection
          icon={ListChecks}
          isActive={isoDocumentNavigation.some((item) => pathname.startsWith(item.href))}
          label={sidebarModuleLabels.isoDocument}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("isoDocument", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.isoDocument}
        >
          {filteredIsoDocumentNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={navigationHrefMatches(
                  pathname,
                  searchParams,
                  item.href
                )}
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredQualityControlNavigation.length ? (
        <NavigationSection icon={ListChecks} isActive={pathname.startsWith("/quality-control")}
          label={sidebarModuleLabels.qualityControl} open={normalizedMenuSearch ? true : expandedSections.qualityControl}
          onOpenChange={(open) => { if (!normalizedMenuSearch) setSectionOpen("qualityControl", open) }}>
          {filteredQualityControlNavigation.map((item) => <SidebarMenuSubItem key={item.href}>
            <SidebarMenuSubButton asChild className={submoduleButtonClassName} isActive={pathname === item.href}>
              <SidebarLink href={item.href}><item.icon aria-hidden="true" /><span>{item.label}</span></SidebarLink>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>)}
        </NavigationSection>
      ) : null}
      {filteredBrandKitNavigation.length ? (
        <NavigationSection
          icon={Palette}
          isActive={pathname.startsWith("/brand-kit")}
          label={sidebarModuleLabels.brandKit}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("brandKit", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.brandKit}
        >
          {filteredBrandKitNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={navigationHrefMatches(
                  pathname,
                  searchParams,
                  item.href
                )}
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredBrandingNavigation.length ? (
        <NavigationSection
          icon={Palette}
          isActive={pathname.startsWith("/branding")}
          label={sidebarModuleLabels.branding}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("branding", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.branding}
        >
          {filteredBrandingNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={navigationHrefMatches(
                  brandingMenuPath(pathname),
                  searchParams,
                  item.href
                )}
              >
                <SidebarLink
                  href={
                    item.href === documentsHref
                      ? (firstDocumentsHref ?? item.href)
                      : item.href
                  }
                >
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredCommercialNavigation.length ? (
        <NavigationSection
          icon={Calculator}
          isActive={visibleCommercialNavigation.some((item) =>
            navigationHrefMatches(pathname, searchParams, item.href)
          )}
          label={sidebarModuleLabels.costing}
          onOpenChange={(open) => {
            if (!normalizedMenuSearch) setSectionOpen("costing", open)
          }}
          open={normalizedMenuSearch ? true : expandedSections.costing}
        >
          {filteredCommercialNavigation.map((item) => (
            <SidebarMenuSubItem key={item.href}>
              <SidebarMenuSubButton
                asChild
                className={submoduleButtonClassName}
                isActive={navigationHrefMatches(
                  pathname,
                  searchParams,
                  item.href
                )}
              >
                <SidebarLink href={item.href}>
                  <item.icon aria-hidden="true" />
                  <span>{item.label}</span>
                </SidebarLink>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
        </NavigationSection>
      ) : null}

      {filteredProductionNavigation.map(({ floor, items, showStore }) => {
        const sectionId = productionSectionIds[floor.code]
        const storeHref = departmentStoreHref(floor.code)
        return (
          <NavigationSection
            icon={Factory}
            isActive={
              pathname === storeHref || pathname.startsWith(`${storeHref}/`) ||
              (productionFloorNavigation.some(
                (item) => item.id === activeDashboardTab
              ) && floor.code === activeProductionFloor)
            }
            key={floor.code}
            label={floor.label}
            onOpenChange={(open) => {
              if (!normalizedMenuSearch) setSectionOpen(sectionId, open)
            }}
            open={normalizedMenuSearch ? true : expandedSections[sectionId]}
          >
            {items.map((item) => (
              <SidebarMenuSubItem key={`${floor.code}:${item.id}`}>
                <SidebarMenuSubButton
                  asChild
                  className={submoduleButtonClassName}
                  isActive={
                    floor.code === activeProductionFloor &&
                    item.id === activeDashboardTab
                  }
                >
                  {onDashboardTabSelect ? (
                    <button
                      onClick={() => onDashboardTabSelect(item.id, floor.code)}
                      type="button"
                    >
                      <item.icon aria-hidden="true" />
                      <span>{item.title}</span>
                    </button>
                  ) : (
                    <SidebarLink href={productionNavigationHref(item.id, floor.code)}>
                      <item.icon aria-hidden="true" />
                      <span>{item.title}</span>
                    </SidebarLink>
                  )}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
            {showStore ? productionStoreNavigation.map(({ path, ...item }) => ({
              ...item,
              href: `${storeHref}${path}`,
            })).map((storeItem) => (
              <SidebarMenuSubItem key={`${floor.code}:${storeItem.href}`}>
                <SidebarMenuSubButton
                  asChild
                  className={submoduleButtonClassName}
                  isActive={pathname === storeItem.href}
                >
                  <SidebarLink href={storeItem.href}>
                    <storeItem.icon aria-hidden="true" />
                    <span>{storeItem.label}</span>
                  </SidebarLink>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )) : null}
          </NavigationSection>
        )
      })}

      {filteredUniversalProductionNavigation.length ? (
        <SidebarGroup className="px-3 py-0.5">
          <SidebarGroupContent>
            <SidebarMenu className="gap-3">
              {filteredUniversalProductionNavigation.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      asChild
                      className={topLevelButtonClassName}
                      isActive={activeDashboardTab === item.id}
                    >
                      {onDashboardTabSelect ? (
                        <button
                          onClick={() =>
                            onDashboardTabSelect(item.id, activeProductionFloor)
                          }
                          type="button"
                        >
                          <item.icon aria-hidden="true" />
                          <span>{item.title}</span>
                        </button>
                      ) : (
                        <SidebarLink
                          href={universalProductionNavigationHref(
                            item.id,
                            activeProductionFloor
                          )}
                        >
                          <item.icon aria-hidden="true" />
                          <span>{item.title}</span>
                        </SidebarLink>
                      )}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ) : null}

      {calendarMatchesSearch ? (
        <SidebarGroup className="px-3 py-0.5">
          <SidebarGroupContent>
            <SidebarMenu className="gap-3">
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  className={topLevelButtonClassName}
                  isActive={pathname.startsWith("/account/calendar")}
                >
                  <Link
                    aria-current={pathname === "/account/calendar" ? "page" : undefined}
                    href="/account/calendar"
                    onNavigate={() => setOpenMobile(false)}
                  >
                    <CalendarDays aria-hidden="true" />
                    <span>Company Calendar</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ) : null}

      {salaryRecordMatchesSearch ? (
        <SidebarGroup className="px-3 py-0.5">
          <SidebarGroupContent>
            <SidebarMenu className="gap-3">
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  className={topLevelButtonClassName}
                  isActive={pathname.startsWith("/account/salary")}
                >
                  <Link
                    aria-current={pathname === "/account/salary" ? "page" : undefined}
                    href="/account/salary"
                    onNavigate={() => setOpenMobile(false)}
                  >
                    <IndianRupee aria-hidden="true" />
                    <span>Salary Record</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ) : null}

      {filteredAdministrationNavigation.length ? (
        <SidebarGroup className="px-3 py-0.5">
          <SidebarGroupContent>
            <SidebarMenu className="gap-3">
              {filteredAdministrationNavigation.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    asChild
                    className={topLevelButtonClassName}
                    isActive={navigationHrefMatches(
                      pathname,
                      searchParams,
                      item.href
                    )}
                  >
                    <SidebarLink href={item.href}>
                      <item.icon aria-hidden="true" />
                      <span>{item.label}</span>
                    </SidebarLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ) : null}

      {normalizedMenuSearch &&
      !filteredHrNavigation.length &&
      !filteredMaintenanceNavigation.length &&
      !filteredStoreNavigation.length &&
      !filteredIsoDocumentNavigation.length &&
      !filteredQualityControlNavigation.length &&
      !filteredBrandingNavigation.length &&
      !filteredCommercialNavigation.length &&
      !filteredMasterDataNavigation.length &&
      !filteredOperationalEntryNavigation.length &&
      !filteredUniversalProductionNavigation.length &&
      !filteredProductionNavigation.length &&
      !dashboardMatchesSearch &&
      !calendarMatchesSearch &&
      !salaryRecordMatchesSearch &&
      !filteredAdministrationNavigation.length ? (
        <p className="px-6 py-8 text-center text-sm text-muted-foreground">
          No menu items found.
        </p>
      ) : null}
    </>
  )
}

function filterNavigationItems<T extends { label: string }>(
  items: readonly T[],
  query: string,
  sectionSearchText: string
) {
  if (!query || sectionSearchText.includes(query)) return items
  return items.filter((item) => item.label.toLowerCase().includes(query))
}

function productionNavigationHref(
  tab: DashboardTabId,
  floor: ProductionFloorCode
) {
  return dashboardNavigationDestination(tab, floor).href
}

function universalProductionNavigationHref(
  tab: DashboardTabId,
  floor: ProductionFloorCode
) {
  return dashboardNavigationDestination(tab, floor).href
}

function filterProductionItems<T extends { subtitle: string; title: string }>(
  items: readonly T[],
  query: string,
  sectionSearchText: string
) {
  if (!query || sectionSearchText.includes(query)) return items
  return items.filter((item) =>
    [item.title, item.subtitle].some((value) =>
      value.toLowerCase().includes(query)
    )
  )
}

function NavigationSection({
  children,
  icon: Icon,
  isActive,
  label,
  onOpenChange,
  open,
}: {
  children: React.ReactNode
  icon: typeof Factory
  isActive: boolean
  label: string
  onOpenChange: (open: boolean) => void
  open: boolean
}) {
  const submoduleCount = Children.count(children)

  return (
    <Collapsible
      className="group/collapsible px-3 py-0.5"
      onOpenChange={onOpenChange}
      open={open}
    >
      <SidebarGroup className="p-0">
        <SidebarMenu>
          <SidebarMenuItem className="overflow-hidden rounded-lg">
            <CollapsibleTrigger asChild>
              <SidebarMenuButton
                className={topLevelButtonClassName}
                isActive={isActive}
                title={label}
                type="button"
              >
                <Icon aria-hidden="true" className="size-[18px]" />
                <span className="truncate">{label}</span>
                <span
                  aria-hidden="true"
                  className="ml-auto min-w-5 shrink-0 rounded-full border border-sidebar-border bg-sidebar-accent px-1.5 text-center text-[10px] leading-5 font-semibold text-sidebar-foreground/70 tabular-nums group-data-[state=open]/collapsible:text-sidebar-foreground"
                >
                  {submoduleCount}
                </span>
                <span className="flex size-6 shrink-0 origin-center items-center justify-center rounded-md text-muted-foreground transition-[transform,color] duration-[var(--dur-base)] group-data-[state=open]/collapsible:rotate-90 group-data-[state=open]/collapsible:text-sidebar-foreground">
                  <ChevronRight aria-hidden="true" className="size-3.5" />
                </span>
              </SidebarMenuButton>
            </CollapsibleTrigger>
            <CollapsibleContent className="sidebar-submenu-content">
              <SidebarMenuSub
                aria-label={`${label} submodules`}
                className="mx-5 mt-0 mb-1 gap-0 border-l-0 px-1 py-1"
              >
                {children}
              </SidebarMenuSub>
            </CollapsibleContent>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
    </Collapsible>
  )
}
