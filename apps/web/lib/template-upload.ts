import { productionWeighingTotals } from "@workspace/db/production-session-domain"
import { normalizeUserEnteredPayload } from "@workspace/db/user-entry-text"

import { dedupeCsvImportRows } from "./auto-coded-master-import"
import { csvDateValue, isCsvDateColumn } from "./csv-date"
import { toolingFields } from "./planning-master-contract"
import { productionCrateWeightOptions, weighingsFromDraft } from "./production-session-entry"

export class TemplateUploadError extends Error {
  readonly status = 400
}

const crateColumn = (size: number) => `${size} kg crates`
const grossColumn = "Gross Kg incl crates"
export const rmCrateColumns = [grossColumn, ...productionCrateWeightOptions.map(crateColumn)]

// Gross weight and crate counts become the net RM Inward Kg. The columns are always
// removed, so a sheet without crates keeps the same identity as before.
function rmRowFromCrates(row: Record<string, unknown>) {
  const entered = { ...row }
  for (const column of rmCrateColumns) delete entered[column]
  const grossKg = text(row[grossColumn])
  const crates = Object.fromEntries(
    productionCrateWeightOptions.map((size) => [size, text(row[crateColumn(size)])])
  )
  if (!grossKg && Object.values(crates).every((count) => !count)) return { error: "", row: entered }
  if (text(row.rmInwardKg)) {
    return { error: `Fill either "${grossColumn}" with the crates, or RM Inward Kg. Not both.`, row: entered }
  }
  const { error, weighings } = weighingsFromDraft({ added: [], entry: { crates, grossKg } })
  if (error) return { error, row: entered }
  return {
    error: "",
    row: {
      ...entered,
      rmInwardKg: productionWeighingTotals(weighings).netWeightKg,
      weighings: weighings.map((weighing) => ({
        ...weighing, crates: weighing.crates.filter(({ count }) => count > 0),
      })),
    },
  }
}

export function rmInwardRowLabel(row: Record<string, unknown>) {
  return `Job Card ${text(row.jcNo) || "-"}, ${text(row.rmInwardKg)} kg`
}

export function parseTemplateUpload(
  entryType: string,
  fileName: string,
  fileBase64: string,
  knownEntryTypes: ReadonlySet<string>
) {
  if (!knownEntryTypes.has(entryType)) {
    throw new TemplateUploadError(`Unknown import entry type: ${entryType}`)
  }
  if (!fileName.toLowerCase().endsWith(".csv")) {
    throw new TemplateUploadError(
      "Upload the filled CSV template downloaded from this screen."
    )
  }
  const csvText = decodeDataUrl(fileBase64)
  let rows: Array<Record<string, unknown>> = parseCsv(csvText, entryType)
    .map((row) => normalizeImportedPayload(row, entryType))
    .map((payload) => normalizeUserEnteredPayload(payload))
    .filter((row) => Object.values(row).some((value) => text(value)))
  if (!rows.length) {
    throw new TemplateUploadError(
      "The CSV contains no data rows. Fill the template before uploading."
    )
  }
  if (entryType === "rm_inward") {
    const converted = rows.map(rmRowFromCrates)
    rows = converted.map(({ row }) => row)
    const failures = rows.flatMap((row, index) => {
      if (converted[index]!.error) return [`Row ${index + 2}: ${converted[index]!.error}`]
      const errors = text(row.rmInwardDate) ? [] : [`CSV row ${index + 2}: RM Inward Date is required in DD-MM-YYYY format (e.g. 21-09-2026).`]
      const quantity = Number(row.rmInwardKg)
      if (!Number.isFinite(quantity) || quantity <= 0) {
        errors.push(`Row ${index + 2}: RM Inward Kg "${text(row.rmInwardKg) || "blank"}" must be a positive number.`)
      }
      return errors.length ? [errors.join(" ")] : []
    })
    if (failures.length) {
      throw new TemplateUploadError(
        `Import failed; no rows saved. ${failures.slice(0, 10).join(" ")}${failures.length > 10 ? ` ${failures.length - 10} more row(s) failed.` : ""}`
      )
    }
  }
  const batch = dedupeCsvImportRows(entryType, rows)
  const kept = new Set(batch.rows)
  return {
    ...batch,
    duplicateRmRows: entryType === "rm_inward"
      ? rows.flatMap((row, index) => kept.has(row) ? [] : [`row ${index + 2} (${rmInwardRowLabel(row)})`])
      : [],
  }
}

function normalizeDateCells(row: Record<string, unknown>, rowNumber: number) {
  try {
    return Object.fromEntries(Object.entries(row).map(([column, value]) => [
      column, isCsvDateColumn(column) ? csvDateValue(value, rowNumber, column) : value,
    ]))
  } catch (error) {
    throw new TemplateUploadError(error instanceof Error ? error.message : "Invalid CSV date.")
  }
}

function decodeDataUrl(value: string) {
  const [, encoded = value] = value.split(",", 2)
  const bytes = Buffer.from(encoded, "base64")
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    // Excel's plain "CSV" saves Windows letters; read as UTF-8, ° and µ turn into �.
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

const csvFieldsByEntryType = new Map([
  ["cycle", [
    "partNo", "optionNumber", "setupNo", "cycleTime", "loading", "unloading", "setupTimeMinutes", "qualityApprovalMinutes", "batchWeightKg", "batchTimeMinutes",
    "setupName", "machineFamily", "machineType", "stageWeight",
  ]],
  ["machine_master", [
    "machineNo", "productionFloorCode", "machineFamily", "machineType", "machineName", "location",
    "machineModelNo", "machineMake", "machineLoad", "machineSerialNo", "machineInstallationDate",
    "machineStabiliserNo", "machineMcbNo", "machineWarranty", "status", "remarks",
  ]],
  ["rm_inward", [
    "jcNo", "rmPoNo", "partCode", "rmInwardDate", "rmInwardKg", "rmLocation", "extraRmReason",
  ]],
  ["work_order", [
    "jcNo", "partCode", "fgPoNo", "rmPoNo", "poDate", "orderPcs", "orderKg", "requiredRmKg", "machiningLocation",
  ]],
])

const machineMasterCsvAliases = new Map([
  ["productionunit", "productionFloorCode"],
  ["machinesize", "machineName"],
  ["machinelocationwithinunit", "location"],
])

function csvHeader(entryType: string, header: string) {
  const trimmed = header.trim()
  const normalized = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "")
  if (entryType === "tooling") {
    const field = toolingFields("forging").find(
      (field) => field.label.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized
    )
    if (field) return field.name
  }
  if (entryType === "cycle") {
    if (normalized === "optionno") return "optionNumber"
    if (normalized === "cycletimesec" || normalized === "machiningtimesec") return "cycleTime"
    if (normalized === "loadingtimesec") return "loading"
    if (normalized === "unloadingtimesec") return "unloading"
    if (normalized === "setuptimemin" || normalized === "setuptimeminutes") return "setupTimeMinutes"
    if (normalized === "qualityapprovaltimemin" || normalized === "qualityapprovalminutes") return "qualityApprovalMinutes"
  }
  if (entryType === "machine_master") {
    const alias = machineMasterCsvAliases.get(normalized)
    if (alias) return alias
  }
  // Downloads label RM Inward's Job Card column with its form label.
  if (entryType === "rm_inward" && normalized === "jobcardrevisionactivity") return "jcNo"
  if (entryType === "rm_inward") {
    const column = rmCrateColumns.find((name) => name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized)
    if (column) return column
  }
  return csvFieldsByEntryType.get(entryType)
    ?.find((field) => field.toLowerCase() === normalized) ?? trimmed
}

function parseCsv(csvText: string, entryType: string): Array<Record<string, unknown>> {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false

  for (let index = 0; index < csvText.length; index += 1) {
    const char = csvText[index]
    const next = csvText[index + 1]

    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
      continue
    }

    if (char === '"') {
      quoted = true
    } else if (char === ",") {
      row.push(cell)
      cell = ""
    } else if (char === "\n" || char === "\r") {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
      if (char === "\r" && next === "\n") index += 1
    } else {
      cell += char
    }
  }

  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }

  const [headers = [], ...bodyRows] = rows
  const cleanHeaders = headers.map((header) => csvHeader(entryType, header)).filter(Boolean)
  const duplicate = cleanHeaders.find((header, index) => cleanHeaders.indexOf(header) !== index)
  if (duplicate) {
    throw new TemplateUploadError(`Duplicate CSV column: ${duplicate}. Keep one column per field.`)
  }
  return bodyRows.flatMap((bodyRow, rowIndex) =>
    bodyRow.some((value) => value.trim())
      ? [normalizeDateCells(Object.fromEntries(
        cleanHeaders.map((header, index) => [
          header,
          bodyRow[index]?.trim() ?? "",
        ])
      ), rowIndex + 2)]
      : []
  )
}

const machineMasterTextFields = new Set([
  "machineno",
  "machinemodelno",
  "machineserialno",
  "machinestabiliserno",
  "machinemcbno",
])
const workOrderQuantityFields = new Set(["orderPcs", "orderKg", "requiredRmKg"])

function normalizeImportedPayload(
  row: Record<string, unknown>,
  entryType: string
) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      (entryType === "machine_master" &&
        machineMasterTextFields.has(key.toLowerCase().replace(/[^a-z0-9]/g, ""))) ||
      (entryType === "rm_inward" && key === "rmLocation")
        ? text(value)
        : normalizeImportedValue(
            value,
            (entryType === "rm_inward" && (key === "rmInwardKg" || key === grossColumn)) ||
              (entryType === "work_order" && workOrderQuantityFields.has(key))
          ),
    ])
  )
}

function normalizeImportedValue(value: unknown, allowGrouping: boolean) {
  const cleaned = text(value)
  if (cleaned === "") return ""
  const numericText = allowGrouping && /^-?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(cleaned)
    ? cleaned.replaceAll(",", "")
    : cleaned
  const numericValue = Number(numericText)
  return Number.isFinite(numericValue) && /^-?\d+(\.\d+)?$/.test(numericText)
    ? numericValue
    : cleaned
}

function text(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : value === undefined || value === null
      ? ""
      : String(value)
}
