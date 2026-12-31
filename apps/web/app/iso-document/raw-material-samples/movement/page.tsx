import Link from "next/link"
import { Button } from "@workspace/ui/components/button"

import { SampleMovementRecord } from "@/components/iso-document/sample-movement-record"
import { PageHeader } from "@/components/ui/golden-patterns"
import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples, sampleMovementLines } from "@/lib/material-samples"

export default async function SampleMovementPage() {
  const { canUpdate, samples } = await openMaterialSamples()

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Sample Movement Record"
        description="Samples given out, received back and corrected."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href={rawMaterialSampleList.href}>Back to List</Link>
          </Button>
        }
      />
      <SampleMovementRecord canUpdate={canUpdate} lines={sampleMovementLines(await samples.listMovements())} />
    </div>
  )
}
