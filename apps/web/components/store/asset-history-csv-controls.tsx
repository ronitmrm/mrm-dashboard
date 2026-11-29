import { CircleHelp } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@workspace/ui/components/popover"

import { importAssetHistoryCsvAction } from "@/app/store/actions"
import {
  MasterDataCsvDownloadButton,
  MasterDataCsvImportButton,
} from "@/components/master-data-csv-import-button"
import { assetHistoryCsvColumns } from "@/lib/store/asset-history-csv-columns"

export function AssetHistoryCsvControls() {
  return (
    <>
      <MasterDataCsvDownloadButton
        columns={assetHistoryCsvColumns}
        fileName="asset-history-template.csv"
      />
      <MasterDataCsvImportButton
        action={importAssetHistoryCsvAction}
        fields={{ check_only: "1" }}
        label="Check History CSV"
      />
      <MasterDataCsvImportButton
        action={importAssetHistoryCsvAction}
        label="Upload History CSV"
      />
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" type="button" variant="ghost">
            <CircleHelp data-icon="inline-start" />
            History CSV help
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
          <PopoverHeader>
            <PopoverTitle>Load past purchase dates and renewals</PopoverTitle>
          </PopoverHeader>
          <ol className="flex list-decimal flex-col gap-2 pl-4">
            <li>Download the CSV template.</li>
            <li>
              One row per event. <strong>Event</strong> is{" "}
              <strong>PURCHASE</strong> (sets the unit&apos;s Acquired On) or{" "}
              <strong>RENEWAL</strong> (adds a completed renewal to its Service
              History). <strong>Date</strong> is DD-MM-YYYY.
            </li>
            <li>
              Cost, Vendor, Bill Number and Remark are optional, and only for
              RENEWAL rows.
            </li>
            <li>
              Click <strong>Check History CSV</strong> to see what would be
              saved, then <strong>Upload History CSV</strong> to save it.
            </li>
          </ol>
          <p className="text-muted-foreground">
            Up to 2,000 rows at a time. If any row has an error, nothing is
            saved. Uploading the same file again adds nothing new.
          </p>
        </PopoverContent>
      </Popover>
    </>
  )
}
