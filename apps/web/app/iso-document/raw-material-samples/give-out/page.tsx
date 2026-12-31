import Link from "next/link"
import { Button } from "@workspace/ui/components/button"

import { GiveOutSamplesForm } from "@/components/iso-document/give-out-samples-form"
import { PageHeader } from "@/components/ui/golden-patterns"
import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples } from "@/lib/material-samples"

export default async function GiveOutSamplesPage({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string }>
}) {
  const [{ sample }, { samples }] = await Promise.all([searchParams, openMaterialSamples("update")])
  const [rows, parties] = await Promise.all([samples.list(), samples.listParties()])

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Give Out Samples"
        description="The samples go on a challan and come off the list by themselves."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href={rawMaterialSampleList.href}>Back to List</Link>
          </Button>
        }
      />
      <GiveOutSamplesForm
        firstSampleId={sample}
        parties={parties}
        samples={rows.filter((row) => row.quantity > 0)}
      />
    </div>
  )
}
