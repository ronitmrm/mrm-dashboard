import Link from "next/link"
import { createStoreRepository } from "@workspace/db"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  NativeSelect,
  NativeSelectOptGroup,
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

import { PendingRetainedUploadForm } from "@/components/pending-retained-upload-form"
import { CancelNewItemRequestDialog } from "@/components/store/cancel-new-item-request-dialog"
import { StoreRequestIdentityFields } from "@/components/store/store-request-identity-fields"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { MetricSummary, PageHeader, ViewTabs } from "@/components/ui/golden-patterns"
import { requireCapability } from "@/lib/auth/require-capability"
import { listGrantedStoreActions } from "@/lib/auth/store-action-access"
import { formatIstDateTime } from "@/lib/date-time"
import { storeRequestFormPolicy } from "@/lib/store-request-policy"

import {
  requestMissingStoreCodeAction,
  resolveMissingStoreCodeAction,
} from "../actions"

export default async function NewItemRequestsPage({ searchParams }: {
  searchParams: Promise<{ new?: string; view?: string }>
}) {
  const query = await searchParams
  const view = query.view === "completed" ? "completed" : "pending"
  const viewHref = view === "completed" ? "/store/new-item-requests?view=completed" : "/store/new-item-requests"
  const session = await requireCapability(
    "store.new_item_requests.read",
    "/store/new-item-requests"
  )
  const actions = await listGrantedStoreActions(session.user.id)
  const canResolveRequests = actions.has("store.new_item_requests.resolve")
  const canSubmitRequests = actions.has("store.new_item_requests.submit")
  const repository = createStoreRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  const data = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const [items, requests, masters, requestContext] = await Promise.all([
      repository.listItemTypes(organizationId),
      repository.listCodeRequests(organizationId),
      repository.listAssetClassificationMasters(organizationId),
      repository.requisitionRequestContext({
        organizationId,
        userId: session.user.id,
      }),
    ])
    return { items, masters, requestContext, requests }
  })().finally(() => repository.close())
  const requestPolicy = storeRequestFormPolicy(data.requestContext)
  const showForm = canSubmitRequests && query.new === "1"
  const pendingRequests = data.requests.filter((row) => row.status === "Pending")
  const completedRequests = data.requests.filter((row) => row.status !== "Pending")
  const visibleRequests = view === "pending" ? pendingRequests : completedRequests
  const assetCodeGroup = (label: string, assetType: string) => (
    <NativeSelectOptGroup key={assetType} label={label}>
      {data.items
        .filter((item) => item.assetType === assetType)
        .map((item) => (
          <NativeSelectOption key={item.id} value={item.id}>
            {item.typeCode} — {item.assetName} · {item.makeModel} ·{" "}
            {item.assetCategory} / {item.assetSubcategory}
          </NativeSelectOption>
        ))}
    </NativeSelectOptGroup>
  )
  const nonConsumableCodes = assetCodeGroup("Non Consumable", "NON_CONSUMABLE")
  const consumableCodes = assetCodeGroup("Consumable", "CONSUMABLE")

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={canSubmitRequests && !showForm ? (
          <Button asChild>
            <Link href={`${viewHref}${view === "completed" ? "&" : "?"}new=1`}>Request a New Item</Link>
          </Button>
        ) : undefined}
        title="New Item Requests"
        description={
          <>
            Use this only when the required item cannot be found in Current Stock and
            has no Asset Code.
          </>
        }
      />

      <MetricSummary
        scope="New item request register · before table filters"
        items={[
          {
            label: "Requests",
            value: data.requests.length,
            tone: "information",
          },
          {
            label: "Pending",
            value: data.requests.filter((row) => row.status === "Pending")
              .length,
            tone: "warning",
          },
        ]}
      />

      {showForm ? (
        <SectionCard width="standard">
          <CardHeader>
            <CardTitle>Request a New Item</CardTitle>
            <CardDescription>
              This stays separate from coded Store Requests until Store finds or
              creates an Asset Code.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PendingRetainedUploadForm
              action={requestMissingStoreCodeAction}
              encType="multipart/form-data"
              uploads={[
                { field: "item_photo", intent: { kind: "store-new-item-photo" } },
              ]}
            >
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Asset Type"
                  name="asset_type"
                  options={[
                    { label: "Non Consumable", value: "NON_CONSUMABLE" },
                    { label: "Consumable", value: "CONSUMABLE" },
                  ]}
                />
                <EditableSelectField
                  label="Category"
                  name="asset_category"
                  options={data.masters.categories.map((row) => ({
                    label: row.name,
                    value: row.name,
                  }))}
                />
                <EditableSelectField
                  label="Subcategory"
                  name="asset_subcategory"
                  options={data.masters.subcategories.map((row) => ({
                    label: row.categoryName,
                    value: row.name,
                  }))}
                />
                <EditableSelectField
                  label="Asset Name"
                  name="asset_name"
                  options={data.masters.assetNames.map((row) => ({
                    label: `${row.categoryName} — ${row.subcategoryName}`,
                    value: row.name,
                  }))}
                />
                <TextField
                  label="Identification Name"
                  name="identification_name"
                  required
                />
                <StoreRequestIdentityFields policy={requestPolicy} />
                <TextField label="Reason / Use" name="reason" />
                <Field>
                  <FieldLabel htmlFor="new-item-item_photo">Photo (optional)</FieldLabel>
                  <Input
                    accept="image/png,image/jpeg"
                    id="new-item-item_photo"
                    name="item_photo"
                    type="file"
                  />
                  <FieldDescription>
                    One JPG/PNG photo of the item, its label or name plate.
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button disabled={requestPolicy.submitDisabled} type="submit">
                  Send New Item Request
                </Button>
                <Button asChild type="button" variant="outline">
                  <Link href={viewHref}>Close</Link>
                </Button>
              </div>
            </PendingRetainedUploadForm>
          </CardContent>
        </SectionCard>
      ) : null}

      <SectionCard>
        <CardHeader className="gap-3">
          <CardTitle>New Item Request Register</CardTitle>
          <ViewTabs active={view} label="New item request views" views={[
            { count: pendingRequests.length, href: "/store/new-item-requests", key: "pending", label: "Pending" },
            { count: completedRequests.length, href: "/store/new-item-requests?view=completed", key: "completed", label: "Completed" },
          ]} />
        </CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable filterStorageKey={`store-new-item-requests-${view}`}>
            <TableHeader>
              <TableRow>
                <TableHead>Request</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Identification</TableHead>
                <TableHead>Photo</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Requested By</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Asset Code</TableHead>
                {canResolveRequests ? <TableHead>Resolve</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRequests.map((request) => (
                <TableRow key={request.id}>
                  <TableCell className="font-medium">
                    {request.requestNumber}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {formatIstDateTime(request.createdAt)}
                    </span>
                  </TableCell>
                  <TableCell>
                    {request.assetName}
                    <span className="block text-xs text-muted-foreground">
                      {request.assetType} · {request.assetCategory} /{" "}
                      {request.assetSubcategory}
                    </span>
                  </TableCell>
                  <TableCell>{request.identificationName}</TableCell>
                  <TableCell>
                    {request.photoId ? (
                      <a
                        className="font-medium text-primary underline underline-offset-4"
                        href={`/store/new-item-requests/${request.id}/photo/${request.photoId}`}
                        rel="noreferrer"
                        target="_blank"
                      >
                        View Photo
                      </a>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>{request.department}</TableCell>
                  <TableCell>{request.requestedBy}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{request.status}</Badge>
                    {request.cancellationReason ? (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {request.cancellationReason}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {request.linkedAssetCode
                      ? `${request.linkedAssetCode} — ${request.linkedAssetName}`
                      : "—"}
                    {request.linkedAssetType && request.linkedAssetType !== request.assetType ? (
                      <span className="block text-xs text-muted-foreground">
                        {request.linkedAssetType} as per Store
                      </span>
                    ) : null}
                  </TableCell>
                  {canResolveRequests ? (
                    <TableCell>
                      {request.status === "Pending" ? (
                        <div className="grid min-w-64 justify-items-start gap-2">
                        <form
                          action={resolveMissingStoreCodeAction}
                          className="grid w-full gap-2"
                        >
                          <input
                            name="code_request_id"
                            type="hidden"
                            value={request.id}
                          />
                          <NativeSelect
                            aria-label={`Resolved code for ${request.requestNumber}`}
                            defaultValue=""
                            name="item_type_id"
                            required
                          >
                            <NativeSelectOption disabled value="">
                              Select Asset Code
                            </NativeSelectOption>
                            {/* Every code is offered: the requester may have picked the wrong type. */}
                            {request.assetType === "Non Consumable"
                              ? [nonConsumableCodes, consumableCodes]
                              : [consumableCodes, nonConsumableCodes]}
                          </NativeSelect>
                          <NativeSelect
                            aria-label="Resolution"
                            defaultValue=""
                            name="resolution"
                            required
                          >
                            <NativeSelectOption disabled value="">
                              Select Resolution
                            </NativeSelectOption>
                            <NativeSelectOption value="Existing Code Found">
                              Existing Code Found
                            </NativeSelectOption>
                            <NativeSelectOption value="Code Created">
                              Code Created
                            </NativeSelectOption>
                          </NativeSelect>
                          <Button
                            disabled={!data.items.length}
                            size="sm"
                            type="submit"
                          >
                            Resolve
                          </Button>
                        </form>
                        <CancelNewItemRequestDialog
                          assetName={request.assetName}
                          requestId={request.id}
                          requestNumber={request.requestNumber}
                        />
                        </div>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {!visibleRequests.length ? (
                <TableRow>
                  <TableCell
                    className="h-24 text-center text-muted-foreground"
                    colSpan={canResolveRequests ? 9 : 8}
                  >
                    {view === "pending" ? "No pending New Item Requests." : "No completed New Item Requests."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </div>
  )
}

function TextField({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  const id = `new-item-${name}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} name={name} {...props} />
    </Field>
  )
}

function SelectField({
  label,
  name,
  options,
}: {
  label: string
  name: string
  options: { label: string; value: string }[]
}) {
  const id = `new-item-${name}`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <NativeSelect id={id} name={name} required>
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  )
}

function EditableSelectField({
  label,
  name,
  options,
}: {
  label: string
  name: string
  options: { label: string; value: string }[]
}) {
  const id = `new-item-${name}`
  const listId = `${id}-options`
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        autoComplete="off"
        id={id}
        list={listId}
        name={name}
        placeholder="Type or select"
        required
      />
      <datalist id={listId}>
        {options.map((option) => (
          <option
            key={`${option.label}-${option.value}`}
            label={option.label}
            value={option.value}
          />
        ))}
      </datalist>
    </Field>
  )
}
