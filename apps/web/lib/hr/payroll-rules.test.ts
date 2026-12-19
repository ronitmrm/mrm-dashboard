import { expect, it } from "vitest"

import { assessBonus, isBonusPayMonth, ctcSwitches } from "./payroll-rules"

const month = (presentDays: number, grossEarning = 10_000) =>
  ({ figures: { grossEarning, overtimeAmount: 500, extraHoursAmount: 100, presentDays } })

// Agreed bonus rules: 8.33% of Gross Earning less OT and Extra Hours amounts.
it("pays workers with 180 present days and staff who joined by 30 September", () => {
  const twelveMonths = Array.from({ length: 12 }, () => month(15))
  expect(assessBonus({ userType: "Worker", term: null, month: "2027-03", slips: twelveMonths }))
    .toMatchObject({ eligible: true, amount: Math.round(12 * 9_400 * 0.0833) })
  expect(assessBonus({ userType: "Worker", term: null, month: "2027-03", slips: twelveMonths.slice(1) }).eligible).toBe(false)
  const staff = (joinedOn: string) => assessBonus({ userType: "Employee", term: { joinedOn, endedOn: null }, month: "2027-03", slips: [month(1)] })
  expect(staff("2026-09-30").eligible).toBe(true)
  expect(staff("2026-10-01").eligible).toBe(false)
})

it("pays in March, or in a staff member's leaving month", () => {
  expect(isBonusPayMonth("Worker", null, "2027-03")).toBe(true)
  expect(isBonusPayMonth("Employee", { joinedOn: "2020-01-01", endedOn: "2026-11-15" }, "2026-11")).toBe(true)
  expect(isBonusPayMonth("Worker", { joinedOn: "2020-01-01", endedOn: "2026-11-15" }, "2026-11")).toBe(false)
})

it("switches PF/ESIC on for staff, off for workers, and accommodation off unless set in Employee Data", () => {
  const blank = { pfStatus: "", esicStatus: "", accommodation: "" }
  expect(ctcSwitches(blank, "HOD")).toEqual({ pf: true, esic: true, accommodation: false })
  expect(ctcSwitches(blank, "Worker")).toEqual({ pf: false, esic: false, accommodation: false })
  expect(ctcSwitches({ pfStatus: "On", esicStatus: "Off", accommodation: "On" }, "Worker")).toEqual({ pf: true, esic: false, accommodation: true })
})
