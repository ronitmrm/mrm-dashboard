"use client"

import { ChevronDown, ImageIcon, Info, Search, X } from "lucide-react"
import Image from "next/image"
import { useCallback, useMemo, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
import {
  Field,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip"

import {
  type PermissionAccessLevel,
  type PermissionAccessAction,
  type PermissionAccessRow,
  type PermissionOption,
  configuredPermissionCount,
  hiddenPermissionKeys,
  normalizePermissionKeys,
  permissionAccessLevelForKeys,
  permissionAccessPageLabels,
  permissionAccessRows,
  permissionAccessSummary,
  permissionKeysForActionToggle,
  permissionKeysForPreset,
} from "./permission-access"
import { permissionPreview, permissionRowPreview } from "./permission-preview"
import {
  apiOnlyPermissionKeys,
  nonVisualPermissionKeys,
} from "../../../lib/auth/page-access-catalog"

const accessLevelLabels = {
  none: "No Access",
  view: "View Only",
  full: "Full Access",
  custom: "Custom",
} as const satisfies Record<PermissionAccessLevel, string>
const bulkLevels = ["none", "view", "full"] as const
const presets = [...bulkLevels, "custom"] as const

export function PermissionSelector({
  copyFromRoles = [],
  initialPermissionKeys = [],
  permissions,
}: {
  /** Existing roles a new role can start from. */
  copyFromRoles?: readonly {
    key: string
    name: string
    permissionKeys: readonly string[]
  }[]
  initialPermissionKeys?: readonly string[]
  permissions: readonly PermissionOption[]
}) {
  const [query, setQuery] = useState("")
  const [onlyGranted, setOnlyGranted] = useState(false)
  const [columnFiltered, setColumnFiltered] = useState(false)
  // Filters use the access a row had when its menu opened, so the row does not
  // disappear while its access is still being chosen.
  const [openRow, setOpenRow] = useState<{
    id: string
    level: PermissionAccessLevel
  } | null>(null)
  const rows = useMemo(
    () =>
      permissionAccessRows(permissions).map((row) => ({
        ...row,
        pages: permissionAccessPageLabels(row),
      })),
    [permissions]
  )
  const editableOrHiddenKeys = useMemo(
    () =>
      new Set([
        ...rows.flatMap((row) => row.fullPermissionKeys),
        ...hiddenPermissionKeys,
      ]),
    [rows]
  )
  const [permissionKeys, setPermissionKeys] = useState<string[]>(() =>
    initialPermissionKeys.filter((key) => editableOrHiddenKeys.has(key)).sort()
  )
  const normalizedQuery = query.trim().toLowerCase()
  const retainedPermissionKeys = initialPermissionKeys.filter((key) =>
    nonVisualPermissionKeys.has(key)
  )
  const filterLevel = (row: PermissionAccessRow) =>
    openRow?.id === row.id
      ? openRow.level
      : permissionAccessLevelForKeys(row, permissionKeys)
  const visibleRows = rows.filter(
    (row) =>
      (!onlyGranted || filterLevel(row) !== "none") &&
      (!normalizedQuery ||
      row.module.toLowerCase().includes(normalizedQuery) ||
      row.submodule.toLowerCase().includes(normalizedQuery) ||
      row.pages.some((page) => page.toLowerCase().includes(normalizedQuery)) ||
      row.label.toLowerCase().includes(normalizedQuery) ||
      row.actions.some((action) =>
        action.label.toLowerCase().includes(normalizedQuery)
      ) ||
      row.fullPermissionKeys.some((key) =>
        key.toLowerCase().includes(normalizedQuery)
      ))
  )
  const narrowed = Boolean(normalizedQuery) || columnFiltered
  const registeredKeys = new Set(permissions.map(({ key }) => key))
  // Normalizing adds legacy companion keys; submit only ones that exist.
  const selectedPermissionKeys = normalizePermissionKeys([
    ...permissionKeys,
    ...retainedPermissionKeys,
  ]).filter((key) => registeredKeys.has(key))
  const configuredCount = configuredPermissionCount(rows, permissionKeys)

  const onFilteredRowCountChange = useCallback(
    (shown: number, total: number) => setColumnFiltered(shown < total),
    []
  )

  function setAccess(id: string, level: PermissionAccessLevel) {
    const row = rows.find((candidate) => candidate.id === id)
    if (!row) return
    setPermissionKeys((current) => permissionKeysForPreset(row, current, level))
  }

  function setAccessForVisibleRows(level: PermissionAccessLevel) {
    // Column filters hide rows in the DOM; change only rows still on screen.
    const shownRows = visibleRows.filter(
      (row) =>
        !document.querySelector<HTMLTableRowElement>(
          `tr[data-permission-row="${CSS.escape(row.id)}"]`
        )?.hidden
    )
    setPermissionKeys((current) =>
      shownRows.reduce<string[]>(
        (keys, row) =>
          // View Only falls back to No Access on rows that have no View.
          permissionKeysForPreset(
            row,
            keys,
            level === "view" && !row.readPermissionKeys.length ? "none" : level
          ),
        current
      )
    )
  }

  function toggleAction(
    row: (typeof rows)[number],
    action: (typeof row.actions)[number]
  ) {
    setPermissionKeys((current) =>
      permissionKeysForActionToggle(row, current, action)
    )
  }

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={0}>
      <FieldSet className="min-w-0 gap-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FieldLegend className="mb-0">Access</FieldLegend>
          <Badge variant="secondary">{configuredCount} given</Badge>
        </div>

        {selectedPermissionKeys.map((key) => (
          <input key={key} name="permissionKeys" type="hidden" value={key} />
        ))}

        {copyFromRoles.length ? (
          <Field className="max-w-sm">
            <FieldLabel htmlFor="copy-role-permissions">
              Start From An Existing Role
            </FieldLabel>
            <NativeSelect
              defaultValue=""
              id="copy-role-permissions"
              onChange={(event) => {
                const role = copyFromRoles.find(
                  ({ key }) => key === event.target.value
                )
                if (role) {
                  setPermissionKeys(
                    role.permissionKeys
                      .filter((key) => editableOrHiddenKeys.has(key))
                      .sort()
                  )
                }
              }}
            >
              <NativeSelectOption value="">Start empty</NativeSelectOption>
              {copyFromRoles.map(({ key, name }) => (
                <NativeSelectOption key={key} value={key}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search access"
              className="pl-9"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search, for example Design or Store"
              value={query}
            />
          </div>
          {query ? (
            <Button
              onClick={() => setQuery("")}
              type="button"
              variant="outline"
            >
              <X /> Clear
            </Button>
          ) : null}
          <Field className="w-auto" orientation="horizontal">
            <Checkbox
              checked={onlyGranted}
              id="only-granted-permissions"
              onCheckedChange={(checked) => setOnlyGranted(checked === true)}
            />
            <FieldLabel htmlFor="only-granted-permissions">
              Show only given access
            </FieldLabel>
          </Field>
        </div>

        {narrowed && visibleRows.length ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">
              Set every row shown below to:
            </span>
            {bulkLevels.map((level) => (
              <Button
                key={level}
                onClick={() => setAccessForVisibleRows(level)}
                size="sm"
                type="button"
                variant="outline"
              >
                {accessLevelLabels[level]}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="min-w-0 rounded-lg border">
          <OperationalTable
            className="min-w-[60rem] table-fixed"
            containerClassName="max-h-[min(34rem,calc(100svh-16rem))]"
            filterStorageKey="access-administration-permissions"
            onFilteredRowCountChange={onFilteredRowCountChange}
          >
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-[15%]">Module</TableHead>
                <TableHead className="w-[17%]">Sub Module</TableHead>
                <TableHead className="w-[20%]">Screen</TableHead>
                <TableHead>Permission</TableHead>
                <TableHead className="w-28">Preview</TableHead>
                <TableHead className="sticky right-0 w-48 bg-muted">
                  Access
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.length ? (
                visibleRows.map((row) => (
                  <TableRow data-permission-row={row.id} key={row.id}>
                    <TableCell
                      className="wrap-anywhere whitespace-normal text-muted-foreground capitalize"
                      data-filter-values={JSON.stringify(
                        row.module.split(" / ")
                      )}
                    >
                      {row.module}
                    </TableCell>
                    <TableCell className="wrap-anywhere whitespace-normal">
                      {row.submodule}
                    </TableCell>
                    <TableCell
                      className="wrap-anywhere whitespace-normal"
                      data-filter-values={JSON.stringify(row.pages)}
                    >
                      {row.pages.join(" / ")}
                    </TableCell>
                    <TableCell className="font-medium wrap-anywhere whitespace-normal">
                      {row.kind === "page" ? `Open ${row.label}` : row.label}
                    </TableCell>
                    <TableCell>
                      <ScreenPreview
                        label={row.label}
                        location={`${row.module} / ${row.submodule}`}
                        preview={permissionRowPreview(row)}
                      />
                    </TableCell>
                    <TableCell
                      className="sticky right-0 bg-card"
                      data-filter-value={accessLevelLabels[filterLevel(row)]}
                    >
                      <AccessChip
                        onActionToggle={(action) => toggleAction(row, action)}
                        onOpenChange={(open) =>
                          setOpenRow(
                            open ? { id: row.id, level: filterLevel(row) } : null
                          )
                        }
                        onPresetChange={(level) => setAccess(row.id, level)}
                        permissionKeys={permissionKeys}
                        row={row}
                      />
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    className="h-24 text-center text-muted-foreground"
                    colSpan={6}
                  >
                    No Pages Or Tasks Match This Search.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </OperationalTable>
        </div>
      </FieldSet>
    </TooltipProvider>
  )
}

export function ScreenPreview({
  label,
  location,
  preview,
}: {
  label: string
  location: string
  preview: ReturnType<typeof permissionPreview>
}) {
  if (!preview) {
    return (
      <Button disabled size="sm" type="button" variant="ghost">
        No screen
      </Button>
    )
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          aria-label={`Preview ${label}`}
          size="sm"
          type="button"
          variant="ghost"
        >
          <ImageIcon /> Preview
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(52rem,calc(100vw-2rem))] gap-2 p-2"
        side="left"
      >
        <PreviewImage
          href={preview.href}
          label={label}
          location={location}
          src={preview.src}
        />
      </PopoverContent>
    </Popover>
  )
}

function PreviewImage({
  href,
  label,
  location,
  src,
}: {
  href: string
  label: string
  location: string
  src: string
}) {
  const [missing, setMissing] = useState(false)
  return (
    <>
      {missing ? (
        <div className="grid place-items-center gap-2 rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          No picture of this screen yet.
          <Button asChild size="sm" variant="outline">
            <a href={href} rel="noreferrer" target="_blank">
              Open The Screen In A New Tab
            </a>
          </Button>
        </div>
      ) : null}
      <Image
        hidden={missing}
        onError={() => setMissing(true)}
        alt={`${label} in ${location}`}
        className="mx-auto h-auto max-h-[min(70vh,40rem)] w-auto max-w-full rounded-md border object-contain object-top"
        height={900}
        src={src}
        unoptimized
        width={1136}
      />
      <p className="px-1 text-xs leading-relaxed">
        <span className="font-semibold">{label}</span>
        <span className="text-muted-foreground"> · {location}</span>
      </p>
    </>
  )
}

function PermissionPreviewLabel({
  label,
  location,
  noScreen = false,
  onClick,
  preview,
}: {
  label: string
  location: string
  noScreen?: boolean
  onClick?: () => void
  preview: ReturnType<typeof permissionPreview>
}) {
  if (!preview) {
    if (!noScreen) return <span className="font-medium">{label}</span>
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={`${label}: no in-app screen`}
            className="inline-flex cursor-help items-center gap-1.5 text-left font-medium underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={onClick}
            type="button"
          >
            {label}
            <Info
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </button>
        </TooltipTrigger>
        <TooltipContent
          className="max-w-xs rounded-lg border bg-card p-3 text-sm text-card-foreground shadow-xl"
          side="left"
        >
          This permission protects a server action. The app has no screen or
          button to show for it.
        </TooltipContent>
      </Tooltip>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={
            onClick ? `Toggle ${label}; hover for preview` : `Preview ${label}`
          }
          className="inline-flex cursor-help items-center gap-1.5 text-left font-medium underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={onClick}
          type="button"
        >
          {label}
          <ImageIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </button>
      </TooltipTrigger>
      <TooltipContent
        className="w-[min(52rem,calc(100vw-2rem))] max-w-none flex-col items-stretch gap-2 rounded-lg border bg-card p-2 text-card-foreground shadow-xl"
        side="left"
        sideOffset={8}
      >
        <PreviewImage
          href={preview.href}
          label={label}
          location={location}
          src={preview.src}
        />
      </TooltipContent>
    </Tooltip>
  )
}

function AccessChip({
  onActionToggle,
  onOpenChange,
  onPresetChange,
  permissionKeys,
  row,
}: {
  onActionToggle: (action: PermissionAccessAction) => void
  onOpenChange: (open: boolean) => void
  onPresetChange: (level: PermissionAccessLevel) => void
  permissionKeys: readonly string[]
  row: PermissionAccessRow
}) {
  const level = permissionAccessLevelForKeys(row, permissionKeys)
  const summary = permissionAccessSummary(row, permissionKeys)
  const granted = new Set(permissionKeys)

  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          aria-label={`${row.label} access: ${summary}`}
          className="h-8 w-full min-w-0 justify-between rounded-full px-3 text-xs font-medium"
          size="sm"
          type="button"
          variant={level === "none" ? "outline" : "secondary"}
        >
          <span className="min-w-0 truncate">{summary}</span>
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3 p-3">
        <p className="font-semibold">{row.label}</p>
        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((preset) => (
            <Button
              aria-pressed={level === preset}
              className="justify-start"
              disabled={
                preset === "view" && row.readPermissionKeys.length === 0
              }
              key={preset}
              onClick={() => onPresetChange(preset)}
              size="sm"
              type="button"
              variant={level === preset ? "secondary" : "ghost"}
            >
              {accessLevelLabels[preset]}
            </Button>
          ))}
        </div>
        <div className="border-t pt-3">
          <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Or choose single buttons
          </p>
          <div className="grid gap-2.5">
            {row.actions.map((action) => {
              const checked = action.permissionKeys.every((key) =>
                granted.has(key)
              )
              return (
                <div
                  className="flex items-center gap-2.5 text-sm"
                  key={`${row.id}:${action.label}`}
                >
                  <Checkbox
                    aria-label={action.label}
                    checked={checked}
                    onCheckedChange={() => onActionToggle(action)}
                  />
                  <PermissionPreviewLabel
                    label={action.label}
                    location={`${row.module} / ${row.submodule} / ${row.label}`}
                    noScreen={action.permissionKeys.every((key) =>
                      apiOnlyPermissionKeys.has(key)
                    )}
                    onClick={() => onActionToggle(action)}
                    preview={permissionPreview(row, action)}
                  />
                </div>
              )
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
