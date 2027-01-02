import type { ComponentProps, ComponentType, ReactNode } from "react"
import type { LucideProps } from "lucide-react"
import Link from "next/link"

import { Button } from "@workspace/ui/components/button"

import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  MetricCard,
  SectionCard,
} from "@workspace/ui/components/card"
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import {
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { cn } from "@workspace/ui/lib/utils"
import { PageActions } from "./page-actions"

import {
  StandardState,
  type StandardStateVariant,
} from "@workspace/ui/components/standard-state"
type PatternIcon = ComponentType<LucideProps>

const summaryNumberFormat = new Intl.NumberFormat("en-IN")

function MetricSummary({
  items,
  scope,
  hideScope = false,
  className,
}: {
  items: readonly Pick<
    ComponentProps<typeof MetricCard>,
    "label" | "value" | "description" | "tone" | "icon" | "action" | "onClick"
  >[]
  scope: string
  /** Keeps the scope for screen readers only. */
  hideScope?: boolean
  className?: string
}) {
  return (
    <section
      aria-label={scope}
      className={cn(
        "top-[var(--header-height,0px)] z-20 grid w-full min-w-0 shrink-0 gap-2 self-start bg-background py-2 sm:sticky pointer-coarse:static",
        className
      )}
      data-slot="metric-summary"
    >
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:max-h-[40dvh] sm:grid-cols-[repeat(auto-fill,min(100%,16rem))] sm:max-lg:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] sm:overflow-auto">
        {items.map((item) => (
          <MetricCard
            {...item}
            className="min-w-0 p-3"
            key={String(item.label)}
            value={
              typeof item.value === "number"
                ? summaryNumberFormat.format(item.value)
                : item.value
            }
          />
        ))}
      </div>
      {hideScope ? null : <p className="text-xs text-muted-foreground">{scope}</p>}
    </section>
  )
}

function PageHeader({
  actions,
  badge,
  className,
  description,
  title,
}: {
  actions?: ReactNode
  badge?: ReactNode
  className?: string
  description?: ReactNode
  icon?: PatternIcon
  title: ReactNode
}) {
  return (
    <>
      <header
        className={cn(
          badge
            ? "flex w-full min-w-0 flex-wrap items-center justify-end gap-2"
            : "sr-only",
          className
        )}
        data-slot="page-header"
      >
        <div className="sr-only">
          <h1>{title}</h1>
          {description ? <p>{description}</p> : null}
        </div>
        {badge ? <div className="mr-auto">{badge}</div> : null}
      </header>
      {actions ? (
        <PageActions>
          <ActionToolbar>{actions}</ActionToolbar>
        </PageActions>
      ) : null}
    </>
  )
}

function ActionToolbar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      aria-label="Page actions"
      className={cn(
        "flex min-h-9 max-w-full min-w-0 shrink-0 flex-wrap items-center justify-end gap-2",
        className
      )}
      data-slot="action-toolbar"
      role="toolbar"
      {...props}
    />
  )
}

/** Pill-style view switch, as used for Job Card sections. Each view is a link, so it works on server pages. */
function ViewTabs({
  active,
  label,
  views,
}: {
  active: string
  label: string
  views: ReadonlyArray<{ count?: number; href: string; key: string; label: string }>
}) {
  return (
    <nav aria-label={label} className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg border bg-muted/30 p-1">
      {views.map((view) => (
        <Button
          aria-current={view.key === active ? "page" : undefined}
          asChild
          className="shrink-0"
          key={view.key}
          size="sm"
          variant={view.key === active ? "default" : "ghost"}
        >
          <Link href={view.href} scroll={false}>
            {view.label}
            {view.count === undefined ? null : (
              <span className="text-xs tabular-nums opacity-80">{view.count}</span>
            )}
          </Link>
        </Button>
      ))}
    </nav>
  )
}

function FormSection({
  children,
  className,
  description,
  title,
  width = "wide",
}: {
  children: ReactNode
  className?: string
  description?: ReactNode
  title: ReactNode
  width?: ComponentProps<typeof SectionCard>["width"]
}) {
  return (
    <SectionCard
      className={className}
      data-slot="form-section"
      size="sm"
      width={width}
    >
      <CardHeader className="border-b">
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </SectionCard>
  )
}

function RecordDetails({
  items,
}: {
  items: readonly { label: string; value: ReactNode }[]
}) {
  return (
    <dl className="grid min-w-0 gap-4 sm:grid-cols-2">
      {items.map((item) => (
        <div className="min-w-0" key={item.label}>
          <dt className="text-sm text-muted-foreground">{item.label}</dt>
          <dd className="break-words whitespace-pre-wrap">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function FormGrid({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "grid w-full max-w-5xl min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3 [&_[data-slot=field]]:gap-1.5",
        className
      )}
      data-slot="form-grid"
      {...props}
    />
  )
}

function StandardDialogContent({
  children,
  description,
  title,
  ...props
}: React.ComponentProps<typeof DialogContent> & {
  description?: ReactNode
  title: ReactNode
}) {
  return (
    <DialogContent {...props}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? (
          <DialogDescription>{description}</DialogDescription>
        ) : null}
      </DialogHeader>
      {children}
    </DialogContent>
  )
}

function StandardDrawerContent({
  children,
  description,
  title,
  ...props
}: React.ComponentProps<typeof SheetContent> & {
  description?: ReactNode
  title: ReactNode
}) {
  return (
    <SheetContent {...props}>
      <SheetHeader>
        <SheetTitle>{title}</SheetTitle>
        {description ? (
          <SheetDescription>{description}</SheetDescription>
        ) : null}
      </SheetHeader>
      {children}
    </SheetContent>
  )
}

export {
  ActionToolbar,
  FormGrid,
  FormSection,
  MetricSummary,
  PageHeader,
  RecordDetails,
  StandardDialogContent,
  StandardDrawerContent,
  StandardState,
  type StandardStateVariant,
  ViewTabs,
}
