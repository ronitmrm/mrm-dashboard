import { describe, expect, it } from "vitest"

import {
  hasProductionFloorTaskCapability,
  productionFloorTaskCapability,
  productionFloorTaskForMutation,
  productionFloorTaskIds,
} from "./production-floor-task-capabilities"

describe("production floor task capabilities", () => {
  it("keeps the same planner action independent for every production floor", () => {
    expect(
      productionFloorTaskCapability("conventional", "planner_priority")
    ).toBe(
      "operations.floors.conventional.planner_actions.planner_priority.write"
    )
    expect(productionFloorTaskCapability("cnc", "planner_priority")).toBe(
      "operations.floors.cnc.planner_actions.planner_priority.write"
    )
  })

  it("resolves direct dashboard actions to the exact floor task", () => {
    expect(productionFloorTaskForMutation("setup-release", { productionFloorCode: "cnc" })).toMatchObject({
      capability: "operations.floors.cnc.planner_actions.plan_override.write", legacyCapability: "planning.override.write",
    })
    expect(productionFloorTaskForMutation("raw-material-short-accept", { productionFloorCode: "cnc" })).toMatchObject({
      capability: "operations.floors.cnc.planner_actions.plan_override.write", legacyCapability: "planning.override.write",
    })
    expect(productionFloorTaskForMutation("production-session-efficiency-flag-close", {
      productionFloorCode: "cnc",
    })).toMatchObject({
      capability: "operations.floors.cnc.planning_control.planner_workflow_resolution.write",
      legacyCapability: "operations.shop_floor.write",
    })
    expect(
      productionFloorTaskForMutation("planner-priority", {
        productionFloorCode: "conventional",
      })
    ).toMatchObject({
      capability:
        "operations.floors.conventional.planner_actions.planner_priority.write",
      legacyCapability: "planning.priority.write",
    })
    expect(
      productionFloorTaskForMutation("planner-priority", {
        productionFloorCode: "cnc",
      })
    ).toMatchObject({
      capability:
        "operations.floors.cnc.planner_actions.planner_priority.write",
    })
    expect(
      productionFloorTaskForMutation("raw-material-rejection", {
        productionFloorCode: "cnc",
      })
    ).toMatchObject({
      capability:
        "operations.floors.cnc.planner_actions.raw_material_rejection.write",
      legacyCapability: "planning.raw_material_rejection.write",
    })
  })

  it("denies the same action on a different floor", () => {
    const granted = new Set([
      productionFloorTaskCapability("conventional", "planner_priority"),
    ])

    expect(
      hasProductionFloorTaskCapability(granted, "planner-priority", {
        productionFloorCode: "conventional",
      })
    ).toBe(true)
    expect(
      hasProductionFloorTaskCapability(granted, "planner-priority", {
        productionFloorCode: "cnc",
      })
    ).toBe(false)
  })

  it("routes role workflow entries to their actual production submodule", () => {
    expect(
      productionFloorTaskForMutation("data-entry", {
        entryType: "shop_floor_status",
        productionFloorCode: "forging",
        payload: { stage: "quality_approval" },
      })
    ).toMatchObject({
      capability:
        "operations.floors.forging.quality_control_tasks.quality_approval.write",
    })
    expect(
      productionFloorTaskForMutation("data-entry", {
        entryType: "setup_checklist_session",
        productionFloorCode: "forging",
      })
    ).toMatchObject({
      capability:
        "operations.floors.forging.machinist_tasks.setup_checklist.write",
    })
  })

  it.each(["qc_approval", "shop_floor_rm", "worker_start", "SETTING", "item_complete", "unknown"])(
    "checks the unit for shop floor step %s", (stage) => {
      const forgingOnly = new Set(productionFloorTaskIds.map((id) => productionFloorTaskCapability("forging", id)))
      const allowed = (body: Record<string, unknown>) =>
        hasProductionFloorTaskCapability(forgingOnly, "data-entry", { entryType: "shop_floor_status", ...body })
      expect(allowed({ payload: { stage, productionFloorCode: "forging" } })).toBe(true)
      expect(allowed({ payload: { stage, productionFloorCode: "conventional-02" } })).toBe(false)
      expect(allowed({ floor: "forging", payload: { stage, productionFloorCode: "conventional-02" } })).toBe(false)
    }
  )

  it("does not add PPAC floor gates to company-wide entry workflows", () => {
    expect(
      productionFloorTaskForMutation("data-entry", {
        entryType: "attendance",
        productionFloorCode: "conventional",
      })
    ).toBeNull()
  })
})
