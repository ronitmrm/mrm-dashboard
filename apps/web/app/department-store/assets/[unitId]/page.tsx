import Link from "next/link"
import { notFound } from "next/navigation"
import { Gauge } from "lucide-react"
import { createDepartmentStoreRepository, createStoreRenewalRepository, createStoreRepository } from "@workspace/db"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs"

import { AssetServiceHistory } from "@/components/store/asset-service-history"
import { RenewalPointsForm } from "@/components/store/renewal-points-form"
import { RenewalRequestButton } from "@/components/store/renewal-request-button"
import { PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { accountableStoreHref, accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { formatIstDate, formatIstDateTime } from "@/lib/date-time"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { renewalCapabilities } from "@/lib/store/renewal-access"

export default async function DepartmentStoreAssetHistoryPage({ params, searchParams }: {
  params: Promise<{ unitId: string }>
  searchParams: Promise<{ store?: string }>
}) {
  const { unitId } = await params
  const storeCode = (await searchParams).store || ""
  let backPath: string
  try {
    backPath = accountableStoreHref(storeCode)
  } catch {
    notFound()
  }
  const session = await requireCapability(
    accountableStorePermission(storeCode, "read"),
    `/department-store/assets/${encodeURIComponent(unitId)}?store=${encodeURIComponent(storeCode)}`
  )
  const repository = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
  const departmentRepository = createDepartmentStoreRepository({ pool: getWebPostgresPool() })
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  const canEditRenewalPoints = (await listGrantedCapabilities(session.user.id, [renewalCapabilities.inspect]))
    .includes(renewalCapabilities.inspect)
  const data = await (async () => {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const accountability = await departmentRepository.getAssetAccountability(organizationId, unitId)
    if (accountability?.accountableStoreCode !== storeCode) return null
    const [workspace, transfers] = await Promise.all([
      repository.getAssetWorkspace({ assetCode: unitId, organizationId }),
      departmentRepository.listAssetAccountabilityTransfers({ assetCode: unitId, organizationId }),
    ])
    const current = await departmentRepository.getAssetAccountability(organizationId, unitId)
    if (current?.accountableStoreCode !== storeCode || !workspace) return null
    const [renewalPoints, renewalOptions] = await Promise.all([
      renewals.listRenewalPoints(organizationId, workspace.asset.itemTypeId),
      renewals.listRenewalPointOptions(organizationId),
    ])
    return {
      workspace,
      transfers,
      accountableStoreName: current.accountableStoreName,
      renewalPoints: { ...renewalOptions, points: renewalPoints },
    }
  })().finally(() => repository.close())
  if (!data) notFound()
  const { asset, movements, schedules, calibrationVisits, maintenance } = data.workspace
  const history = [
    // A store-to-store move is recorded as a TRANSFER_OUT and TRANSFER_IN pair; show it once.
    ...movements.filter((movement) => movement.movementType !== "TRANSFER_IN" || !movements.some((other) =>
      other.movementType === "TRANSFER_OUT" && other.fromHolder === movement.fromHolder &&
      other.toHolder === movement.toHolder &&
      Math.abs(other.movedAt.getTime() - movement.movedAt.getTime()) < 60_000)).map((movement, index) => ({
      key: `movement-${index}`,
      at: movement.movedAt,
      type: movement.movementType === "TRANSFER_OUT" && movement.toHolder?.startsWith("STORE")
        ? "STORE TRANSFER" : movement.movementType,
      from: movement.fromHolder,
      to: movement.toHolder,
      by: movement.movedBy,
      note: movement.remark,
    })),
    // A store transfer that moved the unit already shows as its movement rows.
    ...data.transfers.filter((transfer) => !movements.some((movement) =>
      Math.abs(movement.movedAt.getTime() - new Date(transfer.transferredAt).getTime()) < 60_000 &&
      movement.toHolder?.includes(transfer.toStore))).map((transfer, index) => ({
      key: `transfer-${index}`,
      at: new Date(transfer.transferredAt),
      type: "STORE TRANSFER",
      from: transfer.fromStore,
      to: transfer.toStore,
      by: transfer.transferredBy,
      note: transfer.remark,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime())

  return <div className="grid min-w-0 gap-5">
    <PageHeader
      title={asset.assetCode}
      description={`${asset.typeCode} · ${asset.assetName} · Accountable to ${data.accountableStoreName}`}
      icon={Gauge}
      badge={<StatusBadge value={asset.status} />}
      actions={<>
        <RenewalRequestButton assetCode={asset.assetCode} userId={session.user.id} />
        <Button asChild size="sm" variant="outline"><Link href={backPath}>Back to Store</Link></Button>
      </>}
    />
    <SectionCard>
      <CardHeader><CardTitle>Identity and custody</CardTitle></CardHeader>
      <CardContent className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        <div><div className="text-muted-foreground">Unit ID</div><div className="font-medium">{asset.assetCode}</div></div>
        <div><div className="text-muted-foreground">Asset Code</div><div className="font-medium">{asset.typeCode}</div></div>
        <div><div className="text-muted-foreground">Asset Name</div><div className="font-medium">{asset.assetName}</div></div>
        <div><div className="text-muted-foreground">Category</div><div className="font-medium">{asset.category}</div></div>
        <div><div className="text-muted-foreground">Sub Category</div><div className="font-medium">{asset.subcategory}</div></div>
        <div><div className="text-muted-foreground">Make/Model</div><div className="font-medium">{asset.makeModel}</div></div>
        <div><div className="text-muted-foreground">Manufacturer ID</div><div className="font-medium">{asset.manufacturerSerialNumber || "—"}</div></div>
        <div><div className="text-muted-foreground">Current physical holder</div><div className="font-medium">{asset.holderName || asset.locationName || asset.holderType}</div></div>
        <div><div className="text-muted-foreground">Acquired On</div><div className="font-medium">{asset.acquiredOn ? formatIstDate(asset.acquiredOn) : "Not recorded"}</div></div>
      </CardContent>
    </SectionCard>
    <Tabs defaultValue="service" className="min-w-0">
      <TabsList>
        <TabsTrigger value="service">Service History</TabsTrigger>
        <TabsTrigger value="movement">Movement History</TabsTrigger>
        <TabsTrigger value="renewal-points">Renewal Parameters</TabsTrigger>
      </TabsList>
      <TabsContent value="renewal-points">
        <RenewalPointsForm
          {...data.renewalPoints}
          canEdit={canEditRenewalPoints}
          itemTypeId={asset.itemTypeId}
          // Remount after a save so the rows show the saved list.
          key={data.renewalPoints.points.map((point) => point.id).join("|")}
          typeCode={asset.typeCode}
        />
      </TabsContent>
      <TabsContent value="service">
        <AssetServiceHistory records={maintenance} calibration={{ schedules, calibrationVisits }} />
      </TabsContent>
      <TabsContent value="movement">
        <SectionCard>
          <CardHeader><CardTitle>Movement History</CardTitle></CardHeader>
          <CardContent className="min-w-0">
            <OperationalTable filterStorageKey={`department-asset-history-${asset.assetCode}`}>
              <TableHeader><TableRow>
                <TableHead>Date & time</TableHead><TableHead>Type</TableHead><TableHead>From</TableHead>
                <TableHead>To</TableHead><TableHead>By</TableHead><TableHead>Note</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {history.map((entry) => <TableRow key={entry.key}>
                  <TableCell>{formatIstDateTime(entry.at)}</TableCell>
                  <TableCell><StatusBadge value={entry.type} /></TableCell>
                  <TableCell>{entry.from || "—"}</TableCell>
                  <TableCell>{entry.to || "—"}</TableCell>
                  <TableCell>{entry.by || "—"}</TableCell>
                  <TableCell>{entry.note || "—"}</TableCell>
                </TableRow>)}
                {!history.length ? <TableRow><TableCell colSpan={6}>No movement or store transfer recorded.</TableCell></TableRow> : null}
              </TableBody>
            </OperationalTable>
          </CardContent>
        </SectionCard>
      </TabsContent>
    </Tabs>
  </div>
}
