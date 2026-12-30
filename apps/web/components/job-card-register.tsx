"use client"

import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import type { ProductionFloorCode } from "@workspace/db/production-floors"
import { buildJobCardProgress } from "@workspace/db/job-card-progress"
import { formatPlanningFinish } from "@workspace/db/planning-rules"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { SectionCard, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ExternalLink } from "lucide-react"
import Link from "next/link"
import { useCallback, useMemo, useState } from "react"

import { jobCardWorkspaceHref } from "@/lib/unified-navigation"
import { MetricSummary } from "@/components/ui/golden-patterns"

type Row = Record<string, unknown>
const text = (value: unknown) => String(value ?? "").trim()
const first = (row: Row, keys: string[]) => keys.map((key) => text(row[key])).find(Boolean) ?? "-"
const numeric = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0
const jobCardKey = (row: Row) => [
  first(row, ["jcNo", "JobCardNo", "jobCard"]),
  first(row, ["partCode", "itemCode", "PART CODE"]),
].map((value) => value.toUpperCase()).join("|")
const rootJobCard = (row: Row) => text(row.rootJobCardNumber) || first(row, ["jcNo", "JobCardNo", "jobCard"])
const key = (...values: unknown[]) => values.map((value) => text(value).replace(/\s+/g, "").toUpperCase()).join("|")

function jobCardProgress(row: Row) {
  return row.productionProgressPercent == null
    ? null
    : Math.min(Math.max(numeric(row.productionProgressPercent), 0), 100)
}

function jobCardStage(row: Row) {
  if (text(row.status) === "Rejected") return "Rejected — Remake Required"
  const progress = jobCardProgress(row)
  const dispatch = first(row, ["dispatchStatus", "status"]).toLowerCase()
  if (dispatch === "partially dispatched") return "Partially dispatched"
  if (["shifted to dispatch", "dispatched", "dispatch approved"].includes(dispatch)) return "Dispatched"
  if (progress !== null && progress >= 100) return "Production complete"
  if ((progress ?? 0) > 0 || numeric(row.rawRows) > 0 || numeric(row.rawActualQty) > 0 || numeric(row.rawOutputQty) > 0) return "Production"
  if (first(row, ["rmStatus"]).toLowerCase() !== "received") return "Awaiting RM"
  if (["routeStatus", "cycleStatus", "toolingStatus", "machineMasterStatus"].some((key) => text(row[key]).toLowerCase().includes("missing"))) return "Part readiness"
  return "Ready for setup"
}

export function JobCardRegister({
  actionNeededCount,
  finishDateRows,
  floor,
  onOpenMasterReadiness,
  productionRows,
  routeRows,
  rows,
}: {
  actionNeededCount: number
  finishDateRows: Row[]
  floor: ProductionFloorCode
  onOpenMasterReadiness: () => void
  productionRows: Row[]
  routeRows: Row[]
  rows: Row[]
}) {
  // Derive this display metric from established snapshot data, so web and worker
  // releases do not have to introduce new cached fields at the same instant.
  const progressRows = useMemo<Row[]>(() => {
    const goodBySetup = new Map<string, number>()
    for (const row of productionRows) {
      const setupKey = key(row.jobCard, row.partCode, row.setupNo)
      const good = numeric(row.actualQty) || Math.max(numeric(row.outputQty) - numeric(row.rejectQty), 0)
      goodBySetup.set(setupKey, (goodBySetup.get(setupKey) ?? 0) + good)
    }
    // Index routes once; matching every row against every route froze the page.
    const routesByPartOption = new Map<string, Row[]>()
    for (const route of routeRows) {
      const routeKey = key(route.partNo ?? route.partCode, route.optionNumber)
      const routes = routesByPartOption.get(routeKey) ?? []
      routes.push(route)
      routesByPartOption.set(routeKey, routes)
    }
    const executions = rows.map<Row>((row) => {
      const part = first(row, ["partCode", "itemCode", "PART CODE"])
      const jobCard = first(row, ["jcNo", "JobCardNo", "jobCard"])
      const option = first(row, ["optionNumber", "selectedOption"])
      const ordered = numeric(row.orderPcs ?? row.orderedQty ?? row["ORD. PCS."])
      const setups = new Map<string, number>()
      for (const route of routesByPartOption.get(key(part, option)) ?? []) {
        const rawSetup = text(route.setupNo)
        const prefixed = rawSetup.match(/^(\d+)\.(\d+)$/)
        const setup = text(route.displaySetupNo) || (prefixed?.[1] === option ? prefixed[2] : rawSetup)
        if (!setup) continue
        const good = key(setup) === key(row.finalSetupNumber) && row.finalSetupGoodPieces != null
          ? numeric(row.finalSetupGoodPieces)
          : goodBySetup.get(key(jobCard, part, setup))
            ?? goodBySetup.get(key(jobCard, part, rawSetup)) ?? 0
        setups.set(setup, good)
      }
      const progress = buildJobCardProgress(ordered,
        [...setups].map(([setupNumber, goodPieces]) => ({ setupNumber, goodPieces })))
      return {
        ...row,
        productionProgressPercent: progress.completionPercent,
        productionSetupCount: progress.setupCount,
        completedProductionSetupCount: progress.completedSetupCount,
      }
    })
    const families = new Map<string, Row[]>()
    for (const row of executions) {
      const root = rootJobCard(row)
      const family = families.get(root) ?? []
      family.push(row)
      families.set(root, family)
    }
    return [...families.entries()].map(([rootJobCardNumber, family]) => {
      const revisionNumber = Math.max(...family.map(row => numeric(row.revisionNumber)))
      const current = family.filter(row => numeric(row.revisionNumber) === revisionNumber)
      const priority = (row: Row) => jobCardStage(row) === "Awaiting RM" ? 0 : jobCardStage(row) === "Dispatched" ? 2 : 1
      const representative = [...current].sort((left, right) => priority(left) - priority(right))[0]!
      const quantity = current.reduce((sum, row) => sum + numeric(row.orderPcs), 0)
      return { ...representative, rootJobCardNumber, revisionNumber,
        mixedActivities: current.length > 1,
        otherRevisionsActive: family.some(row => numeric(row.revisionNumber) < revisionNumber && !["Dispatched", "Rejected — Remake Required"].includes(jobCardStage(row))),
        revisionLabel: revisionNumber ? `Rev ${revisionNumber}` : "Original",
        revisionCount: new Set(family.map(row => numeric(row.revisionNumber))).size,
        orderPcs: quantity,
        productionProgressPercent: current.some(row => row.productionProgressPercent === null) ? null
          : quantity > 0 ? current.reduce((sum, row) => sum + numeric(row.productionProgressPercent) * numeric(row.orderPcs), 0) / quantity : null,
        productionSetupCount: current.reduce((sum, row) => sum + numeric(row.productionSetupCount), 0),
        completedProductionSetupCount: current.reduce((sum, row) => sum + numeric(row.completedProductionSetupCount), 0),
        finalSetupGoodPieces: current.reduce((sum, row) => sum + numeric(row.finalSetupGoodPieces), 0),
      }
    })
  }, [rows, routeRows, productionRows])
  // null until the table reports its filters; then cards follow the visible rows.
  const [filteredIds, setFilteredIds] = useState<ReadonlySet<string> | null>(null)
  const onFiltered = useCallback((ids: string[]) => setFilteredIds((previous) =>
    previous?.size === ids.length && ids.every((id) => previous.has(id)) ? previous : new Set(ids)), [])
  const visibleRows = filteredIds ? progressRows.filter((row) => filteredIds.has(rootJobCard(row))) : progressRows
  const counts = { awaitingRm: 0, inProduction: 0, productionComplete: 0, dispatched: 0 }
  for (const row of visibleRows) {
    switch (jobCardStage(row)) {
      case "Awaiting RM": counts.awaitingRm++; break
      case "Production complete": counts.productionComplete++; break
      case "Dispatched": counts.dispatched++; break
      default: counts.inProduction++
    }
  }
  const finishDatesByJobCard = new Map(finishDateRows.map((row) => [jobCardKey(row), row]))
  const totalDispatchedPieces = (filteredIds ? rows.filter((row) => filteredIds.has(rootJobCard(row))) : rows).reduce((total, row) => total + numeric(row.dispatchedPieces), 0)
  return (
 <SectionCard>
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Job Card Register</CardTitle>
          </div>
          {actionNeededCount ? <Button variant="outline" onClick={onOpenMasterReadiness}>{actionNeededCount} need master action</Button> : null}
        </div>
      </CardHeader>
      <CardContent>
        <MetricSummary
          className="mb-4"
          scope="Selected production unit · matching table filters"
          items={[
            { label: "Job Cards", value: visibleRows.length, tone: "information" },
            {
              label: "Total Order Pcs",
              value: visibleRows.reduce((total, row) => total + numeric(row.orderPcs), 0),
              description: "pcs · current revision qty",
              tone: "information"
            },
            {
              label: "Awaiting RM",
              value: counts.awaitingRm,
              tone: "warning"
            },
            {
              label: "In Production",
              value: counts.inProduction,
              tone: "information"
            },
            {
              label: "Production Complete",
              value: counts.productionComplete,
              tone: "positive"
            },
            {
              label: "Dispatched",
              value: counts.dispatched,
              tone: "inactive"
            },
            {
              label: "Total Parts Dispatched",
              value: totalDispatchedPieces,
              description: "pcs · recorded partial and full dispatches, all revisions",
              tone: "positive"
            }
          ]}
        />
        <div className="rounded-md border min-w-0">
 <OperationalTable containerClassName="max-h-[70vh]" excelFilters onFilteredRowIdsChange={onFiltered}>
            <TableHeader className="sticky top-0 z-10 bg-background"><TableRow>
              <TableHead data-filterable="true">Job Card</TableHead><TableHead>Part</TableHead><TableHead>Description</TableHead><TableHead>FG PO</TableHead><TableHead>FG PO Date</TableHead><TableHead>RM Received Date</TableHead><TableHead className="text-right">Current Revision Qty</TableHead><TableHead>Current Revision Stage</TableHead><TableHead title="Dispatch date promised for the current Job Card revision, entered in its Delivery tab">Committed Dispatch Date</TableHead><TableHead title="Immutable first valid forecast linked to the first RM receipt; legacy unavailable values are not guessed">Planned Finish Date</TableHead><TableHead title="Latest completion forecast across all route setups; updates after planning recalculates">Current Estimated Finish</TableHead><TableHead title="Recorded Item Complete date of the final route setup">Actual Finish Date</TableHead><TableHead title="Date of the latest recorded dispatch of this Job Card">Dispatch Date</TableHead><TableHead>Production Progress / Outcome</TableHead><TableHead>Route</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>{progressRows.length ? progressRows.map((row) => {
              const jobCard = rootJobCard(row)
              const href = jobCardWorkspaceHref(jobCard, floor)
              const progress = jobCardProgress(row)
              const setupCount = numeric(row.productionSetupCount)
              const completedSetups = numeric(row.completedProductionSetupCount)
              const stage = jobCardStage(row)
              const dispatched = stage === "Dispatched"
              const partiallyDispatched = stage === "Partially dispatched"
              const ordered = numeric(row.orderPcs ?? row.orderedQty ?? row["ORD. PCS."])
              const finished = numeric(row.finalSetupGoodPieces)
              const short = Math.max(ordered - finished, 0)
              const finishDates = finishDatesByJobCard.get(jobCardKey(row))
              const plannedFinish = formatCalendarDate(finishDates?.plannedDispatchDateAtRmReceipt)
              const actualFinish = formatCalendarDate(finishDates?.actualFinishDate)
              const dispatchDate = formatCalendarDate(finishDates?.dispatchedDate)
              return <TableRow key={jobCard} data-row-id={jobCard}>
                <TableCell><Link className="font-semibold text-primary hover:underline" href={href}>{jobCard}</Link><div className="text-xs text-muted-foreground">{text(row.revisionLabel)}{numeric(row.revisionCount) > 1 ? ` · ${row.revisionCount} revisions` : ""}</div>{row.otherRevisionsActive ? <StatusBadge tone="information" value="Other revisions have open work" /> : null}</TableCell>
                <TableCell>{first(row, ["partCode", "itemCode", "PART CODE"])}</TableCell>
                <TableCell className="max-w-72 truncate">{first(row, ["description", "DESCRIPTION"])}</TableCell>
                <TableCell>{first(row, ["fgPoNo", "FG PO NO."])}</TableCell>
                <TableCell>{formatCalendarDate(first(row, ["poDate", "PO DATE"]))}</TableCell>
                <TableCell>{formatCalendarDate(first(finishDates ?? {}, ["rmReceivedDate"]))}</TableCell>
                <TableCell className="text-right tabular-nums">{first(row, ["orderPcs", "orderedQty", "ORD. PCS."])}</TableCell>
                <TableCell>{stage}</TableCell>
                <TableCell>{row.mixedActivities ? "Select activity in details" : formatCalendarDate(text(row.committedDispatchDate)) || <span className="text-muted-foreground">Not set</span>}</TableCell>
                <TableCell>{row.mixedActivities ? "Select activity in details" : plannedFinish || <span className="text-muted-foreground">Not recorded</span>}</TableCell>
                <TableCell>{row.mixedActivities ? "Select activity in details" : formatPlanningFinish(formatCalendarDate(finishDates?.currentProbableDispatchDate), finishDates?.currentProbableDispatchWorkingHours)}</TableCell>
                <TableCell>{row.mixedActivities ? "Select activity in details" : actualFinish || <span className="text-muted-foreground">{dispatched || stage === "Production complete" ? "Not recorded" : "-"}</span>}</TableCell>
                <TableCell>{row.mixedActivities ? "Select activity in details" : dispatchDate || <span className="text-muted-foreground">{dispatched || partiallyDispatched ? "Not recorded" : "-"}</span>}</TableCell>
                <TableCell className="min-w-48">
                  {dispatched ? (
                    <div className="space-y-1.5 py-1">
                      <div className="text-sm font-semibold tabular-nums">{finished.toLocaleString("en-IN")}{ordered > 0 ? ` / ${ordered.toLocaleString("en-IN")}` : ""} pcs</div>
                      <div className="text-xs text-muted-foreground">Finished good{ordered > 0 ? " / ordered" : ""}</div>
                      {ordered > 0 ? <StatusBadge
                        value={short > 0 ? `${short.toLocaleString("en-IN")} pcs short of order` : finished > ordered ? `${(finished - ordered).toLocaleString("en-IN")} pcs above order` : "Order quantity met"}
                        tone={short > 0 ? "warning" : finished > ordered ? "information" : "positive"}
                      /> : null}
                    </div>
                  ) : progress === null ? <span className="text-xs text-muted-foreground">Progress unavailable</span> : (
                    <div className="space-y-1.5 py-1" title="Each route setup contributes an equal share of overall progress">
                      {partiallyDispatched ? <div className="text-xs font-medium tabular-nums">
                        {numeric(row.dispatchedPieces).toLocaleString("en-IN")} pcs dispatched · {numeric(row.dispatchAvailablePieces).toLocaleString("en-IN")} ready to dispatch
                      </div> : null}
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-semibold tabular-nums">{progress.toFixed(1)}%</span>
                        <span className="text-xs text-muted-foreground">overall</span>
                      </div>
                      <div role="progressbar" aria-label={`${jobCard} overall production progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={`${progress.toFixed(1)}% overall; ${completedSetups} of ${setupCount} setups complete`} className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-[var(--color-info)] data-[complete=true]:bg-[var(--color-positive)]" data-complete={progress >= 100} style={{ width: `${progress}%` }} />
                      </div>
                      <div className="text-xs text-muted-foreground tabular-nums">{completedSetups}/{setupCount} setups complete</div>
                    </div>
                  )}
                </TableCell>
                <TableCell>{row.mixedActivities ? "Multiple activities" : first(row, ["optionNumber", "selectedOption", "routeStatus"])}</TableCell>
                <TableCell><Button asChild size="sm" variant="outline"><Link href={href}>Open <ExternalLink /></Link></Button></TableCell>
              </TableRow>
            }) : <TableRow><TableCell colSpan={16} className="py-10 text-center text-muted-foreground">No Job Cards match this search.</TableCell></TableRow>}</TableBody>
 </OperationalTable>
        </div>
      </CardContent>
 </SectionCard>
  )
}
