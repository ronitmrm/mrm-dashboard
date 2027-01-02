import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { RefreshCw } from "lucide-react"
import {
  createStoreChallanRepository,
  createStoreRenewalRepository,
  createStoreRepository,
  renewalAwaitsCheck,
  renewalSamples,
  type RenewalReading,
} from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogTrigger } from "@workspace/ui/components/dialog"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { Textarea } from "@workspace/ui/components/textarea"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { StoreActionForm } from "@/components/store/store-action-form"
import { PendingRetainedUploadForm } from "@/components/pending-retained-upload-form"
import { RenewalPoFields } from "@/components/store/renewal-po-fields"
import { RenewalReadingsTable } from "@/components/store/renewal-readings-table"
import { RevealForm } from "@/components/store/reveal-form"
import { FormGrid, PageHeader, RecordDetails, StandardDialogContent } from "@/components/ui/golden-patterns"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { formatIstDate, formatIstDateTime, istDateValue } from "@/lib/date-time"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { challanHref } from "@/lib/store/challan-labels"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalHref, renewalNextStep, renewalPoPending, renewalStep } from "@/lib/store/renewal-labels"
import {
  cancelRenewalAction,
  completeRenewalAction,
  makeRenewalPurchaseOrderAction,
  receiveRenewalFromSupplierAction,
  recordRenewalCheckAction,
  saveRenewalBillAction,
  sendBackForCorrectionAction,
  sendForSamplesAction,
  sendRenewalToSupplierAction,
} from "../actions"

export default async function RenewalRequestPage({
  params,
}: {
  params: Promise<{ requestId: string }>
}) {
  const { requestId } = await params
  const session = await requireAuthenticatedSession(renewalHref(requestId))
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  const organizationId = await renewals.organizationIdForCode("MRMPL")
  const request = await renewals.getRenewalRequest(organizationId, requestId)
  if (!request) notFound()
  const access = await readRenewalAccess(session.user.id, request.storeCode)
  if (!access.canView) redirect("/unauthorized")
  const isNew = request.kind === "NEW"
  const firstCheck = !isNew && request.status === "REQUESTED"
  const awaitingCheck = renewalAwaitsCheck(request)
  const toSendForSamples = isNew && request.status === "REQUESTED" && access.canHandle
  const unitGone = ["SCRAPPED", "LOST"].includes(request.assetStatus)
  const canSendBack = access.canInspect && !isNew && request.status === "COMPLETED" && !unitGone
  const store = createStoreRepository({ pool: getWebPostgresPool() })
  const poPending = renewalPoPending(request)
  const choosesPo = access.canInspect && (firstCheck || poPending)
  const [points, suppliers, sampleStores, departments, vendors, prices, billToCompanies, challan] = await Promise.all([
    (awaitingCheck && access.canInspect) || canSendBack
      ? renewals.listRenewalPoints(organizationId, request.itemTypeId)
      : Promise.resolve([]),
    choosesPo || (request.status === "APPROVED" && access.canHandle)
      ? renewals.listSuppliers(organizationId)
      : Promise.resolve([]),
    toSendForSamples ? renewals.listSampleStores(organizationId, request.storeCode) : Promise.resolve([]),
    toSendForSamples ? store.listMovementDepartments(organizationId) : Promise.resolve([]),
    toSendForSamples ? store.listVendors(organizationId) : Promise.resolve([]),
    choosesPo ? renewals.listRenewalPrices(organizationId, request.itemTypeId) : Promise.resolve([]),
    choosesPo ? store.listBillToCompanies(organizationId) : Promise.resolve([]),
    request.status === "AT_VENDOR" || request.status === "SAMPLING"
      ? createStoreChallanRepository({ pool: getWebPostgresPool() }).openChallanForAsset(organizationId, request.assetCode)
      : Promise.resolve(null),
  ])
  const step = renewalStep(request)
  const defaultSupplier =
    request.supplierId ??
    suppliers.find((supplier) => /patel/i.test(supplier.name))?.id ??
    ""
  // The supplier already used for this Asset Code comes first.
  const poFields = (
    <RenewalPoFields
      billToCompanies={billToCompanies}
      defaultSupplierId={suppliers.find((supplier) => prices.some((price) => price.supplierId === supplier.id))?.id ?? defaultSupplier}
      pricedSupplierIds={prices.map((price) => price.supplierId)}
      suppliers={suppliers}
    />
  )
  const checkUploads = [
    { field: "renewal_report", intent: { kind: "store-renewal-report" as const, requestId: request.id } },
    { field: "renewal_photos", intent: { index: 1, kind: "store-renewal-photo" as const, requestId: request.id } },
  ]
  const checkFileFields = (
    <>
      <Field>
        <FieldLabel htmlFor="renewal-report">Report (PDF)</FieldLabel>
        <Input accept="application/pdf" id="renewal-report" name="renewal_report" type="file" />
      </Field>
      <Field>
        <FieldLabel htmlFor="renewal-photos">Photos</FieldLabel>
        <Input accept="image/png,image/jpeg" id="renewal-photos" multiple name="renewal_photos" type="file" />
        <FieldDescription>Up to 8 PNG/JPEG photos, 10 MB each.</FieldDescription>
      </Field>
    </>
  )
  const hidden = <input name="request_id" type="hidden" value={request.id} />

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={`${isNew ? "New Unit Sample Check" : "Renewal"} · ${request.assetCode}`}
        description={`${request.typeCode} · ${request.assetName} · ${request.storeName}`}
        icon={RefreshCw}
        badge={<StatusBadge tone={step.tone} value={step.label} />}
        actions={<Button asChild size="sm" variant="outline"><Link href="/store/renewals">Back to Renewals</Link></Button>}
      />
      <SectionCard>
        <CardHeader>
          <CardTitle>Request</CardTitle>
          <CardDescription>Next step: {renewalNextStep(request)}</CardDescription>
        </CardHeader>
        <CardContent>
          <RecordDetails
            items={[
              { label: "Unit ID", value: request.assetCode },
              { label: "Asset Code", value: request.typeCode },
              { label: "Category", value: request.assetCategory },
              { label: "Sub Category", value: request.assetSubcategory },
              { label: "Name", value: request.assetName },
              { label: "Make/Model", value: request.makeModel },
              { label: "Reason", value: request.reason },
              { label: "Raised by", value: `${request.requestedBy} · ${formatIstDate(request.createdAt)}` },
              { label: "Unit is now with", value: request.holderName || request.storeName },
              ...(request.originalHolderName
                ? [{ label: "Goes back to after renewal", value: request.originalHolderName }]
                : []),
              { label: "Supplier", value: request.supplierName || "—" },
              { label: "Supplier trips", value: String(request.trips) },
              ...(challan
                ? [{ label: "Challan", value: <Link className="text-primary underline underline-offset-4" href={challanHref(challan.id)}>{challan.number} · Open to print</Link> }]
                : []),
              ...(request.purchaseOrderNumber
                ? [{ label: "Purchase Order", value: request.purchaseOrderNumber }]
                : []),
              ...(isNew && request.completedOn
                ? [{ label: "Completed on", value: formatCalendarDate(request.completedOn) }]
                : []),
              ...(!isNew && request.status === "COMPLETED"
                ? [
                    { label: "Cost", value: request.cost === null ? "Not entered yet" : `₹ ${request.cost}` },
                    {
                      label: "Supplier bill",
                      value: [request.billNumber, request.billDate ? formatCalendarDate(request.billDate) : null]
                        .filter(Boolean)
                        .join(" · ") || "Not entered yet",
                    },
                    ...(request.billRemark ? [{ label: "Bill remark", value: request.billRemark }] : []),
                    { label: "Completed on", value: request.completedOn ? formatCalendarDate(request.completedOn) : "—" },
                  ]
                : []),
            ]}
          />
        </CardContent>
      </SectionCard>

      {toSendForSamples ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Send for samples</CardTitle>
          </CardHeader>
          <CardContent>
            <StoreActionForm action={sendForSamplesAction} className="grid max-w-xl gap-4">
              {hidden}
              <Field>
                <FieldLabel htmlFor="sample-maker">Store, department or vendor</FieldLabel>
                <NativeSelect defaultValue="" id="sample-maker" name="sample_maker" required>
                  <NativeSelectOption value="">Select store, department or vendor</NativeSelectOption>
                  {sampleStores.map((sampleStore) => (
                    <NativeSelectOption key={sampleStore.code} value={`STORE:${sampleStore.code}`}>{sampleStore.name}</NativeSelectOption>
                  ))}
                  {vendors.map((vendor) => (
                    <NativeSelectOption key={vendor.id} value={`VENDOR:${vendor.id}`}>Vendor · {vendor.name}</NativeSelectOption>
                  ))}
                  {departments.map((department) => (
                    <NativeSelectOption key={department.id} value={`DEPARTMENT:${department.code}`}>{department.name}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Button className="w-fit" type="submit">Send for Samples</Button>
            </StoreActionForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {awaitingCheck && access.canInspect ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>{checkTitle(isNew, firstCheck ? "FIRST" : "FINAL", request.trips)}</CardTitle>
            {request.draft ? (
              <p className="text-sm font-medium" role="status">
                Progress saved by {request.draft.savedBy} on {formatIstDateTime(request.draft.savedAt)}.
              </p>
            ) : null}
          </CardHeader>
          <CardContent>
            <PendingRetainedUploadForm
              action={recordRenewalCheckAction}
              className="grid w-full min-w-0 gap-4"
              key={request.draft?.savedAt.toISOString() ?? "new"}
              encType="multipart/form-data"
              uploads={checkUploads}
            >
              {hidden}
              {points.length ? (
                <RenewalReadingsTable points={points} samples={renewalSamples} saved={request.draft?.readings ?? {}} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No measurement points are set for {request.typeCode}. Add them on the{" "}
                  <Link className="text-primary underline underline-offset-4" href={`/store/assets/${encodeURIComponent(request.typeCode)}`}>Asset Code page</Link> under Renewal Checks.
                </p>
              )}
              <FormGrid>
                {isNew || firstCheck ? null : (
                  <Field>
                    <FieldLabel htmlFor="renewal-result">Result</FieldLabel>
                    <NativeSelect defaultValue="" id="renewal-result" name="result" required>
                      <NativeSelectOption value="">Select result</NativeSelectOption>
                      <NativeSelectOption value="OK">OK</NativeSelectOption>
                      <NativeSelectOption value="NOT_OK">Not OK</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                )}
                {checkFileFields}
              </FormGrid>
              <Field className="max-w-xl">
                <FieldLabel htmlFor="renewal-remark">Remark</FieldLabel>
                <Textarea defaultValue={request.draft?.remark ?? ""} id="renewal-remark" name="remark"
                  placeholder={isNew ? "Needed when Not OK, or when approving a reading outside limits" : firstCheck ? "Needed when rejecting" : "Needed when the result is Not OK"} />
              </Field>
              {firstCheck ? poFields : null}
              <div className="flex flex-wrap gap-2">
                {isNew || firstCheck ? (
                  <>
                    <Button name="result" type="submit" value="OK">{isNew ? "Approve" : "Approve Renewal & Make PO"}</Button>
                    <Button name="result" type="submit" value="NOT_OK" variant="destructive">{isNew ? "Not OK" : "Reject Renewal"}</Button>
                  </>
                ) : (
                  <Button type="submit">Save Check</Button>
                )}
                <Button formNoValidate name="intent" type="submit" value="draft" variant="outline">Save Progress</Button>
              </div>
            </PendingRetainedUploadForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {poPending && access.canInspect ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Make Purchase Order</CardTitle>
            <CardDescription>This renewal is approved but has no Purchase Order yet. The die cannot be sent without it.</CardDescription>
          </CardHeader>
          <CardContent>
            <PendingRetainedUploadForm action={makeRenewalPurchaseOrderAction} className="grid gap-4" uploads={[]}>
              {hidden}
              {poFields}
              <Button className="w-fit" type="submit">Make PO</Button>
            </PendingRetainedUploadForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {access.canHandle && request.status === "APPROVED" && !poPending ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Send to supplier</CardTitle>
          </CardHeader>
          <CardContent>
            <StoreActionForm action={sendRenewalToSupplierAction} className="grid max-w-xl gap-4">
              {hidden}
              {request.purchaseOrderNumber ? null : <Field>
                <FieldLabel htmlFor="renewal-supplier">Supplier</FieldLabel>
                <NativeSelect defaultValue={defaultSupplier} id="renewal-supplier" name="supplier_id" required>
                  <NativeSelectOption value="">Select supplier</NativeSelectOption>
                  {suppliers.map((supplier) => (
                    <NativeSelectOption key={supplier.id} value={supplier.id}>{supplier.code} · {supplier.name}</NativeSelectOption>
                  ))}
                </NativeSelect>
                {!suppliers.length ? <FieldDescription>Add the supplier in Store Masters first.</FieldDescription> : null}
              </Field>}
              <Button className="w-fit" disabled={!request.purchaseOrderNumber && !suppliers.length} type="submit">
                Send to {request.purchaseOrderNumber ? request.supplierName : "Supplier"}
              </Button>
            </StoreActionForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {access.canHandle && request.status === "SAMPLE_FAILED" ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Send to supplier for correction</CardTitle>
            <CardDescription>The sample was not OK. The Unit ID goes back to the supplier it was bought from and stays blocked.</CardDescription>
          </CardHeader>
          <CardContent>
            <StoreActionForm action={sendRenewalToSupplierAction}>
              {hidden}
              <Button type="submit">Send to {request.supplierName}</Button>
            </StoreActionForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {access.canHandle && request.status === "AT_VENDOR" ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Receive back</CardTitle>
            <CardDescription>
              The Unit ID returns to {request.storeName}.{" "}
              {isNew ? "Then send it for new samples." : "Design & Engineering then does the final check."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StoreActionForm action={receiveRenewalFromSupplierAction}>
              {hidden}
              <Button type="submit">Received Back from {request.supplierName}</Button>
            </StoreActionForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {access.canHandle && request.status === "PASSED" ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Complete renewal</CardTitle>
            <CardDescription>
              The final check is OK.
              {request.originalHolderName ? ` The Unit ID goes back to ${request.originalHolderName}.` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StoreActionForm action={completeRenewalAction} className="grid max-w-xl gap-4">
              {hidden}
              <Field>
                <FieldLabel htmlFor="renewal-completed-on">Completed on</FieldLabel>
                <Input defaultValue={istDateValue()} id="renewal-completed-on" max={istDateValue()} name="completed_on" required type="date" />
              </Field>
              <Button className="w-fit" type="submit">Complete Renewal</Button>
            </StoreActionForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {access.canHandle && !isNew && request.status === "COMPLETED" ? (
        <SectionCard id="supplier-bill">
          <CardHeader>
            <CardTitle>Supplier bill</CardTitle>
            {request.purchaseOrderPrice === null
              ? null
              : <CardDescription>{`Purchase Order cost ₹ ${request.purchaseOrderPrice}; a higher bill needs a reason.`}</CardDescription>}
          </CardHeader>
          <CardContent>
            <PendingRetainedUploadForm action={saveRenewalBillAction} className="grid gap-4" key={request.billNumber} uploads={[]}>
              {hidden}
              <FormGrid>
                <Field>
                  <FieldLabel htmlFor="renewal-cost">Cost (₹)</FieldLabel>
                  <Input defaultValue={request.cost ?? ""} id="renewal-cost" min="0" name="cost" required step="0.01" type="number" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="renewal-bill">Supplier bill number</FieldLabel>
                  <Input defaultValue={request.billNumber ?? ""} id="renewal-bill" name="bill_number" required />
                </Field>
                <Field>
                  <FieldLabel htmlFor="renewal-bill-date">Bill date</FieldLabel>
                  <Input defaultValue={request.billDate ?? ""} id="renewal-bill-date" name="bill_date" type="date" />
                </Field>
                {request.purchaseOrderPrice === null ? null : (
                  <Field>
                    <FieldLabel htmlFor="renewal-bill-remark">Reason if bill is more than PO</FieldLabel>
                    <Input defaultValue={request.billRemark ?? ""} id="renewal-bill-remark" name="bill_remark" />
                  </Field>
                )}
              </FormGrid>
              <Button className="w-fit" type="submit">Save Bill</Button>
            </PendingRetainedUploadForm>
          </CardContent>
        </SectionCard>
      ) : null}

      {canSendBack ? (
        <SectionCard>
          <CardHeader>
            <CardTitle>Fault found after renewal</CardTitle>
          </CardHeader>
          <CardContent>
            <RevealForm label="Send Back for Correction">
              <PendingRetainedUploadForm
                action={sendBackForCorrectionAction}
                className="grid w-full min-w-0 gap-4"
                encType="multipart/form-data"
                uploads={checkUploads}
              >
                {hidden}
                {points.length
                  ? <RenewalReadingsTable points={points} required={false} samples={renewalSamples} saved={{}} />
                  : null}
                <FormGrid>{checkFileFields}</FormGrid>
                <Field className="max-w-xl">
                  <FieldLabel htmlFor="renewal-fault">What is wrong</FieldLabel>
                  <Textarea id="renewal-fault" name="fault" required />
                </Field>
                <Button className="w-fit" type="submit" variant="destructive">Save & Send Back for Correction</Button>
              </PendingRetainedUploadForm>
            </RevealForm>
          </CardContent>
        </SectionCard>
      ) : null}

      <SectionCard>
        <CardHeader>
          <CardTitle>Sample checks</CardTitle>
        </CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable>
            <TableHeader>
              <TableRow>
                <TableHead>Checked At</TableHead>
                <TableHead>Check</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Readings</TableHead>
                <TableHead>Remark</TableHead>
                <TableHead>Checked By</TableHead>
                <TableHead>Report & Photos</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {request.checks.map((check) => (
                <TableRow key={check.id}>
                  <TableCell>{formatIstDateTime(check.checkedAt)}</TableCell>
                  <TableCell>{checkTitle(isNew, check.stage, check.trip)}</TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={check.result === "OK" ? "positive" : "danger"}
                      value={isNew || check.stage === "FIRST"
                        ? check.result === "OK" ? "Approved" : isNew ? "Not OK" : "Rejected"
                        : check.result === "OK" ? "OK" : "Not OK"}
                    />
                  </TableCell>
                  <TableCell>
                    {check.readings.length ? (
                      <CheckReadingsDialog
                        readings={check.readings}
                        title={`${checkTitle(isNew, check.stage, check.trip)} · ${formatIstDateTime(check.checkedAt)}`}
                      />
                    ) : "—"}
                  </TableCell>
                  <TableCell>{check.remark || "—"}</TableCell>
                  <TableCell>{check.checkedBy}</TableCell>
                  <TableCell>
                    {check.files.length ? (
                      <div className="grid gap-1">
                        {check.files.map((file) => (
                          <AttachmentViewerLink
                            fileName={file.purpose === "renewal-report" ? `Report · ${file.fileName}` : file.fileName}
                            href={`${renewalHref(request.id)}/files/${file.fileId}`}
                            key={file.fileId}
                          />
                        ))}
                      </div>
                    ) : "—"}
                  </TableCell>
                </TableRow>
              ))}
              {!request.checks.length ? (
                <TableRow>
                  <TableCell className="h-24 text-center text-muted-foreground" colSpan={7}>No sample checks yet.</TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>

      {access.canHandle && (isNew || request.wasCompleted
        ? unitGone && request.status !== "COMPLETED" && request.status !== "CANCELLED"
        : request.status === "REQUESTED" || request.status === "APPROVED") ? (
        <StoreActionForm action={cancelRenewalAction}>
          {hidden}
          <Button type="submit" variant="outline">Cancel Request</Button>
        </StoreActionForm>
      ) : null}
    </div>
  )
}

function checkTitle(isNew: boolean, stage: "FIRST" | "FINAL" | "FAULT", trip: number) {
  if (isNew) return trip ? `Sample check · after correction ${trip}` : "Sample check"
  if (stage === "FAULT") return "Fault found after renewal"
  return stage === "FIRST" ? "First sample check" : `Final sample check · trip ${trip}`
}

/** Button that opens one check's readings: a row per parameter, a column per sample. */
function CheckReadingsDialog({ readings, title }: { readings: RenewalReading[]; title: string }) {
  const samples = [...new Set(readings.map((reading) => reading.sample ?? 1))]
  const parameters = [...new Map(readings.map((reading) => [reading.pointId, reading])).values()]
  const outOfLimits = readings.filter((reading) => !reading.withinLimits).length
  return (
    <div className="flex flex-col items-start gap-1">
      <Dialog>
        <DialogTrigger asChild><Button size="sm" variant="outline">View Readings</Button></DialogTrigger>
        <StandardDialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl" title="Readings" description={title}>
          <OperationalTable excelFilters={false}>
            <TableHeader>
              <TableRow>
                <TableHead>Parameter</TableHead>
                <TableHead>Spec & Tolerance</TableHead>
                {samples.map((sample) => <TableHead key={sample}>Sample {sample}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {parameters.map((parameter) => (
                <TableRow key={parameter.pointId}>
                  <TableCell className="font-medium">{parameter.name}</TableCell>
                  <TableCell>{pointLimits(parameter) || "—"}</TableCell>
                  {samples.map((sample) => {
                    const reading = readings.find((row) => row.pointId === parameter.pointId && (row.sample ?? 1) === sample)
                    return (
                      <TableCell className={reading && !reading.withinLimits ? "font-medium text-destructive" : undefined} key={sample}>
                        {reading ? readingLabel(reading) : "—"}
                      </TableCell>
                    )
                  })}
                </TableRow>
              ))}
            </TableBody>
          </OperationalTable>
        </StandardDialogContent>
      </Dialog>
      {outOfLimits ? <span className="text-xs font-medium text-destructive">{outOfLimits} out of limits</span> : null}
    </div>
  )
}

function readingLabel(reading: RenewalReading) {
  const value = reading.value === "OK" ? "OK" : reading.value === "NOT_OK" ? "Not OK" : String(reading.value)
  return reading.unit ? `${value} ${reading.unit}` : value
}

/** "20 (+0.1 / -0.05)", or the old min–max range on early readings. */
function pointLimits(point: {
  specification?: string
  tolerancePlus?: string
  toleranceMinus?: string
  lowerLimit: number | string | null
  upperLimit: number | string | null
}) {
  if (point.specification === undefined) return `${point.lowerLimit}–${point.upperLimit}`
  const tolerance = point.tolerancePlus || point.toleranceMinus
    ? ` (+${point.tolerancePlus || 0} / -${point.toleranceMinus || 0})`
    : ""
  return point.specification ? `${point.specification}${tolerance}` : ""
}
