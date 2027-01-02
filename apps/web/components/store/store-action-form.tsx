"use client"

import { startTransition, useActionState } from "react"

type ActionResult = { error: string } | void

/** Shows why a Store action was refused, on the same form and with the entries kept. */
export function StoreActionForm({ action, children, ...props }: Omit<React.ComponentProps<"form">, "action" | "onSubmit"> & {
  action: (data: FormData) => Promise<ActionResult>
}) {
  const [result, dispatch, pending] = useActionState(
    (_previous: ActionResult, data: FormData) => action(data),
    undefined
  )
  return (
    <form
      {...props}
      onSubmit={(event) => {
        // Submitting through `action` would clear the form even when it is refused.
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        startTransition(() => dispatch(data))
      }}
    >
      <fieldset aria-busy={pending} className="contents" disabled={pending}>{children}</fieldset>
      {result?.error && !pending ? <p className="text-sm text-destructive" role="alert">{result.error}</p> : null}
    </form>
  )
}
