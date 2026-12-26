import { isWholeNumberUnit } from "@workspace/db/store-quantity"
import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@workspace/ui/components/dialog"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { Textarea } from "@workspace/ui/components/textarea"

import { cancelPurchaseOrderLineAction } from "@/app/store/actions"
import { StoreQuantityInput } from "./store-quantity-input"

/** Cancel part or all of a Purchase Order line that is still waiting to be received. */
export function CancelPurchaseOrderLineDialog({
  lineId,
  orderNumber,
  remainingQuantity,
  serialized,
  typeCode,
  unit,
}: {
  lineId: string
  orderNumber: string
  remainingQuantity: string
  serialized: boolean
  typeCode: string
  unit: string
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">Cancel Line</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel {typeCode}</DialogTitle>
          <DialogDescription>
            {orderNumber} · {remainingQuantity} {unit} still to be received. Cancel all of it or
            only part. The rest stays pending.
          </DialogDescription>
        </DialogHeader>
        <form action={cancelPurchaseOrderLineAction} className="grid gap-5">
          <input name="purchase_order_line_id" type="hidden" value={lineId} />
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`cancel-quantity-${lineId}`}>Quantity to cancel</FieldLabel>
              <StoreQuantityInput
                defaultValue={remainingQuantity}
                id={`cancel-quantity-${lineId}`}
                max={remainingQuantity}
                name="quantity"
                required
                whole={serialized || isWholeNumberUnit(unit)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`cancel-party-${lineId}`}>Cancelled by</FieldLabel>
              <NativeSelect defaultValue="" id={`cancel-party-${lineId}`} name="party" required>
                <NativeSelectOption value="">Select</NativeSelectOption>
                <NativeSelectOption value="SUPPLIER">Supplier</NativeSelectOption>
                <NativeSelectOption value="COMPANY">Us (MRMPL)</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor={`cancel-reason-${lineId}`}>Reason</FieldLabel>
              <Textarea id={`cancel-reason-${lineId}`} name="reason" required />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">Keep Line</Button>
            </DialogClose>
            <Button type="submit" variant="destructive">Cancel Quantity</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
