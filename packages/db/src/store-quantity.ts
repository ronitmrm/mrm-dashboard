// Units that are weighed or measured. Everything else (No., Pair, Set...) is counted in whole numbers.
const measuredUnits = new Set([
  "g", "kg", "ml", "l", "liter", "litre", "mm", "cm", "m", "m²", "m³",
])

export function isWholeNumberUnit(unit: string) {
  return !measuredUnits.has(unit.trim().toLowerCase())
}

export function assertStoreQuantityForUnit(quantity: number, unit: string, label = "Quantity") {
  if (isWholeNumberUnit(unit) && !Number.isInteger(quantity)) {
    throw new Error(`${label} must be a whole number for items counted in ${unit}`)
  }
}
