import type { RecruitmentPostRow } from "@workspace/db"
import { describe, expect, it, vi } from "vitest"

import {
  activeEmployeeForCode,
  maintenanceEmployeeOptions,
  productionDispatchApproverOptions,
  productionQualityOptions,
  productionShopFloorOptions,
  productionMachinistOptions,
  productionPlannerOptions,
  productionWorkerOptions,
  recruitmentInterviewerOptions,
  sharedEmployeeMasterRows,
} from "./shared-employee-master"

function post(
  values: Partial<RecruitmentPostRow> &
    Pick<RecruitmentPostRow, "id" | "status">
) {
  return {
    combinedRoleId: null,
    combinedRoleName: null,
    combinedVacancyCode: null,
    department: "Production",
    departmentCode: null,
    designation: "Operator",
    employeeCode: null,
    employeeName: null,
    isPrimaryCombinedPost: false,
    joiningConfirmationDue: false,
    joiningDate: null,
    lastWorkingDate: null,
    postCode: `POST-${values.id}`,
    requirementTemplateCode: null,
    vacancyCode: `VAC-${values.id}`,
    vacancyNumber: values.id,
    ...values,
  } as RecruitmentPostRow
}

describe("shared Employee Master", () => {
  it("finds an active linked employee across departments and ignores a former post", () => {
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", status: "Resigned", department: "Planning", designation: "Planner", employeeCode: "42", employeeName: "Planner One" }),
      post({ id: "2", status: "Occupied", department: "Management", designation: "Manager", employeeCode: "42", employeeName: "Manager One" }),
    ])
    expect(activeEmployeeForCode(rows, " 42 ")).toEqual({ code: "42", name: "Manager One" })
    expect(activeEmployeeForCode(rows, "missing")).toBeNull()
    expect(activeEmployeeForCode(sharedEmployeeMasterRows([
      post({ id: "3", status: "Resigned", employeeCode: "99", employeeName: "Former Employee" }),
    ]), "99")).toBeNull()
  })

  it("offers active maintenance staff from every production unit", () => {
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", status: "Occupied", department: "Ppac Cnc-01 Maintenance", designation: "Assistant", employeeCode: "M-1", employeeName: "Cnc Engineer" }),
      post({ id: "2", status: "Occupied", department: "Ppac Conventional-01 Maintenance", designation: "Manager", employeeCode: "M-2", employeeName: "Conventional Engineer" }),
      post({ id: "3", status: "Occupied", department: "Production", designation: "Operator", employeeCode: "P-1", employeeName: "Operator" }),
      post({ id: "4", status: "Resigned", department: "Maintenance", designation: "Assistant", employeeCode: "M-3", employeeName: "Former Engineer" }),
    ])
    expect(maintenanceEmployeeOptions(rows)).toEqual([
      { code: "M-1", name: "Cnc Engineer" },
      { code: "M-2", name: "Conventional Engineer" },
    ])
  })
  it("includes active CNC Programmer staff and supervisors only in CNC Machinist tasks", () => {
    const department = "Ppac Cnc-01 Programmer"
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", department, departmentCode: "PC0P-2", designation: "Assistant", status: "Occupied", employeeCode: "1", employeeName: "Assistant" }),
      post({ id: "2", department, designation: "HOD", status: "Occupied", employeeCode: "2", employeeName: "HOD" }),
      post({ id: "3", department, designation: "Manager", status: "Occupied", employeeCode: "3", employeeName: "Manager" }),
      post({ id: "4", department, designation: "Assistant", status: "Resigned", employeeCode: "4", employeeName: "Leaving" }),
    ])
    expect(productionMachinistOptions(rows, "cnc").map(({ code }) => code)).toEqual(["1", "2", "3"])
    expect(productionMachinistOptions(rows, "conventional")).toEqual([])
  })

  it("recognizes the unit in current PPAC department names with generated codes", () => {
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", status: "Occupied", department: "Ppac Cnc-01 Shop Floor", departmentCode: "PC0SF", designation: "Assistant", employeeCode: "CNC-SF", employeeName: "CNC employee" }),
      post({ id: "2", status: "Occupied", department: "Ppac Conventional-01 Shop Floor", departmentCode: "PC0SF-2", designation: "Assistant", employeeCode: "CV-SF", employeeName: "Conventional employee" }),
    ])
    expect(productionShopFloorOptions(rows, "cnc")).toEqual([{ code: "CNC-SF", name: "CNC employee" }])
    expect(productionShopFloorOptions(rows, "conventional")).toEqual([{ code: "CV-SF", name: "Conventional employee" }])
  })

  it("provides joined HR employees to every Production floor", () => {
    expect(
      sharedEmployeeMasterRows([
        post({
          employeeCode: "EMP-1",
          employeeName: "Rakesh Harebha",
          id: "1",
          joiningDate: "2026-08-01",
          status: "Occupied",
        }),
      ])
    ).toEqual([
      expect.objectContaining({
        empId: "EMP-1",
        employeeName: "Rakesh Harebha",
        status: "Active",
      }),
    ])
  })

  it("excludes vacant and not-yet-joined appointments", () => {
    expect(
      sharedEmployeeMasterRows([
        post({ id: "1", status: "Vacant" }),
        post({
          employeeCode: "EMP-2",
          employeeName: "Future Employee",
          id: "2",
          status: "Appointed",
        }),
      ])
    ).toEqual([])
  })

  it("offers only active machinists from the selected production unit", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Production Planning & Control Conventional-01",
        designation: "Assistant Machinist",
        employeeCode: "MACH-1",
        employeeName: "Amit",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Production Planning & Control CNC-01",
        designation: "Machinist",
        employeeCode: "MACH-2",
        employeeName: "Bharat",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "Production Planning & Control Conventional-01",
        designation: "Operator",
        employeeCode: "OP-1",
        employeeName: "Chirag",
        id: "3",
        status: "Occupied",
      }),
    ])

    expect(productionMachinistOptions(rows, "conventional")).toEqual([
      { code: "MACH-1", name: "Amit" },
    ])
  })

  it("keeps conventional machinists available after their department is renamed", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Machining Team",
        departmentCode: "PPC-CVM",
        designation: "Assistant",
        employeeCode: "73",
        employeeName: "Dharaviya Ketanbhai",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Machining Team",
        departmentCode: "PPC-CVM",
        designation: "Manager",
        employeeCode: "166",
        employeeName: "Sakhiya Ankit",
        id: "2",
        status: "Occupied",
      }),
    ])

    expect(productionMachinistOptions(rows, "conventional")).toEqual([
      { code: "73", name: "Dharaviya Ketanbhai" },
      { code: "166", name: "Sakhiya Ankit" },
    ])
  })

  it("offers only active Workers from the selected unit's Shop Floor department", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Renamed Shop Floor Team",
        departmentCode: "PPC-CVSF",
        designation: "Assistant",
        employeeCode: "EMP-1",
        employeeName: "Sagar",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Renamed Shop Floor Team",
        departmentCode: "PPC-CVSF",
        designation: "Production Worker",
        employeeCode: "WORK-1",
        employeeName: "Deepak",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "CNC Shop Floor",
        departmentCode: "PPC-CNCSF",
        designation: "Worker",
        employeeCode: "WORK-2",
        employeeName: "Farhan",
        id: "3",
        status: "Occupied",
      }),
      post({
        department: "Machining Team",
        departmentCode: "PPC-CVM",
        designation: "Worker",
        employeeCode: "WORK-3",
        employeeName: "Amit",
        id: "4",
        status: "Occupied",
      }),
    ])

    expect(productionWorkerOptions(rows, "conventional")).toEqual([
      { code: "WORK-1", name: "Deepak" },
    ])
  })

  it("shares Workers between the two Conventional units only", () => {
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", status: "Occupied", departmentCode: "PPC-CVSF", designation: "Worker", employeeCode: "W-1", employeeName: "Zubin" }),
      post({ id: "2", status: "Occupied", departmentCode: "PPC-CV02SF", designation: "Worker", employeeCode: "W-2", employeeName: "Amit" }),
      post({ id: "3", status: "Occupied", departmentCode: "PPC-CNCSF", designation: "Worker", employeeCode: "W-3", employeeName: "Farhan" }),
    ])
    expect(productionWorkerOptions(rows, "conventional")).toEqual([
      { code: "W-1", name: "Zubin" },
      { code: "W-2", name: "Amit", unit: "Conventional-02" },
    ])
    expect(productionWorkerOptions(rows, "conventional-02")).toEqual([
      { code: "W-2", name: "Amit" },
      { code: "W-1", name: "Zubin", unit: "Conventional-01" },
    ])
    expect(productionWorkerOptions(rows, "cnc")).toEqual([{ code: "W-3", name: "Farhan" }])
  })

  it("also offers active forging machinists as workers only in forging", () => {
    const rows = sharedEmployeeMasterRows([
      post({ id: "1", status: "Occupied", departmentCode: "PPC-FGSF", designation: "Worker", employeeCode: "W-1", employeeName: "Worker" }),
      post({ id: "2", status: "Occupied", departmentCode: "PPC-FGM", designation: "Assistant", employeeCode: "M-1", employeeName: "Machinist" }),
      post({ id: "3", status: "Resigned", departmentCode: "PPC-FGM", designation: "Assistant", employeeCode: "M-2", employeeName: "Former machinist" }),
      post({ id: "4", status: "Occupied", departmentCode: "PPC-CVM", designation: "Machinist", employeeCode: "M-3", employeeName: "Conventional machinist" }),
      post({ id: "5", status: "Occupied", departmentCode: "PPC-FGM", designation: "Management", employeeCode: "M-4", employeeName: "Management" }),
    ])
    expect(productionWorkerOptions(rows, "forging")).toEqual([
      { code: "M-1", name: "Machinist" },
      { code: "W-1", name: "Worker" },
    ])
    expect(productionWorkerOptions(rows, "conventional")).toEqual([])
  })

  it("offers only active quality employees from the selected production unit", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Renamed Inprocess Team",
        departmentCode: "PPC-CVIQ",
        designation: "Assistant",
        employeeCode: "QC-1",
        employeeName: "Asha",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Renamed Inprocess Team",
        departmentCode: "PPC-CVIQ",
        designation: "Manager",
        employeeCode: "QC-MGR",
        employeeName: "Bhavesh",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "CNC Inprocess Quality",
        departmentCode: "PPC-CNCIQ",
        designation: "Assistant",
        employeeCode: "QC-2",
        employeeName: "Chetan",
        id: "3",
        status: "Occupied",
      }),
    ])

    expect(productionQualityOptions(rows, "conventional")).toEqual([
      { code: "QC-1", name: "Asha" },
      { code: "QC-MGR", name: "Bhavesh" },
    ])
  })

  it("offers active shop-floor assistants and supervisors only from the selected production unit", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Renamed Floor Team",
        departmentCode: "PPC-CVSF",
        designation: "Assistant",
        employeeCode: "SF-1",
        employeeName: "Deepak",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Renamed Floor Team",
        departmentCode: "PPC-CVSF",
        designation: "Hod",
        employeeCode: "SF-HOD",
        employeeName: "Esha",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "Renamed Floor Team",
        departmentCode: "PPC-CVSF",
        designation: "Manager",
        employeeCode: "SF-MGR",
        employeeName: "Ganesh",
        id: "4",
        status: "Occupied",
      }),
      post({
        department: "CNC Shop Floor",
        departmentCode: "PPC-CNCSF",
        designation: "Assistant",
        employeeCode: "SF-2",
        employeeName: "Farhan",
        id: "3",
        status: "Occupied",
      }),
    ])

    expect(productionShopFloorOptions(rows, "conventional")).toEqual([
      { code: "SF-1", name: "Deepak" },
      { code: "SF-HOD", name: "Esha" },
      { code: "SF-MGR", name: "Ganesh" },
    ])
  })

  it("offers selected-floor planners and shop-floor employees as dispatch approvers", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Production Planning & Control Conventional-01",
        departmentCode: "PPC-CV",
        designation: "Assistant",
        employeeCode: "PLAN-1",
        employeeName: "Asha Planner",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Production Planning & Control Conventional-01",
        designation: "Production Planner",
        employeeCode: "PLAN-2",
        employeeName: "Bharat Planner",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "Conventional Shop Floor",
        departmentCode: "PPC-CVSF",
        designation: "Assistant",
        employeeCode: "SF-1",
        employeeName: "Chetan Shop Floor",
        id: "3",
        status: "Occupied",
      }),
      post({
        department: "CNC Shop Floor",
        departmentCode: "PPC-CNCSF",
        designation: "Assistant",
        employeeCode: "SF-2",
        employeeName: "Deepak CNC",
        id: "4",
        status: "Occupied",
      }),
      post({
        department: "Ppac Conventional-01 Planner",
        departmentCode: "PC0-2",
        designation: "Manager",
        employeeCode: "PLAN-MGR",
        employeeName: "Esha Manager",
        id: "5",
        status: "Occupied",
      }),
    ])

    expect(productionDispatchApproverOptions(rows, "conventional")).toEqual([
      { code: "PLAN-1", name: "Asha Planner" },
      { code: "PLAN-2", name: "Bharat Planner" },
      { code: "SF-1", name: "Chetan Shop Floor" },
      { code: "PLAN-MGR", name: "Esha Manager" },
    ])
    expect(productionPlannerOptions(rows, "conventional")).toEqual([
      { code: "PLAN-1", name: "Asha Planner" },
      { code: "PLAN-2", name: "Bharat Planner" },
      { code: "PLAN-MGR", name: "Esha Manager" },
    ])
  })

  it("offers all active HOD, manager, and management employees as interviewers", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Sales",
        designation: "Hod",
        employeeCode: "HOD-1",
        employeeName: "Amit",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Production",
        designation: "Manager",
        employeeCode: "MGR-1",
        employeeName: "Bina",
        id: "2",
        status: "Occupied",
      }),
      post({
        department: "Management",
        designation: "Management",
        employeeCode: "MGT-1",
        employeeName: "Chirag",
        id: "3",
        status: "Occupied",
      }),
      post({
        department: "Quality",
        designation: "Assistant",
        employeeCode: "AST-1",
        employeeName: "Deepa",
        id: "4",
        status: "Occupied",
      }),
      post({
        department: "Finance",
        designation: "Manager",
        employeeCode: "OLD-1",
        employeeName: "Former Manager",
        id: "5",
        status: "Resigned",
      }),
    ])

    expect(recruitmentInterviewerOptions(rows)).toEqual([
      { code: "HOD-1", name: "Amit" },
      { code: "MGR-1", name: "Bina" },
      { code: "MGT-1", name: "Chirag" },
    ])
  })

  it("keeps resigned interviewers through their last working day in India", () => {
    vi.useFakeTimers()
    try {
      const posts = [post({ id: "1", status: "Resigned", designation: "Manager",
        employeeCode: "101", employeeName: "Leaving Manager", lastWorkingDate: "2026-10-25" })]
      const expected = [{ code: "101", name: "Leaving Manager" }]
      vi.setSystemTime(new Date("2026-10-24T18:29:00Z"))
      expect(recruitmentInterviewerOptions(posts)).toEqual(expected)
      vi.setSystemTime(new Date("2026-10-25T18:29:00Z"))
      expect(recruitmentInterviewerOptions(posts)).toEqual(expected)
      expect(recruitmentInterviewerOptions(sharedEmployeeMasterRows(posts))).toEqual(expected)
      vi.setSystemTime(new Date("2026-10-25T18:30:00Z"))
      expect(recruitmentInterviewerOptions(posts)).toEqual([])
      expect(recruitmentInterviewerOptions(sharedEmployeeMasterRows(posts))).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("offers appointed leadership who already have Employee IDs as interviewers", () => {
    expect(
      recruitmentInterviewerOptions([
        post({
          designation: "Hod",
          employeeCode: "101",
          employeeName: "Appointed Hod",
          id: "1",
          status: "Appointed",
        }),
        post({
          designation: "Manager",
          employeeCode: null,
          employeeName: "Future Manager",
          id: "2",
          status: "Appointed",
        }),
      ])
    ).toEqual([{ code: "101", name: "Appointed Hod" }])
  })

  it("keeps every active post available when one employee has several assignments", () => {
    const rows = sharedEmployeeMasterRows([
      post({
        department: "Production",
        designation: "Assistant",
        employeeCode: "EMP-1",
        employeeName: "Amit",
        id: "1",
        status: "Occupied",
      }),
      post({
        department: "Management",
        designation: "Manager",
        employeeCode: "EMP-1",
        employeeName: "Amit",
        id: "2",
        status: "Occupied",
      }),
    ])

    expect(recruitmentInterviewerOptions(rows)).toEqual([
      { code: "EMP-1", name: "Amit" },
    ])
  })
})
