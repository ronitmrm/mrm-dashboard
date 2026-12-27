import { productionWeighingTotals, type ProductionWeighing } from "@workspace/db/production-session-domain"

function optionalFiniteNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function productionPieceWeightGrams(row: Record<string, unknown>) {
  const operationWeight = optionalFiniteNumber(row.operationWeight);
  const stageWeight = optionalFiniteNumber(row.stageWeight);
  if (operationWeight !== undefined && operationWeight > 0) return operationWeight;
  return stageWeight !== undefined && stageWeight > 0 ? stageWeight : 0;
}

export const productionCrateWeightOptions = [1.45, 1.1, 0.9] as const

export type WeighingEntry = { crates: Record<string, string>; grossKg: string }
export type WeighingsDraft = { added: ProductionWeighing[]; entry: WeighingEntry }

export const emptyWeighingEntry: WeighingEntry = { crates: {}, grossKg: "" }
export const emptyWeighingsDraft: WeighingsDraft = { added: [], entry: emptyWeighingEntry }

export function crateSummary(crates: ProductionWeighing["crates"]) {
  const counts = new Map<number, number>()
  for (const { count, weightKg } of crates) {
    if (count > 0) counts.set(weightKg, (counts.get(weightKg) ?? 0) + count)
  }
  return [...counts].map(([weightKg, count]) => `${count} × ${weightKg} kg`).join(" + ") || "0"
}

export function savedWeighings(session: Record<string, unknown>): ProductionWeighing[] {
  if (Array.isArray(session.weighings) && session.weighings.length) return session.weighings as ProductionWeighing[]
  const grossWeightKg = optionalFiniteNumber(session.grossWeightKg)
  if (grossWeightKg === undefined) return []
  return [{
    grossWeightKg,
    crates: [{
      count: optionalFiniteNumber(session.crateCount) ?? 0,
      weightKg: optionalFiniteNumber(session.crateWeightKg) ?? 0,
    }],
  }]
}

// The typed weighing counts even when Add was not pressed; half-filled entries block saving.
export function weighingsFromDraft({ added, entry }: WeighingsDraft) {
  const crates = Object.entries(entry.crates).filter(([, count]) => count !== "")
  if (entry.grossKg === "" && !crates.length) return { error: "", weighings: added }
  if (entry.grossKg === "" || !crates.length) {
    return { error: "Enter the gross weight and the crates used. Enter 0 if there were no crates.", weighings: added }
  }
  const weighing = {
    grossWeightKg: Number(entry.grossKg),
    crates: crates.map(([weightKg, count]) => ({ count: Number(count), weightKg: Number(weightKg) })),
  }
  try {
    const { crateTareKg, grossWeightKg } = productionWeighingTotals([weighing])
    if (crateTareKg > grossWeightKg) throw new Error("The crates weigh more than the gross weight. Check the numbers.")
  } catch (reason) {
    return { error: (reason as Error).message, weighings: added }
  }
  return { error: "", weighings: [...added, weighing] }
}

// Kept on this device until the session is saved, so closing the form loses nothing.
const draftKey = (sessionId: string) => `production-session-weighings:${sessionId}`

export function readWeighingsDraft(sessionId: string): WeighingsDraft | null {
  try {
    return JSON.parse(window.localStorage.getItem(draftKey(sessionId)) ?? "null") as WeighingsDraft | null
  } catch {
    return null
  }
}

export function writeWeighingsDraft(sessionId: string, draft: WeighingsDraft | null) {
  try {
    if (draft) window.localStorage.setItem(draftKey(sessionId), JSON.stringify(draft))
    else window.localStorage.removeItem(draftKey(sessionId))
  } catch {
    // Private windows can refuse storage; the open form still holds the entries.
  }
}
