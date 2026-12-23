import { readMachinistSetups } from "./machinist-flags"
import { readQualityRejections } from "./quality-rejection-flags"
import { readQualityHourlyChecks } from "./quality-inspector-flags"
import { readLateMaterialMovements, type LateMaterialMovementSummary } from "./material-movement-waits"
import { repositoryPool, type RepositoryPoolOptions } from "./postgres-runtime"

// Half-month low-efficiency flags. Same rule as the CNC flags page (OPS module):
// below 70% (on 5+ shifts or on average), under 85% of others on the same job,
// or rejects at 1.5%+. Operators with under 3 shifts or 8 run hours are skipped.
export const operatorFlagRule = { lowEff: 70, lowEffShifts: 5, vsOthers: 85, rejects: 1.5, minShifts: 3, minRunHours: 8, checkShifts: 3 }

export type OperatorFlagPeriod = { from: string; to: string; refreshedOn: string; nextRefresh: string }

const pad = (value: number) => String(value).padStart(2, "0")
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** The latest finished half: on the 1st–14th it is the 16th–end of last month, from the 15th it is the 1st–14th. */
export function operatorFlagPeriod(productionDate: string): OperatorFlagPeriod {
  const [year, month, day] = productionDate.split("-").map(Number) as [number, number, number]
  const nextMonth = month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`
  if (day >= 15)
    return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-14`,
      refreshedOn: `${year}-${pad(month)}-15`, nextRefresh: `${nextMonth}-01` }
  const [prevYear, prevMonth] = month === 1 ? [year - 1, 12] : [year, month - 1]
  return { from: `${prevYear}-${pad(prevMonth)}-16`, to: `${prevYear}-${pad(prevMonth)}-${lastDay(prevYear, prevMonth)}`,
    refreshedOn: `${year}-${pad(month)}-01`, nextRefresh: `${year}-${pad(month)}-15` }
}

export type OperatorFlagSession = {
  operatorCode?: unknown; operatorName?: unknown; productionDate?: unknown; shift?: unknown
  machineNumber?: unknown; partCode?: unknown; setupNumber?: unknown; status?: unknown
  outputPending?: unknown; cycleBasis?: unknown; cycleTimeSeconds?: unknown; runtimeMinutes?: unknown
  totalPieces?: unknown; rejectedPieces?: unknown
}

/** One operator's work on one part + setup: shifts, hours, pieces, pieces per hour, efficiency. */
export type OperatorJobLine = { code: string; name: string; shifts: number; hours: number; pieces: number; rate: number; efficiency: number; machines: string }
export type OperatorJobComparison = { job: string; machines: string; othersRate: number; vsOthers: number; own: OperatorJobLine; others: OperatorJobLine[] }

export type OperatorFlag = {
  code: string; name: string; shifts: string; machines: string; shiftCount: number; runHours: number
  pieces: number; efficiency: number; lowShifts: number; vsOthers: number | null; rejectPct: number; why: string[]
  jobs?: OperatorJobComparison[]
}

export type OperatorFlagSnapshot = {
  period: { from: string; to: string }
  floor: { efficiency: number | null; rejectPct: number; operators: number; skipped: number }
  flags: OperatorFlag[]
  // RM moved to the machine later than 30 working minutes in the same half-month.
  rmLate?: LateMaterialMovementSummary
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value) || 0)
const round1 = (value: number) => Math.round(value * 10) / 10
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}
const byMachine = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true })).join(", ")

/** Sessions that count for efficiency: closed, piece-based, with a cycle standard and run time. */
export function measuredSession(row: OperatorFlagSession) {
  const cycle = num(row.cycleTimeSeconds)
  const seconds = num(row.runtimeMinutes) * 60
  if (row.status !== "closed" || row.outputPending || row.cycleBasis === "weight_batch" || cycle <= 0 || seconds <= 0) return null
  return { earned: num(row.totalPieces) * cycle, seconds }
}

export function operatorEfficiencyFlags(sessions: OperatorFlagSession[], period: { from: string; to: string }): OperatorFlagSnapshot {
  type Job = { pieces: number; earned: number; seconds: number; days: Set<string>; machines: Set<string> }
  type Totals = {
    name: string; earned: number; measured: number; pieces: number; rejected: number
    machines: Set<string>; shiftLetters: Set<string>; shiftDays: Map<string, [number, number]>; jobs: Map<string, Job>
  }
  const operators = new Map<string, Totals>()
  let earnedAll = 0, measuredAll = 0, piecesAll = 0, rejectedAll = 0
  for (const row of sessions) {
    const code = String(row.operatorCode ?? "").trim()
    if (!code) continue
    const totals = operators.get(code) ?? { name: String(row.operatorName ?? "").trim(), earned: 0, measured: 0,
      pieces: 0, rejected: 0, machines: new Set(), shiftLetters: new Set(), shiftDays: new Map(), jobs: new Map() }
    operators.set(code, totals)
    const pieces = num(row.totalPieces)
    totals.pieces += pieces
    totals.rejected += num(row.rejectedPieces)
    piecesAll += pieces
    rejectedAll += num(row.rejectedPieces)
    const measured = measuredSession(row)
    if (!measured) continue
    const { earned, seconds } = measured
    totals.earned += earned
    totals.measured += seconds
    earnedAll += earned
    measuredAll += seconds
    const machine = typeof row.machineNumber === "string" ? row.machineNumber : ""
    if (machine) totals.machines.add(machine)
    totals.shiftLetters.add(String(row.shift ?? ""))
    const day = `${row.productionDate}|${row.shift}`
    const shiftTotals = totals.shiftDays.get(day) ?? [0, 0]
    totals.shiftDays.set(day, [shiftTotals[0] + earned, shiftTotals[1] + seconds])
    const key = `${row.partCode ?? ""}|${row.setupNumber ?? ""}`
    const job = totals.jobs.get(key) ?? { pieces: 0, earned: 0, seconds: 0, days: new Set(), machines: new Set() }
    job.pieces += pieces
    job.earned += earned
    job.seconds += seconds
    job.days.add(day)
    if (machine) job.machines.add(machine)
    totals.jobs.set(key, job)
  }
  const line = (code: string, job: Job): OperatorJobLine => ({
    code, name: operators.get(code)?.name || code, shifts: job.days.size, hours: round1(job.seconds / 3600),
    pieces: job.pieces, rate: round1(job.pieces / (job.seconds / 3600)), efficiency: round1((job.earned / job.seconds) * 100),
    machines: byMachine(job.machines),
  })
  // Who else ran each part + setup, to compare pieces per hour on the same job.
  const jobWorkers = new Map<string, [string, Job][]>()
  for (const [code, totals] of operators)
    for (const [key, job] of totals.jobs) jobWorkers.set(key, [...(jobWorkers.get(key) ?? []), [code, job]])
  const floorRejectPct = piecesAll ? round1((rejectedAll / piecesAll) * 100) : 0
  let checked = 0, skipped = 0
  const flags: OperatorFlag[] = []
  for (const [code, totals] of operators) {
    if (!totals.measured) continue
    const runHours = totals.measured / 3600
    const shiftCount = totals.shiftDays.size
    if (shiftCount < operatorFlagRule.minShifts || runHours < operatorFlagRule.minRunHours) {
      skipped++
      continue
    }
    checked++
    const efficiency = round1((totals.earned / totals.measured) * 100)
    const lowShifts = [...totals.shiftDays.values()].filter(([earned, seconds]) => earned / seconds * 100 < operatorFlagRule.lowEff).length
    let own = 0, expected = 0
    const jobs: OperatorJobComparison[] = []
    for (const [key, job] of totals.jobs) {
      const others = (jobWorkers.get(key) ?? []).filter(([other]) => other !== code)
      if (!others.length) continue
      const othersRate = median(others.map(([, other]) => other.pieces / (other.seconds / 3600)))
      own += job.pieces
      expected += (job.seconds / 3600) * othersRate
      const [part, setup] = key.split("|")
      jobs.push({ job: `${part} · setup ${setup}`, machines: byMachine(job.machines), othersRate: round1(othersRate),
        vsOthers: round1((job.pieces / (job.seconds / 3600) / othersRate) * 100), own: line(code, job),
        others: others.sort(([, a], [, b]) => b.seconds - a.seconds).slice(0, 4).map(([other, otherJob]) => line(other, otherJob)) })
    }
    const vsOthers = expected > 0 ? round1((own / expected) * 100) : null
    const rejectPct = totals.pieces ? round1((totals.rejected / totals.pieces) * 100) : 0
    const why: string[] = []
    if (efficiency < operatorFlagRule.lowEff)
      why.push(lowShifts >= operatorFlagRule.lowEffShifts
        ? `Below 70% on ${lowShifts} of ${shiftCount} shifts`
        : `Average below 70% (low on ${lowShifts} of ${shiftCount} shifts)`)
    if (vsOthers != null && vsOthers < operatorFlagRule.vsOthers)
      why.push(`Makes ${Math.round(vsOthers)}% of what others make on the same job`)
    if (rejectPct >= operatorFlagRule.rejects) why.push(`Rejects ${rejectPct}% (floor average ${floorRejectPct}%)`)
    if (!why.length) continue
    flags.push({ code, name: totals.name || code, shifts: [...totals.shiftLetters].sort().join(", "),
      machines: byMachine(totals.machines), shiftCount, runHours: round1(runHours), pieces: totals.pieces, efficiency,
      lowShifts, vsOthers, rejectPct, why,
      // The 4 jobs this operator ran longest, each with up to 4 others who ran it most.
      jobs: jobs.sort((a, b) => b.own.hours - a.own.hours).slice(0, 4) })
  }
  flags.sort((a, b) => a.efficiency - b.efficiency)
  return {
    period: { from: period.from, to: period.to },
    floor: { efficiency: measuredAll ? round1((earnedAll / measuredAll) * 100) : null, rejectPct: floorRejectPct, operators: checked, skipped },
    flags,
  }
}

/** Efficiency over the first 3 finished shifts after the training day (null until 3 shifts are done). */
export function afterTrainingCheck(sessions: OperatorFlagSession[], operatorCode: string, trainedOn: string,
  shiftEnded: (productionDate: string, shift: string) => boolean) {
  const days = new Map<string, [number, number]>()
  for (const row of sessions) {
    if (String(row.operatorCode ?? "").trim() !== operatorCode) continue
    const date = String(row.productionDate ?? "")
    if (date <= trainedOn || !shiftEnded(date, String(row.shift ?? ""))) continue
    const measured = measuredSession(row)
    if (!measured) continue
    const key = `${date}|${row.shift}`
    const totals = days.get(key) ?? [0, 0]
    days.set(key, [totals[0] + measured.earned, totals[1] + measured.seconds])
  }
  const first = [...days].sort(([a], [b]) => a.localeCompare(b)).slice(0, operatorFlagRule.checkShifts)
  const [earned, seconds] = first.reduce(([e, s], [, [de, ds]]) => [e + de, s + ds], [0, 0])
  return { shifts: first.length, efficiency: seconds ? round1((earned / seconds) * 100) : null,
    done: first.length >= operatorFlagRule.checkShifts }
}

export type OperatorFlagAction = {
  operatorCode: string; periodFrom: string; kind: "training" | "check" | "warning"; actionDate: string
  givenBy: string | null; topic: string | null; place: string | null; notes: string | null
  efficiency: number | null; shiftsChecked: number | null; recordedBy: string | null; recordedAt: string
}

// A production day starts 06:00 IST on CNC and 08:30 IST on the other units.
const dayStart = (floorCode: string) => (date: string, days: number) =>
  new Date(Date.parse(`${date}T${floorCode === "cnc" ? "06:00" : "08:30"}:00+05:30`) + days * 86_400_000)

export function createOperatorEfficiencyFlagRepository(options: RepositoryPoolOptions) {
  const { pool, close } = repositoryPool(options)
  return {
    close,
    // floorCode "<unit>" holds the operator flags, "<unit>-machinist" the machinist flags, "<unit>-quality-rejections" the QC rejection flags (same tables, same half-months).
    async readSnapshot<T = OperatorFlagSnapshot>(input: { organizationId: string; floorCode: string; periodFrom: string }) {
      const { rows } = await pool.query<{ snapshot: T; createdAt: Date }>(
        `SELECT snapshot, created_at AS "createdAt" FROM manufacturing.operator_efficiency_flag_periods
         WHERE organization_id = $1 AND floor_code = $2 AND period_from = $3::date`,
        [input.organizationId, input.floorCode, input.periodFrom])
      return rows[0] ?? null
    },
    // First writer wins, so the period's flags never change once saved.
    async saveSnapshot<T extends { period: { from: string; to: string }; flags: { code: string }[] }>(input: {
      organizationId: string; floorCode: string; snapshot: T }) {
      await pool.query(
        `INSERT INTO manufacturing.operator_efficiency_flag_periods (organization_id, floor_code, period_from, period_to, snapshot)
         VALUES ($1, $2, $3::date, $4::date, $5::jsonb) ON CONFLICT DO NOTHING`,
        [input.organizationId, input.floorCode, input.snapshot.period.from, input.snapshot.period.to, JSON.stringify(input.snapshot)])
    },
    /** Late RM moves for a half-month (CNC day starts 06:00 IST, other floors 08:30). */
    lateMaterialMovements(input: { organizationId: string; floorCode: string; period: { from: string; to: string } }) {
      const opens = input.floorCode === "cnc" ? "06:00" : "08:30"
      const at = (date: string, days: number) =>
        new Date(Date.parse(`${date}T${opens}:00+05:30`) + days * 86_400_000)
      return readLateMaterialMovements(pool, { organizationId: input.organizationId, floor: input.floorCode,
        from: at(input.period.from, 0), to: at(input.period.to, 1) })
    },
    /** Every CNC Setting Done in a half-month (day starts 06:00 IST), with checklist time and DC063 stops. */
    machinistSetups(input: { organizationId: string; floorCode: string; period: { from: string; to: string } }) {
      const at = dayStart(input.floorCode)
      return readMachinistSetups(pool, { organizationId: input.organizationId, floor: input.floorCode,
        from: at(input.period.from, 0), to: at(input.period.to, 1) })
    },
    /** The unit's rejections, output and completed setups for a half-month. */
    qualityRejections(input: { organizationId: string; floorCode: string; period: { from: string; to: string } }) {
      const at = dayStart(input.floorCode)
      return readQualityRejections(pool, { organizationId: input.organizationId, floor: input.floorCode,
        from: at(input.period.from, 0), to: at(input.period.to, 1) })
    },
    /** The unit's hourly checks for a half-month, with readings outside their limits. */
    qualityHourlyChecks(input: { organizationId: string; floorCode: string; period: { from: string; to: string } }) {
      const at = dayStart(input.floorCode)
      return readQualityHourlyChecks(pool, { organizationId: input.organizationId, floor: input.floorCode,
        from: at(input.period.from, 0), to: at(input.period.to, 1) })
    },
    /** Every training, check and warning for these operators, oldest first. */
    async readActions(input: { organizationId: string; floorCode: string; operatorCodes: string[] }): Promise<OperatorFlagAction[]> {
      const { rows } = await pool.query<OperatorFlagAction>(
        `SELECT action.operator_code AS "operatorCode", action.period_from::text AS "periodFrom", action.kind,
           action.action_date::text AS "actionDate", action.given_by AS "givenBy", action.topic, action.place, action.notes,
           action.efficiency::float8 AS efficiency, action.shifts_checked AS "shiftsChecked",
           actor.name AS "recordedBy", action.recorded_at::text AS "recordedAt"
         FROM manufacturing.operator_efficiency_flag_actions action
         LEFT JOIN identity.users actor ON actor.id = action.recorded_by_user_id
         WHERE action.organization_id = $1 AND action.floor_code = $2 AND action.operator_code = ANY($3::text[])
         ORDER BY action.action_date, action.recorded_at`,
        [input.organizationId, input.floorCode, input.operatorCodes])
      return rows
    },
    /** Adds a step for an operator flagged in that period. False when the operator is not flagged there. */
    async addAction(input: { organizationId: string; floorCode: string; periodFrom: string; operatorCode: string
      kind: OperatorFlagAction["kind"]; actionDate: string; givenBy?: string | null; topic?: string | null
      place?: string | null; notes?: string | null; efficiency?: number | null; shiftsChecked?: number | null
      actorUserId?: string | null }) {
      const { rowCount } = await pool.query(
        `INSERT INTO manufacturing.operator_efficiency_flag_actions
           (organization_id, floor_code, period_from, operator_code, kind, action_date, given_by, topic, place, notes,
            efficiency, shifts_checked, recorded_by_user_id)
         SELECT $1, $2, $3::date, $4, $5, $6::date, $7, $8, $9, $10, $11, $12, $13
         FROM manufacturing.operator_efficiency_flag_periods period
         WHERE period.organization_id = $1 AND period.floor_code = $2 AND period.period_from = $3::date
           AND period.snapshot->'flags' @> jsonb_build_array(jsonb_build_object('code', $4::text))`,
        [input.organizationId, input.floorCode, input.periodFrom, input.operatorCode, input.kind, input.actionDate,
          input.givenBy ?? null, input.topic ?? null, input.place ?? null, input.notes ?? null,
          input.efficiency ?? null, input.shiftsChecked ?? null, input.actorUserId ?? null])
      return rowCount === 1
    },
  }
}
