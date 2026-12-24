import Link from "next/link"
import { ArrowRightLeft, Boxes, Wrench } from "lucide-react"
import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { DepartmentStoreForms, type DepartmentStoreAction } from "@/components/store/department-store-forms"
import { DepartmentRepairCompletion } from "@/components/store/department-repair-completion"
import { StoreActionMenu } from "@/components/store/store-action-menu"
import { StoreLocationCsvControls } from "@/components/store/store-location-csv-controls"
import { StoreVendorCsvControls } from "@/components/store/store-vendor-csv-controls"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { formatIstDateTime } from "@/lib/date-time"

type Workspace = Awaited<ReturnType<ReturnType<typeof createDepartmentStoreRepository>["listStoreWorkspace"]>>
type DepartmentAllocations = Awaited<ReturnType<ReturnType<typeof createDepartmentStoreRepository>["listDepartmentAllocations"]>>
type RepairOrders = Awaited<ReturnType<ReturnType<typeof createStoreRepository>["listPurchaseOrders"]>>
export type DepartmentStoreSelectMode = "use" | "repair" | "calibration" | "vendor"

export function DepartmentStoreRegister({ action, basePath, canRecordLoss, canRecordUse, canRepair, canWrite,
  departmentAllocations, departments, machines, operatorName, repairOrders, saved, selectedItemIds,
  selectMode: requestedSelectMode, today, vendors, view, workspace,
}: {
  action?: DepartmentStoreAction
  basePath: string
  /** Record Unit ID loss only (or full write). */
  canRecordLoss: boolean
  /** Record use only (or full write). */
  canRecordUse: boolean
  canRepair: boolean
  canWrite: boolean
  departmentAllocations: DepartmentAllocations
  departments: Array<{ code: string; id: string; name: string }>
  machines: Array<{ id: string; machineNumber: string; name: string | null }>
  operatorName: string
  repairOrders: RepairOrders
  saved: boolean
  selectedItemIds?: string[]
  selectMode?: DepartmentStoreSelectMode
  today: string
  vendors: Array<{ code: string; id: string; name: string }>
  view: "stock" | "movement" | "repairs"
  workspace: Workspace
}) {
  const { store, stores, consumables, assets, gaugeSets, movements } = workspace
  const selectMode = canWrite || (canRecordUse && requestedSelectMode === "use")
    ? requestedSelectMode : undefined
  const isUseAction = action === "consume" || action === "consume-single"
  const formAction = canWrite || (canRecordUse && isUseAction) ||
    (canRecordLoss && action === "adjust") ? action : undefined
  const isQuality = store.kind === "QUALITY"
  const availableConsumables = consumables.filter((item) => Number(item.availableQuantity) > 0)
  const accountableAssets = assets.filter((asset) =>
    asset.status !== "SCRAPPED" && asset.status !== "LOST")
  const accountableUnitIds = new Set(accountableAssets.map((asset) => asset.assetCode.toLowerCase()))
  const otherStoreAllocations = departmentAllocations.filter((asset) =>
    !accountableUnitIds.has(asset.assetCode.toLowerCase()))
  const stockCount = availableConsumables.length + accountableAssets.length + otherStoreAllocations.length
  const selectionFormId = "department-store-stock-selection"
  const selectingAssets = selectMode !== undefined && selectMode !== "use"
  const selectionAction = selectMode === "repair" ? "/department-store/repair"
    : selectMode === "calibration" ? "/department-store/calibration"
    : selectMode === "vendor" ? "/department-store/vendor" : basePath
  const selectableAsset = (asset: Workspace["assets"][number]) =>
    selectMode !== "vendor" || !asset.inGaugeSet
  return <div className="flex min-w-0 flex-col gap-6">
    <PageHeader
      actions={view === "stock"
        ? <StoreLocationCsvControls canEdit={canWrite} storeCode={store.code} />
        : undefined}
      description={view === "stock"
        ? store.kind === "PRODUCTION"
          ? `Stock accountable to ${store.name}, plus Unit IDs assigned to its departments.`
          : `Stock accountable to ${store.name}.`
        : view === "movement"
          ? `Transfers, physical moves, consumption and adjustments for ${store.name}.`
          : `Supplier repair orders originated by ${store.name}.`}
      icon={view === "stock" ? Boxes : view === "movement" ? ArrowRightLeft : Wrench}
      title={view === "stock" ? store.name : view === "movement" ? "Movement" : "Repair Purchase Orders"}
    />
    {saved ? <p role="status" className="text-sm">Store record saved.</p> : null}

    {view === "stock" ? <>
      <MetricSummary
        items={[
          { label: "Consumable codes in stock", value: availableConsumables.length, tone: "information" },
          { label: "Accountable Unit IDs", value: accountableAssets.length, tone: "brand" },
          ...(isQuality ? [{ label: "Gauge sets", value: gaugeSets.length, tone: "accent" as const }] : []),
        ]}
        scope={`Stock accountable to ${store.name} · before table filters`}
      />
      {formAction ? <DepartmentStoreForms action={formAction} assets={accountableAssets}
        storageAssets={[
          ...accountableAssets.filter((asset) => asset.storageAssignable && !asset.inGaugeSet),
          ...otherStoreAllocations.filter((asset) => !asset.inGaugeSet),
        ]}
        consumables={consumables} departments={departments} gaugeSets={gaugeSets}
        storageLocations={workspace.storageLocations}
        machines={machines} operatorName={operatorName} selectedItemIds={selectedItemIds} store={store}
        stores={stores} today={today} vendors={vendors} /> : null}
      <SectionCard>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3 xl:flex-nowrap">
            <div className="min-w-0 flex-1">
              <CardTitle>Stock Register</CardTitle>
              {store.kind === "PRODUCTION" ? <CardDescription>
                Set a storage location for units assigned here. Their Responsible Store controls movements and return.
              </CardDescription> : null}
            </div>
            {canRecordUse || canRecordLoss ? <div className="flex flex-wrap justify-end gap-2">
              {canWrite ? <>
                <StoreActionMenu label="Transfer" size="default" items={[
                  { href: `${basePath}?action=quantity`, label: "Consumable stock" },
                  { href: `${basePath}?action=accountability`, label: "Unit ID responsibility" },
                ]} />
                <Button asChild variant="outline"><Link href={`${basePath}?action=physical`}>Set storage location</Link></Button>
              </> : null}
              {canRecordUse && consumables.length ? <StoreActionMenu active={selectMode === "use"} label="Record use" size="default" items={[
                { href: `${basePath}?action=consume-single`, label: "One item" },
                { href: `${basePath}?select=use`, label: "Several items (tick them in the list)" },
              ]} /> : null}
              {canRecordLoss ? <Button asChild variant="outline"><Link href={`${basePath}?action=adjust`}>Record Unit ID loss</Link></Button> : null}
              {canWrite ? <>
                {isQuality ? ([
                  ["gauge-create", "Combine gauges"], ["gauge-move", "Move gauge set"],
                  ["gauge-replace", "Replace gauge"], ["gauge-disband", "Disband set"],
                ] as const).map(([key, label]) => <Button asChild key={key} variant="outline">
                  <Link href={`${basePath}?action=${key}`}>{label}</Link>
                </Button>) : null}
                {accountableAssets.length ? <StoreActionMenu active={selectMode === "vendor"} label="Vendor" size="default" items={[
                  { href: `${basePath}?select=vendor`, label: "Send to Vendor" },
                  { href: `/department-store/vendor?store=${encodeURIComponent(store.code)}&direction=return`, label: "Receive from Vendor" },
                ]} /> : null}
              </> : null}
              {formAction ? <Button asChild variant="ghost"><Link href={basePath}>Close form</Link></Button> : null}
              {canRepair && accountableAssets.length ? <>
                <Button asChild variant={selectMode === "repair" ? "default" : "outline"}>
                  <Link href={`${basePath}?select=repair`}>Make Repair PO</Link>
                </Button>
                <Button asChild variant={selectMode === "calibration" ? "default" : "outline"}>
                  <Link href={`${basePath}?select=calibration`}>Calibration service</Link>
                </Button>
              </> : null}
              {selectMode ? <><form action={selectionAction} id={selectionFormId} method="get">
                <input name={selectMode === "use" ? "action" : "store"} type="hidden"
                  value={selectMode === "use" ? "consume" : store.code} />
              </form>
                {(selectMode !== "use" || availableConsumables.length > 0) ?
                  <Button form={selectionFormId} type="submit">Continue with selected items</Button> : null}
                {selectMode === "vendor" ? <StoreVendorCsvControls storeCode={store.code} /> : null}
                <Button asChild variant="ghost"><Link href={basePath}>Cancel selection</Link></Button>
              </> : null}
            </div> : null}
          </div>
          {selectMode === "use" && !availableConsumables.length ? <p className="text-sm text-muted-foreground">
            No consumables are available in {store.name}. Company on-hand is stock across all Stores;
            Arrange a transfer into this Store before recording use.
          </p> : null}
        </CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable
            fitViewport
            containerClassName="[--table-viewport-bottom:3.5rem]"
            id="department-store-stock"
            filterStorageKey={`department-store-stock-${store.code}`}
            filteredSelection={selectMode ? { checkboxName: selectingAssets ? "asset_code" : "item_type_id" } : undefined}
          >
            <TableHeader><TableRow>
              {selectMode ? <TableHead>Select</TableHead> : null}
              <TableHead>Asset Code</TableHead><TableHead>Unit ID</TableHead>
              <TableHead>Asset Category</TableHead><TableHead>Asset Subcategory</TableHead>
              <TableHead>Asset Name</TableHead><TableHead>Make/Model</TableHead>
              <TableHead>Identification</TableHead>
              <TableHead>Type</TableHead><TableHead>Available here</TableHead>
              {store.kind === "MAIN" ? <TableHead>Company on hand</TableHead> : null}<TableHead>Status</TableHead>
              <TableHead>Assigned location</TableHead><TableHead>Storage location</TableHead>
              {store.kind === "PRODUCTION" ? <TableHead>Responsible Store</TableHead> : null}
            </TableRow></TableHeader>
            <TableBody>
              {availableConsumables.map((item) => <TableRow key={item.itemTypeId}>
                {selectMode ? <TableCell>{selectMode === "use" ? <input
                  aria-label={`Select ${item.typeCode} for use`} form={selectionFormId}
                  name="item_type_id" type="checkbox" value={item.itemTypeId} /> : "—"}</TableCell> : null}
                <TableCell className="font-medium">{item.typeCode}</TableCell>
                <TableCell>—</TableCell>
                <TableCell>{item.assetCategory}</TableCell>
                <TableCell>{item.assetSubcategory}</TableCell>
                <TableCell>{item.assetName}</TableCell>
                <TableCell>{item.makeModel}</TableCell>
                <TableCell>{item.identificationName || "—"}</TableCell>
                <TableCell>Consumable</TableCell><TableCell>{item.availableQuantity} {item.unit}</TableCell>
                {store.kind === "MAIN" ? <TableCell>{item.companyQuantity} {item.unit}</TableCell> : null}
                <TableCell><StatusBadge value={Number(item.availableQuantity) > 0 ? "AVAILABLE" : "OUT OF STOCK"} /></TableCell>
                <TableCell>{store.name}</TableCell><TableCell>{item.storageLocations}</TableCell>
                {store.kind === "PRODUCTION" ? <TableCell>{store.name}</TableCell> : null}
              </TableRow>)}
              {accountableAssets.map((asset) => <TableRow key={asset.assetCode}>
                {selectMode ? <TableCell>{selectingAssets && selectableAsset(asset) ? <input
                  aria-label={`Select ${asset.assetCode} for ${selectMode}`} form={selectionFormId}
                  name="asset_code" type="checkbox" value={asset.assetCode} /> : "—"}</TableCell> : null}
                <TableCell className="font-medium">{asset.typeCode}</TableCell>
                <TableCell><Link className="text-primary underline-offset-4 hover:underline"
                  href={`/department-store/assets/${encodeURIComponent(asset.assetCode)}?store=${encodeURIComponent(store.code)}`}>
                  {asset.assetCode}</Link></TableCell>
                <TableCell>{asset.assetCategory}</TableCell>
                <TableCell>{asset.assetSubcategory}</TableCell>
                <TableCell>{asset.assetName}</TableCell>
                <TableCell>{asset.makeModel}</TableCell>
                <TableCell>{asset.identificationName || "—"}</TableCell>
                <TableCell>Non Consumable</TableCell><TableCell>{asset.availableHere ? "1" : "0"} {asset.unit}</TableCell>
                {store.kind === "MAIN" ? <TableCell>1 {asset.unit}</TableCell> : null}
                <TableCell><StatusBadge tone={asset.status === "LOST" ? "danger" : undefined} value={asset.status} /></TableCell>
                <TableCell>{asset.assignedLocation || asset.holderName || asset.holderType}</TableCell>
                <TableCell>{asset.storageLocation}</TableCell>
                {store.kind === "PRODUCTION" ? <TableCell>{store.name}</TableCell> : null}
              </TableRow>)}
              {otherStoreAllocations.map((asset) => <TableRow key={asset.assetCode}>
                {selectMode ? <TableCell>—</TableCell> : null}
                <TableCell className="font-medium">{asset.typeCode}</TableCell>
                <TableCell>{asset.assetCode}</TableCell>
                <TableCell>{asset.assetCategory}</TableCell>
                <TableCell>{asset.assetSubcategory}</TableCell>
                <TableCell>{asset.assetName}</TableCell>
                <TableCell>{asset.makeModel}</TableCell>
                <TableCell>{asset.identificationName || "—"}</TableCell>
                <TableCell>Non Consumable</TableCell><TableCell>0 {asset.unit}</TableCell>
                {store.kind === "MAIN" ? <TableCell>1 {asset.unit}</TableCell> : null}<TableCell><StatusBadge value={asset.status} /></TableCell>
                <TableCell>{asset.departmentName}</TableCell>
                <TableCell>{asset.storageLocation}</TableCell>
                {store.kind === "PRODUCTION" ? <TableCell>{asset.accountableStoreName}</TableCell> : null}
              </TableRow>)}
              {!stockCount ? <TableRow><TableCell colSpan={12 + (selectMode ? 1 : 0) + (store.kind !== "QUALITY" ? 1 : 0)}>
                {store.kind === "PRODUCTION" ? "No stock or Department allocations recorded." : "No stock accountable to this Store."}
              </TableCell></TableRow> : null}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
      {isQuality ? <SectionCard><CardHeader><CardTitle>Gauge sets</CardTitle></CardHeader>
        <CardContent className="min-w-0"><OperationalTable filterStorageKey="quality-store-gauge-sets">
          <TableHeader><TableRow><TableHead>Set ID</TableHead><TableHead>Name</TableHead>
            <TableHead>Member Unit IDs</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>{gaugeSets.map((set) => <TableRow key={set.id}>
            <TableCell>{set.setCode}</TableCell><TableCell>{set.name}</TableCell>
            <TableCell>{set.assetCodes.join(" + ")}</TableCell>
            <TableCell><StatusBadge value={set.status} tone={set.status === "COMPLETE" ? "positive" : "warning"} /></TableCell>
          </TableRow>)}
            {!gaugeSets.length ? <TableRow><TableCell colSpan={4}>No gauge sets created.</TableCell></TableRow> : null}
          </TableBody>
        </OperationalTable></CardContent></SectionCard> : null}
    </> : null}

    {view === "movement" ? <>
      <SectionCard><CardHeader><CardTitle>Movement Register</CardTitle></CardHeader>
        <CardContent className="min-w-0"><OperationalTable filterStorageKey={`department-store-movements-${store.code}`}>
          <TableHeader><TableRow><TableHead>Date & time</TableHead><TableHead>Item / Unit ID</TableHead>
            <TableHead>Asset Category</TableHead><TableHead>Asset Subcategory</TableHead>
            <TableHead>Make/Model</TableHead><TableHead>Asset Name</TableHead>
            <TableHead>Movement</TableHead><TableHead>Quantity</TableHead><TableHead>From</TableHead>
            <TableHead>To</TableHead><TableHead>Recorded by</TableHead><TableHead>Remark</TableHead></TableRow></TableHeader>
          <TableBody>{movements.map((movement, index) => <TableRow key={`${movement.subjectCode}-${movement.occurredAt}-${index}`}>
            <TableCell>{formatIstDateTime(movement.occurredAt)}</TableCell><TableCell>{movement.subjectCode}</TableCell>
            <TableCell>{movement.assetCategory}</TableCell><TableCell>{movement.assetSubcategory}</TableCell>
            <TableCell>{movement.makeModel}</TableCell><TableCell>{movement.assetName}</TableCell>
            <TableCell><StatusBadge value={movement.kind} /></TableCell><TableCell>{movement.quantity}</TableCell>
            <TableCell>{movement.from || "—"}</TableCell><TableCell>{movement.to || "—"}</TableCell>
            <TableCell>{movement.performedBy || "—"}</TableCell><TableCell>{movement.remark || "—"}</TableCell>
          </TableRow>)}
            {!movements.length ? <TableRow><TableCell colSpan={12}>No movements recorded for this Store.</TableCell></TableRow> : null}
          </TableBody>
        </OperationalTable></CardContent></SectionCard>
    </> : null}

    {view === "repairs" ? <SectionCard><CardHeader><CardTitle>Repair purchase orders</CardTitle></CardHeader>
      <CardContent className="min-w-0"><OperationalTable filterStorageKey={`department-store-repairs-${store.code}`}>
        <TableHeader><TableRow><TableHead>PO</TableHead><TableHead>Unit ID</TableHead>
          <TableHead>Repair scope</TableHead><TableHead>Supplier</TableHead><TableHead>Price</TableHead>
          <TableHead>Status</TableHead><TableHead>Return</TableHead></TableRow></TableHeader>
        <TableBody>{repairOrders.map((order) => <TableRow key={order.id}>
          <TableCell><Link className="text-primary underline-offset-4 hover:underline"
            href={`/store/orders/${encodeURIComponent(order.purchaseOrderId)}/pdf`}>{order.orderNumber}</Link></TableCell>
          <TableCell>{order.typeCode}</TableCell><TableCell>{order.itemName}</TableCell>
          <TableCell>{order.supplierName}</TableCell><TableCell>{order.unitPrice}</TableCell>
          <TableCell><StatusBadge value={order.status} /></TableCell>
          <TableCell>{canRepair && order.status === "Open" ? <DepartmentRepairCompletion
            assetCode={order.typeCode} purchaseOrderId={order.purchaseOrderId} storeCode={store.code} /> : "—"}</TableCell>
        </TableRow>)}
          {!repairOrders.length ? <TableRow><TableCell colSpan={7}>No repair POs originated here.</TableCell></TableRow> : null}
        </TableBody>
      </OperationalTable></CardContent></SectionCard> : null}
  </div>
}
