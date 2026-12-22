import { repositoryPool, type RepositoryPoolOptions } from "./postgres-runtime"

// Half-month low-efficiency flags. Same rule as the CNC flags page (OPS module):
// below 70% (on 5+ shifts or on average), under 85% of others on the same job,
// or rejects at 1.5%+. Operators with under 3 shifts or 8 run hours are skipped.
export const operatorFlagRule = { lowEff: 70, lowEffShifts: 5, vsOthers: 85, rejects: 1.5, minShifts: 3, minRunHours: 8 }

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

export type OperatorFlag = {
  code: string; name: string; shifts: string; machines: string; shiftCount: number; runHours: number
  pieces: number; efficiency: number; lowShifts: number; vsOthers: number | null; rejectPct: number; why: string[]
}

export type OperatorFlagSnapshot = {
  period: { from: string; to: string }
  floor: { efficiency: number | null; rejectPct: number; operators: number; skipped: number }
  flags: OperatorFlag[]
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value) || 0)
const round1 = (value: number) => Math.round(value * 10) / 10
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function operatorEfficiencyFlags(sessions: OperatorFlagSession[], period: { from: string; to: string }): OperatorFlagSnapshot {
  type Totals = {
    name: string; earned: number; measured: number; pieces: number; rejected: number
    machines: Set<string>; shiftLetters: Set<string>; shiftDays: Map<string, [number, number]>
    jobs: Map<string, [number, number]>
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
    const cycle = num(row.cycleTimeSeconds)
    const seconds = num(row.runtimeMinutes) * 60
    if (row.status !== "closed" || row.outputPending || row.cycleBasis === "weight_batch" || cycle <= 0 || seconds <= 0) continue
    const earned = pieces * cycle
    totals.earned += earned
    totals.measured += seconds
    earnedAll += earned
    measuredAll += seconds
    if (typeof row.machineNumber === "string") totals.machines.add(row.machineNumber)
    totals.shiftLetters.add(String(row.shift ?? ""))
    const day = `${row.productionDate}|${row.shift}`
    const shiftTotals = totals.shiftDays.get(day) ?? [0, 0]
    totals.shiftDays.set(day, [shiftTotals[0] + earned, shiftTotals[1] + seconds])
    const job = `${row.partCode ?? ""}|${row.setupNumber ?? ""}`
    const jobTotals = totals.jobs.get(job) ?? [0, 0]
    totals.jobs.set(job, [jobTotals[0] + pieces, jobTotals[1] + seconds])
  }
  // Pieces per hour of each operator on each job, to compare with others on the same job.
  const jobRates = new Map<string, Map<string, number>>()
  for (const [code, totals] of operators)
    for (const [job, [pieces, seconds]] of totals.jobs) {
      const rates = jobRates.get(job) ?? new Map<string, number>()
      rates.set(code, pieces / (seconds / 3600))
      jobRates.set(job, rates)
    }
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
    for (const [job, [pieces, seconds]] of totals.jobs) {
      const others = [...(jobRates.get(job) ?? [])].filter(([other]) => other !== code).map(([, rate]) => rate)
      if (!others.length) continue
      own += pieces
      expected += (seconds / 3600) * median(others)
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
      machines: [...totals.machines].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true })).join(", "),
      shiftCount, runHours: round1(runHours), pieces: totals.pieces, efficiency, lowShifts, vsOthers, rejectPct, why })
  }
  flags.sort((a, b) => a.efficiency - b.efficiency)
  return {
    period: { from: period.from, to: period.to },
    floor: { efficiency: measuredAll ? round1((earnedAll / measuredAll) * 100) : null, rejectPct: floorRejectPct, operators: checked, skipped },
    flags,
  }
}

export type OperatorFlagReason = { operatorCode: string; reason: string; recordedBy: string | null; recordedAt: string }

export function createOperatorEfficiencyFlagRepository(options: RepositoryPoolOptions) {
  const { pool, close } = repositoryPool(options)
  return {
    close,
    async readSnapshot(input: { organizationId: string; floorCode: string; periodFrom: string }) {
      const { rows } = await pool.query<{ snapshot: OperatorFlagSnapshot; createdAt: Date }>(
        `SELECT snapshot, created_at AS "createdAt" FROM manufacturing.operator_efficiency_flag_periods
         WHERE organization_id = $1 AND floor_code = $2 AND period_from = $3::date`,
        [input.organizationId, input.floorCode, input.periodFrom])
      return rows[0] ?? null
    },
    // First writer wins, so the period's flags never change once saved.
    async saveSnapshot(input: { organizationId: string; floorCode: string; snapshot: OperatorFlagSnapshot }) {
      await pool.query(
        `INSERT INTO manufacturing.operator_efficiency_flag_periods (organization_id, floor_code, period_from, period_to, snapshot)
         VALUES ($1, $2, $3::date, $4::date, $5::jsonb) ON CONFLICT DO NOTHING`,
        [input.organizationId, input.floorCode, input.snapshot.period.from, input.snapshot.period.to, JSON.stringify(input.snapshot)])
    },
    async readReasons(input: { organizationId: string; floorCode: string; periodFrom: string }): Promise<OperatorFlagReason[]> {
      const { rows } = await pool.query<OperatorFlagReason>(
        `SELECT reason.operator_code AS "operatorCode", reason.reason, actor.name AS "recordedBy",
           reason.recorded_at::text AS "recordedAt"
         FROM manufacturing.operator_efficiency_flag_reasons reason
         LEFT JOIN identity.users actor ON actor.id = reason.recorded_by_user_id
         WHERE reason.organization_id = $1 AND reason.floor_code = $2 AND reason.period_from = $3::date`,
        [input.organizationId, input.floorCode, input.periodFrom])
      return rows
    },
    async saveReason(input: { organizationId: string; floorCode: string; periodFrom: string; operatorCode: string
      reason: string; actorUserId: string }) {
      const { rowCount } = await pool.query(
        `INSERT INTO manufacturing.operator_efficiency_flag_reasons
           (organization_id, floor_code, period_from, operator_code, reason, recorded_by_user_id)
         SELECT $1, $2, $3::date, $4, $5, $6
         FROM manufacturing.operator_efficiency_flag_periods period
         WHERE period.organization_id = $1 AND period.floor_code = $2 AND period.period_from = $3::date
           AND period.snapshot->'flags' @> jsonb_build_array(jsonb_build_object('code', $4::text))
         ON CONFLICT (organization_id, floor_code, period_from, operator_code)
         DO UPDATE SET reason = EXCLUDED.reason, recorded_by_user_id = EXCLUDED.recorded_by_user_id, recorded_at = now()`,
        [input.organizationId, input.floorCode, input.periodFrom, input.operatorCode, input.reason, input.actorUserId])
      return rowCount === 1
    },
  }
}
