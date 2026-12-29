import { MasterListOfDrawings } from "@/components/commercial/master-list-of-drawings"
import { DataDownloadButton } from "@/components/data-download-button"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import {
  listGrantedCapabilities,
  requireCapability,
} from "@/lib/auth/require-capability"
import { commercialTaskCapabilities } from "@/lib/auth/task-capabilities"
import { masterListOfDrawings } from "@/lib/iso-documents"
import { loadMasterListOfDrawings } from "@/lib/master-list-of-drawings"

export default async function MasterListOfDrawingsPage() {
  const session = await requireCapability(
    "pricing.drawing_history.read",
    masterListOfDrawings.href
  )
  const [rows, grants] = await Promise.all([
    loadMasterListOfDrawings(),
    listGrantedCapabilities(session.user.id, [
      commercialTaskCapabilities.updateDrawingHistory,
    ]),
  ])

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        className="sm:flex-nowrap sm:items-center"
        title={masterListOfDrawings.title}
        description="Latest drawing of every part, with the laminated drawing quantity of all production units."
        actions={
          <>
            <span className="text-sm font-medium" aria-label="Document number">
              Document No.: {masterListOfDrawings.number}
            </span>
            <DataDownloadButton href={`${masterListOfDrawings.href}/export.xlsx`} />
          </>
        }
      />
      <MetricSummary
        scope="Current drawings · before table filters"
        items={[
          { label: "Drawings", value: rows.length, tone: "information" },
          {
            label: "Drawing File Pending",
            value: rows.filter((row) => row.pendingUpload).length,
            tone: "warning",
          },
        ]}
      />
      <MasterListOfDrawings
        canUpdate={grants.includes(
          commercialTaskCapabilities.updateDrawingHistory
        )}
        rows={rows}
      />
    </div>
  )
}
