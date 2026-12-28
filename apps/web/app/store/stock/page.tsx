import { randomUUID } from "node:crypto"

import Link from "next/link"
import { createStoreRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { isWholeNumberUnit } from "@workspace/db/store-quantity"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { DataDownloadButton } from "@/components/data-download-button"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { StorePurchaseOrderForm } from "@/components/store/store-purchase-order-form"
import { StoreQuantityInput } from "@/components/store/store-quantity-input"
import { StoreStockLossForm } from "@/components/store/store-stock-loss-form"
import { StoreActionMenu } from "@/components/store/store-action-menu"
import { StoreLocationCsvControls } from "@/components/store/store-location-csv-controls"
import { StoreVendorCsvControls } from "@/components/store/store-vendor-csv-controls"
import { AssetHistoryCsvControls } from "@/components/store/asset-history-csv-controls"
import {
  listGrantedCapabilities,
  requireCapability,
} from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"
import { istDateValue } from "@/lib/date-time"
import { storeAssetWorkspaceHref } from "@/lib/store-asset-workspace"
import { storeStockRows } from "@/lib/store-stock-rows"

import { createStorePurchaseOrdersAction } from "../actions"

function firstValue(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? ""
}

export default async function StoreStockPage({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string | string[]
    asset_code?: string | string[]
    issuance_id?: string | string[]
    orderLine?: string | string[]
    ordersSaved?: string | string[]
    repairOrdersSaved?: string | string[]
    saved?: string | string[]
  }>
}) {
  const session = await requireCapability("store.stock.read", "/store/stock")
  const capabilities = new Set(
    await listGrantedCapabilities(session.user.id, [
      "store.asset_history.read",
      "store.purchase_register.read",
    ])
  )
  const storeActions = await listGrantedStoreActions(session.user.id)
  const params = await searchParams
  const requestedMode = firstValue(params.mode)
  const mode =
    requestedMode === "order" &&
    storeActions.has("store.purchase_orders.create")
      ? "order"
      : requestedMode === "repair" &&
          storeActions.has("store.asset_repair.write")
        ? "repair"
        : requestedMode === "request" &&
            storeActions.has("store.requests.submit")
          ? "request"
          : requestedMode === "adjust" &&
              storeActions.has("store.asset_movement.write")
            ? "adjust"
          : requestedMode === "transfer" &&
              storeActions.has("store.asset_movement.write")
            ? "transfer"
          : requestedMode === "vendor" &&
              storeActions.has("store.asset_movement.write")
            ? requestedMode
          : "view"
  // Make Order from Store Requests: quantities per Asset Code, summed across request lines.
  const orderQuantities = new Map<string, number>()
  const orderRequestNumbers = new Set<string>()
  for (const value of [params.orderLine ?? []].flat()) {
    const [itemTypeId, quantity, requestNumber] = value.split(":")
    if (!itemTypeId || !(Number(quantity) > 0)) continue
    orderQuantities.set(
      itemTypeId,
      Number(((orderQuantities.get(itemTypeId) ?? 0) + Number(quantity)).toFixed(3))
    )
    if (requestNumber) orderRequestNumbers.add(requestNumber)
  }
  const requestNumbers = [...orderRequestNumbers].join(", ")
  const requestedIssuanceId = firstValue(params.issuance_id)
  const resumingRepairSelection = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(
    requestedIssuanceId
  )
  const repairIssuanceId = resumingRepairSelection
    ? requestedIssuanceId
    : randomUUID()
  const selectedRepairCodes = new Set(
    (Array.isArray(params.asset_code)
      ? params.asset_code
      : params.asset_code
        ? [params.asset_code]
        : []
    ).map((code) => code.toLowerCase())
  )
  const savedOrderCount = Number(firstValue(params.ordersSaved))
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const data = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const [items, supplierPrices, physicalUnits, suppliers, billToCompanies] = await Promise.all(
      [
        repository.listItemTypes(organizationId),
        repository.listSupplierPrices(organizationId),
        repository.listStockPhysicalUnits(organizationId, "COMPANY"),
        mode === "order" ? repository.listSuppliers(organizationId) : Promise.resolve([]),
        mode === "order" ? repository.listBillToCompanies(organizationId) : Promise.resolve([]),
      ]
    )
    return { billToCompanies, items, supplierPrices, physicalUnits, suppliers }
  })().finally(() => repository.close())
  const showItemCatalog = mode === "order" || mode === "request"
  const mainUnits = data.physicalUnits.filter((unit) =>
    unit.isMainAccountable && unit.status !== "SCRAPPED" && unit.status !== "LOST"
  )
  const mainUnitItemIds = new Set(mainUnits.map((unit) => unit.itemTypeId))
  const visibleItems =
    mode === "view" || showItemCatalog
      ? data.items
      : data.items.filter((item) =>
          item.trackingMode === "CONSUMABLE"
            ? Number(item.availableStock) > 0
            : mainUnitItemIds.has(item.id)
        )
  const stockRows = storeStockRows(visibleItems, data.physicalUnits).filter((row) =>
    row.actionItem || (!showItemCatalog && row.physicalUnit?.isMainAccountable &&
      row.physicalUnit.status !== "SCRAPPED" && row.physicalUnit.status !== "LOST")
  )
  // Make Order from Store Requests opens with only those Asset Codes.
  const orderRows = mode === "order"
    ? stockRows.filter((row) => row.actionItem && orderQuantities.has(row.id))
    : []
  const focusedOrderItem = orderRows.length > 0
  const tableRows = focusedOrderItem ? orderRows : stockRows
  const today = istDateValue()
  const actionFormId = "stock-row-action"
  const columnCount = mode === "view" || mode === "adjust"
    ? 15
    : mode === "order" ? 17 : 16

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stock"
        actions={<>
          {mode === "view" ? <DataDownloadButton
            href="/api/store/stock" label="Download Stock CSV" /> : null}
          {mode === "view" ? <StoreLocationCsvControls
            canEdit={storeActions.has("store.asset_movement.write")}
            storeCode="MAIN" /> : null}
          {mode === "view" && storeActions.has("store.asset_maintenance.write")
            ? <AssetHistoryCsvControls /> : null}
        </>}
      />

      {firstValue(params.saved) === "1" ? (
        <SectionCard role="status">
          <CardContent className="py-4 text-sm">Store record saved.</CardContent>
        </SectionCard>
      ) : null}

      {Number.isInteger(savedOrderCount) && savedOrderCount > 0 ? (
        <SectionCard role="status">
          <CardContent className="flex flex-wrap items-center gap-3 py-4 text-sm">
            <span>
              {savedOrderCount} supplier purchase order
              {savedOrderCount === 1 ? " was" : "s were"} saved.
            </span>
            {capabilities.has("store.purchase_register.read") ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/store/orders">Open Purchase Register</Link>
              </Button>
            ) : null}
          </CardContent>
        </SectionCard>
      ) : null}

      {Number(firstValue(params.repairOrdersSaved)) > 0 ? (
        <SectionCard role="status">
          <CardContent className="flex flex-wrap items-center gap-3 py-4 text-sm">
            {firstValue(params.repairOrdersSaved)} Repair PO
            {Number(firstValue(params.repairOrdersSaved)) === 1 ? " was" : "s were"} saved.
            {capabilities.has("store.purchase_register.read") ||
            storeActions.has("store.asset_repair.write") ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/store/orders">Open Purchase Register</Link>
              </Button>
            ) : null}
          </CardContent>
        </SectionCard>
      ) : null}

      <MetricSummary
        scope={`${showItemCatalog ? "Item catalog" : "Main Store stock"} · before table filters`}
        hideScope
        items={[
          {
            label: "Asset Codes",
            value: visibleItems.length,
            tone: "information",
          },
          {
            label: "Available Units",
            value: visibleItems.reduce(
              (total, item) => total + item.availableUnitIds.length,
              0
            ),
            tone: "positive",
          },
          {
            label: "Not Available Here",
            value: visibleItems.filter((item) =>
              item.trackingMode === "SERIALIZED"
                ? !item.availableUnitIds.length
                : Number(item.availableStock) <= 0
            ).length,
            tone: "warning",
          },
        ]}
      />

      {mode === "adjust" ? (
        <StoreStockLossForm
          units={data.physicalUnits.filter((unit) => unit.isMainAccountable)}
        />
      ) : null}

      <SectionCard>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>{showItemCatalog ? "Item Catalog" : "Stock Register"}</CardTitle>
              <CardDescription>
                {mode === "repair"
                  ? "Select physical Unit IDs, then continue to enter repair details and Suppliers for each unit."
                  : mode === "transfer"
                    ? "Select Consumable Asset Codes or Unit IDs, then choose the receiving Store and quantities."
                  : mode === "order"
                    ? "Select Asset Codes and quantities. The cheapest Supplier quote is selected by default; pick any Supplier to order without a price."
                  : mode === "request"
                    ? "Select active Asset Codes to request, including items not yet in Main Store stock."
                  : mode === "vendor"
                    ? "Select Unit IDs to send to a job-work vendor."
                  : null}
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              {storeActions.has("store.requests.submit") ? (
                <Button
                  asChild
                  variant={mode === "request" ? "default" : "outline"}
                >
                  <Link href="/store/stock?mode=request">Request Items</Link>
                </Button>
              ) : null}
              {storeActions.has("store.purchase_orders.create") ? (
                <Button
                  asChild
                  variant={mode === "order" ? "default" : "outline"}
                >
                  <Link href="/store/stock?mode=order">
                    Make Purchase Order
                  </Link>
                </Button>
              ) : null}
              {storeActions.has("store.asset_repair.write") ? (
                <Button
                  asChild
                  variant={mode === "repair" ? "default" : "outline"}
                >
                  <Link href="/store/stock?mode=repair">Make Repair PO</Link>
                </Button>
              ) : null}
              {storeActions.has("store.asset_repair.write") &&
              !capabilities.has("store.purchase_register.read") ? (
                <Button asChild variant="outline">
                  <Link href="/store/orders">Repair Returns</Link>
                </Button>
              ) : null}
              {storeActions.has("store.asset_movement.write") ? (
                <Button asChild variant={mode === "transfer" ? "default" : "outline"}>
                  <Link href="/store/stock?mode=transfer">Transfer responsibility</Link>
                </Button>
              ) : null}
              {storeActions.has("store.asset_movement.write") ? (
                <StoreActionMenu active={mode === "vendor"} label="Vendor" size="default" items={[
                  { href: "/store/stock?mode=vendor", label: "Send to Vendor" },
                  { href: "/department-store/vendor?store=MAIN&direction=return", label: "Receive from Vendor" },
                ]} />
              ) : null}
              {storeActions.has("store.asset_movement.write") ? (
                <Button
                  asChild
                  variant={mode === "adjust" ? "default" : "outline"}
                >
                  <Link href="/store/stock?mode=adjust">Record Unit ID loss</Link>
                </Button>
              ) : null}
              {mode === "vendor" ? <StoreVendorCsvControls storeCode="MAIN" /> : null}
              {mode !== "view" ? (
                <Button asChild variant="ghost">
                  <Link href="/store/stock">
                    {mode === "adjust" ? "Close Loss Form" : "Cancel Selection"}
                  </Link>
                </Button>
              ) : null}
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid min-w-0 gap-4">
          {mode === "request" ? (
            <form action="/store/requests/new" id={actionFormId} method="get" />
          ) : mode === "repair" ? (
            <form action="/store/stock/repair" id={actionFormId} method="get">
              <input name="issuance_id" type="hidden" value={repairIssuanceId} />
            </form>
          ) : mode === "transfer" ? (
            <form action="/store/stock/transfer" id={actionFormId} method="get" />
          ) : mode === "vendor" ? (
            <form action="/department-store/vendor" id={actionFormId} method="get">
              <input name="store" type="hidden" value="MAIN" />
            </form>
          ) : null}

          {focusedOrderItem ? (
            <p className="text-sm text-muted-foreground">
              Showing only the {orderRows.length === 1 ? "item" : "items"} for{" "}
              {requestNumbers || "the selected requests"}.{" "}
              <Link
                className="font-medium text-foreground underline"
                href="/store/stock?mode=order"
              >
                Show all items
              </Link>
            </p>
          ) : null}

          <OperationalTable
            fitViewport
            containerClassName="[--table-viewport-bottom:6rem]"
            id="main-store-stock"
            filterStorageKey={focusedOrderItem
              ? "store-stock-register-request-order"
              : "store-stock-register-unit-ids"}
            filteredSelection={
              mode === "view" || mode === "adjust"
                ? undefined
                : {
                    checkboxName:
                      mode === "transfer"
                        ? "transfer_item"
                        : mode === "request"
                        ? "itemTypeId"
                        : mode === "repair" || mode === "vendor"
                          ? "asset_code"
                          : "item_type_id",
                  }
            }
          >
            <TableHeader>
              <TableRow>
                {mode !== "view" && mode !== "adjust" ? <TableHead>Select</TableHead> : null}
                <TableHead data-filterable="true">
                  Asset Code / Unit ID
                </TableHead>
                <TableHead>Asset Category</TableHead>
                <TableHead>Asset Subcategory</TableHead>
                <TableHead>Asset Name</TableHead>
                <TableHead>Make/Model</TableHead>
                <TableHead>Identification</TableHead>
                <TableHead>Main Available</TableHead>
                <TableHead>Company On Hand</TableHead>
                <TableHead data-filterable="true">Asset Type</TableHead>
                <TableHead>Company Assigned</TableHead>
                <TableHead data-filterable="true">Unit Status</TableHead>
                <TableHead data-filterable="true">Responsible Store</TableHead>
                <TableHead>Location / Holder</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Quote / Purchase Price</TableHead>
                {mode === "order" ? (
                  <TableHead>Order Quantity</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {tableRows.map((item) => {
                const supplierOptions = item.actionItem
                  ? data.supplierPrices
                      .filter(
                        (price) =>
                          price.itemTypeId === item.id &&
                          price.active && price.priceType === "PURCHASE" &&
                          price.validFrom <= today
                      )
                      .sort(
                        (left, right) =>
                          Number(left.unitPrice) - Number(right.unitPrice)
                      )
                  : []
                const hasPrice = supplierOptions.length > 0
                const pricedSupplierIds = new Set(supplierOptions.map((price) => price.supplierId))
                const unpricedSuppliers = data.suppliers.filter(
                  (supplier) => !pricedSupplierIds.has(supplier.id)
                )
                const displayedPrice = item.physicalUnit
                  ? item.physicalUnit.unitPrice
                  : item.currentUnitPrice
                const selectedRepairUnit = selectedRepairCodes.has(
                  item.displayedCode.toLowerCase()
                )
                const canSelectRepairUnit =
                  item.physicalUnit &&
                  item.physicalUnit.isMainAccountable &&
                  item.physicalUnit.status !== "SCRAPPED" && item.physicalUnit.status !== "LOST" &&
                  (item.physicalUnit.holderType !== "SUPPLIER" ||
                    (resumingRepairSelection && selectedRepairUnit))
                return (
                  <TableRow key={item.rowKey}>
                    {mode !== "view" && mode !== "adjust" ? (
                      <TableCell>
                        {mode === "transfer" ? (
                          (item.physicalUnit?.isMainAccountable ||
                            (item.trackingMode === "CONSUMABLE" && Number(item.availableStock) > 0)) ? (
                            <input aria-label={`Select ${item.displayedCode} for transfer`}
                              className="size-4 accent-primary" form={actionFormId} name="transfer_item"
                              type="checkbox" value={item.physicalUnit ? `unit:${item.displayedCode}` : `item:${item.id}`} />
                          ) : null
                        ) : mode === "vendor" ? (
                          item.physicalUnit?.isMainAccountable &&
                          item.physicalUnit.status !== "SCRAPPED" && item.physicalUnit.status !== "LOST" ? (
                            <input
                              aria-label={`Select Unit ID ${item.displayedCode} for vendor movement`}
                              className="size-4 accent-primary"
                              form={actionFormId}
                              name="asset_code"
                              type="checkbox"
                              value={item.displayedCode}
                            />
                          ) : null
                        ) : mode === "repair" ? (
                          canSelectRepairUnit ? (
                            <input
                              aria-label={`Select Unit ID ${item.displayedCode} for repair`}
                              className="size-4 accent-primary"
                              defaultChecked={selectedRepairUnit}
                              form={actionFormId}
                              name="asset_code"
                              type="checkbox"
                              value={item.displayedCode}
                            />
                          ) : null
                        ) : item.actionItem ? (
                          <input
                            aria-label={`Select Asset Code ${item.typeCode} ${item.identificationName}`}
                            className="size-4 accent-primary"
                            defaultChecked={orderQuantities.has(item.id)}
                            data-asset-code={item.typeCode}
                            form={actionFormId}
                            name={
                              mode === "request" ? "itemTypeId" : "item_type_id"
                            }
                            type="checkbox"
                            value={item.id}
                          />
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell
                      className="font-medium"
                      data-filter-value={item.physicalUnit
                        ? `${item.displayedCode} ${item.typeCode}` : item.displayedCode}
                      data-export-value={item.displayedCode}
                    >
                      {capabilities.has("store.asset_history.read") ? (
                        <Link
                          className="underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground"
                          href={storeAssetWorkspaceHref(item.displayedCode)}
                        >
                          {item.displayedCode}
                        </Link>
                      ) : (
                        item.displayedCode
                      )}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {item.physicalUnit
                          ? `Asset Code ${item.typeCode}`
                          : "Asset Code"}
                      </span>
                      {mode === "view" && item.physicalUnit &&
                      capabilities.has("store.asset_history.read") &&
                      storeActions.has("store.receipts.receive") ? (
                        <Link
                          className="block w-fit text-xs font-normal text-primary underline underline-offset-4"
                          href={`${storeAssetWorkspaceHref(item.displayedCode)}#unit-details`}
                        >
                          Edit Unit Details
                        </Link>
                      ) : null}
                    </TableCell>
                    <TableCell>{item.assetCategory}</TableCell>
                    <TableCell>{item.assetSubcategory}</TableCell>
                    <TableCell>{item.assetName}</TableCell>
                    <TableCell>{item.makeModel}</TableCell>
                    <TableCell>{item.identificationName || "—"}</TableCell>
                    <TableCell>{item.availableQuantity}</TableCell>
                    <TableCell>{item.companyQuantity}</TableCell>
                    <TableCell>
                      {item.assetType === "NON_CONSUMABLE"
                        ? "Non Consumable"
                        : "Consumable"}
                    </TableCell>
                    <TableCell>{item.assignedQuantity}</TableCell>
                    <TableCell
                      data-filter-value={item.physicalUnit?.status ?? "—"}
                    >
                      {item.physicalUnit ? (
                        <StatusBadge
                          tone={
                            item.physicalUnit.status === "AVAILABLE"
                              ? "positive"
                              : item.physicalUnit.status === "ASSIGNED"
                                ? "information"
                                : item.physicalUnit.status === "BROKEN"
                                  ? "danger"
                                  : item.physicalUnit.status === "LOST"
                                    ? "danger"
                                    : item.physicalUnit.status === "SCRAPPED"
                                    ? "inactive"
                                    : "warning"
                          }
                          value={item.physicalUnit.status}
                        />
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell data-filter-value={item.physicalUnit?.accountableStoreName ?? "—"}>
                      {item.physicalUnit?.accountableStoreName ?? "—"}
                    </TableCell>
                    <TableCell>{item.locationHolder}</TableCell>
                    <TableCell
                      data-export-value={item.physicalUnit
                        ? (item.physicalUnit.supplierName ?? "Not recorded")
                        : (item.currentSupplierName ?? "No current quote")}
                    >
                      {mode === "order" && item.actionItem ? (
                        <NativeSelect
                          aria-label={`Supplier for ${item.typeCode}`}
                          defaultValue={item.currentSupplierId ?? ""}
                          form={actionFormId}
                          name={`supplier_${item.id}`}
                        >
                          {hasPrice ? null : (
                            <NativeSelectOption value="">Select Supplier</NativeSelectOption>
                          )}
                          {supplierOptions.map((price) => (
                            <NativeSelectOption
                              key={price.id}
                              value={price.supplierId}
                            >
                              {price.supplierName} — ₹ {price.unitPrice}
                            </NativeSelectOption>
                          ))}
                          {unpricedSuppliers.map((supplier) => (
                            <NativeSelectOption key={supplier.id} value={supplier.id}>
                              {supplier.name} — no price
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      ) : item.physicalUnit ? (
                        (item.physicalUnit.supplierName ?? "Not recorded")
                      ) : item.currentSupplierName ? (
                        item.currentSupplierName
                      ) : (
                        "No current quote"
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {item.physicalUnit
                          ? "Purchase supplier"
                          : "Current quote"}
                      </span>
                    </TableCell>
                    <TableCell data-export-value={displayedPrice ? `₹ ${displayedPrice}` : "—"}>
                      {displayedPrice ? `₹ ${displayedPrice}` : "—"}
                      <span className="block text-xs text-muted-foreground">
                        {item.physicalUnit ? "Purchase price" : "Master quote"}
                      </span>
                    </TableCell>
                    {mode === "order" ? (
                      <TableCell>
                        {item.actionItem ? (
                          <StoreQuantityInput
                            aria-label={`Order quantity for ${item.typeCode}`}
                            className="min-w-28"
                            defaultValue={orderQuantities.get(item.id) ?? ""}
                            form={actionFormId}
                            name={`quantity_${item.id}`}
                            placeholder={item.unit}
                            whole={isWholeNumberUnit(item.unit)}
                          />
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                )
              })}
              {!tableRows.length ? (
                <TableRow>
                  <TableCell
                    className="h-24 text-center text-muted-foreground"
                    colSpan={columnCount}
                  >
                    No Store items available.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </OperationalTable>

          {mode === "request" ? (
            <Button className="w-fit" form={actionFormId} type="submit">
              Continue with Selected Request Items
            </Button>
          ) : mode === "order" ? (
            <StorePurchaseOrderForm
              action={createStorePurchaseOrdersAction}
              billToCompanies={data.billToCompanies}
              formId={actionFormId}
              issuanceId={randomUUID()}
              orderDate={today}
              remark={requestNumbers ? `For ${requestNumbers}` : ""}
            />
          ) : mode === "repair" || mode === "transfer" || mode === "vendor" ? (
            <Button className="w-fit" form={actionFormId} type="submit">
              {mode === "transfer" ? "Continue with Selected Items" : "Continue with Selected Unit IDs"}
            </Button>
          ) : null}

          <p className="text-sm text-muted-foreground">
            Cannot find the item?{" "}
            <Link
              className="font-medium text-foreground underline"
              href="/store/new-item-requests"
            >
              Submit a New Item Request
            </Link>
            .
          </p>
        </CardContent>
      </SectionCard>
    </div>
  )
}
