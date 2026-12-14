import { ClipboardList } from "lucide-react"
import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { setStoreItemRequestStatusAction } from "@/app/department-store/actions"
import { StoreItemRequestForm } from "@/components/store/store-item-request-form"
import { PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDateTime } from "@/lib/date-time"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

const statusView = {
  PENDING: { label: "Waiting", tone: "warning" },
  ORDERED: { label: "Ordered", tone: "information" },
  CANCELLED: { label: "Cancelled", tone: "inactive" },
} as const

/** Plain request list for a floor or Quality store; no link to Main Store requests. */
export async function renderStoreItemRequests({ basePath, saved, storeCode }: {
  basePath: string
  saved: boolean
  storeCode: string
}) {
  const path = `${basePath}/requests`
  const session = await requireCapability(accountableStorePermission(storeCode, "read"), path)
  const writeCapability = accountableStorePermission(storeCode, "write")
  const raiseCapability = accountableStorePermission(storeCode, "raise_request")
  const granted = new Set(await listGrantedCapabilities(session.user.id, [writeCapability, raiseCapability]))
  const canMark = granted.has(writeCapability)
  const canRaise = granted.has(raiseCapability)

  const orders = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
  const organizationId = await orders.organizationIdForCode("MRMPL").finally(() => orders.close())
  const repository = createDepartmentStoreRepository({ pool: getWebPostgresPool() })
  const [store, requests, items] = await Promise.all([
    repository.getStoreByCode(organizationId, storeCode),
    repository.listItemRequests({ organizationId, storeCode }),
    canRaise ? repository.listRequestableItems(organizationId) : Promise.resolve([]),
  ])
  const waiting = requests.filter((request) => request.status === "PENDING").length

  return <div className="flex min-w-0 flex-col gap-6">
    <PageHeader icon={ClipboardList} title="Store Requests"
      description={`Items asked from ${store.name}. The store person marks each one Ordered or Cancelled.`} />
    {saved ? <p role="status" className="text-sm">Request saved.</p> : null}
    {canRaise ? <StoreItemRequestForm items={items} storeCode={store.code} storeName={store.name} /> : null}
    <SectionCard>
      <CardHeader>
        <CardTitle>Request List</CardTitle>
        <CardDescription>{waiting} waiting. Ordering from Main Store is done separately, as today.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <OperationalTable filterStorageKey={`store-item-requests-${store.code}`}>
          <TableHeader><TableRow>
            <TableHead>Requested on</TableHead><TableHead>Asset Code</TableHead>
            <TableHead>Asset Name</TableHead><TableHead>Make/Model</TableHead>
            <TableHead>Quantity</TableHead><TableHead>Note</TableHead>
            <TableHead>Requested by</TableHead><TableHead>Status</TableHead>
            <TableHead>Updated by</TableHead>
            {canMark ? <TableHead>Action</TableHead> : null}
          </TableRow></TableHeader>
          <TableBody>
            {requests.map((request) => <TableRow key={request.id}>
              <TableCell>{formatIstDateTime(request.createdAt)}</TableCell>
              <TableCell className="font-medium">{request.typeCode ?? "New item"}</TableCell>
              <TableCell>{request.assetName}</TableCell>
              <TableCell>{request.makeModel ?? "—"}</TableCell>
              <TableCell>{request.quantity} {request.unit ?? ""}</TableCell>
              <TableCell>{request.note || "—"}</TableCell>
              <TableCell>{request.requestedBy}</TableCell>
              <TableCell><StatusBadge tone={statusView[request.status].tone}
                value={statusView[request.status].label} /></TableCell>
              <TableCell>{request.statusChangedBy && request.statusChangedAt
                ? `${request.statusChangedBy} · ${formatIstDateTime(request.statusChangedAt)}` : "—"}</TableCell>
              {canMark ? <TableCell>{request.status === "PENDING"
                ? <form action={setStoreItemRequestStatusAction} className="flex gap-2">
                  <input type="hidden" name="store_code" value={store.code} />
                  <input type="hidden" name="request_id" value={request.id} />
                  <Button name="status" size="sm" type="submit" value="ORDERED">Ordered</Button>
                  <Button name="status" size="sm" type="submit" value="CANCELLED" variant="outline">Cancelled</Button>
                </form> : "—"}</TableCell> : null}
            </TableRow>)}
            {!requests.length ? <TableRow><TableCell colSpan={canMark ? 10 : 9}>
              No requests yet.
            </TableCell></TableRow> : null}
          </TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>
  </div>
}
