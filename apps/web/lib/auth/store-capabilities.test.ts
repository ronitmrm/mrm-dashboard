import { describe, expect, it } from "vitest"

import { storeCapabilities, storeNavigationAccess } from "./store-capabilities"

describe("store page capability contract", () => {
  it("keeps each Store page and asset history independently grantable", () => {
    expect(storeCapabilities).toEqual({
      assetHistory: {
        read: "store.asset_history.read",
      },
      assetLifecycle: {
        write: "store.asset_lifecycle.write",
      },
      assetMaintenance: {
        write: "store.asset_maintenance.write",
      },
      assetMovement: {
        write: "store.asset_movement.write",
      },
      assetRepair: {
        write: "store.asset_repair.write",
      },
      challans: {
        read: "store.challans.read",
      },
      masters: {
        read: "store.masters.read",
      },
      masterManage: {
        write: "store.masters.write",
      },
      newItemRequests: {
        read: "store.new_item_requests.read",
      },
      newItemRequestResolve: {
        write: "store.new_item_requests.resolve",
      },
      newItemRequestSubmit: {
        write: "store.new_item_requests.submit",
      },
      overview: { read: "store.overview.read" },
      purchaseRegister: {
        read: "store.purchase_register.read",
      },
      renewals: {
        read: "store.asset_renewal.read",
        write: "store.asset_renewal.inspect",
      },
      purchaseOrderCreate: {
        write: "store.purchase_orders.create",
      },
      receiptReceive: {
        write: "store.receipts.receive",
      },
      requests: {
        read: "store.requests.read",
      },
      requestIssue: {
        write: "store.requests.issue",
      },
      requestSubmit: {
        write: "store.requests.submit",
      },
      stock: {
        read: "store.stock.read",
      },
    })
  })

  it("does not expose asset history from Stock read access", () => {
    expect(storeCapabilities.stock.read).not.toBe(
      storeCapabilities.assetHistory.read
    )
    expect(storeNavigationAccess).toEqual([
      ["/store", "store.overview.read"],
      ["/store/requests/new", "store.requests.submit"],
      ["/store/requests", "store.requests.read"],
      ["/store/new-item-requests", "store.new_item_requests.read"],
      ["/store/orders", "store.purchase_register.read"],
      ["/store/stock", "store.stock.read"],
      ["/store/movement", "store.asset_history.read"],
      ["/store/renewals", "store.asset_renewal.read"],
      ["/store/challans", "store.challans.read"],
    ])
  })
})
