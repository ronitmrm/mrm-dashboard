import { CircleHelp } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@workspace/ui/components/popover"

import { importVendorMovementsAction } from "@/app/department-store/actions"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"

export function StoreVendorCsvControls({ storeCode }: { storeCode: string }) {
  return (
    <>
      <DataDownloadButton
        href={`/api/store/vendor-movements?store=${encodeURIComponent(storeCode)}`}
        label="Download Vendor CSV"
      />
      <MasterDataCsvImportButton
        action={importVendorMovementsAction}
        fields={{ store_code: storeCode }}
        label="Upload Vendor CSV"
        successMessage="Vendor movements saved."
      />
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" type="button" variant="ghost">
            <CircleHelp data-icon="inline-start" />
            Vendor CSV help
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
          <PopoverHeader>
            <PopoverTitle>Send or receive many Unit IDs</PopoverTitle>
          </PopoverHeader>
          <ol className="flex list-decimal flex-col gap-2 pl-4">
            <li>Download the CSV of Unit IDs this Store is responsible for.</li>
            <li>
              To send a Unit ID, enter the vendor&apos;s code from the Vendor
              master in <strong>vendor_code</strong>. To receive it back, write{" "}
              <strong>RETURN</strong>.
            </li>
            <li>
              Write the work to be done in <strong>note</strong>; it is printed
              on the challan. Leave rows you don&apos;t want to change blank,
              save as CSV, then upload.
            </li>
            <li>
              Challan numbers are made by the software, one per vendor. Open
              them from <strong>Challans</strong> in the Store menu.
            </li>
          </ol>
          <p className="text-muted-foreground">
            Upload up to 500 filled rows at a time. If any row has an error,
            nothing is moved.
          </p>
        </PopoverContent>
      </Popover>
    </>
  )
}
