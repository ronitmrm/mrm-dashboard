import { renderStoreItemRequests } from "@/lib/store-item-requests-workspace"

export default async function QualityStoreRequestsPage({ searchParams }: {
  searchParams: Promise<{ saved?: string }>
}) {
  return renderStoreItemRequests({
    basePath: "/quality-control/store",
    saved: (await searchParams).saved === "1",
    storeCode: "QUALITY",
  })
}
