import Link from "next/link"
import { createStoreRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@workspace/ui/components/dialog"
import {
  SectionCard,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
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
import { BulkAllocationButton } from "@/components/store/bulk-allocation-button"
import { BulkOrderButtons } from "@/components/store/bulk-order-buttons"
import {
  StoreTransferReviewDialog,
  type StoreTransferReviewGroup,
} from "@/components/store/store-transfer-review-dialog"
import { StoreQuantityInput } from "@/components/store/store-quantity-input"
import { StoreStorageLocationField } from "@/components/store/store-storage-location-field"
import {
  MetricSummary,
  PageHeader,
  ViewTabs,
} from "@/components/ui/golden-patterns"
import { requireCapability } from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"
import { formatIstDateTime } from "@/lib/date-time"
import { createStoreIssueFormModel } from "@/lib/store-issue-form"
import {
  storeOrderLineValue,
  storePurchaseOrderHref,
} from "@/lib/unified-navigation"

import {
  cancelStoreRequisitionAction,
  confirmStoreTransferBatchAction,
  fulfillStoreTransferRequestAction,
  issueRemainingStoreRequisitionBatchAction,
  issueStoreRequisitionAction,
} from "../actions"

const bulkAllocationFormId = "store-bulk-allocation-form"
const bulkOrderFormId = "store-bulk-order-form"

export default async function StoreRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>
}) {
  const session = await requireCapability(
    "store.requests.read",
    "/store/requests"
  )
  const storeActions = await listGrantedStoreActions(session.user.id)
  const canManage = storeActions.has("store.requests.issue")
  const canOrder = canManage && storeActions.has("store.purchase_orders.create")
  const query = await searchParams
  const view = query.view === "completed" ? "completed" : "pending"
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const { requests, transferChoices, storageLocations } = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const requests = (await repository.listRequisitions({ organizationId }))
      .rows
    const transferChoices = requests.some(
      (request) =>
        request.fulfillmentKind === "STORE_TRANSFER" &&
        request.trackingMode === "SERIALIZED" &&
        request.status === "Pending"
    )
      ? await repository.listStoreTransferUnitChoices(organizationId)
      : []
    const storageLocations = canManage
      ? await repository.listStorageLocations(organizationId)
      : { defaults: [], locations: [] }
    return { requests, transferChoices, storageLocations }
  })().finally(() => repository.close())
  const transferGroups = new Map<string, typeof requests>()
  for (const request of requests) {
    if (
      request.fulfillmentKind !== "STORE_TRANSFER" ||
      request.trackingMode !== "SERIALIZED" ||
      request.status !== "Pending"
    )
      continue
    const group = transferGroups.get(request.requestNumber) ?? []
    group.push(request)
    transferGroups.set(request.requestNumber, group)
  }
  const reviewGroups = new Map<string, StoreTransferReviewGroup>(
    [...transferGroups].map(([requestNumber, lines]) => [
      requestNumber,
      {
        requestNumber,
        destinationStoreCode: lines[0]!.receivingStoreCode!,
        destinationStoreName: lines[0]!.receivingStoreName!,
        requestedBy: lines[0]!.requestedBy,
        choices: transferChoices.filter(
          (unit) =>
            lines.some((line) => line.itemTypeId === unit.itemTypeId) &&
            (!unit.reservedRequestId ||
              lines.some((line) => line.id === unit.reservedRequestId))
        ),
        lines: lines.map((line) => ({
          id: line.id,
          itemTypeId: line.itemTypeId,
          requestedUnitCode: line.requestedUnitCode,
          typeCode: line.typeCode,
          assetName: line.assetName,
        })),
      },
    ])
  )
  // Store-request units with no free Main Store unit: one order per request + Asset Code.
  const unitsToOrder = new Map<string, { lineId: string; quantity: number }>()
  for (const lines of transferGroups.values()) {
    for (const line of lines) {
      if (line.requestedUnitCode) continue
      const key = `${line.requestNumber}:${line.itemTypeId}`
      const current = unitsToOrder.get(key)
      unitsToOrder.set(key, {
        lineId: current?.lineId ?? line.id,
        quantity: (current?.quantity ?? 0) + 1,
      })
    }
  }
  const isOpenRequest = (request: (typeof requests)[number]) =>
    request.status === "Pending" || request.status === "Partially Issued"
  const pendingRequests = requests.filter(isOpenRequest)
  const completedRequests = requests.filter(
    (request) => !isOpenRequest(request)
  )
  const visibleRequests =
    view === "pending" ? pendingRequests : completedRequests

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Requests & Issues"
        description="Review automatically assigned Store units, confirm transfers, or allocate stock for Department and personal use."
      />

      <MetricSummary
        scope="Loaded request lines · before table filters"
        items={[
          {
            label: "Requests",
            value: new Set(requests.map((row) => row.requestNumber)).size,
            tone: "information",
          },
          {
            label: "Pending Lines",
            value: requests.filter((row) => row.status === "Pending").length,
            tone: "warning",
          },
          {
            label: "Partly Issued Lines",
            value: requests.filter((row) => row.status === "Partially Issued")
              .length,
            tone: "brand",
          },
          {
            label: "Open Lines Already Ordered",
            value: pendingRequests.filter(
              (row) => Number(row.onOrderQuantity) > 0
            ).length,
            tone: "positive",
          },
        ]}
      />

      <SectionCard>
        <CardHeader className="gap-3">
          <CardTitle>Request Allocation Queue</CardTitle>
          <ViewTabs
            active={view}
            label="Request views"
            views={[
              {
                count: pendingRequests.length,
                href: "/store/requests",
                key: "pending",
                label: "Pending",
              },
              {
                count: completedRequests.length,
                href: "/store/requests?view=completed",
                key: "completed",
                label: "Completed",
              },
            ]}
          />
        </CardHeader>
        <CardContent className="grid min-w-0 gap-4">
          {canManage ? (
            <form
              action={issueRemainingStoreRequisitionBatchAction}
              id={bulkAllocationFormId}
            />
          ) : null}
          {canOrder ? (
            <form action="/store/stock" id={bulkOrderFormId} method="get">
              <input name="mode" type="hidden" value="order" />
            </form>
          ) : null}
          <OperationalTable
            filterStorageKey={`store-request-allocation-lines-${view}`}
            state={visibleRequests.length ? "ready" : "empty"}
            stateTitle={
              view === "pending"
                ? "Nothing pending"
                : "No completed request lines"
            }
            stateDescription={
              view === "pending"
                ? "Request lines waiting to be issued or transferred appear here."
                : "Fulfilled, cancelled and closed request lines appear here."
            }
            filteredSelection={
              canManage
                ? {
                    checkboxName: "requisition_id",
                    exclusiveGroup: true,
                    label: "Select All Department Lines",
                  }
                : undefined
            }
            toolbarStart={
              canManage ? (
                <>
                  <BulkAllocationButton formId={bulkAllocationFormId} />
                  {canOrder && view === "pending" ? (
                    <BulkOrderButtons formId={bulkOrderFormId} />
                  ) : null}
                </>
              ) : null
            }
          >
            <TableHeader>
              <TableRow>
                {canManage ? <TableHead>Select</TableHead> : null}
                <TableHead>Request No.</TableHead>
                <TableHead>Department / Individual</TableHead>
                <TableHead>Request for</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Issued / Transferred</TableHead>
                <TableHead>Remaining</TableHead>
                <TableHead>Current Stock</TableHead>
                <TableHead>On Order</TableHead>
                <TableHead>Status</TableHead>
                {canManage ? <TableHead>Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRequests.map((request) => {
                const isOpen = ["Pending", "Partially Issued"].includes(
                  request.status
                )
                const exactUnitAvailable =
                  !request.requestedUnitId ||
                  request.availableUnitIds.some(
                    (unitId) =>
                      unitId.toLowerCase() ===
                      request.requestedUnitCode?.toLowerCase()
                  )
                const canAllocateInFull =
                  request.fulfillmentKind === "DEPARTMENT_USE" &&
                  isOpen &&
                  Number(request.remainingQuantity) > 0 &&
                  Number(request.availableStock) >=
                    Number(request.remainingQuantity) &&
                  exactUnitAvailable
                const unitOrder = unitsToOrder.get(
                  `${request.requestNumber}:${request.itemTypeId}`
                )
                const orderQuantity = !isOpen
                  ? null
                  : request.fulfillmentKind === "STORE_TRANSFER"
                    ? request.trackingMode === "SERIALIZED"
                      ? unitOrder?.lineId === request.id
                        ? String(unitOrder.quantity)
                        : null
                      : Number(request.availableStock) <
                          Number(request.remainingQuantity)
                        ? request.remainingQuantity
                        : null
                    : request.requestedUnitId
                      ? null
                      : request.remainingQuantity
                const orderLine = orderQuantity
                  ? {
                      itemTypeId: request.itemTypeId,
                      quantity: orderQuantity,
                      requestNumber: request.requestNumber,
                    }
                  : null
                const issueForm = createStoreIssueFormModel({
                  actorEmail: session.user.email,
                  availableUnitIds: request.availableUnitIds,
                  department: request.department,
                  trackingMode: request.trackingMode,
                })
                return (
                  <TableRow key={request.id}>
                    {canManage ? (
                      <TableCell>
                        {canAllocateInFull ? (
                          <input
                            aria-label={`Select ${request.typeCode} from ${request.requestNumber}`}
                            className="size-4 accent-primary"
                            data-allocation-item-label={`${request.typeCode} — ${request.identificationName}`}
                            data-allocation-item-type-id={request.itemTypeId}
                            data-allocation-remaining-quantity={
                              request.remainingQuantity
                            }
                            data-allocation-requested-unit-code={
                              request.requestedUnitCode ?? ""
                            }
                            data-allocation-tracking-mode={request.trackingMode}
                            data-allocation-unit-ids={JSON.stringify(
                              request.availableUnitIds
                            )}
                            data-selection-group={request.department}
                            data-selection-group-label={request.department}
                            form={bulkAllocationFormId}
                            name="requisition_id"
                            type="checkbox"
                            value={request.id}
                          />
                        ) : canOrder && orderLine ? (
                          <input
                            aria-label={`Select ${request.typeCode} from ${request.requestNumber} to order`}
                            className="size-4 accent-primary"
                            form={bulkOrderFormId}
                            name="orderLine"
                            title="Tick to order"
                            type="checkbox"
                            value={storeOrderLineValue(orderLine)}
                          />
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell className="font-medium whitespace-nowrap">
                      {request.requestNumber}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {formatIstDateTime(request.requestedAt)}
                      </span>
                    </TableCell>
                    <TableCell>
                      {request.department}
                      <span className="block text-xs text-muted-foreground">
                        {request.requestedBy}
                      </span>
                    </TableCell>
                    <TableCell>
                      {request.fulfillmentKind === "STORE_TRANSFER"
                        ? `Store stock / responsibility · ${request.receivingStoreName}`
                        : request.fulfillmentKind === "PERSON_USE"
                          ? `Personal use · ${request.recipientName}`
                          : "Department use"}
                    </TableCell>
                    <TableCell>
                      <span className="block font-medium">
                        {request.typeCode} · {request.assetName}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {request.assetCategory} · {request.assetSubcategory}
                      </span>
                      {request.requestedUnitCode ? (
                        <span className="block text-xs text-muted-foreground">
                          {request.fulfillmentKind === "STORE_TRANSFER"
                            ? "Assigned Unit ID"
                            : "Exact Unit ID"}
                          : {request.requestedUnitCode}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {request.requestedQuantity} {request.unit}
                    </TableCell>
                    <TableCell>{request.issuedQuantity}</TableCell>
                    <TableCell>{request.remainingQuantity}</TableCell>
                    <TableCell className="font-semibold">
                      {request.availableStock} {request.unit}
                      {request.requestedUnitCode ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {exactUnitAvailable
                            ? "Requested unit available"
                            : "Requested unit unavailable"}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell
                      data-filter-value={
                        Number(request.onOrderQuantity) > 0
                          ? "Ordered"
                          : "Not ordered"
                      }
                    >
                      {Number(request.onOrderQuantity) > 0 ? (
                        <>
                          {request.onOrderQuantity} {request.unit}
                          <span className="block text-xs text-muted-foreground">
                            {request.openOrderNumbers.join(", ")}
                          </span>
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge value={request.status} />
                      {request.requestedUnitCode &&
                      isOpen &&
                      !exactUnitAvailable ? (
                        <span className="block text-xs text-muted-foreground">
                          Waiting for {request.requestedUnitCode}
                        </span>
                      ) : null}
                    </TableCell>
                    {canManage ? (
                      <TableCell>
                        {isOpen ? (
                          <div className="flex flex-wrap gap-2">
                            {request.fulfillmentKind === "STORE_TRANSFER" ? (
                              request.trackingMode === "SERIALIZED" ? (
                                <>
                                  {reviewGroups.has(request.requestNumber) ? (
                                    <StoreTransferReviewDialog
                                      action={confirmStoreTransferBatchAction}
                                      group={
                                        reviewGroups.get(request.requestNumber)!
                                      }
                                      storageLocations={storageLocations}
                                    />
                                  ) : null}
                                  {orderLine ? (
                                    <Button asChild size="sm" variant="outline">
                                      <Link href={storePurchaseOrderHref(orderLine)}>
                                        Make Order ({orderLine.quantity})
                                      </Link>
                                    </Button>
                                  ) : null}
                                </>
                              ) : (
                                <>
                                  {orderLine ? (
                                    <Button asChild size="sm" variant="outline">
                                      <Link href={storePurchaseOrderHref(orderLine)}>
                                        Make Order
                                      </Link>
                                    </Button>
                                  ) : null}
                                  <Dialog>
                                    <DialogTrigger asChild>
                                      <Button size="sm" variant="outline">
                                        Transfer to Store
                                      </Button>
                                    </DialogTrigger>
                                    <DialogContent>
                                      <DialogHeader>
                                        <DialogTitle>
                                          Transfer to{" "}
                                          {request.receivingStoreName}
                                        </DialogTitle>
                                        <DialogDescription>
                                          {request.typeCode} ·{" "}
                                          {request.requestedUnitCode ??
                                            `${request.remainingQuantity} ${request.unit}`}{" "}
                                          remaining
                                        </DialogDescription>
                                      </DialogHeader>
                                      <form
                                        action={
                                          fulfillStoreTransferRequestAction
                                        }
                                        className="grid gap-3"
                                      >
                                        <input
                                          name="requisition_id"
                                          type="hidden"
                                          value={request.id}
                                        />
                                        <input
                                          name="destination_store_code"
                                          type="hidden"
                                          value={
                                            request.receivingStoreCode ?? ""
                                          }
                                        />
                                        <StoreStorageLocationField
                                          id={`transfer-location-${request.id}`}
                                          itemTypeId={request.itemTypeId}
                                          storage={storageLocations}
                                          storeCode={
                                            request.receivingStoreCode ?? ""
                                          }
                                        />
                                        {request.requestedUnitCode ? (
                                          <>
                                            <Input
                                              aria-label="Unit ID"
                                              readOnly
                                              value={request.requestedUnitCode}
                                            />
                                            <input
                                              name="asset_code"
                                              type="hidden"
                                              value={request.requestedUnitCode}
                                            />
                                          </>
                                        ) : (
                                          <>
                                            <input
                                              name="item_type_id"
                                              type="hidden"
                                              value={request.itemTypeId}
                                            />
                                            <StoreQuantityInput
                                              aria-label="Transfer quantity"
                                              defaultValue={
                                                request.remainingQuantity
                                              }
                                              max={request.remainingQuantity}
                                              name="issue_quantity"
                                              required
                                              whole={isWholeNumberUnit(request.unit)}
                                            />
                                          </>
                                        )}
                                        <Input
                                          aria-label="Handover note"
                                          name="remark"
                                          placeholder="Handover note (optional)"
                                        />
                                        <Button
                                          disabled={
                                            !exactUnitAvailable ||
                                            Number(request.availableStock) <= 0
                                          }
                                          type="submit"
                                        >
                                          Record Transfer
                                        </Button>
                                      </form>
                                    </DialogContent>
                                  </Dialog>
                                </>
                              )
                            ) : (
                              <Dialog>
                                <DialogTrigger asChild>
                                  <Button size="sm" variant="outline">
                                    {request.requestedUnitId
                                      ? "Allocate Unit"
                                      : "Allocate / Make Order"}
                                  </Button>
                                </DialogTrigger>
                                <DialogContent>
                                  <DialogHeader>
                                    <DialogTitle>
                                      Allocate or order {request.typeCode}
                                    </DialogTitle>
                                    <DialogDescription>
                                      {request.assetName} for{" "}
                                      {request.department} ·{" "}
                                      {request.remainingQuantity} {request.unit}{" "}
                                      remaining
                                    </DialogDescription>
                                  </DialogHeader>
                                  {orderLine ? (
                                    <Button asChild size="sm" variant="outline">
                                      <Link href={storePurchaseOrderHref(orderLine)}>
                                        Make Order
                                      </Link>
                                    </Button>
                                  ) : (
                                    <p className="text-sm text-muted-foreground">
                                      This request stays pending until the exact
                                      Unit ID is available in Store.
                                    </p>
                                  )}
                                  <form
                                    action={issueStoreRequisitionAction}
                                    className="grid gap-2"
                                  >
                                    <input
                                      name="requisition_id"
                                      type="hidden"
                                      value={request.id}
                                    />
                                    <StoreQuantityInput
                                      aria-label={`Allocate quantity for ${request.requestNumber} ${request.typeCode}`}
                                      defaultValue={
                                        issueForm.requiresUnitSelection
                                          ? "1"
                                          : request.remainingQuantity
                                      }
                                      max={request.remainingQuantity}
                                      name="issue_quantity"
                                      readOnly={issueForm.requiresUnitSelection}
                                      whole={isWholeNumberUnit(request.unit)}
                                    />
                                    <label className="grid gap-1 text-xs font-medium">
                                      {request.fulfillmentKind === "PERSON_USE"
                                        ? "Recipient"
                                        : "Department"}
                                      <Input
                                        readOnly
                                        value={
                                          request.fulfillmentKind ===
                                          "PERSON_USE"
                                            ? (request.recipientName ??
                                              request.requestedBy)
                                            : issueForm.department
                                        }
                                      />
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium">
                                      Issued By
                                      <Input
                                        readOnly
                                        value={issueForm.issuedBy}
                                      />
                                    </label>
                                    {request.requestedUnitCode ? (
                                      <>
                                        <Input
                                          aria-label="Requested Unit ID / Serial ID"
                                          readOnly
                                          value={request.requestedUnitCode}
                                        />
                                        <input
                                          name="asset_code"
                                          type="hidden"
                                          value={request.requestedUnitCode}
                                        />
                                      </>
                                    ) : issueForm.requiresUnitSelection ? (
                                      <NativeSelect
                                        aria-label="Specific Unit ID / Serial ID"
                                        defaultValue={
                                          issueForm.availableUnitIds.length ===
                                          1
                                            ? issueForm.availableUnitIds[0]
                                            : ""
                                        }
                                        name="asset_code"
                                        required
                                      >
                                        <NativeSelectOption disabled value="">
                                          Select available Unit ID / Serial ID
                                        </NativeSelectOption>
                                        {issueForm.availableUnitIds.map(
                                          (unitId) => (
                                            <NativeSelectOption
                                              key={unitId}
                                              value={unitId}
                                            >
                                              {unitId}
                                            </NativeSelectOption>
                                          )
                                        )}
                                      </NativeSelect>
                                    ) : null}
                                    <Button
                                      disabled={
                                        !exactUnitAvailable ||
                                        (issueForm.requiresUnitSelection &&
                                          !issueForm.availableUnitIds.length)
                                      }
                                      size="sm"
                                      type="submit"
                                    >
                                      {!exactUnitAvailable
                                        ? "Exact Unit Pending"
                                        : issueForm.requiresUnitSelection &&
                                            !issueForm.availableUnitIds.length
                                          ? "No Unit Available"
                                          : "Save Allocation"}
                                    </Button>
                                  </form>
                                </DialogContent>
                              </Dialog>
                            )}
                            <Dialog>
                              <DialogTrigger asChild>
                                <Button size="sm" variant="ghost">
                                  Cancel Request
                                </Button>
                              </DialogTrigger>
                              <DialogContent>
                                <DialogHeader>
                                  <DialogTitle>
                                    Cancel this request line?
                                  </DialogTitle>
                                  <DialogDescription>
                                    Store will not issue the remaining{" "}
                                    {request.remainingQuantity} {request.unit}{" "}
                                    of {request.typeCode}. Already issued
                                    quantity stays issued.
                                  </DialogDescription>
                                </DialogHeader>
                                <form action={cancelStoreRequisitionAction}>
                                  <input
                                    name="requisition_id"
                                    type="hidden"
                                    value={request.id}
                                  />
                                  <Button type="submit" variant="destructive">
                                    Cancel Remaining Request
                                  </Button>
                                </form>
                              </DialogContent>
                            </Dialog>
                          </div>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                )
              })}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </div>
  )
}
