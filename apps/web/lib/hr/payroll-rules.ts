import type { CtcInputs, CtcRates, CtcSettings, PfBasicCap, PfEsicCheck, PfPercentages, SalaryFigures, SalarySplit, SalarySplitKey, SalaryUserType } from "@workspace/db"

export const BONUS_RATE = 0.0833
export const WORKER_BONUS_MIN_PRESENT_DAYS = 180
/** Staff who leave sooner than this after joining get no bonus. */
export const STAFF_BONUS_MIN_MONTHS = 6
/** Used until HR saves a year's rates on Salary → CTC Rates. */
export const DEFAULT_CTC_RATES: CtcRates = {
  mealPricePerPlate: 20, mealCostPerPlate: 70, uniformYearly: 4000, accommodationMonthly: 0, leaveEncashmentDays: 18, tripYearly: 5000,
}
/** EPFO wage ceiling from 17 Sep 2026. Used until HR saves a year on Salary → PF Basic Cap. */
export const DEFAULT_PF_BASIC_CAP: PfBasicCap = { basicCap: 25000 }
/** Employer PF 12% (EPS 8.33% + EPF 3.67%), EDLI 0.5%, admin 0.5%, employer ESIC 3.25%. Used until HR saves a year on Salary → CTC Rates. */
export const DEFAULT_PF_PERCENTAGES: PfPercentages = { employerEpsPercent: 8.33, employerEpfPercent: 3.67, edliPercent: 0.5, adminPercent: 0.5, employerEsicPercent: 3.25 }
/** The employee's own ESIC, already cut in the salary sheet. */
const EMPLOYEE_ESIC_PERCENT = 0.75
export const NO_CTC_SETTINGS: CtcSettings = { rates: [], basicCaps: [], pfPercentages: [], salarySplits: [] }

/** From the company's own payslip format. Shown on Drafts until HR saves its percentages on Salary → CTC Rates. */
export const DEFAULT_SALARY_SPLIT: SalarySplit = { basic: 65, hra: 20, conveyance: 5, medical: 5, misc: 5 }

export type { CtcInputs }
export const DEFAULT_CTC_INPUTS: CtcInputs = { ...DEFAULT_CTC_RATES, ...DEFAULT_PF_BASIC_CAP, ...DEFAULT_PF_PERCENTAGES, ...DEFAULT_SALARY_SPLIT }
/** Months before April 2026 are not loaded. */
export const FIRST_SALARY_MONTH = "2026-04"

export const userTypeLabel = (userType: SalaryUserType) => userType === "Employee" ? "Staff" : "Worker"

/** Bonus year runs April to March. */
export function bonusYear(month: string) {
  const [year = 0, monthNumber = 0] = month.split("-").map(Number)
  const startYear = monthNumber >= 4 ? year : year - 1
  return {
    label: `${startYear}-${String(startYear + 1).slice(2)}`,
    fromMonth: `${startYear}-04`,
    toMonth: `${startYear + 1}-03`,
    staffJoinCutoff: `${startYear}-09-30`,
  }
}

export type EmploymentTerm = { joinedOn: string | null; endedOn: string | null }

/** The employment term that covers a month, else the latest one before it. */
export function termForMonth<T extends EmploymentTerm>(terms: readonly T[], month: string) {
  const monthEnd = `${month}-31`
  const started = terms.filter((term) => !term.joinedOn || term.joinedOn <= monthEnd)
  return started.find((term) => !term.endedOn || term.endedOn >= `${month}-01`) ??
    [...started].sort((left, right) => (right.joinedOn ?? "").localeCompare(left.joinedOn ?? ""))[0] ??
    null
}

/** "9:30" or "9.5" → 9.5 */
function hoursValue(text: string | undefined) {
  const [hours = 0, minutes = 0] = (text ?? "").split(":").map(Number)
  return (hours || 0) + (minutes || 0) / 60
}

/**
 * The month's amount that earns 8.33% (rule confirmed by HR 2026-12-30):
 * Net Pay + PF + ESIC + Advance + Loan EMI − Overtime − Extra Hours − Paid Leave − Leave Encashment − Travel.
 * Extra leave and uniform recoveries are added back too: they are the part of Other Deduction that is not for hours missed.
 */
export function bonusBase(figures: SalaryFigures) {
  const { details } = figures
  const paidExtras = figures.overtimeAmount + figures.extraHoursAmount + figures.leaveEncashment + figures.travelExpenses
  const perDay = details?.perDaySalary ?? (figures.totalPayDays ? (figures.grossEarning - paidExtras) / figures.totalPayDays : 0)
  const recoveries = details?.perHourRate
    ? Math.max(0, figures.otherDeduction - hoursValue(details.otherDeductionHours) * details.perHourRate)
    : 0
  return Math.max(0, figures.netPay + figures.pf + figures.esic + figures.advanceDeduction + figures.loanDeduction + recoveries
    - paidExtras - figures.paidLeave * perDay)
}

/** A YYYY-MM-DD date moved by whole days. */
export const moveDate = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)

/** Staff who left before completing 6 months from their joining date. */
export function leftWithinSixMonths(term: EmploymentTerm | null, month: string) {
  if (!term?.joinedOn || !term.endedOn || term.endedOn > `${month}-31`) return false
  const [year = 0, monthNumber = 0] = term.joinedOn.split("-").map(Number)
  const months = year * 12 + monthNumber - 1 + STAFF_BONUS_MIN_MONTHS
  // The last working day is worked, so 1 June to 30 November is 6 months.
  return moveDate(term.endedOn, 1) < `${Math.floor(months / 12)}-${String(months % 12 + 1).padStart(2, "0")}${term.joinedOn.slice(7)}`
}

/** Everyone is paid with March salary; staff who leave are paid with their leaving month's salary. */
export function isBonusPayMonth(userType: SalaryUserType, term: EmploymentTerm | null, month: string) {
  if (month.endsWith("-03")) return true
  return userType === "Employee" && term?.endedOn?.slice(0, 7) === month
}

/**
 * Bonus for one employee from the slips of one bonus year (up to the month assessed).
 * Workers need 180 present days; staff must have joined by 30 September of the bonus year.
 * Anyone who left without process gets none, nor do staff who left within 6 months of joining.
 * Months already paid (staff who left and rejoined in the same year) keep their present days but earn no second bonus.
 */
export function assessBonus(input: { userType: SalaryUserType; term: EmploymentTerm | null; leftWithoutProcess?: boolean; month: string; slips: readonly { figures: SalaryFigures; bonusPaid?: boolean }[] }) {
  const base = input.slips.reduce((total, slip) => total + (slip.bonusPaid ? 0 : bonusBase(slip.figures)), 0)
  const presentDays = input.slips.reduce((total, slip) => total + slip.figures.presentDays, 0)
  const amount = Math.round(base * BONUS_RATE)
  const result = (eligible: boolean, reason: string) => ({ eligible, reason, base, presentDays, amount: eligible ? amount : 0 })
  if (input.leftWithoutProcess) return result(false, "Left without process")
  if (input.userType === "Worker") {
    return presentDays >= WORKER_BONUS_MIN_PRESENT_DAYS
      ? result(true, `${presentDays} present days`)
      : result(false, `${presentDays} of ${WORKER_BONUS_MIN_PRESENT_DAYS} present days`)
  }
  const joinedOn = input.term?.joinedOn
  if (!joinedOn) return result(false, "Joining date not recorded in Employee Master")
  if (leftWithinSixMonths(input.term, input.month)) return result(false, `Left before completing ${STAFF_BONUS_MIN_MONTHS} months`)
  return joinedOn <= bonusYear(input.month).staffJoinCutoff
    ? result(true, "Joined by 30 Sep")
    : result(false, "Joined after 30 Sep")
}

/** Divides an amount by the percentages, to the paisa; the last part takes the rounding so the parts always add up. */
export function splitSalary(amount: number, split: SalarySplit) {
  const parts = (Object.keys(DEFAULT_SALARY_SPLIT) as SalarySplitKey[]).filter((key) => split[key] > 0)
  let left = Math.round(amount * 100)
  return parts.map((key, index) => {
    const paise = index === parts.length - 1 ? left : Math.round(amount * split[key])
    left -= paise
    return { key, amount: paise / 100 }
  })
}

/** Financial year start (2026 for 2026-27) of a month. */
export const yearStartOf = (month: string) => Number(bonusYear(month).fromMonth.slice(0, 4))

/** A year's saved row, else the latest earlier year's. */
export const savedForYear = <T extends { yearStart: number }>(saved: readonly T[], yearStart: number) =>
  saved.filter((row) => row.yearStart <= yearStart).sort((left, right) => right.yearStart - left.yearStart)[0]

/** One row per year that has anything saved, with every figure resolved for that year; latest year first. */
export function savedCtcInputs(settings: CtcSettings) {
  const rows = [...settings.rates, ...settings.basicCaps, ...settings.pfPercentages, ...settings.salarySplits]
  const years = [...new Set(rows.map((row) => row.yearStart))].sort((left, right) => right - left)
  return years.map((yearStart) => {
    const latest = rows.filter((row) => row.yearStart === yearStart).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
    return { ...ctcInputsForYear(settings, yearStart), yearStart, updatedAt: latest?.updatedAt ?? "", updatedBy: latest?.updatedBy ?? null }
  })
}

/** Each setting from its own saved year (or the latest earlier one), else the defaults. */
export function ctcInputsForYear(settings: CtcSettings, yearStart: number): CtcInputs {
  const rates = savedForYear(settings.rates, yearStart) ?? DEFAULT_CTC_RATES
  const cap = savedForYear(settings.basicCaps, yearStart) ?? DEFAULT_PF_BASIC_CAP
  const percentages = savedForYear(settings.pfPercentages, yearStart) ?? DEFAULT_PF_PERCENTAGES
  const split = savedForYear(settings.salarySplits, yearStart) ?? DEFAULT_SALARY_SPLIT
  return {
    mealPricePerPlate: rates.mealPricePerPlate, mealCostPerPlate: rates.mealCostPerPlate,
    uniformYearly: rates.uniformYearly, accommodationMonthly: rates.accommodationMonthly,
    leaveEncashmentDays: rates.leaveEncashmentDays, tripYearly: rates.tripYearly,
    basicCap: cap.basicCap,
    employerEpsPercent: percentages.employerEpsPercent, employerEpfPercent: percentages.employerEpfPercent, edliPercent: percentages.edliPercent, adminPercent: percentages.adminPercent,
    employerEsicPercent: percentages.employerEsicPercent,
    basic: split.basic, hra: split.hra, conveyance: split.conveyance, medical: split.medical, misc: split.misc,
  }
}

export type CtcSwitches = { pf: boolean; esic: boolean }

const switchedOn = /^(on|yes|y|active|applicable|true)$/i
const switchedOff = /^(off|no|n|inactive|not active|not applicable|na|n\/a|false)$/i

/** PF/ESIC switches from Employee Data ("On"/"Off"), used until HR sets them in HR Tasks. Blank follows the designation: on for staff, off for Worker. */
export function ctcSwitches(term: { pfStatus: string; esicStatus: string }, designation: string | null): CtcSwitches {
  const fallback = !/\bworker\b/i.test(designation ?? "")
  const read = (value: string) => switchedOn.test(value.trim()) ? true : switchedOff.test(value.trim()) ? false : fallback
  return { pf: read(term.pfStatus), esic: read(term.esicStatus) }
}

/** Whether any staff quarters stay covers part of a month (the CTC month gets the room cost). */
export const stayedInMonth = (stays: readonly { inDate: string; outDate: string | null }[], month: string) =>
  stays.some((stay) => stay.inDate <= `${month}-31` && (!stay.outDate || stay.outDate >= `${month}-01`))

/** Percentage of an amount in whole rupees; toFixed so that 8.33% of 25,000 (2,082.50) rounds up as in the PF challan. */
const percentOf = (amount: number, percent: number) => Math.round(Number((amount * percent / 100).toFixed(4)))

/** Monthly employer PF cost when PF is On: PF basic is Gross Salary up to the basic cap. EPF is what is left of the total after EPS. */
export function employerPfCost(grossSalary: number, rates: PfBasicCap & PfPercentages) {
  const pfBasic = Math.min(grossSalary, rates.basicCap)
  const eps = percentOf(pfBasic, rates.employerEpsPercent)
  return {
    pfBasic,
    eps,
    epf: percentOf(pfBasic, rates.employerEpsPercent + rates.employerEpfPercent) - eps,
    edliAndAdmin: percentOf(pfBasic, rates.edliPercent + rates.adminPercent),
  }
}

/** Employer ESIC from the employee's: both are a percentage of the same ESIC wages. Whole rupees. */
export const employerEsicFrom = (employeeEsic: number, rates: Pick<PfPercentages, "employerEsicPercent">) =>
  Math.round(employeeEsic * rates.employerEsicPercent / EMPLOYEE_ESIC_PERCENT)

/** EDLI and PF admin charges on a month's Employer PF; they are not in HR's sheet. PF wages = Employer PF ÷ its percentage. */
export function edliAndAdmin(employerPf: number, rates: PfPercentages) {
  const percent = rates.employerEpsPercent + rates.employerEpfPercent
  const pfWages = percent ? employerPf / percent : 0
  return { edli: pfWages * rates.edliPercent, admin: pfWages * rates.adminPercent }
}

/** Yearly CTC from one month's slip. Employer PF/ESIC count only when switched on; leave encashment and the trip are for staff only. */
export function annualCtc(
  slip: { userType: SalaryUserType; figures: Pick<SalaryFigures, "grossSalary" | "workingDays" | "mealDeduction"> },
  cover: CtcSwitches & { accommodation: boolean },
  rates: CtcInputs,
) {
  const { figures } = slip
  const staff = slip.userType === "Employee"
  const yearlySalary = figures.grossSalary * 12
  const pf = employerPfCost(figures.grossSalary, rates)
  const parts = {
    monthlyGross: figures.grossSalary,
    yearlySalary,
    employerEps: cover.pf ? pf.eps * 12 : 0,
    employerEpf: cover.pf ? pf.epf * 12 : 0,
    pfEdliAndAdmin: cover.pf ? pf.edliAndAdmin * 12 : 0,
    employerEsic: cover.esic ? percentOf(figures.grossSalary, rates.employerEsicPercent) * 12 : 0,
    bonus: Math.round(yearlySalary * BONUS_RATE),
    leaveEncashment: staff && figures.workingDays > 0
      ? Math.round((figures.grossSalary / figures.workingDays) * rates.leaveEncashmentDays)
      : 0,
    trip: staff ? rates.tripYearly : 0,
    // Plates eaten in the CTC month (Meal Deduction ÷ price per plate) × the company's share per plate × 12.
    mealSubsidy: Math.round((figures.mealDeduction / rates.mealPricePerPlate) * (rates.mealCostPerPlate - rates.mealPricePerPlate) * 12),
    accommodation: cover.accommodation ? rates.accommodationMonthly * 12 : 0,
    uniform: rates.uniformYearly,
  }
  return {
    ...parts,
    total: parts.yearlySalary + parts.employerEps + parts.employerEpf + parts.pfEdliAndAdmin + parts.employerEsic + parts.bonus + parts.leaveEncashment + parts.trip + parts.mealSubsidy + parts.accommodation + parts.uniform,
  }
}

/** CTC starts with the 2027-28 year: HR's records for 2026-27 are not complete enough for a correct CTC. */
export const FIRST_CTC_MONTH = "2027-04"

/** Shown wherever a year has no PF and ESIC answer yet. */
export const PF_ESIC_FIRST = "Set PF and ESIC first in HR Tasks → PF and ESIC. The CTC is made after that."

/** One CTC per April–March year (2027-28 onwards) for which HR set PF and ESIC, from that year's first slip (April after the increment, or the joining month). Latest year first. */
export function yearlyCtcs<T extends { month: string } & Parameters<typeof annualCtc>[0]>(
  slips: readonly T[],
  checks: readonly PfEsicCheck[],
  settings: CtcSettings,
  quartersStays: Parameters<typeof stayedInMonth>[0],
) {
  const firstSlipByYear = new Map<string, T>()
  for (const slip of [...slips].sort((left, right) => left.month.localeCompare(right.month))) {
    if (slip.month < FIRST_CTC_MONTH) continue
    const { fromMonth } = bonusYear(slip.month)
    if (!firstSlipByYear.has(fromMonth)) firstSlipByYear.set(fromMonth, slip)
  }
  const years = [...firstSlipByYear.values()].reverse().map((slip) => {
    const yearStart = yearStartOf(slip.month)
    return { year: bonusYear(slip.month), slip, yearStart, cover: checks.find((check) => check.yearStart === yearStart) }
  })
  return {
    ctcs: years.flatMap(({ cover, slip, year, yearStart }) => cover ? [{
      year, slip, ctc: annualCtc(
        slip, { pf: cover.pf, esic: cover.esic, accommodation: stayedInMonth(quartersStays, slip.month) }, ctcInputsForYear(settings, yearStart),
      ),
    }] : []),
    /** Years with an April salary but no PF and ESIC answer. */
    waiting: years.filter(({ cover }) => !cover).map(({ year }) => year.label),
  }
}

/** Every month from April 2026 to the given month, latest first. */
export function salaryMonthsUntil(month: string) {
  const months: string[] = []
  for (let cursor = month; cursor >= FIRST_SALARY_MONTH; cursor = previousMonth(cursor)) months.push(cursor)
  return months
}

function previousMonth(month: string) {
  const [year = 0, monthNumber = 0] = month.split("-").map(Number)
  return monthNumber === 1 ? `${year - 1}-12` : `${year}-${String(monthNumber - 1).padStart(2, "0")}`
}

export function monthLabel(month: string) {
  const [year = 0, monthNumber = 1] = month.split("-").map(Number)
  return new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
}

export const rupees = (value: number) =>
  value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K) {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}
