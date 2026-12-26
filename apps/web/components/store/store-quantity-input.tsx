"use client"

import { Input } from "@workspace/ui/components/input"

/** Store quantity box: counted items take whole numbers only, measured ones up to three decimals. */
export function StoreQuantityInput({ whole, ...props }: Omit<
  React.ComponentProps<typeof Input>, "min" | "onWheel" | "step" | "type"
> & { whole: boolean }) {
  return <Input
    {...props}
    min={whole ? "1" : "0.001"}
    // Scrolling the page over a focused number box must not change the typed quantity.
    onWheel={(event) => event.currentTarget.blur()}
    step={whole ? "1" : "0.001"}
    type="number"
  />
}
