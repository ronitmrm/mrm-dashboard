import Link from "next/link"
import { notFound } from "next/navigation"
import { createDepartmentStoreRepository, createStoreRepository } from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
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

const formId = "vendor-movement"

export default async function VendorMovementPage({ searchParams }: {
  searchParams: Promise<{
    asset_code?: string | string[]
    direction?: string | string[]
    store?: string | string[]
    vendor?: string | string[]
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
  const assets = workspace.assets.filter((asset) =>
    asset.status !== "SCRAPPED" && asset.status !== "LOST")

  // Send: Unit IDs ticked on the Store's stock list.
  const requested = new Set((Array.isArray(params.asset_code) ? params.asset_code
    : params.asset_code ? [params.asset_code] : []).map((code) => code.trim().toLowerCase()))
  const toSend = assets.filter((asset) =>
    requested.has(asset.assetCode.toLowerCase()) && !asset.inGaugeSet)

  // Return: pick a vendor, then tick what came back from that vendor.
  const atVendors = assets.filter((asset) => asset.holderType === "VENDOR")
  const holdingVendors = [...atVendors.reduce((byCode, asset) => {
    const code = asset.holderReference ?? ""
    const held = byCode.get(code.toLowerCase())
    byCode.set(code.toLowerCase(), { code, name: asset.holderName, count: (held?.count ?? 0) + 1 })
    return byCode
  }, new Map<string, { code: string; count: number; name: string | null }>()).values()]
    .sort((left, right) => left.code.localeCompare(right.code))
  const vendorCode = (first(params.vendor) ?? "").toLowerCase()
  const heldByVendor = atVendors.filter((asset) =>
    (asset.holderReference ?? "").toLowerCase() === vendorCode)

  return <div className="grid min-w-0 gap-5">
    <PageHeader
      description={`Send Unit IDs that ${workspace.store.name} is responsible for to a job-work vendor, or receive them back.`}
      title={direction === "send" ? "Send to Vendor" : "Receive from Vendor"}
      actions={<>
        <StoreVendorCsvControls storeCode={workspace.store.code} />
        <Button asChild size="sm" variant="outline"><Link href={storePath}>Back to Store</Link></Button>
      </>}
    />
    {direction === "send" ? toSend.length ? <>
      <VendorMovementForm assetCodes={toSend.map((asset) => asset.assetCode)}
        direction="send" formId={formId} storeCode={workspace.store.code} vendors={vendors} />
      <SectionCard>
        <CardHeader><CardTitle>Selected Unit IDs ({toSend.length})</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          <OperationalTable filterStorageKey="vendor-movement-send">
            <TableHeader><TableRow>
              <TableHead>Unit ID</TableHead><TableHead>Asset Name</TableHead><TableHead>Now with</TableHead>
            </TableRow></TableHeader>
            <TableBody>{toSend.map((asset) => <TableRow key={asset.assetCode}>
              <TableCell className="font-medium">{asset.assetCode}</TableCell>
              <TableCell>{asset.assetName}</TableCell>
              <TableCell>{asset.assignedLocation || asset.holderName || asset.holderType}</TableCell>
            </TableRow>)}</TableBody>
          </OperationalTable>
        </CardContent>
      </SectionCard>
    </> : <p className="text-sm text-muted-foreground">
      Tick Unit IDs on the Store&apos;s stock list and choose &quot;Send to Vendor&quot;, or upload a Vendor CSV.
    </p> : <>
      <SectionCard width="standard">
        <CardContent>
          <form action="/department-store/vendor" className="flex flex-wrap items-end gap-3" method="get">
            <input name="store" type="hidden" value={workspace.store.code} />
            <input name="direction" type="hidden" value="return" />
            <Field className="min-w-64 flex-1">
              <FieldLabel htmlFor="vendor">Vendor</FieldLabel>
              <NativeSelect className="w-full" defaultValue={first(params.vendor) ?? ""} id="vendor" name="vendor" required>
                <NativeSelectOption value="">Select vendor</NativeSelectOption>
                {holdingVendors.map((vendor) => <NativeSelectOption key={vendor.code} value={vendor.code}>
                  {vendor.code} · {vendor.name} ({vendor.count})
                </NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Button type="submit" variant="outline">Show items</Button>
          </form>
          {!holdingVendors.length ? <p className="pt-3 text-sm text-muted-foreground">
            No Unit IDs of {workspace.store.name} are with a vendor.
          </p> : null}
        </CardContent>
      </SectionCard>
      {heldByVendor.length ? <>
        <VendorMovementForm direction="return" formId={formId}
          storeCode={workspace.store.code} vendors={vendors} />
        <SectionCard>
          <CardHeader><CardTitle>With {heldByVendor[0]!.holderName} ({heldByVendor.length})</CardTitle></CardHeader>
          <CardContent className="min-w-0">
            <OperationalTable filteredSelection={{ checkboxName: "asset_code" }}
              filterStorageKey="vendor-movement-return">
              <TableHeader><TableRow>
                <TableHead data-export-ignore="true">Select</TableHead>
                <TableHead>Unit ID</TableHead><TableHead>Asset Name</TableHead><TableHead>Make/Model</TableHead>
              </TableRow></TableHeader>
              <TableBody>{heldByVendor.map((asset) => <TableRow key={asset.assetCode}>
                <TableCell><input aria-label={`Receive ${asset.assetCode}`} className="size-4 accent-primary"
                  form={formId} name="asset_code" type="checkbox" value={asset.assetCode} /></TableCell>
                <TableCell className="font-medium">{asset.assetCode}</TableCell>
                <TableCell>{asset.assetName}</TableCell>
                <TableCell>{asset.makeModel}</TableCell>
              </TableRow>)}</TableBody>
            </OperationalTable>
          </CardContent>
        </SectionCard>
      </> : null}
    </>}
  </div>
}
