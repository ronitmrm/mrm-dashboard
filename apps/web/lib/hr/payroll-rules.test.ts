import type { SalaryFigures } from "@workspace/db"
import { expect, it } from "vitest"

import { assessBonus, ctcSwitches, DEFAULT_PF_BASIC_CAP, DEFAULT_PF_PERCENTAGES, DEFAULT_SALARY_SPLIT, edliAndAdmin, employerEsicFrom, employerPfCost, isBonusPayMonth, splitSalary, stayedInMonth } from "./payroll-rules"
import { buildMonthSlips, salaryTerms } from "./payroll-slips"

// Counts 9,400 for the bonus: only late entry (300) and hours missed (2 at 50) stay cut; the 200 uniform recovery does not.
const month = (presentDays: number) => ({ figures: {
  presentDays, totalPayDays: 25, paidLeave: 2, grossEarning: 12_150, overtimeAmount: 500, extraHoursAmount: 100, leaveEncashment: 250, travelExpenses: 700,
  pf: 1_000, esic: 80, advanceDeduction: 2_000, loanDeduction: 500, lateEntryDeduction: 300, otherDeduction: 300, netPay: 7_970,
  details: { otherDeductionHours: "2:00", perHourRate: 50, perDaySalary: 400 },
} as SalaryFigures })

// Rule confirmed by HR 2026-12-30: 8.33% of Net Pay + PF + ESIC + Advance + Loan − OT − Extra Hours − Paid Leave − Leave Encashment − Travel.
it("pays workers with 180 present days and staff who joined by 30 September", () => {
  const twelveMonths = Array.from({ length: 12 }, () => month(15))
  expect(assessBonus({ userType: "Worker", term: null, month: "2027-03", slips: twelveMonths }))
    .toMatchObject({ eligible: true, amount: Math.round(12 * 9_400 * 0.0833) })
  expect(assessBonus({ userType: "Worker", term: null, month: "2027-03", slips: twelveMonths.slice(1) }).eligible).toBe(false)
  const staff = (joinedOn: string) => assessBonus({ userType: "Employee", term: { joinedOn, endedOn: null }, month: "2027-03", slips: [month(1)] })
  expect(staff("2026-09-30").eligible).toBe(true)
  expect(staff("2026-10-01").eligible).toBe(false)
})

it("does not pay a rejoined staff member again for months paid when they left", () => {
  const slips = [{ ...month(20), bonusPaid: true }, month(20)]
  expect(assessBonus({ userType: "Employee", term: { joinedOn: "2026-08-05", endedOn: null }, month: "2027-03", slips }))
    .toMatchObject({ amount: Math.round(9_400 * 0.0833), presentDays: 40 })
})

it("pays in March, or in a staff member's leaving month", () => {
  expect(isBonusPayMonth("Worker", null, "2027-03")).toBe(true)
  expect(isBonusPayMonth("Employee", { joinedOn: "2020-01-01", endedOn: "2026-11-15" }, "2026-11")).toBe(true)
  expect(isBonusPayMonth("Worker", { joinedOn: "2020-01-01", endedOn: "2026-11-15" }, "2026-11")).toBe(false)
})

it("pays staff in their leaving month only when they left with process, before their post is refilled too", () => {
  const bonus = (exitType: string, plannedEndOn = "2026-11-15") => buildMonthSlips({
    month: "2026-11", earlierSlips: [], cover: new Map(),
    rows: [{ rowNumber: 2, employeeCode: "1", employeeName: "A", userType: "Employee", figures: month(20).figures, paidBonus: 0 }],
    terms: salaryTerms([{ id: "a", employeeCode: "1", joinedOn: "2020-01-01", endedOn: null, plannedEndOn, exitType } as never]),
  })[0]
  expect(bonus("Resigned")).toMatchObject({ bonus: Math.round(9_400 * 0.0833) })
  // Relieved on the 1st after working the whole of November.
  expect(bonus("Resigned", "2026-12-01")).toMatchObject({ bonus: Math.round(9_400 * 0.0833) })
  expect(bonus("Left Without Process", "2026-12-01")).toMatchObject({ bonus: 0, bonusNote: "No bonus: Left without process" })
  expect(bonus("Left Without Process")).toMatchObject({ bonus: 0, bonusNote: "No bonus: Left without process" })
})

it("keeps a bonus HR already paid, and gives none to staff who leave within 6 months", () => {
  const bonus = (paidBonus: number, joinedOn: string) => buildMonthSlips({
    month: "2026-11", earlierSlips: [], cover: new Map(),
    rows: [{ rowNumber: 2, employeeCode: "1", employeeName: "A", userType: "Employee", figures: month(20).figures, paidBonus }],
    terms: salaryTerms([{ id: "a", employeeCode: "1", joinedOn, endedOn: "2026-11-15", exitType: "Resigned" } as never]),
  })[0]!.bonus
  expect(bonus(5_402, "2020-01-01")).toBe(5_402)
  expect(bonus(0, "2026-05-15")).toBe(Math.round(9_400 * 0.0833))
  expect(bonus(0, "2026-05-17")).toBe(0)
})

it("does not count months before a worker left without process and rejoined", () => {
  const present = (exitType: string) => buildMonthSlips({
    month: "2027-03", cover: new Map(),
    rows: [{ rowNumber: 2, employeeCode: "1", employeeName: "A", userType: "Worker", figures: month(20).figures, paidBonus: 0 }],
    earlierSlips: ["2026-04", "2026-05", "2026-08"].map((slipMonth) => ({ employeeCode: "1", month: slipMonth, bonus: 0, ...month(70) }) as never),
    terms: salaryTerms([
      { id: "a", employeeCode: "1", joinedOn: "2025-01-01", endedOn: "2026-05-20", exitType },
      { id: "b", employeeCode: "1", joinedOn: "2026-08-02", endedOn: null, plannedEndOn: null, exitType: null },
    ] as never),
  })[0]!.bonusNote
  expect(present("Resigned")).toBe("230 present days")
  expect(present("Left Without Process")).toBe("No bonus: 90 of 180 present days")
})

it("switches PF/ESIC on for staff and off for workers unless set in Employee Data", () => {
  const blank = { pfStatus: "", esicStatus: "" }
  expect(ctcSwitches(blank, "HOD")).toEqual({ pf: true, esic: true })
  expect(ctcSwitches(blank, "Worker")).toEqual({ pf: false, esic: false })
  expect(ctcSwitches({ pfStatus: "On", esicStatus: "Off" }, "Worker")).toEqual({ pf: true, esic: false })
})

it("adds accommodation when a staff quarters stay covers the CTC month", () => {
  const stays = [{ inDate: "2026-04-20", outDate: "2026-06-02" }]
  expect(stayedInMonth(stays, "2026-04")).toBe(true)
  expect(stayedInMonth(stays, "2026-07")).toBe(false)
  expect(stayedInMonth([{ inDate: "2026-05-01", outDate: null }], "2027-04")).toBe(true)
})

// EPFO FAQ: employer pays 12% PF + 0.5% EDLI + 0.5% admin on PF wage, capped at ₹25,000.
it("works out employer PF on Gross Salary up to the PF basic cap", () => {
  const rates = { ...DEFAULT_PF_BASIC_CAP, ...DEFAULT_PF_PERCENTAGES }
  expect(employerPfCost(20_000, rates)).toEqual({ pfBasic: 20_000, eps: 1_666, epf: 734, edliAndAdmin: 200 })
  expect(employerPfCost(40_000, rates)).toEqual({ pfBasic: 25_000, eps: 2_083, epf: 917, edliAndAdmin: 250 })
  // HR's own break-up (2026-12-31): 2,083 + 917 on 25,000 gives EDLI 125 and Admin 125; employee ESIC 150 gives employer ESIC 650.
  expect(edliAndAdmin(2_083 + 917, rates)).toEqual({ edli: 125, admin: 125 })
  expect(employerEsicFrom(150, rates)).toBe(650)
})

// Figures from the payslip format HR supplied, and an amount whose parts do not round evenly.
it("divides the salary by the percentages without losing a paisa", () => {
  expect(splitSalary(923.04, DEFAULT_SALARY_SPLIT).map(({ amount }) => amount)).toEqual([599.98, 184.61, 46.15, 46.15, 46.15])
  const thirds = splitSalary(100.01, { basic: 33.33, hra: 33.33, conveyance: 33.34, medical: 0, misc: 0 })
  expect(thirds).toHaveLength(3)
  expect(thirds.reduce((total, { amount }) => total + Math.round(amount * 100), 0)).toBe(10_001)
})
