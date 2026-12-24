type PlanningRow = Record<string, unknown>

const text = (value: unknown) => String(value ?? "").trim()

function rowValue(row: PlanningRow, keys: string[]) {
  return keys.map((key) => text(row[key])).find(Boolean) ?? ""
}

// Fully shipped: closed by dispatch, or the whole order quantity has gone out.
// Part-dispatched Job Cards still need planning.
export function isDispatchedJobCard(row: PlanningRow) {
  const orderPieces = Number(row.orderPcs) || 0
  return text(row.dispatchStatus).toLowerCase() === "shifted to dispatch"
    || (orderPieces > 0 && (Number(row.dispatchedPieces) || 0) >= orderPieces)
}

export function dispatchReadyJobCards(
  jobCards: PlanningRow[],
) {
  const ready = new Map<string, { jobCard: string; availablePieces: number; dispatchedPieces: number; finishedGoodPieces: number; orderPieces: number; machiningLocation: string; rmPoNo: string; fgPoNo: string; setupTwoMakeModels: string; partCode: string; materialGrade: string }>()
  for (const row of jobCards) {
    const jobCard = rowValue(row, ["jcNo", "JobCardNo", "jobCard"])
    const dispatchStatus = text(row.dispatchStatus).toLowerCase()
    const key = jobCard.toLocaleLowerCase("en-IN")
    const availablePieces = Number(row.dispatchAvailablePieces)
    if (
      !jobCard
      || ["shifted to dispatch", "dispatched", "dispatch approved"].includes(dispatchStatus)
      || !Number.isSafeInteger(availablePieces)
      || availablePieces <= 0
    ) continue
    ready.set(key, {
      jobCard,
      availablePieces,
      dispatchedPieces: Number(row.dispatchedPieces) || 0,
      finishedGoodPieces: Number(row.finalSetupGoodPieces) || 0,
      orderPieces: Number(row.orderPcs) || 0,
      machiningLocation: text(row.machiningLocation),
      rmPoNo: text(row.rmPoNo),
      fgPoNo: text(row.fgPoNo),
      setupTwoMakeModels: text(row.setupTwoMakeModels),
      partCode: text(row.partCode),
      materialGrade: text(row.materialGrade),
    })
  }

  return [...ready.values()].sort((left, right) =>
    left.jobCard.localeCompare(right.jobCard, "en-IN", { numeric: true })
  )
}
