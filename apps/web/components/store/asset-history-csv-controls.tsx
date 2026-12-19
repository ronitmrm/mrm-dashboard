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
        label="Download History Template"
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
    </>
  )
}
