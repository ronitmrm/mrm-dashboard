import * as React from "react"

import { CalendarInput } from "@workspace/ui/components/calendar-input"
import { cn } from "@workspace/ui/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  const inputProps = {
    "data-slot": "input",
    className: cn(
        "h-10 pointer-coarse:min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-base shadow-none transition-[color,box-shadow,background-color,border-color] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:border-primary/45 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/20 dark:hover:border-primary/60 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      ),
    ...props,
  }
  if (type === "date" || type === "datetime-local") return <CalendarInput type={type === "date" ? "date" : "datetime-local"} {...inputProps} />
  return <input type={type} {...inputProps} />
}

export { Input }
