import Link from "next/link"
import { ChevronDown } from "lucide-react"
import { Button } from "@workspace/ui/components/button"
import { Popover, PopoverContent, PopoverTrigger } from "@workspace/ui/components/popover"

/** One toolbar button that opens a short list of related tasks. */
export function StoreActionMenu({
  active = false,
  items,
  label,
  size = "sm",
}: {
  active?: boolean
  items: ReadonlyArray<{ href: string; label: string }>
  label: string
  size?: "sm" | "default"
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size={size} type="button" variant={active ? "default" : "outline"}>
          {label}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-64 gap-1 p-1">
        {items.map((item) => (
          <Button asChild className="justify-start" key={item.href} size="sm" variant="ghost">
            <Link href={item.href}>{item.label}</Link>
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
