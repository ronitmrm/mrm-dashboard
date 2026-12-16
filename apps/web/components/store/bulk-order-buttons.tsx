"use client"

import * as React from "react"

import { Button } from "@workspace/ui/components/button"

/** Ticked request lines go to the Make Purchase Order screen together; Store saves one PO per Supplier. */
export function BulkOrderButtons({ formId }: { formId: string }) {
  const [selectedCount, setSelectedCount] = React.useState(0)

  const orderCheckboxes = React.useCallback(
    () =>
      Array.from(
        document.querySelectorAll<HTMLInputElement>(
          `input[type="checkbox"][name="orderLine"][form="${formId}"]`
        )
      ),
    [formId]
  )
  const sync = React.useCallback(
    () => setSelectedCount(orderCheckboxes().filter((box) => box.checked).length),
    [orderCheckboxes]
  )

  React.useEffect(() => {
    const handleChange = (event: Event) => {
      if (
        event.target instanceof HTMLInputElement &&
        event.target.name === "orderLine"
      )
        sync()
    }
    document.addEventListener("change", handleChange)
    return () => document.removeEventListener("change", handleChange)
  }, [sync])

  return (
    <>
      <Button
        onClick={() => {
          for (const box of orderCheckboxes()) {
            if (!box.closest("tr")?.hidden) box.checked = true
          }
          sync()
        }}
        size="sm"
        title="Tick every request line below that needs ordering, matching the current filters"
        type="button"
        variant="outline"
      >
        Select All to Order
      </Button>
      <Button
        disabled={selectedCount === 0}
        form={formId}
        size="sm"
        type="submit"
      >
        Order Selected ({selectedCount})
      </Button>
    </>
  )
}
