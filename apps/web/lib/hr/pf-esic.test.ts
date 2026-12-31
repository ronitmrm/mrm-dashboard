import { expect, it } from "vitest"

import { groupEmployeeTerms } from "../../../../packages/db/src/employee-terms"

import { yearlyCtcs } from "./payroll-rules"
import { pfEsicTasks } from "./pf-esic"

const term = (employeeCode: string, joinedOn: string) => ({
  employeeCode, joinedOn, endedOn: null, anchorId: employeeCode, assignments: [{ employeeName: employeeCode, department: null, designation: "Assistant" }],
})
const terms = [term("old", "2020-01-01"), term("new", "2027-01-05")]
const pending = (today: string, checks: Parameters<typeof pfEsicTasks>[0]["checks"], april = false) => pfEsicTasks({
  terms, checks, today, details: new Map(),
  salaries: april ? terms.map(({ employeeCode }) => ({ employeeCode, month: "2027-04", grossSalary: 22_000, pf: 2_640, esic: 0 })) : [],
}).pending.map(({ chosen, employeeCode }) => [employeeCode, chosen])

// HR (2026-12-31): asked after joining, again for everyone after April, and no CTC before it is set.
it("asks for PF and ESIC after joining and again for everyone after April", () => {
  const check = { employeeCode: "new", yearStart: 2026, pf: true, esic: true, checkedOn: "2027-01-06", checkedBy: null }
  expect(pending("2027-01-06", [])).toEqual([["new", null]])
  expect(pending("2027-01-07", [check])).toEqual([])
  expect(pending("2027-04-20", [check])).toEqual([])
  expect(pending("2027-05-05", [check], true)).toEqual([["new", { pf: true, esic: true }], ["old", { pf: true, esic: false }]])
  const slip = { month: "2027-04", userType: "Employee" as const, figures: { grossSalary: 20_000, workingDays: 26, mealDeduction: 0 } }
  const settings = { rates: [], basicCaps: [], pfPercentages: [], salarySplits: [] }
  expect(yearlyCtcs([slip], [check], settings, [])).toEqual({ ctcs: [], waiting: ["2027-28"] })
  expect(yearlyCtcs([slip], [{ ...check, yearStart: 2027 }], settings, []).ctcs[0]?.ctc.employerEsic).toBe(650 * 12)
})

// Employee 533 (2026-12-31): a Worker record that ended must not hide the current HOD post with the same joining date.
it("takes the current post when an ended one has the same joining date", () => {
  const post = (id: string, designation: string, endedOn: string | null) => ({ id, employeeCode: "533", joinedOn: "2026-09-10", endedOn, designation })
  expect(groupEmployeeTerms([post("a", "HOD", null), post("b", "Worker", "2026-09-28")])[0]?.assignments.at(-1)?.designation).toBe("HOD")
})
