import "server-only"
import {
  productionFloors,
  type ProductionFloorCode,
} from "@workspace/db/production-floors"

import { listGrantedCapabilities } from "./require-capability"
import { commercialTaskCapabilities } from "./task-capabilities"

const unitCapability = (floor: ProductionFloorCode) =>
  `pricing.drawing_history.units.${floor}.update`

/** Quality HODs edit their own unit; the all-units permission also covers remarks. */
export async function drawingRegisterEditAccess(userId: string) {
  const all = commercialTaskCapabilities.updateDrawingHistory
  const granted = new Set(
    await listGrantedCapabilities(userId, [
      all,
      ...productionFloors.map(({ code }) => unitCapability(code)),
    ])
  )
  return {
    remarks: granted.has(all),
    units: productionFloors
      .map(({ code }) => code)
      .filter((code) => granted.has(all) || granted.has(unitCapability(code))),
  }
}
