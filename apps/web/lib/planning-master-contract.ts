import { isBlastingMachine } from "@workspace/db/production-cycle"
import { isToolingToMake, toolingToMake } from "@workspace/db/tooling-requirement"

type PlanningRow = Record<string, unknown>

type PlanningMasterKind = "cycle" | "tooling"

export function toolingFields(productionFloorCode?: string) {
  const forging = productionFloorCode === "forging"
  return [
    { name: "fixture", label: forging ? "Main Die" : "Fixture" },
    { name: "tooling", label: forging ? "Trimming Plate" : "Tooling" },
    { name: "foamTool", label: forging ? "Trimming Punch" : "Foam Tool" },
  ] as const
}

/** Part Readiness labels for a setup without usable tooling, e.g. "Fixture to make". */
export function missingToolingLabels(
  currentTooling: PlanningRow,
  productionFloorCode?: string
) {
  const toMake = toolingFields(productionFloorCode)
    .filter(({ name }) => isToolingToMake(currentTooling[name]))
    .map(({ label }) => `${label} to make`)
  return toMake.length ? toMake : ["Tooling"]
}

export function toolingRequirement(value: unknown) {
  return isToolingToMake(value) ? toolingToMake : text(value)
}

function text(value: unknown) {
  return String(value ?? "").trim()
}

function uniqueText(rows: readonly PlanningRow[], field: string) {
  const values = new Map<string, string>()
  for (const row of rows) {
    const value = text(row[field])
    if (value && !values.has(value.toLowerCase())) {
      values.set(value.toLowerCase(), value)
    }
  }
  return [...values.values()].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true })
  )
}

export function routeMasterLineKey(row: PlanningRow) {
  return [row.partNo ?? row.partCode, row.optionNumber, row.setupNo]
    .map((value) => text(value).toLowerCase())
    .join("|")
}

export function routeMasterLineOptions(rows: readonly PlanningRow[]) {
  const lines = new Map<string, PlanningRow>()
  for (const row of rows) {
    const key = routeMasterLineKey(row)
    if (key.replaceAll("|", "")) lines.set(key, row)
  }
  return [...lines.entries()]
    .map(([key, value]) => ({
      key,
      label: [
        text(value.partNo ?? value.partCode),
        `Option ${text(value.optionNumber)}`,
        `Setup ${text(value.setupNo)}`,
        text(value.setupName),
      ]
        .filter(Boolean)
        .join(" · "),
      value,
    }))
    .sort((left, right) =>
      left.label.localeCompare(right.label, undefined, { numeric: true })
    )
}

export function machineFamilyOptions(rows: readonly PlanningRow[]) {
  return uniqueText(rows, "machineFamily")
}

export function setupNameOptions(rows: readonly PlanningRow[]) {
  return uniqueText(rows, "setupName")
}

export function planningMasterPayload(
  kind: PlanningMasterKind,
  routeLine: PlanningRow,
  input: PlanningRow
) {
  const routeIdentity = {
    machineFamily: text(routeLine.machineFamily),
    machineType: text(routeLine.machineType),
    optionNumber: text(routeLine.optionNumber),
    partNo: text(routeLine.partNo ?? routeLine.partCode),
    setupName: text(routeLine.setupName),
    setupNo: text(routeLine.setupNo),
    stageWeight: text(routeLine.stageWeight),
  }

  if (kind === "cycle") {
    if (isBlastingMachine(routeLine.machineType)) {
      return {
        batchWeightKg: text(input.batchWeightKg),
        batchTimeMinutes: text(input.batchTimeMinutes),
        cycleBasis: "weight_batch",
        ...routeIdentity,
      }
    }
    return {
      cycleTime: text(input.cycleTime),
      loading: text(input.loading),
      unloading: text(input.unloading),
      setupTimeMinutes: text(input.setupTimeMinutes),
      qualityApprovalMinutes: text(input.qualityApprovalMinutes),
      ...routeIdentity,
    }
  }

  return {
    fixture: text(input.fixture),
    foamTool: text(input.foamTool),
    ...routeIdentity,
    remarks: text(input.remarks),
    tooling: text(input.tooling),
  }
}
