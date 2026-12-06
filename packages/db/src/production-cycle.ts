export function isBlastingMachine(machineType: unknown) {
  return /\bblasting\s+machine\b/i.test(String(machineType ?? ""))
}

/** A user-fixable cycle master input problem; the API shows its message. */
export class CycleStandardInputError extends Error {
  readonly status = 400
}

export function weightBatchCycleTimeSeconds(input: {
  batchWeightKg: unknown
  batchTimeMinutes: unknown
  pieceWeightGrams: unknown
}) {
  const batchWeightKg = Number(input.batchWeightKg)
  const batchTimeMinutes = Number(input.batchTimeMinutes)
  const pieceWeightGrams = Number(input.pieceWeightGrams)
  if (!Number.isFinite(batchWeightKg) || batchWeightKg <= 0) {
    throw new CycleStandardInputError("Batch weight (kg) must be greater than zero.")
  }
  if (!Number.isFinite(batchTimeMinutes) || batchTimeMinutes <= 0) {
    throw new CycleStandardInputError("Batch time (minutes) must be greater than zero.")
  }
  if (!Number.isFinite(pieceWeightGrams) || pieceWeightGrams <= 0) {
    throw new CycleStandardInputError("Stage Weight in Route Master must be greater than zero.")
  }
  return batchTimeMinutes * 60 * pieceWeightGrams / (batchWeightKg * 1000)
}
