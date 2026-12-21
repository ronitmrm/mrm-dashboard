import type { CtcRates, SalaryFigures, SalaryUserType } from "@workspace/db"

export const BONUS_RATE = 0.0833
export const WORKER_BONUS_MIN_PRESENT_DAYS = 180
/** Used until HR saves a year's rates on Salary → CTC Rates. */
export const DEFAULT_CTC_RATES: CtcRates = {
  mealPricePerPlate: 20, mealCostPerPlate: 70, uniformYearly: 4000, accommodationMonthly: 0, leaveEncashmentDays: 18, tripYearly: 5000,
  // EPFO wage ceiling ₹25,000 from 17 Sep 2026; company PF 12% (EPS 8.33% + EPF 3.67%), EDLI 0.5%, admin 0.5%.
  pfWageLimit: 25000, employerPfPercent: 12, edliPercent: 0.5, pfAdminPercent: 0.5,
}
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

type BonusFigures = Pick<SalaryFigures, "grossEarning" | "overtimeAmount" | "extraHoursAmount" | "presentDays">

/** 8.33% applies to Gross Earning without Overtime and Extra Hours amounts. */
export const bonusBase = (figures: BonusFigures) =>
  Math.max(0, figures.grossEarning - figures.overtimeAmount - figures.extraHoursAmount)

/** Everyone is paid with March salary; staff who leave are paid with their leaving month's salary. */
export function isBonusPayMonth(userType: SalaryUserType, term: EmploymentTerm | null, month: string) {
  if (month.endsWith("-03")) return true
  return userType === "Employee" && term?.endedOn?.slice(0, 7) === month
}

/**
 * Bonus for one employee from the slips of one bonus year (up to the month assessed).
 * Workers need 180 present days; staff must have joined by 30 September of the bonus year.
 */
export function assessBonus(input: { userType: SalaryUserType; term: EmploymentTerm | null; month: string; slips: readonly { figures: BonusFigures }[] }) {
  const base = input.slips.reduce((total, slip) => total + bonusBase(slip.figures), 0)
  const presentDays = input.slips.reduce((total, slip) => total + slip.figures.presentDays, 0)
  const amount = Math.round(base * BONUS_RATE)
  const result = (eligible: boolean, reason: string) => ({ eligible, reason, base, presentDays, amount: eligible ? amount : 0 })
  if (input.userType === "Worker") {
    return presentDays >= WORKER_BONUS_MIN_PRESENT_DAYS
      ? result(true, `${presentDays} present days`)
      : result(false, `${presentDays} of ${WORKER_BONUS_MIN_PRESENT_DAYS} present days`)
  }
  const joinedOn = input.term?.joinedOn
  if (!joinedOn) return result(false, "Joining date not recorded in Employee Master")
  return joinedOn <= bonusYear(input.month).staffJoinCutoff
    ? result(true, "Joined by 30 Sep")
    : result(false, "Joined after 30 Sep")
}

/** Financial year start (2026 for 2026-27) of a month. */
export const yearStartOf = (month: string) => Number(bonusYear(month).fromMonth.slice(0, 4))

/** A year's saved rates, else the latest earlier year's, else the defaults. */
export function ctcRatesForYear(saved: readonly ({ yearStart: number } & CtcRates)[], yearStart: number): CtcRates {
  const rates = saved.filter((row) => row.yearStart <= yearStart).sort((left, right) => right.yearStart - left.yearStart)[0]
  return rates ? {
    mealPricePerPlate: rates.mealPricePerPlate, mealCostPerPlate: rates.mealCostPerPlate,
    uniformYearly: rates.uniformYearly, accommodationMonthly: rates.accommodationMonthly,
    leaveEncashmentDays: rates.leaveEncashmentDays, tripYearly: rates.tripYearly,
    pfWageLimit: rates.pfWageLimit, employerPfPercent: rates.employerPfPercent,
    edliPercent: rates.edliPercent, pfAdminPercent: rates.pfAdminPercent,
  } : DEFAULT_CTC_RATES
}

export type CtcSwitches = { pf: boolean; esic: boolean }

const switchedOn = /^(on|yes|y|active|applicable|true)$/i
const switchedOff = /^(off|no|n|inactive|not active|not applicable|na|n\/a|false)$/i

/** PF/ESIC switches from Employee Data ("On"/"Off"). Blank follows the designation: on for staff, off for Worker. */
export function ctcSwitches(term: { pfStatus: string; esicStatus: string }, designation: string | null): CtcSwitches {
  const fallback = !/\bworker\b/i.test(designation ?? "")
  const read = (value: string) => switchedOn.test(value.trim()) ? true : switchedOff.test(value.trim()) ? false : fallback
  return { pf: read(term.pfStatus), esic: read(term.esicStatus) }
}

/** Whether any staff quarters stay covers part of a month (the CTC month gets the room cost). */
export const stayedInMonth = (stays: readonly { inDate: string; outDate: string | null }[], month: string) =>
  stays.some((stay) => stay.inDate <= `${month}-31` && (!stay.outDate || stay.outDate >= `${month}-01`))

/** Monthly company PF cost when PF is On: PF wage is Gross Salary up to the PF wage limit. */
export function companyPf(grossSalary: number, rates: CtcRates) {
  const pfWage = Math.min(grossSalary, rates.pfWageLimit)
  return {
    pfWage,
    employerPf: Math.round(pfWage * rates.employerPfPercent / 100),
    edliAndAdmin: Math.round(pfWage * (rates.edliPercent + rates.pfAdminPercent) / 100),
  }
}

/** Yearly CTC from one month's slip. Company PF/ESIC count only when switched on; leave encashment and the trip are for staff only. */
export function annualCtc(
  slip: { userType: SalaryUserType; figures: Pick<SalaryFigures, "grossSalary" | "employerEsic" | "workingDays" | "mealDeduction"> },
  cover: CtcSwitches & { accommodation: boolean },
  rates: CtcRates,
) {
  const { figures } = slip
  const staff = slip.userType === "Employee"
  const yearlySalary = figures.grossSalary * 12
  const pf = companyPf(figures.grossSalary, rates)
  const parts = {
    monthlyGross: figures.grossSalary,
    yearlySalary,
    employerPf: cover.pf ? pf.employerPf * 12 : 0,
    pfEdliAndAdmin: cover.pf ? pf.edliAndAdmin * 12 : 0,
    employerEsic: cover.esic ? figures.employerEsic * 12 : 0,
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
    total: parts.yearlySalary + parts.employerPf + parts.pfEdliAndAdmin + parts.employerEsic + parts.bonus + parts.leaveEncashment + parts.trip + parts.mealSubsidy + parts.accommodation + parts.uniform,
  }
}

/** One CTC per April–March year, from that year's first slip (April after the increment, or the joining month). Latest year first. */
export function yearlyCtcs<T extends { month: string } & Parameters<typeof annualCtc>[0]>(
  slips: readonly T[],
  cover: CtcSwitches,
  savedRates: Parameters<typeof ctcRatesForYear>[0],
  quartersStays: Parameters<typeof stayedInMonth>[0],
) {
  const firstSlipByYear = new Map<string, T>()
  for (const slip of [...slips].sort((left, right) => left.month.localeCompare(right.month))) {
    const { fromMonth } = bonusYear(slip.month)
    if (!firstSlipByYear.has(fromMonth)) firstSlipByYear.set(fromMonth, slip)
  }
  return [...firstSlipByYear.values()].reverse().map((slip) => ({
    year: bonusYear(slip.month), slip, ctc: annualCtc(
      slip, { ...cover, accommodation: stayedInMonth(quartersStays, slip.month) }, ctcRatesForYear(savedRates, yearStartOf(slip.month)),
    ),
  }))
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
