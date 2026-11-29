import { importStoreStorageLocationsAction } from "@/app/department-store/actions"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"

export function StoreLocationCsvControls({
  canEdit,
  storeCode,
}: {
  canEdit: boolean
  storeCode: string
}) {
  return (
    <>
      <DataDownloadButton
        href={`/api/store/storage-locations?store=${encodeURIComponent(storeCode)}`}
        label="Download Location CSV"
      />
      {canEdit ? (
        <MasterDataCsvImportButton
          action={importStoreStorageLocationsAction}
          fields={{ store_code: storeCode }}
          label="Upload Locations CSV"
          successMessage="Location assignments saved."
        />
      ) : null}
    </>
  )
}
