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
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Textarea } from "@workspace/ui/components/textarea"

import { cancelNewItemRequestAction } from "@/app/store/actions"

/** Cancel a pending New Item Request that was sent by mistake. */
export function CancelNewItemRequestDialog({
  assetName,
  requestId,
  requestNumber,
}: {
  assetName: string
  requestId: string
  requestNumber: string
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" type="button" variant="outline">Cancel Request</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel {requestNumber}</DialogTitle>
          <DialogDescription>
            {assetName} · The request moves to Completed as Cancelled, with your reason.
          </DialogDescription>
        </DialogHeader>
        <form action={cancelNewItemRequestAction} className="grid gap-5">
          <input name="code_request_id" type="hidden" value={requestId} />
          <Field>
            <FieldLabel htmlFor={`cancel-request-reason-${requestId}`}>Reason</FieldLabel>
            <Textarea id={`cancel-request-reason-${requestId}`} name="reason" required />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">Keep Request</Button>
            </DialogClose>
            <Button type="submit" variant="destructive">Cancel Request</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
