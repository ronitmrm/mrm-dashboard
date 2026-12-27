"use client"

import {
  calculateProductionSessionOutput,
  productionWeighingTotals,
} from "@workspace/db/production-session-domain"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Plus, Trash2 } from "lucide-react"

import {
  crateSummary,
  emptyWeighingEntry,
  productionCrateWeightOptions,
  weighingsFromDraft,
  type WeighingsDraft,
} from "@/lib/production-session-entry"

export function WeighingsField({ draft, pieceWeightGrams, onChange }: {
  draft: WeighingsDraft
  // Left out where pieces are not counted, such as RM receipts.
  pieceWeightGrams?: number
  onChange: (draft: WeighingsDraft) => void
}) {
  const { added, entry } = draft
  const { error, weighings } = weighingsFromDraft(draft)
  const totals = productionWeighingTotals(weighings)
  const output = weighings.length && pieceWeightGrams
    ? calculateProductionSessionOutput({
        crateCount: 1,
        crateWeightKg: totals.crateTareKg,
        grossWeightKg: totals.grossWeightKg,
        measurementMethod: "weight",
        pieceWeightGrams,
        rejectedPieces: 0,
      })
    : null
  const typed = weighings.length > added.length
  return <div className="grid gap-3">
    {added.length ? <ul className="divide-y rounded-md border text-sm">
      {added.map((weighing, index) => <li key={index} className="flex items-center gap-3 px-3 py-1">
        <span className="min-w-0 flex-1 tabular-nums"><b>{index + 1}.</b> {weighing.grossWeightKg} kg · Crates: {crateSummary(weighing.crates)}</span>
        <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={`Remove weighing ${index + 1}`} onClick={() => onChange({ ...draft, added: added.filter((_, row) => row !== index) })}><Trash2 /></Button>
      </li>)}
    </ul> : null}
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium"><span>Gross weight incl. crates (kg)</span>
        <Input inputMode="decimal" type="number" min="0" step="0.001" value={entry.grossKg} onChange={(event) => onChange({ ...draft, entry: { ...entry, grossKg: event.target.value } })} />
      </label>
      {productionCrateWeightOptions.map((size) => <label key={size} className="grid min-w-0 gap-1.5 text-sm font-medium"><span>{size} kg crates used</span>
        <Input inputMode="numeric" type="number" min="0" step="1" value={entry.crates[size] ?? ""} onChange={(event) => onChange({ ...draft, entry: { ...entry, crates: { ...entry.crates, [size]: event.target.value } } })} />
      </label>)}
    </div>
    {error ? <p role="status" className="text-sm text-destructive">{error}</p> : null}
    <Button type="button" variant="outline" className="h-11" disabled={!typed} onClick={() => onChange({ added: weighings, entry: emptyWeighingEntry })}><Plus />Add this weight and weigh more</Button>
    {weighings.length ? <div role="status" className="grid grid-cols-2 gap-3 rounded-md bg-muted p-3 text-sm tabular-nums sm:grid-cols-4">
      <div>Total gross<br /><b>{totals.grossWeightKg} kg</b></div>
      <div>Less crates ({totals.crateCount})<br /><b>{totals.crateTareKg} kg</b></div>
      <div>Net weight<br /><b>{totals.netWeightKg} kg</b></div>
      {output ? <div>Total pieces<br /><b>{output.totalPieces}</b></div> : null}
    </div> : null}
  </div>
}
