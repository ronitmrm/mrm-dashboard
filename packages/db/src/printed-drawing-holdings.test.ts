import type { Pool } from "pg"
import { describe, expect, it, vi } from "vitest"

import { createPrintedDrawingHoldingsRepository } from "./printed-drawing-holdings"

const input = {
  organizationCode: "MRMPL",
  drawingId: "drawing-1",
  holdings: [
    { productionFloorCode: "conventional" as const, quantity: 0, location: "" },
    { productionFloorCode: "cnc" as const, quantity: 3, location: " Rack A " },
  ],
  remarks: " Old copies destroyed ",
  actorUserId: "user-1",
}

function repositoryWith(query: ReturnType<typeof vi.fn>) {
  return createPrintedDrawingHoldingsRepository({
    pool: {
      connect: async () => ({ query, release: vi.fn() }),
    } as unknown as Pool,
  })
}

describe("Master List of Drawings quantities", () => {
  it("saves every changed unit and the remarks together, without needing a location", async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1 })
    await repositoryWith(query).saveForOrganization(input)
    expect(query.mock.calls.map(([, values]) => values)).toEqual([
      undefined,
      ["MRMPL", "drawing-1"],
      ["drawing-1", "conventional", 0, "", "user-1"],
      ["drawing-1", "cnc", 3, "Rack A", "user-1"],
      ["drawing-1", "Old copies destroyed", "user-1"],
      undefined,
    ])
  })
})
