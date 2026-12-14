import { notFound } from "next/navigation"
import { productionFloors } from "@workspace/db/production-floors"

import { departmentStoreHref } from "@/lib/auth/department-store-capabilities"
import { renderStoreItemRequests } from "@/lib/store-item-requests-workspace"

export default async function ProductionStoreRequestsPage({ params, searchParams }: {
  params: Promise<{ floor: string }>
  searchParams: Promise<{ saved?: string }>
}) {
  const requestedFloor = (await params).floor
  const floor = productionFloors.find(({ code }) => code === requestedFloor)
  if (!floor) notFound()
  return renderStoreItemRequests({
    basePath: departmentStoreHref(floor.code),
    saved: (await searchParams).saved === "1",
    storeCode: floor.code,
  })
}
