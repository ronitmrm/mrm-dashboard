import { MasterListOfDrawings } from "@/components/commercial/master-list-of-drawings"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { drawingRegisterEditAccess } from "@/lib/auth/drawing-register-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { masterListOfDrawings } from "@/lib/iso-documents"
import { loadMasterListOfDrawings } from "@/lib/master-list-of-drawings"

import { uploadDrawingQuantitiesAction } from "./actions"

export default async function MasterListOfDrawingsPage() {
  const session = await requireCapability(
    "pricing.drawing_history.read",
    masterListOfDrawings.href
  )
  const [rows, access] = await Promise.all([
    loadMasterListOfDrawings(),
    drawingRegisterEditAccess(session.user.id),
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
            {access.units.length ? (
              <MasterDataCsvImportButton
                accept=".xlsx,.xls"
                action={uploadDrawingQuantitiesAction}
                fileField="quantity_file"
                label="Upload Excel"
              />
            ) : null}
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
        canEditRemarks={access.remarks}
        editableUnits={access.units}
        rows={rows}
      />
    </div>
  )
}
