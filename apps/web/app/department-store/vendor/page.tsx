import Link from "next/link"
import { notFound } from "next/navigation"
import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { StoreVendorCsvControls } from "@/components/store/store-vendor-csv-controls"
import { VendorMovementForm } from "@/components/store/vendor-movement-form"
import { PageHeader } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { accountableStoreHref, accountableStorePermission } from "@/lib/auth/department-store-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { requireStoreAction } from "@/lib/auth/store-action-access"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default async function VendorMovementPage({ searchParams }: {
  searchParams: Promise<{
    asset_code?: string | string[]
    direction?: string | string[]
    store?: string | string[]
  }>
}) {
  const params = await searchParams
  const storeCode = first(params.store) || ""
  const direction = first(params.direction) === "return" ? "return" : "send"
  let storePath: string
  try {
    storePath = storeCode === "MAIN" ? "/store/stock" : accountableStoreHref(storeCode)
  } catch {
    notFound()
  }
  const path = `/department-store/vendor?store=${encodeURIComponent(storeCode)}`
  if (storeCode === "MAIN") await requireStoreAction("store.asset_movement.write", path)
  else await requireCapability(accountableStorePermission(storeCode, "write"), path)
  const store = createStoreRepository({ connectionString: readAuthEnvironment().connectionString })
  const { organizationId, vendors } = await (async () => {
    const organizationId = await store.organizationIdForCode("MRMPL")
    return { organizationId, vendors: await store.listVendors(organizationId) }
  })().finally(() => store.close())
  const workspace = await createDepartmentStoreRepository({ pool: getWebPostgresPool() })
    .listStoreWorkspace({ organizationId, storeCode })
  const requested = new Set((Array.isArray(params.asset_code) ? params.asset_code
    : params.asset_code ? [params.asset_code] : []).map((code) => code.trim().toLowerCase()))
  const selected = workspace.assets.filter((asset) =>
    requested.has(asset.assetCode.toLowerCase()) &&
    asset.status !== "SCRAPPED" && asset.status !== "LOST" &&
    (direction === "return" ? asset.holderType === "VENDOR" : !asset.inGaugeSet))

  return <div className="grid min-w-0 gap-5">
    <PageHeader
      description={`Send Unit IDs that ${workspace.store.name} is responsible for to a job-work vendor, or receive them back.`}
      title={direction === "send" ? "Send to Vendor" : "Receive from Vendor"}
      actions={<>
        <StoreVendorCsvControls storeCode={workspace.store.code} />
        <Button asChild size="sm" variant="outline"><Link href={storePath}>Back to Store</Link></Button>
      </>}
    />
    {selected.length ? <>
      <VendorMovementForm assetCodes={selected.map((asset) => asset.assetCode)}
        direction={direction} storeCode={workspace.store.code} vendors={vendors} />
      <SectionCard>
        <CardHeader><CardTitle>Selected Unit IDs ({selected.length})</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable filterStorageKey="vendor-movement-selection">
            <TableHeader><TableRow>
              <TableHead>Unit ID</TableHead><TableHead>Asset Name</TableHead>
              <TableHead>Now with</TableHead>
            </TableRow></TableHeader>
            <TableBody>{selected.map((asset) => <TableRow key={asset.assetCode}>
              <TableCell className="font-medium">{asset.assetCode}</TableCell>
              <TableCell>{asset.assetName}</TableCell>
              <TableCell>{asset.assignedLocation || asset.holderName || asset.holderType}</TableCell>
            </TableRow>)}</TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </> : <p className="text-sm text-muted-foreground">
      {direction === "send"
        ? "Tick Unit IDs on the Store's stock list and choose \"Send to Vendor\", or upload a Vendor CSV."
        : "Tick Unit IDs held by a vendor on the Store's stock list and choose \"Receive from Vendor\", or upload a Vendor CSV with RETURN."}
    </p>}
  </div>
}
