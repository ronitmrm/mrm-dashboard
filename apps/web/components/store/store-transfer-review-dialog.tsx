import type { ComponentProps } from "react"

import { StandardDialogContent } from "@/components/ui/golden-patterns"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogTrigger } from "@workspace/ui/components/dialog"
import { StoreTransferConfirmation } from "./store-transfer-confirmation"

type Confirmation = ComponentProps<typeof StoreTransferConfirmation>

export type StoreTransferReviewGroup = Pick<
  Confirmation,
  "choices" | "destinationStoreCode" | "destinationStoreName" | "lines"
> & {
  requestedBy: string
  requestNumber: string
}

export function StoreTransferReviewDialog({
  action,
  group,
  storageLocations,
}: Pick<Confirmation, "action" | "storageLocations"> & {
  group: StoreTransferReviewGroup
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          aria-label={`Review units for ${group.requestNumber}`}
        >
          Review Units
        </Button>
      </DialogTrigger>
      <StandardDialogContent
        className="max-w-6xl"
        title={`Review ${group.requestNumber}`}
        description={`${group.destinationStoreName} · ${group.lines.length} ${group.lines.length === 1 ? "unit" : "units"} · requested by ${group.requestedBy}`}
      >
        <StoreTransferConfirmation
          action={action}
          choices={group.choices}
          destinationStoreCode={group.destinationStoreCode}
          destinationStoreName={group.destinationStoreName}
          lines={group.lines}
          storageLocations={storageLocations}
        />
      </StandardDialogContent>
    </Dialog>
  )
}
