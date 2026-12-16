import { describe, expect, it } from "vitest";

import {
  priorityChangePlan,
  priorityPlanQueueBeforeSetups,
  priorityPlanStepPreviewState,
  priorityPlanStepWindows,
} from "./priority-change-plan";

function row(overrides: Record<string, unknown>) {
  return {
    optionNumber: "1",
    setupPlannedDate: "5-July-26",
    plannedProductionStartDate: "5-July-26",
    plannedProductionEndDate: "5-July-26",
    runningStatus: "Planned",
    shopFloorStage: "",
    ...overrides,
  };
}

describe("priorityChangePlan", () => {
  it("keeps a running downstream setup in progress when its reopened upstream setup moves forward", () => {
    const plan = priorityChangePlan({ machinePlanDetailRows: [
      row({ jcNo: "P1413", partCode: "M1368B", setupNo: "1", machine: "HX-01", shopFloorStage: "planned", rawActualQty: 7336,
        plannedProductionStartDate: "13-Oct-26", plannedProductionEndDate: "20-Oct-26" }),
      row({ jcNo: "P1413", partCode: "M1368B", setupNo: "2", machine: "CNC-4", shopFloorStage: "operator_started", runningStatus: "Running", rawActualQty: 280,
        actualProductionStartDate: "10-Oct-26", plannedProductionStartDate: "10-Oct-26", plannedProductionEndDate: "20-Oct-26" }),
      row({ jcNo: "P2057", partCode: "R74", setupNo: "1", machine: "HX-01", shopFloorStage: "raw_material_at_machine",
        plannedProductionStartDate: "11-Oct-26", plannedProductionEndDate: "12-Oct-26" }),
    ] }, "M1368B", "P1413")
    const windows = priorityPlanStepWindows(plan.steps, { [plan.steps[0]!.blockers[0]!.key]: true })
    expect(windows.get(plan.steps[0]!.key)).toEqual({ startDate: "11-Oct-26", endDate: "18-Oct-26" })
    expect(windows.get(plan.steps[1]!.key)).toEqual({ startDate: "10-Oct-26", endDate: "20-Oct-26" })
    const delayed = priorityPlanStepWindows([{ ...plan.steps[0]!, endDate: "29-Oct-26" }, plan.steps[1]!], {})
    expect(delayed.get(plan.steps[1]!.key)).toEqual({ startDate: "10-Oct-26", endDate: "29-Oct-26" })
  })

  it("keeps the end date when setup 1 is the running setup", () => {
    const plan = priorityChangePlan({ machinePlanDetailRows: [
      row({ jcNo: "P3550", partCode: "M114", setupNo: "1", machine: "AC-03", shopFloorStage: "operator_started", runningStatus: "Running",
        actualProductionStartDate: "14-Dec-26", plannedProductionEndDate: "20-Dec-26" }),
    ] }, "M114", "P3550")
    expect(priorityPlanStepWindows(plan.steps, {}).get(plan.steps[0]!.key)).toEqual({ startDate: "14-Dec-26", endDate: "20-Dec-26" })
  })

  it("protects cross-machine tooling through the run and skips holidays", () => {
    const allocation = { F1: 1 };
    const target = row({ jcNo: "A", partCode: "P", setupNo: "1", machine: "M1",
      plannedProductionStartDate: "28-Sept-26", plannedProductionEndDate: "29-Sept-26",
      requiredToolingCodes: ["F1"], toolingAllocatedQuantities: allocation });
    const source = { planningHolidayRows: [{ date: "26-Sept-26", dayType: "Holiday" }], machinePlanDetailRows: [target,
      row({ jcNo: "B", machine: "M2", requiredToolingCodes: ["F1"], shopFloorStage: "operator_started",
        plannedProductionStartDate: "21-Sept-26", plannedProductionEndDate: "24-Sept-26" }),
      row({ jcNo: "C", machine: "M1", plannedProductionStartDate: "21-Sept-26", plannedProductionEndDate: "23-Sept-26" }),
    ] };
    const preview = () => { const plan = priorityChangePlan(source, "P", "A"); return priorityPlanStepWindows(plan.steps, {}).get(plan.steps[0]!.key); };
    expect(preview()).toEqual({ startDate: "25-Sept-26", endDate: "28-Sept-26" });
    source.planningHolidayRows.push({ date: "25-Sept-26", dayType: "Working Friday" });
    expect(preview()).toEqual({ startDate: "25-Sept-26", endDate: "27-Sept-26" });
    allocation.F1 = 2;
    expect(preview()).toEqual({ startDate: "21-Sept-26", endDate: "22-Sept-26" });
    allocation.F1 = 0;
    expect(preview()).toEqual({ startDate: "", endDate: "" });
  });
  it("hides downstream setup dates until the previous setup is confirmed", () => {
    expect(priorityPlanStepPreviewState("setup-1", {}, "setup-1")).toEqual({
      datesVisible: true,
      label: "Editing",
    });
    expect(priorityPlanStepPreviewState("setup-2", {}, "setup-1")).toEqual({
      datesVisible: false,
      label: "Waiting",
    });
    expect(
      priorityPlanStepPreviewState(
        "setup-1",
        { "setup-1": true },
        "setup-2"
      )
    ).toEqual({ datesVisible: true, label: "Confirmed" });
  });

  it("keeps downstream setup preview behind the previous setup when setup 1 waits for a running machine", () => {
    const productionControl = {
      machinePlanDetailRows: [
        row({
          jcNo: "JC-M8",
          partCode: "M8",
          setupNo: "1",
          machine: "AC701",
          plannedProductionStartDate: "1-July-26",
          plannedProductionEndDate: "15-July-26",
          runningStatus: "Running",
          shopFloorStage: "operator_started",
        }),
        row({ jcNo: "JC-046", partCode: "M62", setupNo: "1", machine: "AC701" }),
        row({ jcNo: "JC-046", partCode: "M62", setupNo: "2", machine: "SA705" }),
        row({ jcNo: "JC-046", partCode: "M62", setupNo: "3", machine: "SA705" }),
      ],
    };

    const plan = priorityChangePlan(productionControl, "M62", "JC-046");
    const windows = priorityPlanStepWindows(plan.steps, {});

    expect(plan.steps.map((step) => [step.setupNo, step.machine])).toEqual([
      ["1", "AC701"],
      ["2", "SA705"],
      ["3", "SA705"],
    ]);
    expect(windows.get(plan.steps[0]!.key)).toMatchObject({ startDate: "16-July-26", endDate: "16-July-26" });
    expect(windows.get(plan.steps[1]!.key)?.startDate).toBe("17-July-26");
    expect(windows.get(plan.steps[2]!.key)?.startDate).toBe("19-July-26");
  });

  it("lets the planner choose first, second, or current position on a downstream queue", () => {
    const productionControl = {
      machinePlanDetailRows: [
        row({
          jcNo: "JC-M8",
          partCode: "M8",
          setupNo: "1",
          machine: "AC701",
          plannedProductionStartDate: "1-July-26",
          plannedProductionEndDate: "15-July-26",
          runningStatus: "Running",
          shopFloorStage: "operator_started",
        }),
        row({ jcNo: "JC-046", partCode: "M62", setupNo: "1", machine: "AC701" }),
        row({
          jcNo: "JC-077",
          partCode: "M108",
          setupNo: "2",
          machine: "SA705",
          plannedProductionStartDate: "5-July-26",
          plannedProductionEndDate: "25-July-26",
        }),
        row({
          jcNo: "JC-045",
          partCode: "M61",
          setupNo: "2",
          machine: "SA705",
          plannedProductionStartDate: "26-July-26",
          plannedProductionEndDate: "26-July-26",
        }),
        row({
          jcNo: "JC-046",
          partCode: "M62",
          setupNo: "2",
          machine: "SA705",
          plannedProductionStartDate: "27-July-26",
          plannedProductionEndDate: "27-July-26",
        }),
        row({
          jcNo: "JC-045",
          partCode: "M61",
          setupNo: "3",
          machine: "SA705",
          plannedProductionStartDate: "28-July-26",
          plannedProductionEndDate: "28-July-26",
        }),
        row({
          jcNo: "JC-046",
          partCode: "M62",
          setupNo: "3",
          machine: "SA705",
          plannedProductionStartDate: "29-July-26",
          plannedProductionEndDate: "29-July-26",
        }),
      ],
    };

    const plan = priorityChangePlan(productionControl, "M62", "JC-046");
    const setupTwo = plan.steps.find((step) => step.setupNo === "2")!;
    const setupThree = plan.steps.find((step) => step.setupNo === "3")!;
    const m108 = setupTwo.blockers.find((blocker) => blocker.itemCode === "M108")!;
    const m61SetupTwo = setupTwo.blockers.find((blocker) => blocker.itemCode === "M61" && blocker.setupNo === "2")!;
    const m61SetupThree = setupThree.blockers.find((blocker) => blocker.itemCode === "M61" && blocker.setupNo === "3")!;

    const firstPosition = priorityPlanStepWindows(plan.steps, {});
    const secondPosition = priorityPlanStepWindows(plan.steps, {}, { [setupTwo.key]: m108.key });
    const currentPosition = priorityPlanStepWindows(plan.steps, {}, {
      [setupTwo.key]: m61SetupTwo.key,
      [setupThree.key]: m61SetupThree.key,
    });

    expect(firstPosition.get(setupTwo.key)?.startDate).toBe("17-July-26");
    expect(secondPosition.get(setupTwo.key)?.startDate).toBe("26-July-26");
    expect(currentPosition.get(setupTwo.key)?.startDate).toBe("27-July-26");
    expect(currentPosition.get(setupThree.key)?.startDate).toBe("29-July-26");
    expect(priorityPlanQueueBeforeSetups(plan.steps, { [setupTwo.key]: m108.key })).toEqual([
      { targetSetupNo: "2", jcNo: "JC-077", setupNo: "2", machine: "SA705" },
    ]);
  });
});
