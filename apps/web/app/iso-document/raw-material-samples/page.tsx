import Link from "next/link"
import { Button } from "@workspace/ui/components/button"

import { DataDownloadButton } from "@/components/data-download-button"
import { MaterialSampleList } from "@/components/iso-document/material-sample-list"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples, sampleGiveOutHref, sampleMovementHref } from "@/lib/material-samples"

export default async function RawMaterialSamplesPage() {
  const { canUpdate, samples } = await openMaterialSamples()
  const [rows, newCodes] = await Promise.all([samples.list(), samples.newCodes()])
  const out = rows.flatMap((row) => row.out)

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        className="sm:flex-nowrap sm:items-center"
        title={rawMaterialSampleList.title}
        description="Samples of every forging die and rod section, with the quantity in hand."
        actions={
          <>
            <span className="text-sm font-medium" aria-label="Document number">
              Document No.: {rawMaterialSampleList.number}
            </span>
            <DataDownloadButton href={`${rawMaterialSampleList.href}/export.xlsx`} />
            <Button asChild size="sm" variant="outline">
              <Link href={sampleMovementHref}>Movement Record</Link>
            </Button>
            {canUpdate ? (
              <Button asChild size="sm"><Link href={sampleGiveOutHref}>Give Out</Link></Button>
            ) : null}
          </>
        }
      />
      <MetricSummary
        scope="All samples · before table filters"
        items={[
          { label: "Samples in Hand", value: rows.reduce((sum, row) => sum + row.quantity, 0), tone: "information" },
          { label: "Given Out", value: out.reduce((sum, entry) => sum + entry.quantity, 0), tone: "warning" },
          {
            label: "Sample Not Made Yet (0)",
            value: rows.filter((row) => !row.quantity && !row.out.length).length,
            tone: "warning",
          },
        ]}
      />
      <MaterialSampleList canUpdate={canUpdate} newCodes={newCodes} rows={rows} />
    </div>
  )
}
