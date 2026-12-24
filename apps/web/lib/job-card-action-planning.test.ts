import { describe, expect, it } from "vitest"

import { dispatchReadyJobCards, isDispatchedJobCard } from "./job-card-action-planning"

describe("dispatchReadyJobCards", () => {
  it("offers only recorded final-setup good not already dispatched", () => {
    expect(
      dispatchReadyJobCards(
        [
          { dispatchStatus: "In production", jcNo: "JC-READY", orderPcs: 90, finalSetupGoodPieces: 80, dispatchAvailablePieces: 80, machiningLocation: "CNC-01", rmPoNo: "RM-1", fgPoNo: "FG-1", setupTwoMakeModels: "MRM D-1 (NC1)", partCode: "P-1", materialGrade: "C3604" },
          { dispatchStatus: "Partially dispatched", jcNo: "JC-PARTIAL", finalSetupGoodPieces: 100, dispatchedPieces: 60, dispatchAvailablePieces: 40 },
          { dispatchStatus: "Shifted to dispatch", jcNo: "JC-DISPATCHED", finalSetupGoodPieces: 100, dispatchAvailablePieces: 30 },
          { dispatchStatus: "In production", jcNo: "JC-NO-GOOD", dispatchAvailablePieces: 0 },
        ],
      ),
    ).toEqual([
      { jobCard: "JC-PARTIAL", availablePieces: 40, dispatchedPieces: 60, finishedGoodPieces: 100, orderPieces: 0, machiningLocation: "", rmPoNo: "", fgPoNo: "", setupTwoMakeModels: "", partCode: "", materialGrade: "" },
      { jobCard: "JC-READY", availablePieces: 80, dispatchedPieces: 0, finishedGoodPieces: 80, orderPieces: 90, machiningLocation: "CNC-01", rmPoNo: "RM-1", fgPoNo: "FG-1", setupTwoMakeModels: "MRM D-1 (NC1)", partCode: "P-1", materialGrade: "C3604" },
    ])
  })
})

it("treats only fully shipped Job Cards as dispatched for planner actions", () => {
  expect([
    { dispatchStatus: "Shifted to dispatch", dispatchedPieces: null, orderPcs: 100 },
    { dispatchStatus: "Partially dispatched", dispatchedPieces: 100, orderPcs: 100 },
    { dispatchStatus: "Partially dispatched", dispatchedPieces: 40, orderPcs: 100 },
    { dispatchStatus: "In production", dispatchedPieces: 0, orderPcs: 0 },
  ].map(isDispatchedJobCard)).toEqual([true, true, false, false])
})
