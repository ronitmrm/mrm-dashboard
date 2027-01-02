"use client"

import { useState, type ReactNode } from "react"
import { Button } from "@workspace/ui/components/button"

/** Keeps a seldom used form closed behind its button. */
export function RevealForm({ children, label }: { children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false)
  return open
    ? children
    : <Button onClick={() => setOpen(true)} type="button" variant="destructive">{label}</Button>
}
