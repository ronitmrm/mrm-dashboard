import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { PendingRetainedUploadForm } from "@/components/pending-retained-upload-form"
import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { FileText, Mail } from "lucide-react"
import { redirect } from "next/navigation"
import { Badge, StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@workspace/ui/components/dialog"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { BulkReceiveButton } from "@/components/store/bulk-receive-button"
import { CancelPurchaseOrderLineDialog } from "@/components/store/cancel-purchase-order-line-dialog"
import { StoreReceiptUnitFields } from "@/components/store/store-receipt-unit-fields"
import { StoreStorageLocationField } from "@/components/store/store-storage-location-field"
import { DepartmentRepairCompletion } from "@/components/store/department-repair-completion"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { MetricSummary, PageHeader, ViewTabs } from "@/components/ui/golden-patterns"
import {
  listGrantedCapabilities,
  requireAuthenticatedSession,
} from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"
import { storeRequestFormPolicy } from "@/lib/store-request-policy"

import {
  receiveRemainingStoreStockBatchAction,
  receiveStoreStockAction,
} from "../actions"

const bulkReceiptFormId = "store-bulk-receipt-form"

export default async function StoreOrdersPage({ searchParams }: {
  searchParams: Promise<{ view?: string }>
}) {
  const view = (await searchParams).view === "completed" ? "completed" : "pending"
  const session = await requireAuthenticatedSession("/store/orders")
  const [grantedReads, capabilities] = await Promise.all([
    listGrantedCapabilities(session.user.id, ["store.purchase_register.read"]),
    listGrantedStoreActions(session.user.id),
  ])
  const canReadRegister = grantedReads.includes("store.purchase_register.read")
  const canRepair = capabilities.has("store.asset_repair.write")
  if (!canReadRegister && !canRepair) redirect("/unauthorized")
  const canManage = canReadRegister && capabilities.has("store.receipts.receive")
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const departments = createDepartmentStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const [allOrders, requestContext, equipmentUnits, storageLocations] = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const mainStore = await departments.getStoreByCode(organizationId, "MAIN")
    return Promise.all([
      repository.listPurchaseOrders(
        organizationId,
        canReadRegister ? undefined : { repairOnly: true, originStoreId: mainStore.id }
      ),
      canManage
        ? repository.requisitionRequestContext({
            organizationId,
            userId: session.user.id,
          })
        : Promise.resolve(null),
      canManage
        ? repository.listConnectedEquipmentUnits(organizationId)
        : Promise.resolve([]),
      canManage ? repository.listStorageLocations(organizationId)
        : Promise.resolve({ defaults: [], locations: [] }),
    ])
  })().finally(async () => {
    await departments.close()
    await repository.close()
  })
  const data = canReadRegister
    ? allOrders
    : allOrders.filter(
        (order) => order.orderType === "REPAIR" && !order.calibrationVisitId && !order.renewalRequestId
      )
  const receivedBy = requestContext
    ? storeRequestFormPolicy(requestContext).requestedBy
    : ""

  type Order = (typeof data)[number]
  const isPending = (order: Order) =>
    order.orderType === "REPAIR"
      ? order.status === "Open"
      : order.status !== "Cancelled" && Number(order.remainingQuantity) > 0
  const pending = data.filter(isPending)
  const completed = data.filter((order) => !isPending(order))
  const columnCount = 14 + Number(canReadRegister) + Number(canManage || canRepair)

  const ordersTable = (rows: Order[], selectable: boolean) => (
    <OperationalTable
      filterStorageKey={selectable ? "store-orders-pending" : "store-orders-completed"}
      filteredSelection={
        selectable
          ? {
              checkboxName: "purchase_order_line_id",
              exclusiveGroup: true,
              label: "Select All PO Lines",
            }
          : undefined
      }
      toolbarStart={
        selectable ? (
          <BulkReceiveButton
            action={receiveRemainingStoreStockBatchAction}
            formId={bulkReceiptFormId}
            receivedBy={receivedBy}
            lines={rows.filter((order) => order.orderType === "GOODS").map((order) => ({
              id: order.id, itemTypeId: order.itemTypeId!,
              label: `${order.typeCode} · ${order.assetName || order.itemName}`,
            }))}
            storageLocations={storageLocations}
          />
        ) : null
      }
    >
      <TableHeader>
        <TableRow>
          {selectable ? <TableHead>Select</TableHead> : null}
          <TableHead>Order</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Supplier</TableHead>
          <TableHead>Asset Code</TableHead>
          <TableHead>Category</TableHead>
          <TableHead>Subcategory</TableHead>
          <TableHead>Asset Name</TableHead>
          <TableHead>Make/Model</TableHead>
          <TableHead>Ordered</TableHead>
          <TableHead>Received</TableHead>
          <TableHead>Cancelled</TableHead>
          <TableHead>Price</TableHead>
          <TableHead>Status</TableHead>
          {canManage || canRepair ? <TableHead>Actions</TableHead> : null}
          {canReadRegister ? <TableHead>PO</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((order) => {
          const canReceive =
            order.orderType === "GOODS" &&
            order.status !== "Cancelled" &&
            Number(order.remainingQuantity) > 0
          const emailHref = order.supplierEmail
            ? `mailto:${order.supplierEmail}?${new URLSearchParams({
                body: `Please find Purchase Order ${order.orderNumber}. Download the PDF from the MRM Store Purchase Register and attach it to this email.`,
                subject: `Purchase Order ${order.orderNumber}`,
              }).toString()}`
            : null
          return (
            <TableRow key={order.id}>
              {selectable ? (
                <TableCell>
                  {canReceive ? (
                    <input
                      aria-label={`Select ${order.typeCode} from ${order.orderNumber}`}
                      className="size-4 accent-primary"
                      data-selection-group={order.purchaseOrderId}
                      data-selection-group-label={order.orderNumber}
                      form={bulkReceiptFormId}
                      name="purchase_order_line_id"
                      type="checkbox"
                      value={order.id}
                    />
                  ) : null}
                </TableCell>
              ) : null}
              <TableCell className="font-medium">{order.orderNumber}</TableCell>
              <TableCell>{formatCalendarDate(order.orderDate)}</TableCell>
              <TableCell>
                {order.calibrationVisitId
                  ? "Calibration"
                  : order.renewalRequestId ? "Renewal"
                  : order.orderType === "REPAIR" ? "Repair" : "Goods"}
              </TableCell>
              <TableCell>{order.supplierName}</TableCell>
              <TableCell className="font-medium">{order.typeCode}</TableCell>
              <TableCell>{order.assetCategory || "—"}</TableCell>
              <TableCell>{order.assetSubcategory || "—"}</TableCell>
              <TableCell>{order.assetName || order.itemName || "—"}</TableCell>
              <TableCell>{order.makeModel || "—"}</TableCell>
              <TableCell>{order.orderedQuantity} {order.unit}</TableCell>
              <TableCell>{order.receivedQuantity} {order.unit}</TableCell>
              <TableCell>
                {Number(order.cancelledQuantity) > 0 ? (
                  <div className="grid gap-0.5">
                    <span>{order.cancelledQuantity} {order.unit}</span>
                    {order.cancellationNote ? (
                      <span className="text-xs text-muted-foreground">{order.cancellationNote}</span>
                    ) : null}
                  </div>
                ) : "—"}
              </TableCell>
              <TableCell>{order.unitPrice ? `₹ ${order.unitPrice}` : "Not set"}</TableCell>
              <TableCell>
                <div className="grid justify-items-start gap-1">
                  <Badge variant="outline">
                    {order.renewalRequestId && order.status === "Completed" ? "Accepted" : order.status}
                  </Badge>
                  {order.sampleChecksPending ? (
                    <StatusBadge tone="warning" value={`Sample Check Pending (${order.sampleChecksPending})`} />
                  ) : null}
                  {order.sampleChecksNotOk ? (
                    <StatusBadge tone="danger" value={`Sample Not OK (${order.sampleChecksNotOk})`} />
                  ) : null}
                  {order.sampleChecksApproved ? (
                    <StatusBadge tone="positive" value={`Sample Approved (${order.sampleChecksApproved})`} />
                  ) : null}
                </div>
              </TableCell>
              {canManage || canRepair ? (
                <TableCell>
                  {canManage && canReceive ? (
                    <div className="flex flex-wrap gap-2">
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button size="sm">Receive Items</Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>
                            Receive {order.typeCode}
                          </DialogTitle>
                          <DialogDescription>
                            {order.orderNumber} ·{" "}
                            {order.remainingQuantity} {order.unit}{" "}
                            remaining. Stock will be received into Main
                            Store under your signed-in ID.
                          </DialogDescription>
                        </DialogHeader>
                        <PendingRetainedUploadForm
                          action={receiveStoreStockAction}
                          uploads={[
                            {
                              field: "guarantee_card",
                              intent: {
                                kind: "store-guarantee-card",
                                purchaseOrderLineId: order.id,
                              },
                            },
                          ]}
                          className="grid gap-5"
                          encType="multipart/form-data"
                        >
                          <input
                            name="purchase_order_line_id"
                            type="hidden"
                            value={order.id}
                          />
                          <FieldGroup className="grid gap-4 sm:grid-cols-2">
                            <StoreStorageLocationField
                              id={`receipt-location-${order.id}`}
                              itemTypeId={order.itemTypeId!}
                              name="location_id"
                              storage={storageLocations}
                              storeCode="MAIN"
                            />
                            <Field>
                              <FieldLabel htmlFor={`receipt-received-by-${order.id}`}>
                                Received By
                              </FieldLabel>
                              <Input
                                id={`receipt-received-by-${order.id}`}
                                readOnly
                                value={receivedBy}
                              />
                            </Field>
                            <StoreReceiptUnitFields
                              equipmentUnits={equipmentUnits}
                              key={`${order.id}-${order.remainingQuantity}`}
                              orderId={order.id}
                              remainingQuantity={order.remainingQuantity}
                              serialized={order.trackingMode === "SERIALIZED"}
                              unit={order.unit}
                            />
                            <Field>
                              <FieldLabel htmlFor={`receipt-unit-price-${order.id}`}>
                                Received Price (₹ per {order.unit})
                              </FieldLabel>
                              <Input
                                defaultValue={order.unitPrice ?? ""}
                                id={`receipt-unit-price-${order.id}`}
                                min="0"
                                name="unit_price"
                                placeholder={order.unitPrice ? undefined : "PO has no price"}
                                required
                                step="0.01"
                                type="number"
                              />
                            </Field>
                            <Field>
                              <FieldLabel
                                htmlFor={`receipt-bill-number-${order.id}`}
                              >
                                Supplier Bill Number (optional)
                              </FieldLabel>
                              <Input
                                id={`receipt-bill-number-${order.id}`}
                                name="bill_number"
                              />
                            </Field>
                            <Field>
                              <FieldLabel
                                htmlFor={`receipt-bill-date-${order.id}`}
                              >
                                Supplier Bill Date (optional)
                              </FieldLabel>
                              <Input
                                id={`receipt-bill-date-${order.id}`}
                                name="bill_date"
                                type="date"
                              />
                            </Field>
                          </FieldGroup>

                          <details className="rounded-lg border px-4 py-3">
                            <summary className="cursor-pointer font-medium">
                              Warranty &amp; document (optional)
                            </summary>
                            <div className="mt-4 grid gap-4">
                              <p className="text-sm text-muted-foreground sm:col-span-2">
                                Unit warranty end is calculated from Installation Date plus Warranty Period in days.
                                Supplier Guarantee Until is kept with the receipt.
                              </p>
                              <Field>
                                <FieldLabel
                                  htmlFor={`receipt-warranty-period-${order.id}`}
                                >
                                  Warranty Period (days)
                                </FieldLabel>
                                <Input
                                  id={`receipt-warranty-period-${order.id}`}
                                  min="1"
                                  name="warranty_period"
                                  step="1"
                                  type="number"
                                />
                              </Field>
                              <Field>
                                <FieldLabel
                                  htmlFor={`receipt-warranty-${order.id}`}
                                >
                                  Supplier Guarantee Until
                                </FieldLabel>
                                <Input
                                  id={`receipt-warranty-${order.id}`}
                                  name="warranty_until"
                                  type="date"
                                />
                              </Field>
                              <Field>
                                <FieldLabel
                                  htmlFor={`receipt-card-${order.id}`}
                                >
                                  Warranty / Guarantee Card
                                </FieldLabel>
                                <Input
                                  accept="application/pdf,image/jpeg,image/png"
                                  id={`receipt-card-${order.id}`}
                                  name="guarantee_card"
                                  type="file"
                                />
                              </Field>
                            </div>
                          </details>

                          <DialogFooter>
                            <DialogClose asChild>
                              <Button type="button" variant="outline">
                                Cancel
                              </Button>
                            </DialogClose>
                            <Button type="submit">
                              Receive Into Main Store
                            </Button>
                          </DialogFooter>
                        </PendingRetainedUploadForm>
                      </DialogContent>
                    </Dialog>
                    <CancelPurchaseOrderLineDialog
                      lineId={order.id}
                      orderNumber={order.orderNumber}
                      remainingQuantity={order.remainingQuantity}
                      serialized={order.trackingMode === "SERIALIZED"}
                      typeCode={order.typeCode}
                      unit={order.unit}
                    />
                    </div>
                  ) : canRepair &&
                    order.orderType === "REPAIR" &&
                    !order.calibrationVisitId && !order.renewalRequestId &&
                    order.originStoreCode === "MAIN" &&
                    order.status === "Open" ? (
                    <DepartmentRepairCompletion
                      assetCode={order.typeCode}
                      purchaseOrderId={order.purchaseOrderId}
                      storeCode="MAIN"
                    />
                  ) : order.orderType === "REPAIR" ? (
                    order.renewalRequestId
                      ? order.status === "Open" ? "Accepted when the die is approved"
                        : order.status === "Cancelled" ? "Cancelled" : "Die approved"
                      : order.calibrationVisitId
                      ? "Use Calibration Visit"
                      : order.status === "Completed"
                        ? "Returned to Store"
                        : "Repair return pending"
                  ) : (
                    canReceive
                      ? "Awaiting goods receipt"
                      : order.status === "Cancelled"
                        ? "Cancelled"
                        : "Fully received"
                  )}
                </TableCell>
              ) : null}
              {canReadRegister ? (
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Button asChild size="icon-sm" variant="ghost">
                      <AttachmentViewerLink
                        fileName={`${order.orderNumber}.pdf`}
                        href={`/store/orders/${encodeURIComponent(order.purchaseOrderId)}/pdf`}
                        mediaType="application/pdf"
                      >
                        <FileText aria-hidden="true" />
                        <span className="sr-only">View PO {order.orderNumber}</span>
                      </AttachmentViewerLink>
                    </Button>
                    {emailHref ? (
                      <Button asChild size="icon-sm" variant="ghost">
                        <a href={emailHref} title="Email Supplier">
                          <Mail aria-hidden="true" />
                          <span className="sr-only">Email Supplier</span>
                        </a>
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              ) : null}
            </TableRow>
          )
        })}
        {!rows.length ? (
          <TableRow>
            <TableCell
              className="h-24 text-center text-muted-foreground"
              colSpan={columnCount + Number(selectable)}
            >
              {selectable ? "Nothing waiting to be received." : "No completed orders yet."}
            </TableCell>
          </TableRow>
        ) : null}
      </TableBody>
    </OperationalTable>
  )

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Purchase Register"
        description={
          <>
            Purchase Orders are started from Stock. Receive goods or complete a
            returned repair Unit ID against its order line. Allocate a returned unit
            through Store Movement. A Department request for the same Asset Code can
            be issued with any available Unit ID through Requests &amp; Issues.
          </>
        }
      />

      <MetricSummary
        scope="Purchase register · before table filters"
        items={[
          {
            label: "Purchase Orders",
            value: new Set(data.map((row) => row.purchaseOrderId)).size,
            tone: "information",
          },
          { tone: "brand", label: "Order Lines", value: data.length },
          canReadRegister
            ? {
                label: "Awaiting Receipt",
                value: data.filter(
                  (row) =>
                    row.orderType === "GOODS" &&
                    row.status !== "Cancelled" &&
                    Number(row.remainingQuantity) > 0
                ).length,
                description: "Goods lines with quantity remaining",
                tone: "warning",
              }
            : {
                label: "Awaiting Return",
                value: data.filter((row) => row.status === "Open").length,
                description: "Repair Unit IDs awaiting Store return",
                tone: "warning",
              },
        ]}
      />

      <SectionCard>
        <CardHeader>
          <CardTitle>Purchase Orders, Receipts and Returns</CardTitle>
        </CardHeader>
        <CardContent className="grid min-w-0 gap-4">
          <ViewTabs active={view} label="Purchase Register views" views={[
            { count: pending.length, href: "/store/orders", key: "pending", label: "Pending" },
            { count: completed.length, href: "/store/orders?view=completed", key: "completed", label: "Completed" },
          ]} />
          {view === "pending" ? ordersTable(pending, canManage) : ordersTable(completed, false)}
        </CardContent>
      </SectionCard>
    </div>
  )
}
