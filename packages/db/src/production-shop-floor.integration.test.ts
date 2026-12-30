import { createStoreRepository } from "./store"
import { randomUUID } from "node:crypto"
import { setTimeout } from "node:timers/promises"

import { Pool } from "pg"
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"

import { createDashboardPlanningRepository } from "./dashboard-planning"
import { createDashboardReadModelRepository } from "./dashboard-read-model-repository"
import { readCanonicalDashboardSource } from "./dashboard-read-model"
import { createMaintenanceRepository } from "./maintenance"
import { migrateDatabase } from "./migrate"
import { createProductionShopFloorRepository, ShopFloorConflictError } from "./production-shop-floor"
import { readJobCardMaterialBalances } from "./production-material"
import { syncMaterialMovementWaits } from "./material-movement-waits"
import { createQualityRepository } from "./quality"
import { createRejectionRepository } from "./rejections"

const connectionString =
  process.env.TEST_DATABASE_URL ??
  "postgresql://mrmpl:mrmpl@127.0.0.1:5434/mrmpl_test"

const pool = new Pool({ connectionString })
const planning = createDashboardPlanningRepository({ connectionString })
const repository = createProductionShopFloorRepository({ connectionString })
const maintenance = createMaintenanceRepository({ connectionString })
const quality = createQualityRepository({ connectionString })
const suffix = randomUUID().slice(0, 8)
const itemUid = `FLOOR-${suffix}`
const firstJobCard = `FLOOR-JC-${suffix}-1`
const secondJobCard = `FLOOR-JC-${suffix}-2`
const thirdJobCard = `FLOOR-JC-${suffix}-3`
const fourthJobCard = `FLOOR-JC-${suffix}-4`
const cncJobCard = `FLOOR-JC-${suffix}-CNC`
const firstMachine = `FLOOR-MC-${suffix}-1`
const secondMachine = `FLOOR-MC-${suffix}-2`
const cncMachine = `FLOOR-CNC-${suffix}`
const firstOperator = `FLOOR-OP-${suffix}-1`
const secondOperator = `FLOOR-OP-${suffix}-2`
const hrOperator = `FLOOR-HR-OP-${suffix}`
const rmPoNumber = `RM-${suffix}`
let organizationId: string

beforeAll(async () => {
  await migrateDatabase({ connectionString })
  const organization = await pool.query<{ id: string }>(
    `
      INSERT INTO core.organizations (code, name)
      VALUES ('MRMPL', 'MRM Private Limited')
      ON CONFLICT (lower(code)) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `
  )
  organizationId = organization.rows[0]!.id
  await pool.query(
    `
      INSERT INTO manufacturing.production_floors (
        organization_id, code, name
      ) VALUES ($1, 'conventional', 'Conventional Production Floor')
      ON CONFLICT (organization_id, code) DO NOTHING
    `,
    [organizationId]
  )
  await pool.query(
    `
      INSERT INTO manufacturing.production_floors (
        organization_id, code, name
      ) VALUES ($1, 'cnc', 'CNC Production Floor')
      ON CONFLICT (organization_id, code) DO NOTHING
    `,
    [organizationId]
  )
  await pool.query(
    `
      INSERT INTO catalog.items (
        organization_id, uid, uid_kind, lifecycle_status, description,
        item_type, casting, weight_100_pcs,
        source_system, source_table, source_id
      )
      VALUES (
        $1, $2, 'INTERNAL', 'M', $2, 'List', 5.022, 0.90,
        'test', 'items', $3
      )
    `,
    [organizationId, itemUid, randomUUID()]
  )
  await planning.upsertMachine({
    machineNumber: firstMachine,
    organizationId,
  })
  await planning.upsertMachine({
    machineNumber: secondMachine,
    organizationId,
  })
  await planning.upsertMachine({
    machineNumber: cncMachine,
    organizationId,
    productionFloorCode: "cnc",
    sourcePayload: { machineFamily: `OLD-FAMILY-${suffix}`, machineType: "CNC" },
  })
  for (const [index, jobCardNumber] of [
    firstJobCard,
    secondJobCard,
    thirdJobCard,
    fourthJobCard,
  ].entries()) {
    await planning.upsertWorkOrder({
      itemUid,
      jobCardNumber,
      orderedQuantity: 100,
      organizationId,
      sourcePayload: {
        jcNo: jobCardNumber,
        partCode: itemUid,
        rmPoNo: rmPoNumber,
        requiredRmKg: 1,
      },
      workOrderNumber: `FLOOR-WO-${suffix}-${index + 1}`,
    })
  }
  await planning.upsertRouteOption({
    itemUid,
    organizationId,
    routeCode: "1",
    setups: [
      { operationCode: "CUT", sequence: 1, setupNumber: 1 },
      { operationCode: "FORM", sequence: 2, setupNumber: 2 },
    ],
  })
  await planning.upsertWorkOrder({
    itemUid,
    jobCardNumber: cncJobCard,
    orderedQuantity: 2_000,
    organizationId,
    sourcePayload: {
      productionFloorCode: "cnc",
      jcNo: cncJobCard,
      requiredRmKg: 11,
      partCode: itemUid,
      rmPoNo: rmPoNumber,
    },
    workOrderNumber: `FLOOR-WO-${suffix}-CNC`,
  })
  await planning.upsertRouteOption({
    itemUid,
    organizationId,
    productionFloorCode: "cnc",
    routeCode: "CNC-1",
    machineFamily: `OLD-FAMILY-${suffix}`,
    setups: [
      { operationCode: "TURN", sequence: 1, setupNumber: 1 },
    ],
  })
  await planning.selectRoute({
    jobCardNumber: firstJobCard,
    organizationId,
    routeCode: "1",
  })
  await planning.selectRoute({
    jobCardNumber: secondJobCard,
    organizationId,
    routeCode: "1",
  })
  await planning.selectRoute({
    jobCardNumber: cncJobCard,
    organizationId,
    productionFloorCode: "cnc",
    routeCode: "CNC-1",
  })
  for (const [index, employeeCode] of [firstOperator, secondOperator].entries()) {
    await pool.query(
      `
        INSERT INTO workforce.employees (
          organization_id, employee_code, name, department, designation,
          source_system, source_table, source_id
        ) VALUES ($1, $2, $3, 'Shop Floor', 'Worker', 'test', 'employees', $4)
      `,
      [organizationId, employeeCode, `Operator ${index + 1}`, randomUUID()]
    )
  }
})

afterAll(async () => {
  await maintenance.close()
  await planning.close()
  await repository.close()
  await quality.close()
  await pool.end()
})

async function acceptShortRmFixture(jobCardNumber: string, productionFloorCode = "conventional") {
  const material = (await readJobCardMaterialBalances(pool, organizationId, productionFloorCode))
    .find(row => row.jobCardNumber === jobCardNumber && row.requiredKg !== null && !row.receiptSufficient);
  if (material && !material.shortAccepted) await repository.acceptShortRawMaterial({ organizationId, productionFloorCode,
    jobCardNumber, expectedRowVersion: material.rowVersion, reason: "Test fixture: planner accepted the short RM." });
}

describe("production and shop-floor workflows", () => {
  test("bulk breakdown updates every reviewed running session together and rejects a stale preview", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-09-22T10:00:00+05:30"))
    const sessionIds: string[] = []
    try {
      for (const machineNumber of [`BULK-A-${suffix}`, `BULK-B-${suffix}`]) {
        await planning.upsertMachine({ machineNumber, organizationId })
        const inserted = await pool.query<{ id: string }>(
          `INSERT INTO manufacturing.production_sessions (
             organization_id, work_order_id, route_option_id, operation_setup_id,
             machine_id, operator_employee_id, production_date, shift, measurement_method,
             started_at, piece_weight_grams, cycle_time_seconds, source_payload, session_reference, daily_sequence,
             machine_number_snapshot, job_card_number_snapshot, part_code_snapshot,
             option_number_snapshot, setup_number_snapshot, operator_code_snapshot, operator_name_snapshot
           ) SELECT $1, work_order.id, route.id, setup.id, machine.id, employee.id,
             '2026-09-22', 'General', 'weight', '2026-09-22T08:30:00+05:30', 1, 60,
             '{"breakSchedule":[{"startTime":"12:00","endTime":"12:30"}]}',
             $2 || '-20260922-01', 1, $2, $3, $4, '1', '1', $5, 'Bulk test operator'
           FROM manufacturing.work_orders work_order
           JOIN manufacturing.route_options route ON route.item_id = work_order.item_id AND route.route_code = '1'
           JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id AND setup.setup_number = 1
           JOIN catalog.machines machine ON machine.organization_id = $1 AND machine.machine_number = $2
           JOIN workforce.employees employee ON employee.organization_id = $1 AND employee.employee_code = $5
           WHERE work_order.organization_id = $1 AND work_order.job_card_number = $3 RETURNING id`,
          [organizationId, machineNumber, firstJobCard, itemUid, firstOperator]
        )
        sessionIds.push(inserted.rows[0]!.id)
      }
      const input = { organizationId, productionFloorCode: "conventional" as const,
        expectedSessionIds: sessionIds, enteredRole: "shop_floor", reasonCode: "POWER",
        reasonName: "Power failure", startedAt: "2026-09-22T09:45:00+05:30" }
      await expect(repository.startBulkProductionSessionDowntime({ ...input, expectedSessionIds: sessionIds.slice(0, 1) }))
        .rejects.toMatchObject({ status: 409, message: expect.stringContaining("Refresh the bulk breakdown preview") })
      const before = await repository.readProductionSessions({ organizationId, productionFloorCode: "conventional", status: "open" })
      expect(before.rows.filter((row) => sessionIds.includes(String(row.id))).map((row) => row.productionDate))
        .toEqual(["2026-09-22", "2026-09-22"])
      expect(before.rows.filter((row) => sessionIds.includes(String(row.id))).every((row) => !row.hasOpenDowntime)).toBe(true)
      expect(before.rows.filter((row) => sessionIds.includes(String(row.id))).map((row) => row.targetPieces))
        .toEqual([660, 660])
      await expect(repository.startBulkProductionSessionDowntime(input)).resolves.toMatchObject({ rowsUpdated: 2 })
      const after = await repository.readProductionSessions({ organizationId, productionFloorCode: "conventional", status: "open" })
      expect(after.rows.filter((row) => sessionIds.includes(String(row.id)))).toEqual(expect.arrayContaining(
        sessionIds.map((id) => expect.objectContaining({ id, status: "open", hasOpenDowntime: true,
          targetPieces: 645,
          downtimeEvents: [expect.objectContaining({ reasonCode: "POWER", reasonName: "Power failure", isOpen: true })] }))
      ))
      vi.setSystemTime(new Date("2026-09-22T12:15:00+05:30"))
      const duringBreak = await repository.readProductionSessions({ organizationId, productionFloorCode: "conventional", status: "open" })
      expect(duringBreak.rows.filter((row) => sessionIds.includes(String(row.id))).map((row) => row.targetPieces))
        .toEqual([525, 525])
      await expect(repository.startBulkProductionSessionDowntime(input)).rejects.toThrow("Refresh the bulk breakdown preview")
    } finally {
      vi.useRealTimers()
      await pool.query("UPDATE manufacturing.production_sessions SET reversed_at = now() WHERE id = ANY($1::uuid[])", [sessionIds])
    }
  })

  test("reads Job Card masters and linked quality report keys", async () => {
    const workspace = await repository.readJobCardWorkspace({
      jobCardNumber: firstJobCard,
      organizationId,
      productionFloorCode: "conventional",
    })

    expect(workspace.jobCard.casting).toBe("5.58")
    expect(workspace.analytics.material.requiredKg).toBe(1)
    const setupId = workspace.setups[0]!.id
    await pool.query(`INSERT INTO quality.first_piece_inspections (
      organization_id, work_order_id, operation_setup_id, inspected_at, status,
      check_key, source_system, source_table, source_id
    ) VALUES ($1, $2, $3, now(), 'Approved', $4, 'test', 'job_card_fpir', $4)`,
    [organizationId, workspace.jobCard.id, setupId, `fpir-${suffix}`])
    await pool.query(`INSERT INTO quality.hourly_checks (
      organization_id, work_order_id, operation_setup_id, checked_at, status,
      check_key, source_system, source_table, source_id
    ) VALUES ($1, $2, $3, now(), 'OK', $4, 'test', 'job_card_hourly', $4)`,
    [organizationId, workspace.jobCard.id, setupId, `hourly-${suffix}`])
    const updated = await repository.readJobCardWorkspace({
      jobCardNumber: firstJobCard, organizationId, productionFloorCode: "conventional",
    })
    expect(updated.qualityRecords).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "first_piece", reportKey: `fpir-${suffix}` }),
      expect.objectContaining({ kind: "hourly", reportKey: `hourly-${suffix}` }),
    ]))
  })

  test("keeps every received item when one RM PO covers multiple job cards", async () => {
    const jobCards = [firstJobCard, secondJobCard, thirdJobCard, fourthJobCard]

    for (const jcNo of jobCards) {
      await repository.upsertRawMaterialReceipt({
        organizationId,
        payload: { jcNo, rmPoNo: rmPoNumber, partCode: itemUid },
        quantityKg: 25,
        receiptNumber: rmPoNumber,
        receivedOn: "2026-08-12",
      })
    }

    const result = await pool.query<{
      job_cards: string
      receipts: string
    }>(
      `
        SELECT count(*) AS receipts,
          count(DISTINCT lower(source_payload->>'jcNo')) AS job_cards
        FROM manufacturing.raw_material_receipts
        WHERE organization_id = $1 AND receipt_number = $2
      `,
      [organizationId, rmPoNumber]
    )

    expect(result.rows[0]).toEqual({ job_cards: "4", receipts: "4" })
  })

  test.each([
    {
      expected: /Job Card .* was not found in Work Orders/,
      name: "Job Card",
      payload: {
        jcNo: `UNKNOWN-${suffix}`,
        partCode: itemUid,
        rmPoNo: rmPoNumber,
      },
    },
    {
      expected: /RM PO Number .* does not match Work Order/,
      name: "RM PO Number",
      payload: {
        jcNo: firstJobCard,
        partCode: itemUid,
        rmPoNo: `WRONG-RM-${suffix}`,
      },
    },
    {
      expected: /Part Code .* does not match Work Order/,
      name: "Part Code",
      payload: {
        jcNo: firstJobCard,
        partCode: `WRONG-PART-${suffix}`,
        rmPoNo: rmPoNumber,
      },
    },
  ])("rejects an RM receipt when $name mismatches", async ({ expected, payload }) => {
    await expect(
      repository.upsertRawMaterialReceipt({
        organizationId,
        payload,
        quantityKg: 25,
        receiptNumber: String(payload.rmPoNo),
        receivedOn: "2026-08-12",
      })
    ).rejects.toThrow(expected)
  })

  test("rejects the whole RM batch when one tuple mismatches", async () => {
    const validReceipt = {
      organizationId,
      payload: {
        jcNo: thirdJobCard,
        partCode: itemUid,
        rmPoNo: rmPoNumber,
      },
      receiptNumber: rmPoNumber,
      receivedOn: "2026-08-12",
    }
    await repository.upsertRawMaterialReceipt({
      ...validReceipt,
      quantityKg: 25,
    })

    await expect(
      repository.upsertRawMaterialReceipts([
        { ...validReceipt, quantityKg: 91 },
        {
          ...validReceipt,
          payload: {
            jcNo: fourthJobCard,
            partCode: `WRONG-PART-${suffix}`,
            rmPoNo: rmPoNumber,
          },
          quantityKg: 25,
        },
      ])
    ).rejects.toThrow(/Part Code .* does not match Work Order/)

    const persisted = await pool.query<{ quantity_kg: string }>(
      `
        SELECT quantity_kg::text
        FROM manufacturing.raw_material_receipts
        WHERE organization_id = $1 AND receipt_number = $2
          AND job_card_number = $3
      `,
      [organizationId, rmPoNumber, thirdJobCard]
    )
    expect(persisted.rows[0]?.quantity_kg).toBe("25.00000000")
  })

  test("records separate RM receipts while keeping import retries idempotent", async () => {
    const receipt = await repository.upsertRawMaterialReceipt({
      organizationId,
      payload: {
        jcNo: firstJobCard,
        rmPoNo: rmPoNumber,
        status: "Received",
      },
      quantityKg: 125.5,
      receiptNumber: rmPoNumber,
      receivedOn: "2026-07-20",
      sourceId: `test:rm-receipt:${suffix}:1`,
    })
    const retriedReceipt = await repository.upsertRawMaterialReceipt({
      organizationId,
      payload: {
        jcNo: firstJobCard,
        remark: "Weighed",
        rmPoNo: rmPoNumber,
      },
      quantityKg: 125.5,
      receiptNumber: rmPoNumber,
      receivedOn: "2026-07-20",
      sourceId: `test:rm-receipt:${suffix}:1`,
    })
    const laterReceipt = await repository.upsertRawMaterialReceipt({
      organizationId,
      payload: {
        jcNo: firstJobCard,
        rmPoNo: rmPoNumber,
        status: "Received",
      },
      quantityKg: 126,
      receiptNumber: rmPoNumber,
      receivedOn: "2026-07-22",
      sourceId: `test:rm-receipt:${suffix}:2`,
    })
    expect(retriedReceipt.id).toBe(receipt.id)
    expect(laterReceipt.id).not.toBe(receipt.id)

    const received = await pool.query<{ quantity_kg: string; received_on: string }>(
      `SELECT quantity_kg::text, received_on::text
       FROM manufacturing.raw_material_receipts
       WHERE organization_id = $1 AND source_id = ANY($2::text[])
       ORDER BY received_on`,
      [organizationId, [`test:rm-receipt:${suffix}:1`, `test:rm-receipt:${suffix}:2`]]
    )
    expect(received.rows).toEqual([
      { quantity_kg: "125.50000000", received_on: "2026-07-20" },
      { quantity_kg: "126.00000000", received_on: "2026-07-22" },
    ])

    const baseline = await pool.query<{
      planned_finish_on: string | null
      raw_material_receipt_id: string
      rm_received_on: string
    }>(
      `SELECT raw_material_receipt_id::text, rm_received_on::text,
        planned_finish_on::text
       FROM manufacturing.job_card_finish_baselines baseline
       JOIN manufacturing.work_orders work_order
         ON work_order.id = baseline.work_order_id
       WHERE baseline.organization_id = $1
         AND work_order.job_card_number = $2`,
      [organizationId, firstJobCard]
    )
    expect(baseline.rows).toEqual([{
      planned_finish_on: null,
      raw_material_receipt_id: receipt.id,
      rm_received_on: "2026-07-20",
    }])
  })

  test("updates historical receipt locations atomically without receiving stock or queuing planning", async () => {
    const sourceId = `test:rm-location:${suffix}`
    const receipt = await repository.upsertRawMaterialReceipt({
      organizationId, payload: { jcNo: fourthJobCard }, quantityKg: 31.25,
      receiptNumber: rmPoNumber, receivedOn: "2026-10-14", sourceId,
    })
    await pool.query("UPDATE manufacturing.raw_material_receipts SET remaining_quantity_kg = 12.5 WHERE id = $1", [receipt.id])
    const stock = () => pool.query(`SELECT id, quantity_kg, remaining_quantity_kg, received_on,
      source_payload - 'rmLocation' AS payload FROM manufacturing.raw_material_receipts
      WHERE organization_id = $1 ORDER BY id`, [organizationId])
    const jobs = () => pool.query("SELECT id FROM derived.refresh_jobs WHERE organization_id = $1 ORDER BY id", [organizationId])
    const beforeStock = await stock()
    const beforeJobs = await jobs()
    const row = { jobCardNumber: fourthJobCard, receivedOn: "2026-10-14", location: "001" }
    const input = { organizationId, productionFloorCode: "conventional" as const, rows: [row] }
    await pool.query("UPDATE manufacturing.work_orders SET status = 'Cancelled' WHERE organization_id = $1 AND job_card_number = $2", [organizationId, fourthJobCard])
    try {
      await expect(repository.updateRawMaterialLocations({ ...input, rows: [row, { ...row, receivedOn: "2026-10-15" }] }))
        .rejects.toThrow(/No saved receipt matches/)
      expect((await pool.query("SELECT source_payload->>'rmLocation' AS location FROM manufacturing.raw_material_receipts WHERE id = $1", [receipt.id])).rows[0].location).toBeNull()
      expect(await repository.updateRawMaterialLocations(input)).toEqual({ updated: 1 })
      expect(await repository.updateRawMaterialLocations(input)).toEqual({ updated: 0 })
      expect((await stock()).rows).toEqual(beforeStock.rows)
      expect((await jobs()).rows).toEqual(beforeJobs.rows)
      const audit = await pool.query(`SELECT before_state->'source_payload'->>'rmLocation' AS before,
        after_state->'source_payload'->>'rmLocation' AS after FROM audit.events
        WHERE target_id = $1 AND event_type = 'raw_material_receipt.location_updated'`, [receipt.id])
      expect(audit.rows).toEqual([{ before: null, after: "001" }])
      const edit = { organizationId, productionFloorCode: "conventional" as const, sourceId, location: "Rack B2" }
      await expect(repository.updateRawMaterialLocation({ ...edit, productionFloorCode: "cnc" })).rejects.toThrow(/another Production Unit/)
      await expect(repository.updateRawMaterialLocation({ ...edit, location: " " })).rejects.toThrow(/RM Location/)
      await pool.query("UPDATE manufacturing.work_orders SET status = 'Open' WHERE organization_id = $1 AND job_card_number = $2", [organizationId, fourthJobCard])
      const sibling = await repository.upsertRawMaterialReceipt({
        organizationId, payload: { jcNo: fourthJobCard, rmLocation: "Other rack" }, quantityKg: 10,
        receiptNumber: rmPoNumber, receivedOn: "2026-10-14", sourceId: `${sourceId}:sibling`,
      })
      try {
        const beforeEdit = await stock()
        const beforeEditJobs = await jobs()
        expect(await repository.updateRawMaterialLocation(edit)).toEqual({ updated: 1 })
        expect(await repository.updateRawMaterialLocation(edit)).toEqual({ updated: 0 })
        expect((await stock()).rows).toEqual(beforeEdit.rows)
        expect((await jobs()).rows).toEqual(beforeEditJobs.rows)
        const locations = await pool.query("SELECT id, source_payload->>'rmLocation' AS location FROM manufacturing.raw_material_receipts WHERE id = ANY($1::uuid[]) ORDER BY location", [[receipt.id, sibling.id]])
        expect(locations.rows).toEqual([{ id: sibling.id, location: "Other rack" }, { id: receipt.id, location: "Rack B2" }])
        expect(await repository.updateRawMaterialLocation({ ...edit, location: "Rack C3" })).toEqual({ updated: 1 })
        expect(await repository.updateRawMaterialLocations(input)).toEqual({ updated: 2 })
      } finally {
        await pool.query("DELETE FROM manufacturing.job_card_finish_baselines WHERE raw_material_receipt_id = $1", [sibling.id])
        await pool.query("DELETE FROM manufacturing.raw_material_receipts WHERE id = $1", [sibling.id])
      }
    } finally {
      await pool.query("UPDATE manufacturing.work_orders SET status = 'Open' WHERE organization_id = $1 AND job_card_number = $2", [organizationId, fourthJobCard])
      await pool.query("DELETE FROM audit.events WHERE target_id = $1", [receipt.id])
      await pool.query("DELETE FROM manufacturing.job_card_finish_baselines WHERE raw_material_receipt_id = $1", [receipt.id])
      await pool.query("DELETE FROM manufacturing.raw_material_receipts WHERE id = $1", [receipt.id])
    }
  })

  test("reverses one mistaken RM receipt without removing its audit history", async () => {
    const sourceId = `test:rm-delete:${suffix}`
    const receipt = await repository.upsertRawMaterialReceipt({
      organizationId,
      payload: { jcNo: cncJobCard, rmPoNo: rmPoNumber, productionFloorCode: "cnc" },
      productionFloorCode: "cnc",
      requiredProductionFloorCode: "cnc",
      quantityKg: 25,
      receiptNumber: rmPoNumber,
      receivedOn: "2026-09-30",
      sourceId,
    })
    await repository.reverseRawMaterialReceipt({
      organizationId,
      productionFloorCode: "cnc",
      sourceId,
      reason: "Entered by mistake",
    })
    const state = await pool.query<{
      active_receipts: string
      audit_events: string
      baseline_rows: string
      projected_rows: string
    }>(
      `SELECT
         (SELECT count(*) FROM manufacturing.raw_material_receipts
          WHERE id = $1 AND reversed_at IS NULL) AS active_receipts,
         (SELECT count(*) FROM audit.events
          WHERE target_id = $1 AND event_type = 'rm_inward.deleted') AS audit_events,
         (SELECT count(*) FROM manufacturing.job_card_finish_baselines
          WHERE raw_material_receipt_id = $1) AS baseline_rows,
         (SELECT count(*) FROM derived.dashboard_source_records
          WHERE source_schema = 'manufacturing' AND source_table = 'raw_material_receipts'
            AND source_id = $2) AS projected_rows`,
      [receipt.id, sourceId]
    )
    expect(state.rows[0]).toEqual({
      active_receipts: "0", audit_events: "1", baseline_rows: "1", projected_rows: "0",
    })
    await expect(repository.upsertRawMaterialReceipt({
      organizationId,
      payload: { jcNo: cncJobCard, rmPoNo: rmPoNumber, productionFloorCode: "cnc" },
      productionFloorCode: "cnc",
      requiredProductionFloorCode: "cnc",
      quantityKg: 25,
      receiptNumber: rmPoNumber,
      receivedOn: "2026-09-30",
      sourceId,
    })).rejects.toThrow(/was deleted/)
  })

  test("records append-only production", async () => {
    const card = await repository.upsertProductionCard({
      cardNumber: `CARD-${suffix}`,
      jobCardNumber: firstJobCard,
      organizationId,
      payload: {
        cardEntryKind: "production",
        machine: firstMachine,
        outputQty: 10,
        prodDate: "2026-07-21",
        remarks: "Initial card",
        setupNo: "1",
      },
    })
    const sameCard = await repository.upsertProductionCard({
      cardNumber: `CARD-${suffix}`,
      jobCardNumber: firstJobCard,
      organizationId,
      payload: {
        machine: firstMachine,
        outputQty: "",
        prodDate: "2026-07-21",
        remarks: "Updated card",
        setupNo: "1",
      },
    })
    expect(sameCard.id).toBe(card.id)

    const production = await repository.recordProductionEntry({
      jobCardNumber: firstJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
      payload: {
        actualQty: 10,
        downtimeMinutes: 5,
        operatorId: "OP-1",
        outputQty: 10,
        rejectQty: 1,
        rejectionType: "Visual",
        targetQty: 12,
      },
      productionDate: "2026-07-21",
      quantityGood: 10,
      quantityRejected: 1,
      shift: "A",
      sourceId: `csv:test:${suffix}`,
    })
    const repeatedProduction = await repository.recordProductionEntry({
      jobCardNumber: firstJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
      payload: {
        actualQty: 10,
        downtimeMinutes: 5,
        operatorId: "OP-1",
        outputQty: 10,
        rejectQty: 1,
        rejectionType: "Visual",
        targetQty: 12,
      },
      productionDate: "2026-07-21",
      quantityGood: 10,
      quantityRejected: 1,
      shift: "A",
      sourceId: `csv:test:${suffix}`,
    })
    expect(repeatedProduction.id).toBe(production.id)
    const result = await pool.query<{
      card_events: string
      cards: string
      output_qty: string
      production_entries: string
      rm_part_code: string
      rm_po_number: string
      raw_material_receipts: string
      remarks: string
    }>(
      `
        SELECT
          (SELECT count(*) FROM manufacturing.production_cards
            WHERE organization_id = $1 AND card_number = $2) AS cards,
          (SELECT source_payload->>'outputQty' FROM manufacturing.production_cards
            WHERE organization_id = $1 AND card_number = $2) AS output_qty,
          (SELECT source_payload->>'remarks' FROM manufacturing.production_cards
            WHERE organization_id = $1 AND card_number = $2) AS remarks,
          (SELECT count(*) FROM manufacturing.production_card_events event
            JOIN manufacturing.production_cards card ON card.id = event.production_card_id
            WHERE card.organization_id = $1 AND card.card_number = $2) AS card_events,
          (SELECT count(*) FROM manufacturing.production_entries
            WHERE id = $3 AND reversed_at IS NULL) AS production_entries,
          (SELECT count(*) FROM manufacturing.raw_material_receipts
            WHERE organization_id = $1 AND receipt_number = $4
              AND quantity_kg = 126
              AND source_payload->>'remark' = 'Weighed') AS raw_material_receipts,
          (SELECT source_payload->>'partCode'
            FROM manufacturing.raw_material_receipts
            WHERE organization_id = $1 AND receipt_number = $4
              AND job_card_number = $5) AS rm_part_code,
          (SELECT source_payload->>'rmPoNo'
            FROM manufacturing.raw_material_receipts
            WHERE organization_id = $1 AND receipt_number = $4
              AND job_card_number = $5) AS rm_po_number
      `,
      [
        organizationId,
        `CARD-${suffix}`,
        production.id,
        rmPoNumber,
        firstJobCard,
      ]
    )
    expect(result.rows[0]).toEqual({
      card_events: "2",
      cards: "1",
      output_qty: "10",
      production_entries: "1",
      rm_part_code: itemUid,
      rm_po_number: rmPoNumber,
      raw_material_receipts: "1",
      remarks: "Updated card",
    })
  })

  test("saves a Setting checklist on the latest route change", async () => {
    const jobCardNumber = `FLOOR-JC-${suffix}-ROUTE`
    await planning.upsertRouteOption({
      itemUid, organizationId, productionFloorCode: "cnc", routeCode: "CNC-2",
      setups: [{ operationCode: "TURN", sequence: 1, setupNumber: 1 }],
    })
    await planning.upsertWorkOrder({
      itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
      sourcePayload: { optionNumber: "CNC-1" },
      workOrderNumber: jobCardNumber,
    })
    await planning.selectRoute({
      jobCardNumber, organizationId, productionFloorCode: "cnc", routeCode: "CNC-1",
    })
    await planning.recordRouteChange({
      jobCardNumber, newRouteCode: "CNC-2", organizationId,
      productionFloorCode: "cnc", reason: "Use the revised route",
    })
    const template = await quality.upsertSetupChecklistTemplate({
      code: `CNC-ROUTE-${suffix}`, name: "Setting route check", organizationId,
      productionFloorCode: "cnc", payload: {}, revision: 1,
      items: [{ itemKey: "program", prompt: "Program checked", inputType: "checkbox", sequence: 1, required: true }],
    })
    const session = await quality.saveSetupChecklistSession({
      organizationId, productionFloorCode: "cnc", jobCardNumber,
      operationSetupCode: "1", machineNumber: cncMachine, templateCode: template.code,
      sessionKey: `CNC-ROUTE-${suffix}`, phase: "end", status: "Completed",
      payload: { optionNumber: "CNC-2" }, results: [{ itemKey: "program", value: true }],
    })
    const saved = await pool.query<{ route_code: string }>(
      `SELECT route.route_code FROM quality.setup_checklist_sessions checklist
       JOIN manufacturing.operation_setups setup ON setup.id = checklist.operation_setup_id
       JOIN manufacturing.route_options route ON route.id = setup.route_option_id
       WHERE checklist.id = $1`,
      [session.id]
    )
    expect(saved.rows[0]?.route_code).toBe("CNC-2")
  })

  test("keeps CNC count continuity across shift sessions and stores linked events", async () => {
    await acceptShortRmFixture(cncJobCard, "cnc")
    const template = await quality.upsertSetupChecklistTemplate({
      code: `CNC-${suffix}`, name: "CNC Setting", organizationId, productionFloorCode: "cnc",
      payload: { section: "Pre setting" }, revision: 1,
      items: [
        { itemKey: "program", prompt: "Program checked", inputType: "checkbox", sequence: 1, required: true },
        { itemKey: "optional", prompt: "Optional check", inputType: "checkbox", sequence: 2, required: false },
      ],
    })
    const checklist = await quality.saveSetupChecklistSession({
      organizationId, productionFloorCode: "cnc", jobCardNumber: cncJobCard,
      operationSetupCode: "1", machineNumber: cncMachine, templateCode: template.code,
      sessionKey: `CNC-${suffix}`, phase: "end", status: "Completed", completedBy: "Programmer",
      payload: {}, results: [{ itemKey: "program", value: true }],
    })
    expect((await pool.query("SELECT status FROM quality.setup_checklist_sessions WHERE id = $1", [checklist.id])).rows[0]).toEqual({ status: "Completed" })
    const incompleteChecklist = {
      organizationId, productionFloorCode: "cnc", jobCardNumber: cncJobCard,
      operationSetupCode: "1", machineNumber: cncMachine, templateCode: template.code,
      sessionKey: `CNC-${suffix}`, phase: "end" as const, completedBy: "Programmer",
      payload: {}, results: [{ itemKey: "program", value: "" }],
    }
    await quality.saveSetupChecklistSession({ ...incompleteChecklist, status: "In progress" })
    expect((await pool.query("SELECT status, completed_at FROM quality.setup_checklist_sessions WHERE id = $1", [checklist.id])).rows[0]).toEqual({ status: "In progress", completed_at: null })
    await expect(quality.saveSetupChecklistSession({ ...incompleteChecklist, status: "Completed" }))
      .rejects.toThrow("Complete required checklist points")
    const settingAction = {
      organizationId, productionFloorCode: "cnc", jobCardNumber: cncJobCard,
      machineNumber: cncMachine, operationSetupCode: "1", stage: "setting", payload: {},
    }
    await expect(repository.recordShopFloorStage(settingAction)).rejects.toThrow("Complete required checklist points")
    await quality.saveSetupChecklistSession({ ...incompleteChecklist, status: "Completed", results: [{ itemKey: "program", value: false }] })
    // Over the ideal setup time (2 h when the item has none, + 10%) needs a reason in Remark.
    // The checklist is an old one, so the time runs from the material coming back 3 hours ago.
    await pool.query("UPDATE quality.setup_checklist_sessions SET started_at = now() - interval '30 days' WHERE id = $1", [checklist.id])
    await pool.query(`WITH back AS (UPDATE manufacturing.shop_floor_stage_events
        SET occurred_at = now() - interval '3 hours', from_stage = 'planned'
        WHERE to_stage = 'raw_material_at_machine' AND source_payload->>'jobCardNumber' = $1 RETURNING *)
      INSERT INTO manufacturing.shop_floor_stage_events (organization_id, setup_state_id, from_stage, to_stage,
        machine_id, occurred_at, source_system, source_table, source_id)
      SELECT organization_id, setup_state_id, 'raw_material_at_machine', 'planned', machine_id,
        now() - interval '10 days', 'mrm-dashboard', 'shop_floor_status', gen_random_uuid()::text FROM back`, [cncJobCard])
    await expect(repository.recordShopFloorStage(settingAction)).rejects.toThrow("Type the reason for the delay in Remark")
    await repository.recordShopFloorStage({ ...settingAction, payload: { remark: "Fixture had to be changed" } })
    const settingEvent = await pool.query<{ reason: string; minutes: string }>(
      `SELECT reason, source_payload->>'settingMinutes' AS minutes FROM manufacturing.shop_floor_stage_events
       WHERE to_stage = 'setting' AND source_payload->>'jobCardNumber' = $1 ORDER BY occurred_at DESC LIMIT 1`, [cncJobCard])
    expect(settingEvent.rows[0]?.reason).toBe("Fixture had to be changed")
    expect(Number(settingEvent.rows[0]?.minutes)).toBeGreaterThanOrEqual(179)
    expect(Number(settingEvent.rows[0]?.minutes)).toBeLessThan(200)
    await expect(repository.recordShopFloorStage({
      organizationId, productionFloorCode: "cnc", jobCardNumber: cncJobCard,
      machineNumber: cncMachine, operationSetupCode: "1", stage: "presetting", payload: {},
    })).rejects.toThrow("Use Setting only")
    await repository.recordShopFloorStage({
      jobCardNumber: cncJobCard,
      machineNumber: cncMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Machinist", partCode: itemUid },
      productionFloorCode: "cnc",
      stage: "operator_started",
    })

    const cycleInput = {
      itemUid, organizationId, productionFloorCode: "cnc", routeCode: "CNC-1",
      setupNumber: 1, cycleTimeSeconds: 60, setupTimeMinutes: 12,
      sourcePayload: { partNo: itemUid, optionNumber: "CNC-1", setupNo: "1", cycleTime: 60, pieceWeight: 489 },
    }
    const cycle = await planning.upsertCycleStandard(cycleInput)
    const first = await repository.startProductionSession({
      cycleTimeSeconds: 999, // A stale start form must not override the current master.
      jobCardNumber: cncJobCard,
      machineNumber: cncMachine,
      measurementMethod: "counter",
      operationSetupCode: "1",
      operatorCode: firstOperator,
      organizationId,
      pieceWeightGrams: 489,
      productionDate: "1999-01-01",
      productionFloorCode: "cnc",
      shift: "Wrong",
      startCount: 10_000,
      startedAt: "2026-08-15T06:00:00+05:30",
    })
    const futureDowntime = {
      startedAt: new Date(Date.now() + 60_000).toISOString(),
      endedAt: new Date(Date.now() + 120_000).toISOString(),
      enteredRole: "machinist",
      organizationId,
      reasonCode: "DC-01",
      reasonName: "Tool adjustment",
      sessionId: first.id,
    }
    await expect(repository.startProductionSessionDowntime(futureDowntime))
      .rejects.toThrow("Downtime start cannot be in the future.")
    await expect(repository.recordProductionSessionDowntime(futureDowntime))
      .rejects.toThrow("Downtime start cannot be in the future.")
    await expect(repository.recordProductionSessionDowntime({
      ...futureDowntime, startedAt: "2026-08-15T07:00:00+05:30",
    })).rejects.toThrow("Downtime end cannot be in the future.")
    await repository.recordProductionSessionDowntime({
      endedAt: "2026-08-15T07:10:00+05:30",
      enteredRole: "machinist",
      organizationId,
      reasonCode: "DC-01",
      reasonName: "Tool adjustment",
      sessionId: first.id,
      startedAt: "2026-08-15T07:00:00+05:30",
    })
    await expect(repository.closeProductionSession({
      endCount: 10_850, endedAt: "2026-08-15T07:00:00+05:30",
      endReason: "shift_end", organizationId, sessionId: first.id,
    })).rejects.toBeInstanceOf(ShopFloorConflictError)
    await repository.recordProductionSessionRejection({
      enteredRole: "quality",
      organizationId,
      quantity: 7,
      reasonCode: "DC-02",
      reasonName: "Visual defect",
      remarkCode: "RR-01",
      remarkName: "Segregated",
      sessionId: first.id,
      typeCode: "RT-01",
      typeName: "In-process",
    })
    const workspace = await repository.readJobCardWorkspace({
      organizationId, jobCardNumber: cncJobCard, productionFloorCode: "cnc",
    })
    expect(workspace.setupTimings[0]?.machinistSetupMinutes).toBeGreaterThanOrEqual(0)
    expect(workspace.events.filter((event) => event.eventType === "rejection"))
      .toEqual([expect.objectContaining({
        rejectionTypeName: "In-process", rejectionReasonName: "Segregated",
        defectName: "Visual defect", quantity: "7",
      })])
    await planning.upsertMachine({ organizationId, productionFloorCode: "cnc", machineNumber: `NEW-FAMILY-${suffix}`,
      sourcePayload: { machineFamily: `NEW-FAMILY-${suffix}`, machineType: "CNC" },
    })
    const beforeFamilyChange = await pool.query(
      "SELECT machine_id, to_jsonb(session) AS snapshot FROM manufacturing.production_sessions session WHERE id = $1", [first.id]
    )
    await planning.upsertRouteOption({
      itemUid, organizationId, productionFloorCode: "cnc", routeCode: "CNC-1",
      machineFamily: `NEW-FAMILY-${suffix}`,
      replaceSetups: false, sourcePayload: { stageWeight: 475 },
      setups: [{ operationCode: "TURN", sequence: 1, setupNumber: 1 }],
    })
    expect((await pool.query(
      "SELECT machine_id, to_jsonb(session) AS snapshot FROM manufacturing.production_sessions session WHERE id = $1", [first.id]
    )).rows).toEqual(beforeFamilyChange.rows)
    expect((await pool.query(
      `SELECT state.machine_id FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.production_sessions session ON session.work_order_id = state.work_order_id
         AND session.operation_setup_id = state.operation_setup_id
       WHERE session.id = $1 AND state.active`, [first.id]
    )).rows[0]?.machine_id).toBe(beforeFamilyChange.rows[0]?.machine_id)
    const closed = await repository.closeProductionSession({
      endCount: 10_850,
      endedAt: "2026-08-15T14:00:00+05:30",
      endReason: "shift_change",
      organizationId,
      sessionId: first.id,
    })
    expect(closed).toMatchObject({
      goodPieces: 843,
      rejectedPieces: 7,
      totalPieces: 850,
    })

    const rejections = createRejectionRepository({ pool })
    const registerFilter = { from: "2020-01-01", to: "2099-12-31", unit: "cnc" }
    const productionRejects = (await rejections.list(organizationId, registerFilter)).filter((row) => row.jobCard === cncJobCard)
    expect(productionRejects).toMatchObject([{ pieces: 7, kg: 3.423, type: "In-process", defect: "Visual defect", reason: "Segregated" }])
    const actor = (await pool.query<{ id: string }>("INSERT INTO identity.users(name,email) VALUES ('QC tester',$1) RETURNING id", [`qc-${randomUUID()}@example.test`])).rows[0]!.id
    const type = await quality.upsertRejectionType({ organizationId, code: "", name: `QC type ${suffix}`, payload: {} })
    const defect = await quality.upsertRejectionReason({ organizationId, code: "", name: `QC defect ${suffix}`, payload: {} })
    const reason = await quality.upsertRejectionRemark({ organizationId, code: "", remark: `QC reason ${suffix}`, payload: {} })
    const options = await rejections.entryOptions(organizationId)
    const job = options.jobs.find((candidate) => candidate.jobCard === cncJobCard)
    expect(job).toMatchObject({ partCode: itemUid, unit: "cnc" })
    const rejectionInput = { organizationId, userId: actor, requestId: randomUUID(), jobId: job!.id,
      date: "2026-09-18", stage: "Checking", typeId: type.id, defectId: defect.id, reasonId: reason.id, pieces: 3, kg: 1.5 }
    await rejections.save(rejectionInput)
    await rejections.save(rejectionInput)
    await expect(rejections.save({ ...rejectionInput, stage: "Other" })).rejects.toThrow("Select Checking")
    const allRejects = (await rejections.list(organizationId, registerFilter)).filter((row) => row.jobCard === cncJobCard)
    expect(allRejects).toHaveLength(2)
    expect(allRejects.reduce((total, row) => total + row.pieces, 0)).toBe(10)
    expect(allRejects.find((row) => row.stage === "Checking")).toMatchObject({ pieces: 3, kg: 1.5, unit: "PPAC CNC-01" })

    const second = await repository.startProductionSession({
      jobCardNumber: cncJobCard,
      machineNumber: cncMachine,
      measurementMethod: "counter",
      operationSetupCode: "1",
      operatorCode: secondOperator,
      organizationId,
      pieceWeightGrams: 489,
      productionDate: "2026-08-15",
      productionFloorCode: "cnc",
      shift: "B",
      startedAt: "2026-08-15T14:00:00+05:30",
    })
    expect(second).toMatchObject({
      carriedFromSessionId: first.id,
      productionDate: "2026-08-15",
      sessionReference: `${cncMachine}-20260815-02`.toUpperCase(),
      shift: "B",
      startCount: 10_850,
    })

    await planning.upsertCycleStandard({
      ...cycleInput, cycleTimeSeconds: 30, rejectDuplicates: true,
      setupTimeMinutes: undefined,
      sourcePayload: { partNo: itemUid, optionNumber: "CNC-1", setupNo: "1", cycleTime: 30 },
    })
    const retainedSettings = await pool.query(
      `SELECT setup_time_minutes::float8 AS minutes, (source_payload->>'pieceWeight')::int AS weight
       FROM manufacturing.operation_cycle_standards WHERE id = $1`, [cycle.id]
    )
    expect(retainedSettings.rows[0]).toEqual({ minutes: 12, weight: 489 })
    const revisedSessions = await pool.query<{
      id: string; cycle: number; entryCycle: number; target: number | null; good: number
    }>(
      `SELECT session.id, session.cycle_time_seconds::float8 AS cycle,
         session.piece_weight_grams::float8 AS weight,
         (entry.source_payload->>'cycleTime')::float8 AS "entryCycle",
         (entry.source_payload->>'targetQty')::int AS target, entry.quantity_good::float8 AS good
       FROM manufacturing.production_sessions session
       JOIN manufacturing.production_entries entry ON entry.id = session.production_entry_id
       WHERE session.id = ANY($1::uuid[])`, [[first.id, second.id]]
    )
    expect(revisedSessions.rows.find((row) => row.id === first.id))
      .toMatchObject({ cycle: 60, entryCycle: 60, target: 470, good: 843, weight: 489 })
    expect(revisedSessions.rows.find((row) => row.id === second.id))
      .toMatchObject({ cycle: 30, entryCycle: 30, good: 0, weight: 475 })

    const openDowntime = await repository.startProductionSessionDowntime({
      enteredRole: "machinist",
      organizationId,
      reasonCode: "DC-03",
      reasonName: "Tool change",
      sessionId: second.id,
      startedAt: "2026-08-15T14:15:00+05:30",
    })
    await expect(repository.endProductionSessionDowntime({
      endOutcome: "resolved", endedAt: futureDowntime.endedAt,
      organizationId, sessionId: second.id,
    })).rejects.toThrow("Downtime end cannot be in the future.")
    await expect(
      repository.endProductionSessionDowntime({
        endOutcome: "resolved",
        endedAt: "2026-08-15T14:20:00+05:30",
        organizationId,
        sessionId: second.id,
      })
    ).resolves.toMatchObject({ durationMinutes: 5, id: openDowntime.id })

    const sessions = await repository.readProductionSessions({
      organizationId,
      productionFloorCode: "cnc",
    })
    expect(sessions.rows.find((row) => row.id === first.id)).toMatchObject({
      downtimeMinutes: 10,
      goodPieces: 843,
      rejectedPieces: 7,
      sessionReference: `${cncMachine}-20260815-01`.toUpperCase(),
      shift: "A",
      status: "closed",
      targetPieces: 470,
    })
    await expect(repository.correctProductionSession({
      organizationId, sessionId: first.id, correctionReason: "Wrong close reason",
      endReason: "item_complete", endCount: 10_850,
      endedAt: "2026-08-15T14:00:00+05:30",
    })).rejects.toThrow("later activity")
    await expect(repository.correctProductionSession({
      organizationId, sessionId: first.id, correctionReason: "Waiting for more material",
      expectedRowVersion: Number(sessions.rows.find((row) => row.id === first.id)!.rowVersion),
      endReason: "awaiting_material", endCount: 10_850,
      endedAt: "2026-08-15T14:00:00+05:30",
    })).rejects.toThrow("later activity")
    expect(sessions.rows.find((row) => row.id === second.id)).toMatchObject({
      downtimeMinutes: 5,
      startCount: 10_850,
      status: "open",
    })

    const events = await repository.readProductionSessionEvents({
      organizationId,
      productionFloorCode: "cnc",
      sessionId: second.id,
    })
    expect(events.rows.map((row) => row.eventType)).toEqual(
      expect.arrayContaining(["session_started", "downtime"])
    )

    const breakdown = await maintenance.startBreakdown({
      machineNumber: cncMachine,
      organizationId,
      payload: { reportedFrom: "Mechanical workspace" },
      productionFloorCode: "cnc",
      reasonCode: "DC-04",
      reasonName: "Bearing failure",
      startedAt: "2026-08-15T14:30:00+05:30",
      taskKey: `BREAKDOWN-LIFECYCLE-${suffix}`,
    })
    expect(breakdown).toMatchObject({
      downtimeStarted: true,
      productionSessionId: second.id,
      status: "In Progress",
    })
    await repository.closeProductionSession({
      endCount: 10_900,
      endedAt: "2026-08-15T15:00:00+05:30",
      endReason: "shift_end",
      organizationId,
      sessionId: second.id,
    })
    const carriedSession = await repository.readProductionSessions({
      organizationId,
      productionFloorCode: "cnc",
      sessionId: second.id,
    })
    expect(carriedSession.rows[0]?.downtimeEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          endOutcome: "shift_end_unresolved",
          id: breakdown.downtimeEventId,
        }),
      ])
    )

    await expect(repository.startProductionSession({
      jobCardNumber: cncJobCard,
      machineNumber: cncMachine,
      measurementMethod: "counter",
      operationSetupCode: "1",
      operatorCode: secondOperator,
      organizationId,
      pieceWeightGrams: 489,
      productionFloorCode: "cnc",
      startedAt: "2026-08-15T15:30:00+05:30",
    })).rejects.toThrow("Complete the open machine breakdown")
    await maintenance.completeBreakdown({
      changedItems: ["Main bearing", "Drive belt"],
      completedAt: "2026-08-15T16:00:00+05:30",
      completedBy: "TECH-2",
      organizationId,
      payload: { result: "Completed" },
      taskKey: breakdown.taskKey,
      workDone: "Replaced bearing and belt",
    })
    const savedBreakdown = (await maintenance.listBreakdowns({
      organizationId,
    })).find((row) => row.taskKey === breakdown.taskKey)
    expect(savedBreakdown).toMatchObject({
      changedItems: ["Main bearing", "Drive belt"],
      completedBy: "TECH-2",
      machineNumber: cncMachine,
      reasonCode: "DC-04",
      reasonName: "Bearing failure",
      status: "Completed",
      workDone: "Replaced bearing and belt",
    })
    const resolvedBreakdownSession = await repository.readProductionSessions({
      organizationId,
      productionFloorCode: "cnc",
      sessionId: second.id,
    })
    const resolvedEvents = resolvedBreakdownSession.rows[0]?.downtimeEvents as
      | Array<{ id: string; carryResolvedAt: string | null }>
      | undefined
    const resolvedDowntime = resolvedEvents?.find(
      (event) => event.id === breakdown.downtimeEventId
    )
    expect(Date.parse(resolvedDowntime?.carryResolvedAt ?? "")).toBe(
      Date.parse("2026-08-15T16:00:00+05:30")
    )
    const closedTarget = await pool.query<{ target: number }>(
      `SELECT (entry.source_payload->>'targetQty')::int AS target
       FROM manufacturing.production_sessions session
       JOIN manufacturing.production_entries entry ON entry.id = session.production_entry_id
       WHERE session.id = $1`, [second.id]
    )
    expect(closedTarget.rows[0]?.target).toBe(50)
    const editable = (await rejections.listEditable(organizationId)).find(
      (row) => row.id === allRejects.find((entry) => entry.stage === "Checking")?.id
    )!
    await rejections.bulkUpdate({
      organizationId,
      userId: actor,
      rows: [{
        id: editable.id,
        jobCard: editable.jobCard,
        date: editable.date,
        stage: editable.stage,
        type: editable.type,
        defect: editable.defect,
        reason: editable.reason,
        pieces: 4,
        kg: 2,
      }],
    })
    const revisedRejects = (await rejections.list(organizationId, registerFilter))
      .filter((row) => row.jobCard === cncJobCard)
    expect(revisedRejects.find((row) => row.id === editable.id)).toMatchObject({ pieces: 4, kg: 2 })
    expect(revisedRejects.find((row) => row.id !== editable.id)).toMatchObject({ pieces: 7 })

    const readSession = async (sessionId: string) => (await repository.readProductionSessions({
      organizationId, productionFloorCode: "cnc", sessionId,
    })).rows[0]!
    const correctCount = async (sessionId: string, startCount: number) => repository.correctProductionSessionStartCount({
      organizationId, productionFloorCode: "cnc", actorUserId: actor, sessionId, startCount,
      expectedRowVersion: Number((await readSession(sessionId)).rowVersion), correctionReason: "Wrong counter reading",
    })
    const beforeCount = await readSession(first.id)
    await correctCount(first.id, 10_100)
    const afterCount = await readSession(first.id)
    expect(afterCount).toMatchObject({ startCount: 10_100, endCount: 10_850, totalPieces: 750,
      goodPieces: 743, rejectedPieces: 7, targetPieces: beforeCount.targetPieces,
      runtimeMinutes: beforeCount.runtimeMinutes, endReason: beforeCount.endReason, status: "closed" })
    const correctedEntry = (await pool.query(`SELECT entry.quantity_good::int AS good, entry.source_payload
      FROM manufacturing.production_entries entry JOIN manufacturing.production_sessions session
        ON session.production_entry_id = entry.id WHERE session.id = $1`, [first.id])).rows[0]!
    expect(correctedEntry).toMatchObject({ good: 743,
      source_payload: { startCount: 10_100, totalPieces: 750, actualQty: 743, outputQty: 743, rejectQty: 7 } })
    expect(await readSession(second.id)).toMatchObject({ startCount: 10_850, endCount: 10_900, carriedFromSessionId: first.id })
    await expect(correctCount(first.id, 10_844)).rejects.toThrow("Rejected pieces cannot exceed")
    expect(await readSession(first.id)).toMatchObject({ startCount: 10_100, rowVersion: afterCount.rowVersion })

    const next = await repository.startProductionSession({
      organizationId, productionFloorCode: "cnc", jobCardNumber: cncJobCard, machineNumber: cncMachine,
      measurementMethod: "counter", operationSetupCode: "1", operatorCode: secondOperator,
      pieceWeightGrams: 489, startedAt: "2026-08-15T16:00:00+05:30",
    })
    expect(next).toMatchObject({ startCount: 10_900, carriedFromSessionId: second.id })
    await correctCount(next.id, 0)
    expect(await readSession(next.id)).toMatchObject({ startCount: 0, carriedFromSessionId: null, status: "open", goodPieces: 0 })
    const countAudit = (await pool.query(`SELECT actor_user_id, before_state, after_state, reason
      FROM audit.events WHERE target_id = $1 AND metadata->>'correctionType' = 'start_count'`, [next.id])).rows
    expect(countAudit).toMatchObject([{ actor_user_id: actor, reason: "Wrong counter reading",
      before_state: { start_count: 10_900, carried_from_session_id: second.id },
      after_state: { start_count: 0, carried_from_session_id: null } }])
    await repository.closeProductionSession({ organizationId, sessionId: next.id,
      endCount: 20, endedAt: "2026-08-15T17:00:00+05:30", endReason: "shift_end" })
    expect(await readSession(next.id)).toMatchObject({ totalPieces: 20, goodPieces: 20 })
  })

  test("allows delayed weight and missed events to correct a closed session", async () => {
    const department = await pool.query<{ id: string }>(
      `
        INSERT INTO recruitment.departments (
          organization_id, code, name, source_system, source_table, source_id
        ) VALUES ($1, 'PC0SF-2', 'Ppac Conventional-01 Shop Floor',
          'test', 'departments', $2)
        ON CONFLICT (organization_id, lower(code))
        DO UPDATE SET active = true
        RETURNING id
      `,
      [organizationId, randomUUID()]
    )
    const designation = await pool.query<{ id: string }>(
      `
        INSERT INTO recruitment.designations (
          organization_id, code, name, source_system, source_table, source_id
        ) VALUES ($1, 'WORKER', 'Worker', 'test', 'designations', $2)
        ON CONFLICT (organization_id, lower(code))
        DO UPDATE SET active = true
        RETURNING id
      `,
      [organizationId, randomUUID()]
    )
    const post = await pool.query<{ id: string }>(
      `
        INSERT INTO recruitment.posts (
          organization_id, department_id, designation_id, vacancy_number,
          post_code, vacancy_code, employee_name, employee_code, status,
          source_system, source_table, source_id
        ) VALUES ($1, $2, $3, '1', $4, $4, 'HR Operator', $5,
          'Occupied', 'test', 'posts', $6)
        RETURNING id
      `,
      [
        organizationId,
        department.rows[0]!.id,
        designation.rows[0]!.id,
        `FLOOR-HR-POST-${suffix}`,
        hrOperator,
        randomUUID(),
      ]
    )
    // The replaced worker may still own the legacy, post-only source identity.
    const previousWorker = await pool.query<{ id: string }>(
      `INSERT INTO workforce.employees (
         organization_id, employee_code, name, source_system, source_table, source_id
       ) VALUES ($1, $2, 'Previous Worker', 'mrm-dashboard', 'recruitment.posts', $3)
       RETURNING id`,
      [organizationId, `${hrOperator}-previous`, post.rows[0]!.id]
    )
    await repository.recordShopFloorStage({
      jobCardNumber: firstJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Machinist", partCode: itemUid },
      stage: "operator_started",
    })

    const session = await repository.startProductionSession({
      cycleTimeSeconds: 60,
      jobCardNumber: firstJobCard,
      machineNumber: firstMachine,
      measurementMethod: "weight",
      operationSetupCode: "1",
      operatorCode: hrOperator,
      organizationId,
      pieceWeightGrams: 15.4,
      productionDate: "2026-08-15",
      shift: "Day",
      startedAt: "2026-08-15T08:30:00+05:30",
    })
    const projected = await pool.query<{ active: boolean; employee_code: string }>(
      `
        SELECT employee_code, active
        FROM workforce.employees
        WHERE organization_id = $1 AND lower(employee_code) = lower($2)
      `,
      [organizationId, hrOperator]
    )

    expect(session.id).toBeTruthy()
    expect(projected.rows[0]).toEqual({ active: true, employee_code: hrOperator })
    expect((await pool.query(
      `SELECT employee_code, name, source_id FROM workforce.employees WHERE id = $1`,
      [previousWorker.rows[0]!.id]
    )).rows[0]).toEqual({
      employee_code: `${hrOperator}-previous`, name: 'Previous Worker', source_id: post.rows[0]!.id,
    })
    const pending = await repository.closeProductionSession({
      endedAt: "2026-08-15T09:30:00+05:30",
      endReason: "shift_end",
      organizationId,
      sessionId: session.id,
    })
    expect(pending).toMatchObject({ outputPending: true, totalPieces: 0 })

    await repository.recordShopFloorStage({
      jobCardNumber: firstJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Quality", partCode: itemUid },
      stage: "quality_approval",
    })
    const continuedSetup = await pool.query<{ stage: string; active: boolean }>(
      `SELECT state.stage, state.active
       FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.production_sessions session
         ON session.work_order_id = state.work_order_id
         AND session.operation_setup_id = state.operation_setup_id
         AND session.machine_id = state.machine_id
       WHERE session.id = $1`, [session.id]
    )
    expect(continuedSetup.rows[0]).toEqual({ stage: "operator_started", active: true })

    await repository.recordProductionSessionDowntime({
      correctionReason: "Operator recorded the stoppage after the shift.",
      endedAt: "2026-08-15T08:55:00+05:30",
      enteredRole: "shop_floor",
      organizationId,
      reasonCode: "TOOL_CHANGE",
      reasonName: "Tool change",
      sessionId: session.id,
      startedAt: "2026-08-15T08:45:00+05:30",
    })
    await repository.recordProductionSessionRejection({
      correctionReason: "QC count was available after session closure.",
      enteredRole: "quality",
      organizationId,
      quantity: 3,
      reasonCode: "DIMENSION",
      reasonName: "Dimension out",
      remarkCode: "SCRAP",
      remarkName: "Scrap",
      sessionId: session.id,
      typeCode: "IN_PROCESS",
      typeName: "In process",
    })
    const corrected = await repository.correctProductionSession({
      correctionReason: "Final weighing completed after the next session started.",
      crateCount: 0,
      crateWeightKg: 0,
      endedAt: "2026-08-15T09:30:00+05:30",
      endReason: "item_complete",
      enteredRole: "shop_floor",
      grossWeightKg: 1,
      organizationId,
      sessionId: session.id,
    })
    expect(corrected).toMatchObject({
      goodPieces: 61,
      rejectedPieces: 3,
      runtimeMinutes: 50,
      targetPieces: 50,
      totalPieces: 64,
    })
    // 1 kg recounted at a corrected piece weight; the time of a weight batch follows it.
    const correctPieceWeight = async (pieceWeightGrams: number) => {
      const { rows } = await repository.readProductionSessions({
        organizationId, productionFloorCode: "conventional", sessionId: session.id })
      await repository.correctProductionSessionPieceWeight({ organizationId, sessionId: session.id,
        productionFloorCode: "conventional", pieceWeightGrams,
        expectedRowVersion: Number(rows[0]!.rowVersion), correctionReason: "Wrong piece weight" })
      return (await pool.query(`SELECT entry.quantity_good::int AS good, session.total_pieces::int AS total,
          session.net_weight_kg::float8 AS net, session.cycle_time_seconds::float8 AS cycle,
          session.end_reason, entry.source_payload->>'targetQty' AS target
        FROM manufacturing.production_sessions session
        JOIN manufacturing.production_entries entry ON entry.id = session.production_entry_id
        WHERE session.id = $1`, [session.id])).rows[0]
    }
    expect(await correctPieceWeight(10)).toEqual({ good: 97, total: 100, net: 1, cycle: 60, end_reason: "item_complete", target: "50" })
    await pool.query(`UPDATE manufacturing.production_sessions SET source_payload = source_payload
      || '{"cycleBasis":"weight_batch","batchWeightKg":1,"batchTimeMinutes":50}' WHERE id = $1`, [session.id])
    expect(await correctPieceWeight(20)).toMatchObject({ good: 47, total: 50, cycle: 60, target: "50" })
    expect(await correctPieceWeight(15.4)).toMatchObject({ good: 61, total: 64, cycle: 46.2, target: "64" })
    await expect(correctPieceWeight(500)).rejects.toThrow("Rejected pieces cannot exceed")

    const completion = await pool.query(
      `SELECT state.stage, state.active, state.completed_at,
        entry.source_payload->>'partCode' AS part,
        entry.source_payload->>'optionNumber' AS option,
        entry.source_payload->>'setupNo' AS setup
       FROM manufacturing.production_sessions session
       JOIN manufacturing.production_entries entry ON entry.id = session.production_entry_id
       JOIN manufacturing.shop_floor_setup_state state
         ON state.work_order_id = session.work_order_id
         AND state.operation_setup_id = session.operation_setup_id
         AND state.machine_id = session.machine_id
       WHERE session.id = $1`, [session.id]
    )
    expect(completion.rows[0]).toMatchObject({
      active: false, stage: "item_complete", part: itemUid, option: "1", setup: "1",
      completed_at: new Date("2026-08-15T09:30:00+05:30"),
    })
    // Older sessions omitted these payload fields; read their immutable snapshots.
    await pool.query(
      `UPDATE manufacturing.production_entries
       SET source_payload = source_payload - 'partCode' - 'setupNo' - 'optionNumber'
       WHERE id = (SELECT production_entry_id FROM manufacturing.production_sessions WHERE id = $1)`,
      [session.id]
    )
    const source = await readCanonicalDashboardSource(pool, organizationId)
    expect(source.productionEntries.find(row => row.sessionId === session.id))
      .toMatchObject({ partCode: itemUid, setupNo: "1", optionNumber: "1", actualQty: 61 })
    expect(source.allDataEntries).toEqual(expect.arrayContaining([
      expect.objectContaining({ entryType: "shop_floor_status", payload:
        expect.objectContaining({ sessionId: session.id, stage: "item_complete" }) }),
    ]))

    const register = await repository.readProductionSessions({
      organizationId,
      productionFloorCode: "conventional",
      sessionId: session.id,
    })
    expect(register.rows[0]).toMatchObject({
      downtimeMinutes: 10,
      goodPieces: 61,
      outputPending: false,
      rejectedPieces: 3,
      targetPieces: 50,
      totalPieces: 64,
    })
    const flagQuery = { organizationId, productionFloorCode: "conventional", sessionId: session.id, efficiencyFlagsOnly: true }
    expect((await repository.readProductionSessions(flagQuery)).rows).toHaveLength(1)
    const flagState = await repository.readProductionSessionState(flagQuery)
    const closeFlag = { organizationId, productionFloorCode: "conventional", sessionId: session.id,
      expectedRowVersion: Number(register.rows[0]!.rowVersion), comment: "Output and cycle time reviewed; no correction needed." }
    await expect(repository.closeProductionSessionEfficiencyFlag({ ...closeFlag, comment: " " }))
      .rejects.toThrow("Closure comment is required")
    await repository.closeProductionSessionEfficiencyFlag(closeFlag)
    expect((await repository.readProductionSessions(flagQuery)).rows).toHaveLength(0)
    const refreshedFlags = await repository.readProductionSessionState({ ...flagQuery, knownSourceRevision: flagState.sourceRevision })
    expect(refreshedFlags).toMatchObject({ notModified: false, rows: [] })
    expect((await repository.readProductionSessions({ ...flagQuery, efficiencyFlagsOnly: false })).rows[0])
      .toMatchObject({ totalPieces: 64, goodPieces: 61, rejectedPieces: 3, targetPieces: 50 })
    const events = await repository.readProductionSessionEvents({
      organizationId,
      productionFloorCode: "conventional",
      sessionId: session.id,
    })
    expect(events.rows.filter((row) => row.eventType === "session_correction"))
      .toHaveLength(3)
    expect(events.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: "efficiency_flag_closed", reasonName: closeFlag.comment, enteredRole: "planner" }),
    ]))

    const completedSetup = (await repository.readCompletedSetups({ organizationId, productionFloorCode: "conventional" }))
      .rows.find(row => row.jobCardNumber === firstJobCard && row.machineNumber === firstMachine)!
    const reopen = { organizationId, productionFloorCode: "conventional", setupStateId: completedSetup.id,
      expectedRowVersion: Number(completedSetup.rowVersion), reason: "Item Complete was entered by mistake." }
    await repository.reopenSetup(reopen)
    expect((await pool.query("SELECT stage, active, completed_at FROM manufacturing.shop_floor_setup_state WHERE id = $1", [completedSetup.id])).rows[0])
      .toEqual({ stage: "planned", active: false, completed_at: null })
    const reopenedSession = (await repository.readProductionSessions({ organizationId, productionFloorCode: "conventional", sessionId: session.id })).rows[0]
    expect(reopenedSession).toMatchObject({ goodPieces: 61, totalPieces: 64, rejectedPieces: 3, endReason: "manual_stop" })
    expect(reopenedSession?.efficiencyFlagReview).toMatchObject({ comment: closeFlag.comment })
    expect((await pool.query("SELECT count(*)::int AS count FROM audit.events WHERE target_id = $1 AND event_type = 'production.setup.reopened'", [completedSetup.id])).rows[0]).toEqual({ count: 1 })
    await expect(repository.reopenSetup(reopen)).rejects.toThrow("Setup changed")
  })

  test("only reopens the latest completed setup until final dispatch", async () => {
    const jobCardNumber = `REOPEN-${suffix}`
    await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
      workOrderNumber: jobCardNumber })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
    await acceptShortRmFixture(jobCardNumber)
    const states = await pool.query<{ id: string; setup_number: number }>(
      `INSERT INTO manufacturing.shop_floor_setup_state (organization_id, work_order_id,
         route_option_id, operation_setup_id, machine_id, stage, active, completed_at,
         source_system, source_table, source_id, source_payload)
       SELECT $1, work_order.id, route.id, setup.id, machine.id, 'item_complete', false, now(),
         'test', 'reopen-eligibility', $2 || ':' || setup.setup_number, '{}'::jsonb
       FROM manufacturing.work_orders work_order
       JOIN manufacturing.route_options route ON route.item_id = work_order.item_id AND route.route_code = '1'
       JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id
       JOIN catalog.machines machine ON machine.organization_id = $1 AND machine.machine_number = $3
       WHERE work_order.organization_id = $1 AND work_order.job_card_number = $2
       RETURNING id, (SELECT setup_number FROM manufacturing.operation_setups WHERE id = operation_setup_id)`,
      [organizationId, jobCardNumber, firstMachine])
    const first = states.rows.find(row => row.setup_number === 1)!
    const final = states.rows.find(row => row.setup_number === 2)!
    const list = async () => (await repository.readCompletedSetups({ organizationId, productionFloorCode: "conventional" }))
      .rows.filter(row => row.jobCardNumber === jobCardNumber).map(row => row.id)
    const reopen = (id: string) => repository.reopenSetup({ organizationId, productionFloorCode: "conventional",
      setupStateId: id, expectedRowVersion: 1, reason: "Completion entered incorrectly." })
    await repository.recordSetupCompletion({ jobCardNumber, machineNumber: firstMachine,
      operationSetupCode: "2", organizationId, completedBy: "Quality" })
    expect(await list()).toEqual([final.id])
    await expect(reopen(first.id)).rejects.toThrow("later setup")
    await repository.recordProductionEntry({ jobCardNumber, machineNumber: firstMachine,
      operationSetupCode: "2", organizationId, productionDate: "2026-10-11",
      quantityGood: 10, quantityRejected: 0, sourceId: `reopen-output:${suffix}`, payload: {} })
    await repository.recordDispatchApproval({ approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 4 })
    expect(await list()).toEqual([final.id])
    await repository.recordDispatchApproval({ approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 6 })
    // Every finished piece shipped but the order is short: more final-setup output is still needed.
    expect(await list()).toEqual([final.id])
    await pool.query("UPDATE manufacturing.work_orders SET ordered_quantity = 10 WHERE organization_id = $1 AND job_card_number = $2",
      [organizationId, jobCardNumber])
    expect(await list()).toEqual([])
    await expect(reopen(final.id)).rejects.toThrow("final dispatch")
    expect((await pool.query("SELECT stage FROM manufacturing.shop_floor_setup_state WHERE id = ANY($1::uuid[])",
      [[first.id, final.id]])).rows).toEqual([{ stage: "item_complete" }, { stage: "item_complete" }])
    await pool.query(`UPDATE manufacturing.dispatch_approval_events SET reversed_at = now()
      WHERE work_order_id = (SELECT id FROM manufacturing.work_orders WHERE organization_id = $1 AND job_card_number = $2)
        AND quantity = 6`, [organizationId, jobCardNumber])
    await reopen(final.id)
    expect(await list()).toEqual([first.id])
  })

  test("corrects open and completed session starts while retaining output and reference history", async () => {
    const jobCardNumber = `FLOOR-JC-${suffix}-START-CORRECT`
    const machineNumber = `FLOOR-MC-${suffix}-START-CORRECT`
    await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
      sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber, requiredRmKg: 1 }, workOrderNumber: jobCardNumber })
    await acceptShortRmFixture(jobCardNumber)
    await planning.upsertMachine({ machineNumber, organizationId })
    await repository.recordShopFloorStage({ jobCardNumber, machineNumber, operationSetupCode: "1", organizationId,
      payload: { doneBy: "Machinist", partCode: itemUid }, stage: "operator_started" })
    const start = { cycleTimeSeconds: 60, jobCardNumber, machineNumber, measurementMethod: "weight",
      operationSetupCode: "1", operatorCode: firstOperator, organizationId, pieceWeightGrams: 15.4 }
    const first = await repository.startProductionSession({ ...start, startedAt: "2026-08-15T08:30:00+05:30" })
    const read = async (sessionId: string) =>
      (await repository.readProductionSessions({ organizationId, sessionId })).rows[0]!
    const original = await read(first.id)
    const correct = async (sessionId: string, startedAt: string) => repository.correctProductionSessionStart({
      organizationId, productionFloorCode: "conventional", sessionId, startedAt,
      enteredRole: "quality",
      expectedRowVersion: Number((await read(sessionId)).rowVersion),
      correctionReason: "Start date/time was entered incorrectly.",
    })
    await correct(first.id, "2026-08-14T08:30:00+05:30")
    const open = await read(first.id)
    expect(open).toMatchObject({ status: "open", sessionReference: original.sessionReference,
      goodPieces: 0, shift: "General" })
    expect((open.startedAt as Date).toISOString()).toBe("2026-08-14T03:00:00.000Z")
    const futureEnd = new Date(Date.now() + 86_400_000).toISOString()
    await expect(repository.closeProductionSession({ sessionId: first.id, organizationId,
      endedAt: futureEnd, endReason: "manual_stop" })).rejects.toThrow("future")
    await repository.closeProductionSession({ sessionId: first.id, organizationId, grossWeightKg: 0.154,
      crateCount: 0, crateWeightKg: 0, endedAt: "2026-08-14T10:00:00+05:30", endReason: "manual_stop", enteredRole: "quality" })
    await expect(repository.startProductionSession({ ...start, startedAt: "2026-08-14T09:00:00+05:30" }))
      .rejects.toThrow("overlap")
    const backdated = await repository.startProductionSession({ ...start, startedAt: "2026-08-13T08:30:00+05:30" })
    await expect(repository.closeProductionSession({ sessionId: backdated.id, organizationId,
      endedAt: "2026-08-14T08:31:00+05:30", endReason: "manual_stop" })).rejects.toThrow("overlap")
    await repository.closeProductionSession({ sessionId: backdated.id, organizationId, grossWeightKg: 0.154,
      crateCount: 0, crateWeightKg: 0, endedAt: "2026-08-13T09:30:00+05:30", endReason: "manual_stop" })
    const misdated = await repository.startProductionSession({ ...start, startedAt: "2026-08-14T08:00:00+05:30" })
    await expect(correct(misdated.id, "2026-08-14T09:00:00+05:30")).rejects.toThrow("overlap")
    await correct(misdated.id, "2026-08-14T10:00:00+05:30")
    await repository.closeProductionSession({ sessionId: misdated.id, organizationId, grossWeightKg: 0.154,
      crateCount: 0, crateWeightKg: 0, endedAt: "2026-08-14T10:30:00+05:30", endReason: "manual_stop" })
    const second =await repository.startProductionSession({ ...start, startedAt: "2026-08-15T08:30:00+05:30" })
    expect((await read(second.id)).sessionReference).toBe(`${machineNumber.toUpperCase()}-20260815-02`)
    await repository.recordProductionSessionDowntime({ sessionId: second.id, organizationId,
      startedAt: "2026-08-15T09:10:00+05:30", endedAt: "2026-08-15T09:10:30+05:30",
      enteredRole: "shop_floor", reasonCode: "POWER", reasonName: "Power failure" })
    await repository.closeProductionSession({ sessionId: second.id, organizationId, grossWeightKg: 0.154,
      crateCount: 0, crateWeightKg: 0, endedAt: "2026-08-15T10:00:00+05:30", endReason: "item_complete" })
    const before = await read(second.id)
    await expect(repository.correctProductionSession({ sessionId: second.id, organizationId,
      endedAt: futureEnd, endReason: "item_complete", correctionReason: "Incorrect end time." }))
      .rejects.toThrow("future")
    const stateQuery = `SELECT to_jsonb(state) AS state FROM manufacturing.shop_floor_setup_state state
      WHERE state.machine_id = (SELECT machine_id FROM manufacturing.production_sessions WHERE id = $1)`
    const state = (await pool.query(stateQuery, [second.id])).rows
    await correct(second.id, "2026-08-15T09:00:00+05:30")
    const after = await read(second.id)
    expect(after).toMatchObject({ status: "closed", endReason: "item_complete", goodPieces: before.goodPieces,
      rejectedPieces: before.rejectedPieces, totalPieces: before.totalPieces, endedAt: before.endedAt,
      sessionReference: before.sessionReference })
    expect(after.runtimeMinutes).toBe(59)
    expect(after.targetPieces).toBe(59)
    expect((await pool.query(stateQuery, [second.id])).rows).toEqual(state)
    const entry = (await pool.query(`SELECT started_at, production_date::text, quantity_good, source_payload
      FROM manufacturing.production_entries WHERE id = (SELECT production_entry_id
        FROM manufacturing.production_sessions WHERE id = $1)`, [second.id])).rows[0]!
    expect(entry.started_at).toEqual(after.startedAt)
    expect(entry.production_date).toBe("2026-08-15")
    expect(Number(entry.quantity_good)).toBe(before.goodPieces)
    expect(entry.source_payload).toMatchObject({ startTime: "2026-08-15T03:30:00.000Z", runtimeMinutes: 59, targetQty: 59 })
    const audit = (await pool.query(`SELECT before_state, after_state, reason FROM audit.events
      WHERE target_id = $1 AND metadata->>'correctionType' = 'start_details'`, [second.id])).rows
    expect(audit).toHaveLength(1)
    expect(audit[0]!.reason).toBe("Start date/time was entered incorrectly.")
    expect(new Date(audit[0]!.before_state.started_at)).toEqual(before.startedAt)
    expect(new Date(audit[0]!.after_state.started_at)).toEqual(after.startedAt)
    await expect(correct(second.id, "2026-08-14T09:00:00+05:30")).rejects.toThrow("overlap")
    expect((await read(second.id)).startedAt).toEqual(after.startedAt)
    // Existing overlaps must not prevent repairs that retain recorded timing.
    await pool.query("UPDATE manufacturing.production_sessions SET ended_at = $1 WHERE id = $2",
      ["2026-08-15T09:30:00+05:30", backdated.id])
    const sameEnd = { sessionId: second.id, organizationId, endedAt: "2026-08-15T10:00:00+05:30",
      endReason: "item_complete", grossWeightKg: 0.154, crateCount: 0, crateWeightKg: 0,
      correctionReason: "Recalculate output without changing recorded timing." }
    await repository.correctProductionSession(sameEnd)
    await expect(repository.correctProductionSession({ ...sameEnd, endedAt: "2026-08-15T09:59:00+05:30" }))
      .rejects.toThrow("overlap")
    await correct(second.id, "2026-08-15T09:00:00+05:30")
  })

  test("reverses mistaken downtime while moving a closed session end earlier", async () => {
    const jobCardNumber = `FLOOR-JC-${suffix}-CORRECTION`
    const machineNumber = `FLOOR-MC-${suffix}-CORRECTION`
    await planning.upsertWorkOrder({
      itemUid,
      jobCardNumber,
      orderedQuantity: 100,
      organizationId,
      sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber },
      workOrderNumber: `FLOOR-WO-${suffix}-CORRECTION`,
    })
    await planning.upsertMachine({ machineNumber, organizationId })
    await repository.recordShopFloorStage({
      jobCardNumber, machineNumber, operationSetupCode: "1", organizationId,
      payload: { doneBy: "Machinist", partCode: itemUid }, stage: "operator_started",
    })
    const session = await repository.startProductionSession({
      cycleTimeSeconds: 60, jobCardNumber, machineNumber,
      measurementMethod: "weight", operationSetupCode: "1",
      operatorCode: firstOperator, organizationId, pieceWeightGrams: 15.4,
      productionDate: "2026-08-15", shift: "Day",
      startedAt: "2026-08-15T08:30:00+05:30",
    })
    await repository.closeProductionSession({
      crateCount: 0, crateWeightKg: 1.1, grossWeightKg: 1,
      endedAt: "2026-08-15T09:30:00+05:30", endReason: "shift_end",
      organizationId, sessionId: session.id,
    })
    const downtime = await repository.recordProductionSessionDowntime({
      correctionReason: "Entered after the session closed.",
      endedAt: "2026-08-15T09:20:00+05:30", enteredRole: "shop_floor",
      organizationId, reasonCode: "VIBRATION", reasonName: "Vibration",
      sessionId: session.id, startedAt: "2026-08-15T09:10:00+05:30",
    })
    const before = await repository.readProductionSessions({
      organizationId, productionFloorCode: "conventional", sessionId: session.id,
    })
    const current = before.rows[0]!
    const correction = {
      correctionReason: "Downtime entered against the wrong session.",
      crateCount: 0, crateWeightKg: 1.1, grossWeightKg: 1,
      endedAt: "2026-08-15T09:00:00+05:30", endReason: "shift_end",
      organizationId, sessionId: session.id,
    }
    await expect(repository.correctProductionSession(correction))
      .rejects.toThrow("downtime entries")
    await repository.correctProductionSession({
      ...correction,
      expectedRowVersion: Number(current.rowVersion),
      downtimeCorrection: {
        action: "reverse", eventId: downtime.id,
        expectedUpdatedAt: String((current.downtimeEvents as Array<{ updatedAt: string }>)[0]!.updatedAt),
      },
    })
    const after = await repository.readProductionSessions({
      organizationId, productionFloorCode: "conventional", sessionId: session.id,
    })
    expect(after.rows[0]).toMatchObject({ downtimeMinutes: 0, downtimeEvents: [] })
    expect(new Date(String(after.rows[0]!.endedAt)).toISOString())
      .toBe(new Date(correction.endedAt).toISOString())
    const audit = await pool.query<{ reason: string; before_reason: string; reversed_at: string }>(
      `SELECT reason, before_state->>'reason_name' AS before_reason,
         after_state->>'reversed_at' AS reversed_at
       FROM audit.events WHERE target_id = $1
         AND event_type = 'production.session.downtime_corrected'`,
      [downtime.id]
    )
    expect(audit.rows[0]).toMatchObject({
      reason: correction.correctionReason, before_reason: "Vibration",
    })
    expect(audit.rows[0]!.reversed_at).toBeTruthy()
  })

  test("retains the source machine until an explicit planner switch and releases it on completion", async () => {
    const lockedJobCard = `LOCK-JC-${suffix}`
    const sourceMachine = `LOCK-MC-${suffix}-1`
    const targetMachine = `LOCK-MC-${suffix}-2`
    await planning.upsertWorkOrder({
      itemUid, jobCardNumber: lockedJobCard, orderedQuantity: 100,
      organizationId, workOrderNumber: lockedJobCard,
    })
    await acceptShortRmFixture(lockedJobCard)
    await planning.selectRoute({ jobCardNumber: lockedJobCard, organizationId, routeCode: "1" })
    for (const machineNumber of [sourceMachine, targetMachine]) {
      await planning.upsertMachine({ machineNumber, organizationId })
    }
    await repository.recordShopFloorStage({
      jobCardNumber: lockedJobCard,
      machineNumber: sourceMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Stores", partCode: itemUid },
      stage: "raw_material_at_machine",
    })
    await repository.recordShopFloorStage({
      jobCardNumber: lockedJobCard,
      machineNumber: sourceMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Setter", partCode: itemUid },
      stage: "setting",
    })
    await expect(
      repository.recordShopFloorStage({
        jobCardNumber: lockedJobCard,
        machineNumber: targetMachine,
        operationSetupCode: "1",
        organizationId,
        payload: { doneBy: "Setter", partCode: itemUid },
        stage: "operator_started",
      })
    ).rejects.toThrow(/planner.*machine switch/i)

    await planning.recordPlanOverride({
      fromMachineNumber: sourceMachine,
      jobCardNumber: lockedJobCard,
      organizationId,
      reason: "Approved machine switch",
      setupNumber: 1,
      toMachineNumber: targetMachine,
    })
    await repository.recordShopFloorStage({
      jobCardNumber: lockedJobCard,
      machineNumber: targetMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "OP-1", partCode: itemUid },
      stage: "operator_started",
    })
    await expect(
      repository.recordShopFloorStage({
        jobCardNumber: secondJobCard,
        machineNumber: targetMachine,
        operationSetupCode: "1",
        organizationId,
        payload: { doneBy: "OP-2", partCode: itemUid },
        stage: "raw_material_at_machine",
      })
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(`Job Card ${lockedJobCard}, Setup 1`),
    })

    await repository.recordSetupCompletion({
      completedBy: "OP-1",
      jobCardNumber: lockedJobCard,
      machineNumber: targetMachine,
      operationSetupCode: "1",
      organizationId,
      remark: "Setup complete",
    })
    await repository.recordShopFloorStage({
      jobCardNumber: secondJobCard,
      machineNumber: targetMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "OP-2", partCode: itemUid },
      stage: "raw_material_at_machine",
    })

    const result = await pool.query<{
      active_machine: string
      completion_events: string
      first_active: boolean
      stage_events: string
    }>(
      `
        SELECT
          (SELECT bool_or(state.active) FROM manufacturing.shop_floor_setup_state state
            JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
            WHERE work_order.job_card_number = $1 AND state.operation_setup_id = (
              SELECT operation_setup_id FROM manufacturing.setup_completion_events completion
              WHERE completion.source_payload->>'jobCardNumber' = $1
              ORDER BY completion.completed_at DESC LIMIT 1
            )) AS first_active,
          (SELECT machine.machine_number FROM manufacturing.shop_floor_setup_state state
            JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
            JOIN catalog.machines machine ON machine.id = state.machine_id
            WHERE work_order.job_card_number = $2 AND state.active) AS active_machine,
          (SELECT count(*) FROM manufacturing.shop_floor_stage_events event
            JOIN manufacturing.shop_floor_setup_state state ON state.id = event.setup_state_id
            JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
            WHERE work_order.job_card_number = $1) AS stage_events,
          (SELECT count(*) FROM manufacturing.setup_completion_events
            WHERE source_payload->>'jobCardNumber' = $1) AS completion_events
      `,
      [lockedJobCard, secondJobCard]
    )
    expect(result.rows[0]).toEqual({
      active_machine: targetMachine,
      completion_events: "1",
      first_active: false,
      stage_events: "5",
    })
  })

  test("keeps parallel setup states separate and restores an earlier machine after shift end", async () => {
    const jobCardNumber = `PARALLEL-${suffix}`
    const machines = [`PARALLEL-A-${suffix}`, `PARALLEL-B-${suffix}`]
    await planning.upsertWorkOrder({
      itemUid, jobCardNumber, orderedQuantity: 100,
      organizationId, workOrderNumber: jobCardNumber,
    })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
    for (const machineNumber of machines) {
      await planning.upsertMachine({ machineNumber, organizationId })
    }
    const stage = (machineNumber: string) => repository.recordShopFloorStage({
      jobCardNumber, machineNumber, operationSetupCode: "1", organizationId,
      payload: { doneBy: firstOperator, partCode: itemUid }, stage: "operator_started",
    })
    await stage(machines[0]!)
    await planning.recordPlanOverride({
      assignmentMode: "add_parallel_machine", jobCardNumber, organizationId,
      reason: "Run setup on both machines", setupNumber: 1, toMachineNumber: machines[1]!,
    })
    await stage(machines[1]!)
    const states = await pool.query<{ machine_number: string; stage: string }>(
      `SELECT machine.machine_number, state.stage
       FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
       JOIN catalog.machines machine ON machine.id = state.machine_id
       WHERE work_order.job_card_number = $1 AND state.active
       ORDER BY machine.machine_number`, [jobCardNumber]
    )
    expect(states.rows).toEqual(machines.map((machine_number) => ({
      machine_number, stage: "operator_started",
    })))

    const start = (startedAt: string) => repository.startProductionSession({
      jobCardNumber, machineNumber: machines[0]!, measurementMethod: "weight",
      operationSetupCode: "1", operatorCode: firstOperator,
      organizationId, pieceWeightGrams: 15.4, startedAt,
    })
    const morning = await start("2026-09-24T08:30:00+05:30")
    await repository.closeProductionSession({
      endedAt: "2026-09-24T09:30:00+05:30", endReason: "shift_end",
      organizationId, sessionId: morning.id,
    })
    // Simulate a row displaced by the old parallel-machine behavior.
    await pool.query(
      `UPDATE manufacturing.shop_floor_setup_state SET machine_id = NULL, active = false
       WHERE id IN (
         SELECT state.id FROM manufacturing.shop_floor_setup_state state
         JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
         JOIN catalog.machines machine ON machine.id = state.machine_id
         WHERE work_order.job_card_number = $1 AND machine.machine_number = $2
       )`, [jobCardNumber, machines[0]]
    )
    const afternoon = await start("2026-09-24T10:00:00+05:30")
    expect(afternoon.id).toBeTruthy()
    const restored = await pool.query<{ machine_number: string }>(
      `SELECT machine.machine_number FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
       JOIN catalog.machines machine ON machine.id = state.machine_id
       WHERE work_order.job_card_number = $1 AND state.active
       ORDER BY machine.machine_number`, [jobCardNumber]
    )
    expect(restored.rows.map((row) => row.machine_number)).toEqual(machines)
  })

  test("correcting the last session to Item Complete completes a setup the planner moved off", async () => {
    const jobCardNumber = `MOVED-IC-${suffix}`
    const source = `MOVED-A-${suffix}`
    await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
      sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber, requiredRmKg: 1 }, workOrderNumber: jobCardNumber })
    await acceptShortRmFixture(jobCardNumber)
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
    await planning.upsertMachine({ machineNumber: source, organizationId })
    await repository.recordShopFloorStage({ jobCardNumber, machineNumber: source, operationSetupCode: "1",
      organizationId, payload: { doneBy: firstOperator, partCode: itemUid }, stage: "operator_started" })
    const session = await repository.startProductionSession({ jobCardNumber, machineNumber: source,
      measurementMethod: "weight", operationSetupCode: "1", operatorCode: firstOperator,
      organizationId, pieceWeightGrams: 1, startedAt: "2026-11-03T08:30:00+05:30" })
    const end = { organizationId, sessionId: session.id, endedAt: "2026-11-03T09:30:00+05:30",
      grossWeightKg: 0.064, crateCount: 0, crateWeightKg: 0 }
    await repository.closeProductionSession({ ...end, endReason: "manual_stop" })
    // Same state releasePlannerInterruptedSetups leaves after a planner moves the setup off this machine.
    await pool.query(
      `UPDATE manufacturing.shop_floor_setup_state state
       SET stage = 'planned', active = false, source_payload = state.source_payload || $3::jsonb
       FROM manufacturing.work_orders work_order, catalog.machines machine
       WHERE work_order.id = state.work_order_id AND machine.id = state.machine_id
         AND work_order.job_card_number = $1 AND machine.machine_number = $2`,
      [jobCardNumber, source, { plannerDecisionId: randomUUID(), status: "stopped", stage: "planned" }])
    const sourceState = async () => (await pool.query<{ stage: string }>(
      `SELECT state.stage FROM manufacturing.shop_floor_setup_state state
       JOIN manufacturing.work_orders work_order ON work_order.id = state.work_order_id
       JOIN catalog.machines machine ON machine.id = state.machine_id
       WHERE work_order.job_card_number = $1 AND machine.machine_number = $2`, [jobCardNumber, source])).rows[0]?.stage
    expect(await sourceState()).toBe("planned")

    await repository.correctProductionSession({ ...end, endReason: "item_complete", correctionReason: "Floor Mistake" })
    expect(await sourceState()).toBe("item_complete")
  })

  test("undoing a parallel machine frees an RM-only claim and blocks a started one", async () => {
    const jobCardNumber = `PARALLEL-UNDO-${suffix}`
    const [source, target] = [`UNDO-A-${suffix}`, `UNDO-B-${suffix}`]
    const actor = (await pool.query<{ id: string }>("INSERT INTO identity.users(name,email) VALUES ('Planner',$1) RETURNING id", [`planner-${randomUUID()}@example.test`])).rows[0]!.id
    const corrections = createDashboardReadModelRepository({ connectionString })
    await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId, workOrderNumber: jobCardNumber })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
    for (const machineNumber of [source, target]) await planning.upsertMachine({ machineNumber, organizationId })
    const stage = (machineNumber: string, stage: "raw_material_at_machine" | "operator_started") =>
      repository.recordShopFloorStage({ jobCardNumber, machineNumber, operationSetupCode: "1", organizationId, payload: {}, stage })
    const addParallel = async () => {
      await planning.recordPlanOverride({ assignmentMode: "add_parallel_machine", jobCardNumber, organizationId,
        reason: "Second machine", setupNumber: 1, toMachineNumber: target })
      return (await pool.query<{ source_id: string }>(
        `SELECT event.source_id FROM manufacturing.plan_override_events event
         JOIN manufacturing.work_orders work_order ON work_order.id = event.work_order_id
         WHERE work_order.job_card_number = $1 ORDER BY event.occurred_at DESC LIMIT 1`, [jobCardNumber])).rows[0]!.source_id
    }
    const undo = (recordId: string) => corrections.reverseEntry({ actorUserId: actor, correctionKind: "planOverrides",
      organizationId, reason: "Planner undo", recordId })
    const targetActive = async () => (await pool.query(
      `SELECT state.stage FROM manufacturing.shop_floor_setup_state state
       JOIN catalog.machines machine ON machine.id = state.machine_id
       WHERE machine.machine_number = $1 AND state.active`, [target])).rows

    await stage(source, "operator_started")
    const first = await addParallel()
    await stage(target, "raw_material_at_machine")
    await expect(undo(first)).resolves.toEqual({ reversed: true })
    expect(await targetActive()).toEqual([])
    expect((await pool.query("SELECT reversed_at FROM manufacturing.plan_override_events WHERE source_id = $1", [first])).rows[0]?.reversed_at).toBeTruthy()

    const second = await addParallel()
    await stage(target, "operator_started")
    await expect(undo(second)).rejects.toThrow(`${target} has already started Job Card ${jobCardNumber}, Setup 1`)
    expect(await targetActive()).toEqual([{ stage: "operator_started" }])
    await corrections.close()
  })

  test("dispatches saved final-setup good in parts without overdraw", async () => {
    const jobCardNumber = `DISPATCH-${suffix}`
    const dispatchItemUid = `DISPATCH-ITEM-${suffix}`
    for (const routeCode of ["OLD", "NEW", "THIRD"]) {
      await planning.upsertRouteOption({
        itemUid: dispatchItemUid,
        organizationId,
        routeCode,
        setups: [{ operationCode: "FINISH", operationName: "Finished part", sequence: 1, setupNumber: 1 }],
        sourcePayload: { setupName: "Finished part", machineFamily: "FINISH-FAMILY", stageWeight: 42 },
      })
    }
    await planning.upsertWorkOrder({
      itemUid: dispatchItemUid, jobCardNumber, orderedQuantity: 100, organizationId,
      sourcePayload: { optionNumber: "OLD" },
      workOrderNumber: jobCardNumber,
    })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "OLD" })
    const production = await repository.recordProductionEntry({
      jobCardNumber,
      machineNumber: secondMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { jcNo: jobCardNumber, partCode: dispatchItemUid, setupNo: "1" },
      productionDate: "2026-09-29",
      quantityGood: 10,
      quantityRejected: 0,
      sourceId: `dispatch-production:${suffix}`,
    })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "NEW" })
    await repository.recordDispatchApproval({
      approvedBy: "Dispatch lead",
      jobCardNumber,
      organizationId,
      quantity: 4,
      remark: "First partial shipment",
    })
    await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "OLD" })
    await planning.recordRouteChange({
      jobCardNumber,
      newRouteCode: "NEW",
      organizationId,
      reason: "Carry completed final operation to equivalent route",
      remainingSetups: [{ plan: false, quantity: 0, setupNumber: 1 }],
    })
    const selectedStateSourceId = `dispatch-new-state:${suffix}`
    await pool.query(
      `INSERT INTO manufacturing.shop_floor_setup_state (
         organization_id, work_order_id, route_option_id, operation_setup_id,
         machine_id, stage, active, source_system, source_table, source_id
       )
       SELECT $1, work_order.id, route.id, setup.id, machine.id,
         'item_complete', false, 'test', 'dispatch-state', $2
       FROM manufacturing.work_orders work_order
       JOIN manufacturing.route_options route
         ON route.item_id = work_order.item_id AND route.route_code = 'NEW'
       JOIN manufacturing.operation_setups setup
         ON setup.route_option_id = route.id AND setup.setup_number = 1
       JOIN catalog.machines machine
         ON machine.organization_id = $1 AND machine.machine_number = $3
       WHERE work_order.organization_id = $1 AND work_order.job_card_number = $4`,
      [organizationId, selectedStateSourceId, secondMachine, jobCardNumber]
    )
    await repository.recordDispatchApproval({
      approvedBy: "Dispatch lead",
      jobCardNumber,
      organizationId,
      quantity: 6,
    })
    await pool.query(
      `DELETE FROM manufacturing.shop_floor_setup_state
       WHERE source_system = 'test' AND source_table = 'dispatch-state' AND source_id = $1`,
      [selectedStateSourceId]
    )
    await repository.recordProductionEntry({
      jobCardNumber,
      machineNumber: secondMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { jcNo: jobCardNumber, partCode: dispatchItemUid, setupNo: "1" },
      productionDate: "2026-09-30",
      quantityGood: 2,
      quantityRejected: 0,
      sourceId: `dispatch-new-production:${suffix}`,
    })
    const source = await readCanonicalDashboardSource(pool, organizationId)
    expect(source.productionEntries.find((row) => row._id === `dispatch-production:${suffix}`))
      .toMatchObject({ optionNumber: "OLD" })
    expect(source.productionEntries.find((row) => row._id === `dispatch-new-production:${suffix}`))
      .toMatchObject({ optionNumber: "NEW" })
    await repository.recordDispatchApproval({
      approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 2,
    })
    await repository.recordProductionEntry({
      jobCardNumber,
      machineNumber: secondMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { jcNo: jobCardNumber, partCode: dispatchItemUid, setupNo: "1" },
      productionDate: "2026-10-01",
      quantityGood: 3,
      quantityRejected: 0,
      sourceId: `dispatch-more-new-production:${suffix}`,
    })
    await planning.recordRouteChange({
      jobCardNumber,
      newRouteCode: "THIRD",
      organizationId,
      reason: "Carry finished good through a second equivalent route change",
      remainingSetups: [{ plan: false, quantity: 0, setupNumber: 1 }],
    })
    await repository.recordDispatchApproval({
      approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 3,
    })
    const workspace = await repository.readJobCardWorkspace({ jobCardNumber, organizationId })
    expect(workspace.events.filter((event) => event.eventType === "dispatch_approved"))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ detail: "4 pcs · First partial shipment" }),
        expect.objectContaining({ detail: "6 pcs" }),
        expect.objectContaining({ detail: "2 pcs" }),
        expect.objectContaining({ detail: "3 pcs" }),
      ]))
    await expect(repository.recordDispatchApproval({
      approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 1,
    })).rejects.toThrow("remain available for dispatch")
    await repository.reverseProductionEntry({
      actorUserId: null,
      productionEntryId: production.id,
      reason: "Incorrect operator quantity",
    })
    await expect(repository.recordDispatchApproval({
      approvedBy: "Dispatch lead", jobCardNumber, organizationId, quantity: 1,
    })).rejects.toThrow("below the quantity already dispatched")

    const result = await pool.query<{
      dispatch_events: string
      dispatched_pieces: string
      outbox_events: string
      payload_quantity_matches: string
      refresh_jobs: string
      reversal_reason: string
      reversed: boolean
    }>(
      `
        SELECT
          (SELECT count(*) FROM manufacturing.dispatch_approval_events
            WHERE source_payload->>'jobCardNumber' = $1) AS dispatch_events,
          (SELECT COALESCE(sum(quantity), 0)::text
           FROM manufacturing.dispatch_approval_events
           WHERE source_payload->>'jobCardNumber' = $1) AS dispatched_pieces,
          (SELECT count(*) FROM manufacturing.dispatch_approval_events
           WHERE source_payload->>'jobCardNumber' = $1
             AND (source_payload->>'quantity')::numeric = quantity) AS payload_quantity_matches,
          (SELECT reversed_at IS NOT NULL FROM manufacturing.production_entries
            WHERE id = $2) AS reversed,
          (SELECT reversal_reason FROM manufacturing.production_entries
            WHERE id = $2) AS reversal_reason,
          (SELECT count(*) FROM derived.refresh_jobs
            WHERE organization_id = $3 AND (queue_key = 'dashboard' OR queue_key LIKE 'dashboard:%')
              AND status IN ('pending', 'running')) AS refresh_jobs,
          (SELECT count(*) FROM derived.outbox_events
            WHERE organization_id = $3
              AND topic = 'dashboard.refresh.requested') AS outbox_events
      `,
      [jobCardNumber, production.id, organizationId]
    )
    expect({ ...result.rows[0], dispatched_pieces: Number(result.rows[0]?.dispatched_pieces) }).toEqual({
      dispatch_events: "4",
      dispatched_pieces: 15,
      outbox_events: "1",
      payload_quantity_matches: "4",
      refresh_jobs: "1",
      reversal_reason: "Incorrect operator quantity",
      reversed: true,
    })
  })

  test("uses the only active route when no explicit selection is required", async () => {
    await repository.recordShopFloorStage({
      jobCardNumber: thirdJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
      payload: { doneBy: "Stores", partCode: itemUid },
      stage: "raw_material_at_machine",
    })

    const result = await pool.query<{
      active: boolean
      route_code: string
    }>(
      `
        SELECT state.active, route.route_code
        FROM manufacturing.shop_floor_setup_state state
        JOIN manufacturing.work_orders work_order
          ON work_order.id = state.work_order_id
        JOIN manufacturing.route_options route
          ON route.id = state.route_option_id
        WHERE work_order.job_card_number = $1
      `,
      [thirdJobCard]
    )

    expect(result.rows).toEqual([{ active: true, route_code: "1" }])

    await repository.recordSetupCompletion({
      completedBy: "Stores",
      jobCardNumber: thirdJobCard,
      machineNumber: firstMachine,
      operationSetupCode: "1",
      organizationId,
    })
  })
  test("refuses shared tooling already held by another setup until it completes", async () => {
    const machines = [`TOOL-MC-A-${suffix}`, `TOOL-MC-B-${suffix}`]
    for (const machineNumber of machines) await planning.upsertMachine({ organizationId, machineNumber })
    const jobs = [`TOOL-A-${suffix}`, `TOOL-B-${suffix}`]
    for (const jobCardNumber of jobs) {
      await planning.upsertWorkOrder({ organizationId, itemUid, jobCardNumber, workOrderNumber: jobCardNumber, orderedQuantity: 100 })
      await planning.selectRoute({ organizationId, jobCardNumber, routeCode: "1" })
    }
    const store = createStoreRepository({ connectionString })
    const category = await store.createAssetCategory({ organizationId, name: `Tool ${suffix}` })
    const subcategory = await store.createAssetSubcategory({ organizationId, categoryId: category.id, name: "Fixture" })
    const name = await store.createAssetName({ organizationId, subcategoryId: subcategory.id, name: "F1" })
    const item = await store.createItemType({ organizationId, assetType: "NON_CONSUMABLE", identificationName: "F1", unit: "Nos",
      assetCategoryId: category.id, assetSubcategoryId: subcategory.id, assetNameId: name.id })
    await store.close()
    const code = item.typeCode
    await pool.query(`INSERT INTO store.assets (organization_id,item_type_id,asset_code,identification_name,status,current_holder_type,current_holder_reference,current_holder_name,accountable_store_id)
      SELECT $1,$2,$3||n::text,'Tool unit',CASE WHEN n=1 THEN 'ASSIGNED' ELSE 'AVAILABLE' END,
        CASE WHEN n=1 THEN 'DEPARTMENT' ELSE 'STORE' END,'PPAC Conventional-01','PPAC Conventional-01',accountable.id
      FROM generate_series(1,5) n
      JOIN store.accountable_stores accountable
        ON accountable.organization_id = $1 AND accountable.kind = 'MAIN'`, [organizationId,item.id,code])
    await pool.query(`INSERT INTO manufacturing.operation_tooling (organization_id,operation_setup_id,tool_code,source_system,source_table,source_id)
      SELECT $1,setup.id,$2,'test','tooling',setup.id::text FROM manufacturing.operation_setups setup
      JOIN manufacturing.route_options route ON route.id=setup.route_option_id
      JOIN catalog.items item ON item.id=route.item_id
      WHERE item.uid=$3 AND route.route_code='1' AND setup.setup_number=1`, [organizationId,code,itemUid])
    const start = (jobCardNumber: string, machineNumber: string) => repository.recordShopFloorStage({
      jobCardNumber, machineNumber, operationSetupCode: "1", organizationId, stage: "operator_started", payload: {},
    })
    await start(jobs[0]!, machines[0]!)
    await expect(start(jobs[1]!, machines[1]!)).rejects.toThrow("1 allocated to this department, 1 occupied")
    await repository.recordSetupCompletion({ jobCardNumber: jobs[0]!, machineNumber: machines[0]!,
      operationSetupCode: "1", organizationId, completedBy: "Test" })
    await expect(start(jobs[1]!, machines[1]!)).resolves.toBeDefined()
  })

  test("records accidents with optional Store items and remarks", async () => {
    const machineNumber = `ACCIDENT-${suffix}`
    await planning.upsertMachine({ machineNumber, organizationId, productionFloorCode: "cnc" })
    const session = await pool.query<{ id: string }>(
      `INSERT INTO manufacturing.production_sessions (
         organization_id, work_order_id, route_option_id, operation_setup_id,
         machine_id, operator_employee_id, production_date, shift, measurement_method,
         started_at, piece_weight_grams, session_reference, daily_sequence,
         machine_number_snapshot, job_card_number_snapshot, part_code_snapshot,
         option_number_snapshot, setup_number_snapshot, operator_code_snapshot, operator_name_snapshot
       ) SELECT $1, work_order.id, route.id, setup.id, machine.id, employee.id,
         '2026-09-30', 'A', 'weight', '2026-09-30T08:00:00+05:30', 1,
         $2 || '-20260930-01', 1, $2, $3, $4, 'CNC-1', '1', $5, 'Accident test operator'
       FROM manufacturing.work_orders work_order
       JOIN manufacturing.route_options route ON route.item_id = work_order.item_id AND route.route_code = 'CNC-1'
       JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id AND setup.setup_number = 1
       JOIN catalog.machines machine ON machine.organization_id = $1 AND machine.machine_number = $2
       JOIN workforce.employees employee ON employee.organization_id = $1 AND employee.employee_code = $5
       WHERE work_order.organization_id = $1 AND work_order.job_card_number = $3 RETURNING id`,
      [organizationId, machineNumber, cncJobCard, itemUid, firstOperator]
    )
    const store = createStoreRepository({ connectionString })
    const category = await store.createAssetCategory({ organizationId, name: `Accident ${suffix}` })
    const subcategory = await store.createAssetSubcategory({ organizationId, categoryId: category.id, name: "Tooling" })
    const barName = await store.createAssetName({ organizationId, subcategoryId: subcategory.id, name: "Boring bar" })
    const insertName = await store.createAssetName({ organizationId, subcategoryId: subcategory.id, name: "Insert" })
    const bar = await store.createItemType({ organizationId, assetType: "NON_CONSUMABLE", identificationName: "Boring bar", unit: "Nos",
      assetCategoryId: category.id, assetSubcategoryId: subcategory.id, assetNameId: barName.id })
    const insert = await store.createItemType({ organizationId, assetType: "CONSUMABLE", identificationName: "Insert", unit: "Nos",
      assetCategoryId: category.id, assetSubcategoryId: subcategory.id, assetNameId: insertName.id })
    await store.close()
    const unitId = `${bar.typeCode}-0001`
    await pool.query(
      `INSERT INTO store.assets (organization_id, item_type_id, asset_code, identification_name,
         status, current_holder_type, accountable_store_id)
       SELECT $1, $2, $3, 'Boring bar', 'AVAILABLE', 'STORE', id
       FROM store.accountable_stores WHERE organization_id = $1 AND kind = 'MAIN'`,
      [organizationId, bar.id, unitId]
    )

    await repository.startProductionSessionDowntime({
      accident: { description: "Part slipped without damage", remarks: "  Checked; nothing broken.  ",
        lostUnitIds: [], consumables: [] },
      enteredRole: "shop_floor", organizationId, reasonCode: "SETUP",
      reasonName: "Setup problem", sessionId: session.rows[0]!.id,
      startedAt: "2026-09-30T08:30:00+05:30",
    })
    const noDamage = await repository.readProductionSessions({ organizationId, productionFloorCode: "cnc", sessionId: session.rows[0]!.id })
    expect(noDamage.rows[0]?.downtimeEvents).toMatchObject([{
      accident: { description: "Part slipped without damage", remarks: "Checked; nothing broken.",
        lostUnits: [], consumables: [] },
    }])
    await repository.endProductionSessionDowntime({
      endOutcome: "resolved", endedAt: "2026-09-30T08:35:00+05:30",
      organizationId, sessionId: session.rows[0]!.id,
    })
    const options = await repository.readAccidentStoreOptions(organizationId)
    expect(options.units.some((unit) => unit.assetCode === unitId)).toBe(true)
    expect(options.consumables.some((item) => item.id === insert.id)).toBe(true)
    await repository.startProductionSessionDowntime({
      accident: { description: "Wrong side clamped", lostUnitIds: [unitId],
        consumables: [{ itemTypeId: insert.id, quantity: 2 }] },
      enteredRole: "shop_floor", organizationId, reasonCode: "SETUP",
      reasonName: "Setup problem", sessionId: session.rows[0]!.id,
      startedAt: "2026-09-30T09:00:00+05:30",
    })
    const saved = await repository.readProductionSessions({ organizationId, productionFloorCode: "cnc", sessionId: session.rows[0]!.id })
    expect(saved.rows[0]?.downtimeEvents).toMatchObject([{
      accident: { description: "Part slipped without damage", remarks: "Checked; nothing broken.",
        lostUnits: [], consumables: [] },
    }, {
      accident: { description: "Wrong side clamped", lostUnits: [{ assetCode: unitId }],
        consumables: [{ typeCode: insert.typeCode, quantity: 2 }] },
    }])
    const stock = await pool.query<{ status: string; lossCount: string; consumableMovements: string }>(
      `SELECT asset.status,
         (SELECT count(*) FROM store.stock_movements WHERE asset_id = asset.id AND movement_type = 'LOSS')::text AS "lossCount",
         (SELECT count(*) FROM store.stock_movements WHERE item_type_id = $2)::text AS "consumableMovements"
       FROM store.assets asset WHERE asset.asset_code = $1`,
      [unitId, insert.id]
    )
    expect(stock.rows[0]).toEqual({ status: "LOST", lossCount: "1", consumableMovements: "0" })
  })

  test("session downtime commits while a dashboard rebuild holds its refresh job", async () => {
    const machineNumber = `LATENCY-${suffix}`
    await planning.upsertMachine({
      machineNumber,
      organizationId,
      productionFloorCode: "cnc",
    })
    const session = await pool.query<{ id: string }>(
      `INSERT INTO manufacturing.production_sessions (
         organization_id, work_order_id, route_option_id, operation_setup_id,
         machine_id, operator_employee_id, production_date, shift, measurement_method,
         started_at, piece_weight_grams, session_reference, daily_sequence,
         machine_number_snapshot, job_card_number_snapshot, part_code_snapshot,
         option_number_snapshot, setup_number_snapshot, operator_code_snapshot, operator_name_snapshot
       ) SELECT $1, work_order.id, route.id, setup.id, machine.id, employee.id,
         '2026-09-30', 'A', 'weight', '2026-09-30T08:00:00+05:30', 1,
         $2 || '-20260930-01', 1, $2, $3, $4, 'CNC-1', '1', $5, 'Latency test operator'
       FROM manufacturing.work_orders work_order
       JOIN manufacturing.route_options route ON route.item_id = work_order.item_id AND route.route_code = 'CNC-1'
       JOIN manufacturing.operation_setups setup ON setup.route_option_id = route.id AND setup.setup_number = 1
       JOIN catalog.machines machine ON machine.organization_id = $1 AND machine.machine_number = $2
       JOIN workforce.employees employee ON employee.organization_id = $1 AND employee.employee_code = $5
       WHERE work_order.organization_id = $1 AND work_order.job_card_number = $3 RETURNING id`,
      [organizationId, machineNumber, cncJobCard, itemUid, firstOperator]
    )
    const blocker = await pool.connect()
    let successorIds: string[] = []
    try {
      await blocker.query("BEGIN")
      const original = await blocker.query<{ id: string }>(
        "SELECT id FROM derived.refresh_jobs WHERE organization_id = $1 AND status = 'pending' FOR UPDATE",
        [organizationId]
      )
      const save = repository.startProductionSessionDowntime({
        enteredRole: "shop_floor",
        organizationId,
        reasonCode: "POWER",
        reasonName: "Power failure",
        sessionId: session.rows[0]!.id,
        startedAt: "2026-09-30T09:00:00+05:30",
      })
      const settled = await Promise.race([
        save.then(() => true),
        setTimeout(1_000).then(() => false),
      ])
      await blocker.query("ROLLBACK")
      await save
      const successors = await pool.query<{ id: string }>(
        "SELECT id FROM derived.refresh_jobs WHERE organization_id = $1 AND status = 'pending' AND NOT (id = ANY($2::uuid[]))",
        [organizationId, original.rows.map((row) => row.id)]
      )
      successorIds = successors.rows.map((row) => row.id)
      expect(settled).toBe(true)
      expect(successorIds).toHaveLength(1)
    } finally {
      await blocker.query("ROLLBACK")
      blocker.release()
      await pool.query(
        "DELETE FROM derived.outbox_events WHERE aggregate_id = ANY($1::uuid[])",
        [successorIds]
      )
      await pool.query(
        "DELETE FROM derived.refresh_jobs WHERE id = ANY($1::uuid[])",
        [successorIds]
      )
      await pool.query(
        "UPDATE manufacturing.production_sessions SET reversed_at = now() WHERE id = $1",
        [session.rows[0]!.id]
      )
    }
  })
})


test("material review blocks completion, releases only selected setups, and clears on full receipt", async () => {
  const jobCardNumber = 'RM-WAIT-' + suffix;
  const routeCode = 'RM-WAIT-' + suffix;
  const machines = [1, 2, 3].map(n => 'RM-WAIT-' + suffix + '-' + n);
  const workOrder = { itemUid, jobCardNumber, orderedQuantity: 10000, organizationId,
    sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber }, workOrderNumber: jobCardNumber };
  await planning.upsertWorkOrder(workOrder);
  await planning.upsertRouteOption({ itemUid, organizationId, routeCode,
    setups: [1, 2, 3].map(n => ({ operationCode: 'WAIT-' + n, sequence: n, setupNumber: n })) });
  await planning.selectRoute({ jobCardNumber, organizationId, routeCode });
  const receipt = (sourceId: string, quantityKg: number, rmLocation?: string) => repository.upsertRawMaterialReceipt({ organizationId,
    payload: { jcNo: jobCardNumber, rmPoNo: rmPoNumber, rmLocation }, quantityKg, receiptNumber: rmPoNumber,
    receivedOn: '2026-10-12', sourceId });
  const review = async () => (await repository.readRawMaterialReviews({ organizationId, productionFloorCode: 'conventional' }))
    .rows.filter(row => row.jobCardNumber === jobCardNumber);
  expect(await review()).toEqual([]);
  await receipt('rm-wait-first-' + suffix, 50, 'Rack A3');
  expect((await repository.readJobCardWorkspace({ organizationId, jobCardNumber })).analytics.material.requiredKg).toBeNull();
  expect(await review()).toEqual([]);
  for (const [index, machineNumber] of machines.entries()) {
    await planning.upsertMachine({ machineNumber, organizationId });
    await repository.recordShopFloorStage({ jobCardNumber, machineNumber, operationSetupCode: String(index + 1),
      organizationId, stage: 'operator_started', payload: { jcNo: jobCardNumber, partCode: itemUid, optionNumber: routeCode,
        setupNo: String(index + 1), machine: machineNumber } });
    if (index < 2) await repository.recordProductionEntry({ jobCardNumber, machineNumber, operationSetupCode: String(index + 1),
      organizationId, productionDate: '2026-10-17', quantityGood: 5000, quantityRejected: 0,
      payload: { partCode: itemUid, jcNo: jobCardNumber }, sourceId: 'wait-output-' + suffix + '-' + index });
  }
  const complete = (index: number) => repository.recordSetupCompletion({ organizationId, jobCardNumber,
    machineNumber: machines[index], operationSetupCode: String(index + 1), completedBy: 'Planner' });
  await expect(complete(2)).rejects.toThrow('Enter Required RM (kg) in the Work Order');
  await planning.upsertWorkOrder({ ...workOrder, sourcePayload: { ...workOrder.sourcePayload, requiredRmKg: 100 } });
  expect(await review()).toMatchObject([{ requiredKg: 100, receivedKg: 50, pendingKg: 50, shortAccepted: false }]);
  await expect(complete(2)).rejects.toThrow('RM is pending');
  const parallelMachine = 'RM-WAIT-' + suffix + '-PARALLEL';
  await planning.upsertMachine({ organizationId, machineNumber: parallelMachine });
  await planning.recordPlanOverride({ organizationId, jobCardNumber, setupNumber: 1,
    assignmentMode: 'add_parallel_machine', toMachineNumber: parallelMachine, reason: 'Run on both machines.' });
  await repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: parallelMachine,
    operationSetupCode: '1', stage: 'operator_started', payload: {} });
  const parallelSession = await repository.startProductionSession({ organizationId, jobCardNumber,
    machineNumber: parallelMachine, operationSetupCode: '1', operatorCode: secondOperator,
    measurementMethod: 'weight', pieceWeightGrams: 1, cycleTimeSeconds: 60, startedAt: '2026-10-17T08:30:00+05:30' });
  const session = await repository.startProductionSession({ organizationId, jobCardNumber, machineNumber: machines[0]!,
    operationSetupCode: '1', operatorCode: firstOperator, measurementMethod: 'weight', pieceWeightGrams: 1,
    cycleTimeSeconds: 60, productionDate: '2026-10-17', shift: 'Day', startedAt: '2026-10-17T08:30:00+05:30' });
  const end = { organizationId, sessionId: session.id, endedAt: '2026-10-17T09:30:00+05:30',
    grossWeightKg: 0.01, crateCount: 0, crateWeightKg: 0, enteredRole: 'authorized_staff' };
  await expect(repository.closeProductionSession({ ...end, productionFloorCode: 'cnc', endReason: 'awaiting_material' }))
    .rejects.toThrow('belongs to another Production Unit');
  expect((await repository.readProductionSessions({ organizationId, productionFloorCode: 'conventional',
    sessionId: session.id })).rows[0]).toMatchObject({ status: 'open', goodPieces: 0 });
  await expect(repository.closeProductionSession({ ...end, endReason: 'item_complete' })).rejects.toThrow('RM is pending');
  await expect(repository.closeProductionSession({ organizationId, sessionId: session.id, endedAt: end.endedAt,
    endReason: 'awaiting_material' })).rejects.toThrow('Record the actual weight output');
  const setups = (await repository.readReleasableSetups({ organizationId, productionFloorCode: 'conventional' }))
    .rows.filter(row => row.jobCardNumber === jobCardNumber);
  const firstSetup = setups.find(row => row.setupNumber === 1)!;
  await pool.query('UPDATE manufacturing.shop_floor_setup_state SET active = false WHERE id = $1', [firstSetup.id]);
  await expect(repository.closeProductionSession({ ...end, endReason: 'awaiting_material' })).rejects.toThrow('Setup changed');
  expect((await pool.query('SELECT status, quantity_good::text FROM manufacturing.production_sessions WHERE id = $1',
    [session.id])).rows[0]).toMatchObject({ status: 'open', quantity_good: '0' });
  await pool.query('UPDATE manufacturing.shop_floor_setup_state SET active = true WHERE id = $1', [firstSetup.id]);
  await expect(repository.closeProductionSession({ ...end, endReason: 'shift_end' })).resolves.toMatchObject({ goodPieces: 10 });
  const closedSession = (await repository.readProductionSessions({ organizationId,
    productionFloorCode: 'conventional', sessionId: session.id })).rows[0]!;
  await expect(repository.correctProductionSession({ ...end, endReason: 'awaiting_material',
    expectedRowVersion: Number(closedSession.rowVersion), correctionReason: 'Shift Ends selected by mistake; waiting for balance RM.' }))
    .resolves.toMatchObject({ goodPieces: 10 });
  const releasedState = async () => (await pool.query(`SELECT stage, active, row_version::text, source_payload
    FROM manufacturing.shop_floor_setup_state WHERE id = $1`, [firstSetup.id])).rows[0];
  const released = await releasedState();
  expect(released).toMatchObject({ stage: 'planned', active: false,
    source_payload: { awaitingMaterial: { kind: 'rm', availableAtRelease: 50 } } });
  const nextJobCard = 'RM-REUSE-' + suffix;
  await planning.upsertWorkOrder({ ...workOrder, jobCardNumber: nextJobCard, workOrderNumber: nextJobCard,
    sourcePayload: { ...workOrder.sourcePayload, jcNo: nextJobCard } });
  await planning.selectRoute({ jobCardNumber: nextJobCard, organizationId, routeCode });
  await repository.recordShopFloorStage({ organizationId, jobCardNumber: nextJobCard, machineNumber: machines[0]!,
    operationSetupCode: '1', stage: 'operator_started', payload: {} });
  const nextSession = await repository.startProductionSession({ organizationId, jobCardNumber: nextJobCard,
    machineNumber: machines[0]!, operationSetupCode: '1', operatorCode: firstOperator, measurementMethod: 'weight',
    pieceWeightGrams: 1, cycleTimeSeconds: 60, startedAt: '2026-10-17T10:00:00+05:30' });
  await repository.correctProductionSession({ ...end, endReason: 'awaiting_material', grossWeightKg: 0.011,
    correctionReason: 'Correct actual weighing.' });
  expect(await releasedState()).toEqual(released);
  expect((await repository.readProductionSessions({ organizationId, productionFloorCode: 'conventional',
    sessionId: nextSession.id })).rows[0]).toMatchObject({ status: 'open', jobCardNumber: nextJobCard });
  await expect(repository.correctProductionSession({ ...end, endReason: 'manual_stop', correctionReason: 'Change close reason.' }))
    .rejects.toThrow('Awaiting material cannot be removed');
  const secondSetup = setups.find(row => row.setupNumber === 2)!;
  await repository.releaseSetupAwaitingMaterial({ organizationId, productionFloorCode: 'conventional',
    setupStateId: secondSetup.id, expectedRowVersion: Number(secondSetup.rowVersion), reason: 'Input exhausted; more material expected.' });
  expect((await repository.readReleasableSetups({ organizationId, productionFloorCode: 'conventional' }))
    .rows.filter(row => row.jobCardNumber === jobCardNumber && row.machineNumber !== parallelMachine)).toMatchObject([{ setupNumber: 3 }]);
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: machines[0]!,
    operationSetupCode: '1', stage: 'raw_material_at_machine', payload: {} })).rejects.toThrow('released awaiting material');
  const [short] = await review();
  await repository.acceptShortRawMaterial({ organizationId, productionFloorCode: 'conventional', jobCardNumber,
    expectedRowVersion: short!.rowVersion, reason: 'Customer accepts the available material.' });
  expect(await review()).toMatchObject([{ shortAccepted: true, pendingKg: 50 }]);
  await complete(2);
  await receipt('rm-wait-second-' + suffix, 50);
  expect(await review()).toEqual([]);
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: machines[0]!,
    operationSetupCode: '1', stage: 'raw_material_at_machine', payload: {} })).rejects.toThrow(/still assigned|already locked/);
  await repository.closeProductionSession({ organizationId, sessionId: nextSession.id,
    endedAt: '2026-10-17T11:00:00+05:30', endReason: 'awaiting_material', grossWeightKg: 0.001,
    crateCount: 0, crateWeightKg: 0, enteredRole: 'authorized_staff' });
  await repository.closeProductionSession({ organizationId, sessionId: parallelSession.id,
    endedAt: '2026-10-17T11:00:00+05:30', endReason: 'awaiting_material', grossWeightKg: 0,
    crateCount: 0, crateWeightKg: 0, enteredRole: 'authorized_staff' });
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: parallelMachine,
    operationSetupCode: '1', stage: 'raw_material_at_machine', payload: {} })).rejects.toThrow('released awaiting material');
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: machines[0]!,
    operationSetupCode: '1', stage: 'raw_material_at_machine', payload: {} })).resolves.toMatchObject({ ok: true });
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: machines[1]!,
    operationSetupCode: '2', stage: 'raw_material_at_machine', payload: {} })).rejects.toThrow('released awaiting material');
  await repository.recordProductionEntry({ organizationId, jobCardNumber, machineNumber: machines[0]!, operationSetupCode: '1',
    productionDate: '2026-10-18', quantityGood: 1, quantityRejected: 0, payload: {}, sourceId: randomUUID() });
  await expect(repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: machines[1]!,
    operationSetupCode: '2', stage: 'raw_material_at_machine', payload: {} })).resolves.toMatchObject({ ok: true });
  const workspace = await repository.readJobCardWorkspace({ organizationId, jobCardNumber });
  expect(workspace.analytics.material).toMatchObject({ requiredKg: 100, receivedKg: 100, pendingKg: 0 });
  expect(workspace.rawMaterialReceipts).toHaveLength(2);
  expect(workspace.rawMaterialReceipts).toMatchObject([{ rmLocation: 'Rack A3' }, { rmLocation: null }]);
  expect(Number((workspace.jobCard as Record<string, unknown>).orderedQuantity)).toBe(10000);
});

test("flags released downstream material waits after upstream completion", async () => {
  const jobCardNumber = `FLOW-WAIT-${suffix}`
  const upstreamMachine = `FLOW-UP-${suffix}`
  const downstreamMachine = `FLOW-DOWN-${suffix}`
  await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
    sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber, requiredRmKg: 1 },
    workOrderNumber: jobCardNumber })
  await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
  await repository.upsertRawMaterialReceipt({ organizationId, quantityKg: 1, receiptNumber: rmPoNumber,
    receivedOn: "2026-10-17", sourceId: randomUUID(), payload: { jcNo: jobCardNumber, rmPoNo: rmPoNumber } })
  for (const [machineNumber, operationSetupCode] of [[upstreamMachine, "1"], [downstreamMachine, "2"]] as const) {
    await planning.upsertMachine({ machineNumber, organizationId })
    await repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber,
      operationSetupCode, stage: "operator_started", payload: {} })
  }
  await repository.recordProductionEntry({ organizationId, jobCardNumber, machineNumber: upstreamMachine,
    operationSetupCode: "1", productionDate: "2026-10-17", quantityGood: 50, quantityRejected: 0,
    payload: {}, sourceId: randomUUID() })
  const session = await repository.startProductionSession({ organizationId, jobCardNumber,
    machineNumber: downstreamMachine, operationSetupCode: "2", operatorCode: firstOperator,
    measurementMethod: "weight", pieceWeightGrams: 1, cycleTimeSeconds: 60,
    startedAt: "2026-10-17T08:30:00+05:30" })
  await repository.closeProductionSession({ organizationId, sessionId: session.id,
    endedAt: "2026-10-17T09:30:00+05:30", endReason: "awaiting_material",
    grossWeightKg: 0.01, crateCount: 0, crateWeightKg: 0, enteredRole: "authorized_staff" })
  const review = () => repository.readRawMaterialReviews({ organizationId, productionFloorCode: "conventional" })
  const expectedFlag = expect.objectContaining({ jobCardNumber, partCode: itemUid, optionNumber: "1",
    setupNumber: 2, machineNumber: downstreamMachine, upstreamSetupNumber: 1,
    upstreamGoodPieces: 50, setupProcessedPieces: 10, sessionId: session.id })
  expect(await review()).not.toMatchObject({ materialFlowReviews: expect.arrayContaining([expectedFlag]) })
  await repository.recordSetupCompletion({ organizationId, jobCardNumber, machineNumber: upstreamMachine,
    operationSetupCode: "1", completedBy: "Planner" })
  const flagged = await review()
  expect(flagged.rows.some(row => row.jobCardNumber === jobCardNumber)).toBe(false)
  expect(flagged).toMatchObject({ materialFlowReviews: expect.arrayContaining([expectedFlag]) })
  const upstream = (await repository.readCompletedSetups({ organizationId, productionFloorCode: "conventional" }))
    .rows.find(row => row.jobCardNumber === jobCardNumber && row.machineNumber === upstreamMachine)!
  await repository.reopenSetup({ organizationId, productionFloorCode: "conventional", setupStateId: upstream.id,
    expectedRowVersion: Number(upstream.rowVersion), reason: "Review unfinished upstream output." })
  expect(await review()).not.toMatchObject({ materialFlowReviews: expect.arrayContaining([expectedFlag]) })
})

test("releasing a setup after its upstream finished does not hold it for WIP", async () => {
  const jobCardNumber = `FLOW-DONE-${suffix}`
  const [upstreamMachine, downstreamMachine] = [`DONE-UP-${suffix}`, `DONE-DOWN-${suffix}`]
  await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 100, organizationId,
    sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber, requiredRmKg: 1 }, workOrderNumber: jobCardNumber })
  await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
  await repository.upsertRawMaterialReceipt({ organizationId, quantityKg: 1, receiptNumber: rmPoNumber,
    receivedOn: "2026-10-17", sourceId: randomUUID(), payload: { jcNo: jobCardNumber, rmPoNo: rmPoNumber } })
  for (const machineNumber of [upstreamMachine, downstreamMachine]) await planning.upsertMachine({ machineNumber, organizationId })
  await repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: upstreamMachine,
    operationSetupCode: "1", stage: "operator_started", payload: {} })
  await repository.recordProductionEntry({ organizationId, jobCardNumber, machineNumber: upstreamMachine,
    operationSetupCode: "1", productionDate: "2026-10-17", quantityGood: 100, quantityRejected: 0, payload: {}, sourceId: randomUUID() })
  await repository.recordSetupCompletion({ organizationId, jobCardNumber, machineNumber: upstreamMachine,
    operationSetupCode: "1", completedBy: "Planner" })
  const downstreamStage = () => repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber: downstreamMachine,
    operationSetupCode: "2", stage: "raw_material_at_machine", payload: {} })
  await downstreamStage()
  const setup = (await repository.readReleasableSetups({ organizationId, productionFloorCode: "conventional" }))
    .rows.find(row => row.jobCardNumber === jobCardNumber && row.setupNumber === 2)!
  await repository.releaseSetupAwaitingMaterial({ organizationId, productionFloorCode: "conventional",
    setupStateId: setup.id, expectedRowVersion: Number(setup.rowVersion), reason: "Machine needed elsewhere." })
  const state = (await pool.query("SELECT stage, active, source_payload FROM manufacturing.shop_floor_setup_state WHERE id = $1", [setup.id])).rows[0]
  expect(state).toMatchObject({ stage: "planned", active: false })
  expect(state.source_payload).not.toHaveProperty("awaitingMaterial")
  await expect(downstreamStage()).resolves.toMatchObject({ ok: true })
})

test("RM shortage flag and completion blocker clear at 95% usable receipt", async () => {
  const jobCardNumber = `RM-ALLOWANCE-${suffix}`
  await planning.upsertWorkOrder({ itemUid, jobCardNumber, orderedQuantity: 10000, organizationId,
    sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber, requiredRmKg: 50.22 }, workOrderNumber: jobCardNumber })
  await planning.selectRoute({ jobCardNumber, organizationId, routeCode: "1" })
  const receipt = (quantityKg: number) => repository.upsertRawMaterialReceipt({ organizationId,
    payload: { jcNo: jobCardNumber, rmPoNo: rmPoNumber }, quantityKg, receiptNumber: rmPoNumber,
    receivedOn: "2026-10-12", sourceId: randomUUID() })
  const review = async () => (await repository.readRawMaterialReviews({ organizationId, productionFloorCode: "conventional" }))
    .rows.filter(row => row.jobCardNumber === jobCardNumber)
  const complete = () => repository.recordSetupCompletion({ organizationId, jobCardNumber,
    operationSetupCode: "2", completedBy: "Planner" })

  await receipt(47.708)
  expect(await review()).toMatchObject([{ requiredKg: 50.22, usableKg: 47.708, shortAccepted: false }])
  await expect(complete()).rejects.toThrow("RM is pending")
  await receipt(0.001)
  expect(await review()).toEqual([])
  await expect(complete()).resolves.toMatchObject({ ok: true })
  const workspace = await repository.readJobCardWorkspace({ organizationId, jobCardNumber })
  expect(workspace.analytics.material).toMatchObject({ requiredKg: 50.22, receiptSufficient: true, shortAccepted: false })
  expect(workspace.analytics.material.receivedKg).toBeCloseTo(47.709, 6)
  expect(workspace.analytics.material.pendingKg).toBeCloseTo(2.511, 6)
  await expect(receipt(20)).resolves.toMatchObject({ alreadySaved: false })
})

test("records floor material wait only while ready and preserves working-time history at arrival", async () => {
  const movementWorkerPool = new Pool({ connectionString, max: 1, options: "-c role=mrmpl_worker" })
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime(new Date("2026-10-15T09:00:00+05:30"))
    const jobCardNumber = `RM-MOVEMENT-${suffix}`
    const machineNumber = `RM-MOVE-${suffix}`
    await planning.upsertMachine({ organizationId, machineNumber })
    await planning.upsertWorkOrder({ organizationId, itemUid, jobCardNumber, orderedQuantity: 10000,
      workOrderNumber: jobCardNumber, sourcePayload: { jcNo: jobCardNumber, partCode: itemUid, rmPoNo: rmPoNumber } })
    await planning.selectRoute({ organizationId, jobCardNumber, routeCode: "1" })
    await pool.query(`INSERT INTO manufacturing.production_break_schedules (organization_id, production_floor_id, breaks)
      SELECT $1, id, '[{"startTime":"12:00","endTime":"12:15"}]'::jsonb
      FROM manufacturing.production_floors WHERE organization_id = $1 AND code = 'conventional'
      ON CONFLICT (organization_id, production_floor_id) DO UPDATE SET breaks = EXCLUDED.breaks`, [organizationId])
    const publish = async () => {
      await pool.query(`INSERT INTO derived.dashboard_read_models (organization_id, version, payload, source_watermark)
        VALUES ($1, (SELECT COALESCE(max(version), 0) + 1 FROM derived.dashboard_read_model_heads WHERE organization_id = $1), $2, '{}')`,
      [organizationId, { productionFloorSnapshots: { conventional: { productionControl: {
        planningCalendar: { holidayDates: [], workingDates: [] }, machinePlanDetailRows: [{
          jcNo: jobCardNumber, partCode: itemUid, machine: machineNumber, optionNumber: "1", setupNo: "1",
          pendingGoodQty: 10000, shopFloorStage: "planned", shopFloorTaskReady: true,
          plannedProductionStartDate: "15 Oct 2026",
        }],
      } } } }])
      await syncMaterialMovementWaits(movementWorkerPool, organizationId)
    }
    const waits = async () => (await repository.readJobCardWorkspace({ organizationId, jobCardNumber }))
      .materialMovementWaits.filter(row => row.outcome === null)
    await publish()
    expect(await waits()).toEqual([]) // A ready-looking plan cannot bypass absent RM.
    await repository.upsertRawMaterialReceipt({ organizationId, quantityKg: 25.11, receiptNumber: rmPoNumber,
      receivedOn: "2026-10-15", sourceId: randomUUID(), payload: { jcNo: jobCardNumber, rmPoNo: rmPoNumber } })
    await publish()
    const first = (await waits())[0]!
    expect(await repository.readRawMaterialReviews({ organizationId, productionFloorCode: "conventional" }))
      .not.toHaveProperty("movementWaits")
    vi.setSystemTime(new Date("2026-10-15T10:00:00+05:30"))
    await publish()
    expect(await waits()).toMatchObject([{ id: first.id, readyAt: first.readyAt, workingMinutes: 60 }])
    const busy = await pool.query<{ id: string }>(`INSERT INTO manufacturing.shop_floor_setup_state
      (organization_id, work_order_id, route_option_id, operation_setup_id, machine_id, stage, active,
        source_system, source_table, source_id, source_payload)
      SELECT $1, wait.work_order_id, setup.route_option_id, setup.id, wait.machine_id, 'operator_started', true,
        'test', 'material-wait', $2, '{}' FROM manufacturing.material_movement_waits wait
      JOIN manufacturing.operation_setups setup ON setup.id = wait.operation_setup_id WHERE wait.id = $3 RETURNING id`,
    [organizationId, randomUUID(), first.id])
    await publish()
    expect(await waits()).toEqual([])
    vi.setSystemTime(new Date("2026-10-15T11:00:00+05:30"))
    await pool.query("UPDATE manufacturing.shop_floor_setup_state SET stage = 'planned', active = false WHERE id = $1", [busy.rows[0]!.id])
    await publish()
    vi.setSystemTime(new Date("2026-10-17T10:00:00+05:30"))
    await repository.recordShopFloorStage({ organizationId, jobCardNumber, machineNumber, operationSetupCode: "1",
      stage: "raw_material_at_machine", payload: { completedAt: new Date().toISOString(), doneBy: "Floor Worker", remark: "Material delivered." } })
    expect(await waits()).toEqual([])
    const workspace = await repository.readJobCardWorkspace({ organizationId, jobCardNumber })
    expect(workspace.materialMovementWaits).toMatchObject([
      { outcome: "arrived", workingMinutes: 615, recordedBy: "Floor Worker", reason: "Material delivered." },
      { id: first.id, outcome: "blocked", workingMinutes: 60 },
    ])
  } finally {
    vi.useRealTimers()
    await movementWorkerPool.end()
  }
})
