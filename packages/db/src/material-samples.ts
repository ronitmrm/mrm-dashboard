import type { PoolClient } from "pg"

import { repositoryPool, withTransaction, type RepositoryPoolOptions } from "./postgres-runtime"
import { nextChallanNumber } from "./store-challans"

export type MaterialSampleType = "FORGING" | "SECTION"
export type MaterialSampleMovementType =
  "OPENING" | "NEW" | "GIVEN_OUT" | "RECEIVED_BACK" | "CORRECTION"

/** A problem the user can put right; its message is shown on the screen. */
export class MaterialSampleError extends Error {}

export type MaterialSampleRow = {
  code: string
  description: string
  id: string
  location: string
  /** Challans that still have this sample out. */
  out: { challanId: string; challanNumber: string; partyName: string; quantity: number }[]
  /** In hand now. */
  quantity: number
  sampleType: MaterialSampleType
}

const descriptions: Record<MaterialSampleType, readonly string[]> = {
  FORGING: ["WITH PATRI", "WITHOUT PATRI"],
  SECTION: ["-"],
}

function wholeQuantity(value: number, minimum: number) {
  if (!Number.isInteger(value) || value < minimum || value > 9999) {
    throw new MaterialSampleError(`Quantity must be a whole number, ${minimum} or more.`)
  }
  return value
}

function sampleDetails(input: { code: string; location: string; quantity: number }) {
  const code = input.code.trim().replace(/\s+/g, " ")
  const location = input.location.trim().toUpperCase()
  if (!code) throw new MaterialSampleError("Write the code.")
  if (input.quantity > 0 && !location) {
    throw new MaterialSampleError("Write the location where the sample is kept.")
  }
  return { code, location }
}

/** Two people cannot use the same quantity twice: the samples stay locked until saved. */
async function lockSamples(client: PoolClient, organizationId: string, sampleIds: string[]) {
  await client.query(
    `SELECT id FROM store.material_samples
     WHERE organization_id = $1 AND id::text = ANY($2::text[]) ORDER BY id FOR UPDATE`,
    [organizationId, sampleIds]
  )
  const result = await client.query<{ code: string; id: string; quantity: number }>(
    `SELECT sample.id, concat_ws(' ', sample.code, NULLIF(sample.description, '-')) AS code,
       COALESCE((SELECT sum(movement.quantity) FROM store.material_sample_movements movement
         WHERE movement.sample_id = sample.id), 0)::int AS quantity
     FROM store.material_samples sample
     WHERE sample.organization_id = $1 AND sample.id::text = ANY($2::text[])`,
    [organizationId, sampleIds]
  )
  if (result.rows.length !== new Set(sampleIds).size) {
    throw new MaterialSampleError("This sample is not in the list any more. Refresh the page.")
  }
  return new Map(result.rows.map((row) => [row.id, row]))
}

async function addMovement(client: PoolClient, movement: {
  actorUserId: string
  challanId?: string
  partyChallanNumber?: string
  partyName?: string
  quantity: number
  remark?: string
  sampleId: string
  type: MaterialSampleMovementType
}) {
  await client.query(
    `INSERT INTO store.material_sample_movements (sample_id, movement_type, quantity,
       challan_id, party_name, party_challan_number, remark, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [movement.sampleId, movement.type, movement.quantity, movement.challanId ?? null,
      movement.partyName?.trim() ?? "", movement.partyChallanNumber?.trim() ?? "",
      movement.remark?.trim() ?? "", movement.actorUserId]
  )
}

async function rejectDuplicate<T>(save: Promise<T>) {
  try {
    return await save
  } catch (error) {
    if ((error as { constraint?: string }).constraint === "store_material_samples_code_unique") {
      throw new MaterialSampleError("This code is already in the list.")
    }
    throw error
  }
}

const challanColumns = `challan.id, challan.challan_number AS number,
  challan.challan_date::text AS "challanDate", challan.party_name AS "partyName", challan.purpose`

export function createMaterialSampleRepository(options: RepositoryPoolOptions & { organizationId: string }) {
  const { pool } = repositoryPool(options)
  const { organizationId } = options
  return {
    async list() {
      const result = await pool.query<MaterialSampleRow>(
        `WITH pending AS (
           SELECT movement.sample_id, movement.challan_id, -sum(movement.quantity)::int AS quantity
           FROM store.material_sample_movements movement
           WHERE movement.challan_id IS NOT NULL
           GROUP BY 1, 2 HAVING sum(movement.quantity) < 0
         ), given AS (
           SELECT pending.sample_id, jsonb_agg(jsonb_build_object('challanId', challan.id,
             'challanNumber', challan.challan_number, 'partyName', challan.party_name,
             'quantity', pending.quantity) ORDER BY challan.created_at) AS challans
           FROM pending JOIN store.material_sample_challans challan ON challan.id = pending.challan_id
           GROUP BY 1
         ), stock AS (
           SELECT sample_id, sum(quantity)::int AS quantity
           FROM store.material_sample_movements GROUP BY 1
         )
         SELECT sample.id, sample.code, sample.sample_type AS "sampleType", sample.description,
           sample.location, COALESCE(stock.quantity, 0) AS quantity,
           COALESCE(given.challans, '[]'::jsonb) AS out
         FROM store.material_samples sample
         LEFT JOIN stock ON stock.sample_id = sample.id
         LEFT JOIN given ON given.sample_id = sample.id
         WHERE sample.organization_id = $1
         ORDER BY sample.list_order`,
        [organizationId]
      )
      return result.rows
    },

    /** Dies and rod sections already used on a product that have no line in the list yet. */
    async newCodes() {
      const result = await pool.query<{ code: string; sampleType: MaterialSampleType }>(
        `SELECT DISTINCT product.code, product.type AS "sampleType"
         FROM (
           SELECT upper(trim(die_code)) AS code, 'FORGING' AS type FROM catalog.items
           WHERE organization_id = $1 AND trim(die_code) ~ '^[A-Za-z]+[0-9]+$'
           UNION
           SELECT trim(rod_size), 'SECTION' FROM catalog.items
           WHERE organization_id = $1 AND rod_size ~* 'section\\s*$'
         ) product
         WHERE NOT EXISTS (SELECT 1 FROM store.material_samples sample
           WHERE sample.organization_id = $1 AND sample.sample_type = product.type
             AND upper(sample.code) = upper(product.code))
         ORDER BY 2, 1`,
        [organizationId]
      )
      return result.rows
    },

    /** Adds one line per description; a new die usually gets one with and one without patri. */
    async add(input: {
      actorUserId: string
      code: string
      descriptions: string[]
      location: string
      quantity: number
      sampleType: MaterialSampleType
    }) {
      const quantity = wholeQuantity(input.quantity, 0)
      const { code, location } = sampleDetails(input)
      const allowed = descriptions[input.sampleType]
      if (!allowed || !input.descriptions.length ||
        input.descriptions.some((description) => !allowed.includes(description))) {
        throw new MaterialSampleError("Choose the type and description.")
      }
      await rejectDuplicate(withTransaction(pool, async (client) => {
        for (const description of input.descriptions) {
          const sample = await client.query<{ id: string }>(
            `INSERT INTO store.material_samples (organization_id, code, sample_type, description,
               location, created_by_user_id, updated_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
            [organizationId, code, input.sampleType, description, location, input.actorUserId]
          )
          if (quantity) {
            await addMovement(client, {
              actorUserId: input.actorUserId, quantity, sampleId: sample.rows[0]!.id, type: "NEW",
            })
          }
        }
      }))
    },

    /** Corrects a line. A changed quantity is recorded with its reason. */
    async edit(input: {
      actorUserId: string
      code: string
      location: string
      quantity: number
      reason: string
      sampleId: string
    }) {
      const quantity = wholeQuantity(input.quantity, 0)
      const { code, location } = sampleDetails(input)
      await rejectDuplicate(withTransaction(pool, async (client) => {
        const change = quantity -
          (await lockSamples(client, organizationId, [input.sampleId])).get(input.sampleId)!.quantity
        if (change && !input.reason.trim()) {
          throw new MaterialSampleError("Write why the quantity is changed.")
        }
        await client.query(
          `UPDATE store.material_samples SET code = $2, location = $3, updated_at = now(),
             updated_by_user_id = $4 WHERE id = $1`,
          [input.sampleId, code, location, input.actorUserId]
        )
        if (change) {
          await addMovement(client, {
            actorUserId: input.actorUserId, quantity: change, remark: input.reason,
            sampleId: input.sampleId, type: "CORRECTION",
          })
        }
      }))
    },

    /** A new sample comes in, for example the first piece of a new die. */
    async receiveNew(input: {
      actorUserId: string
      location: string
      partyChallanNumber: string
      partyName: string
      quantity: number
      sampleId: string
    }) {
      const quantity = wholeQuantity(input.quantity, 1)
      const location = input.location.trim().toUpperCase()
      if (!location) throw new MaterialSampleError("Write the location where the sample is kept.")
      await withTransaction(pool, async (client) => {
        await lockSamples(client, organizationId, [input.sampleId])
        await client.query(
          `UPDATE store.material_samples SET location = $2, updated_at = now(), updated_by_user_id = $3
           WHERE id = $1`,
          [input.sampleId, location, input.actorUserId]
        )
        await addMovement(client, { ...input, quantity, type: "NEW" })
      })
    },

    /** Suppliers and vendors a sample can be given to. */
    async listParties() {
      const result = await pool.query<{ id: string; name: string; type: "SUPPLIER" | "VENDOR" }>(
        `SELECT id, name, 'SUPPLIER' AS type FROM store.suppliers WHERE organization_id = $1 AND active
         UNION ALL
         SELECT id, name, 'VENDOR' FROM store.vendors WHERE organization_id = $1 AND active
         ORDER BY 3, 2`,
        [organizationId]
      )
      return result.rows
    },

    /** Takes the samples off the list and puts them on one new challan. Returns the challan's id. */
    async giveOut(input: {
      actorUserId: string
      items: { quantity: number; sampleId: string }[]
      party: { id: string } | { address: string; name: string }
      purpose: string
    }) {
      if (!input.items.length) throw new MaterialSampleError("Choose at least one sample.")
      input.items.forEach((item) => wholeQuantity(item.quantity, 1))
      const sampleIds = input.items.map((item) => item.sampleId)
      if (new Set(sampleIds).size !== sampleIds.length) {
        throw new MaterialSampleError("A sample is chosen twice. Write its full quantity on one line.")
      }
      return withTransaction(pool, async (client) => {
        const samples = await lockSamples(client, organizationId, sampleIds)
        for (const item of input.items) {
          const sample = samples.get(item.sampleId)!
          if (item.quantity > sample.quantity) {
            throw new MaterialSampleError(`${sample.code}: only ${sample.quantity} in the list.`)
          }
        }
        const party = await readParty(client, input.party)
        const challan = await client.query<{ id: string }>(
          `INSERT INTO store.material_sample_challans (organization_id, challan_number, challan_date,
             party_type, party_name, party_address, party_gst_number, purpose, created_by_user_id)
           VALUES ($1, $2, (now() AT TIME ZONE 'Asia/Kolkata')::date, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [organizationId, await nextChallanNumber(client, organizationId), party.type, party.name,
            party.address, party.gstNumber, input.purpose.trim(), input.actorUserId]
        )
        const challanId = challan.rows[0]!.id
        for (const item of input.items) {
          await addMovement(client, {
            actorUserId: input.actorUserId, challanId, partyName: party.name,
            quantity: -item.quantity, remark: input.purpose, sampleId: item.sampleId, type: "GIVEN_OUT",
          })
        }
        return challanId
      })
    },

    /** Puts what came back against a challan on the list again. */
    async receiveBack(input: {
      actorUserId: string
      challanId: string
      items: { quantity: number; sampleId: string }[]
      partyChallanNumber: string
      remark: string
    }) {
      const items = input.items.filter((item) => item.quantity !== 0)
      if (!items.length) throw new MaterialSampleError("Write the quantity received for at least one sample.")
      items.forEach((item) => wholeQuantity(item.quantity, 1))
      await withTransaction(pool, async (client) => {
        const challan = await client.query<{ partyName: string }>(
          `SELECT party_name AS "partyName" FROM store.material_sample_challans
           WHERE organization_id = $1 AND id::text = $2`,
          [organizationId, input.challanId]
        )
        if (!challan.rows[0]) throw new MaterialSampleError("Challan was not found.")
        const samples = await lockSamples(client, organizationId, items.map((item) => item.sampleId))
        const pending = await client.query<{ quantity: number; sampleId: string }>(
          `SELECT sample_id AS "sampleId", -sum(quantity)::int AS quantity
           FROM store.material_sample_movements WHERE challan_id = $1 GROUP BY 1`,
          [input.challanId]
        )
        const pendingBySample = new Map(pending.rows.map((row) => [row.sampleId, row.quantity]))
        for (const item of items) {
          const left = pendingBySample.get(item.sampleId) ?? 0
          if (item.quantity > left) {
            throw new MaterialSampleError(
              `${samples.get(item.sampleId)!.code}: only ${left} is still out on this challan.`
            )
          }
          await addMovement(client, {
            actorUserId: input.actorUserId, challanId: input.challanId,
            partyChallanNumber: input.partyChallanNumber, partyName: challan.rows[0].partyName,
            quantity: item.quantity, remark: input.remark, sampleId: item.sampleId, type: "RECEIVED_BACK",
          })
        }
      })
    },

    async listChallans() {
      const result = await pool.query<{
        challanDate: string
        codes: string
        given: number
        id: string
        number: string
        partyName: string
        purpose: string
        received: number
      }>(
        `SELECT ${challanColumns},
           string_agg(DISTINCT sample.code, ', ') AS codes,
           (-sum(movement.quantity) FILTER (WHERE movement.quantity < 0))::int AS given,
           COALESCE(sum(movement.quantity) FILTER (WHERE movement.quantity > 0), 0)::int AS received
         FROM store.material_sample_challans challan
         JOIN store.material_sample_movements movement ON movement.challan_id = challan.id
         JOIN store.material_samples sample ON sample.id = movement.sample_id
         WHERE challan.organization_id = $1
         GROUP BY challan.id ORDER BY challan.created_at DESC`,
        [organizationId]
      )
      return result.rows
    },

    async getChallan(challanId: string) {
      const challan = await pool.query<{
        challanDate: string
        id: string
        number: string
        partyAddress: string | null
        partyGstNumber: string | null
        partyName: string
        partyType: "SUPPLIER" | "VENDOR" | "OTHER"
        purpose: string
      }>(
        `SELECT ${challanColumns}, challan.party_type AS "partyType",
           challan.party_address AS "partyAddress", challan.party_gst_number AS "partyGstNumber"
         FROM store.material_sample_challans challan
         WHERE challan.organization_id = $1 AND challan.id::text = $2`,
        [organizationId, challanId]
      )
      if (!challan.rows[0]) return null
      const items = await pool.query<{
        code: string
        description: string
        given: number
        location: string
        received: number
        sampleId: string
        sampleType: MaterialSampleType
      }>(
        `SELECT sample.id AS "sampleId", sample.code, sample.sample_type AS "sampleType",
           sample.description, sample.location,
           (-sum(movement.quantity) FILTER (WHERE movement.quantity < 0))::int AS given,
           COALESCE(sum(movement.quantity) FILTER (WHERE movement.quantity > 0), 0)::int AS received
         FROM store.material_sample_movements movement
         JOIN store.material_samples sample ON sample.id = movement.sample_id
         WHERE movement.challan_id = $1
         GROUP BY sample.id ORDER BY sample.list_order`,
        [challan.rows[0].id]
      )
      return { ...challan.rows[0], items: items.rows }
    },

    /** Everything given out, received or corrected, newest first; one challan's when given. */
    async listMovements(challanId?: string) {
      const result = await pool.query<{
        by: string | null
        challanId: string | null
        challanNumber: string | null
        code: string
        createdAt: Date
        description: string
        id: string
        partyChallanNumber: string
        partyName: string
        quantity: number
        remark: string
        type: MaterialSampleMovementType
      }>(
        `SELECT movement.id, movement.created_at AS "createdAt", movement.movement_type AS type,
           movement.quantity, movement.party_name AS "partyName", movement.remark,
           movement.party_challan_number AS "partyChallanNumber", sample.code, sample.description,
           challan.id AS "challanId", challan.challan_number AS "challanNumber",
           COALESCE(actor.name, actor.email) AS by
         FROM store.material_sample_movements movement
         JOIN store.material_samples sample ON sample.id = movement.sample_id
         LEFT JOIN store.material_sample_challans challan ON challan.id = movement.challan_id
         LEFT JOIN identity.users actor ON actor.id = movement.created_by_user_id
         WHERE sample.organization_id = $1 AND movement.movement_type <> 'OPENING'
           AND ($2::text IS NULL OR movement.challan_id::text = $2)
         ORDER BY movement.created_at DESC, sample.list_order`,
        [organizationId, challanId ?? null]
      )
      return result.rows
    },
  }

  async function readParty(client: PoolClient, party: { id: string } | { address: string; name: string }) {
    if ("name" in party) {
      const name = party.name.trim()
      if (!name) throw new MaterialSampleError("Write who the samples are given to.")
      return { address: party.address.trim() || null, gstNumber: null, name, type: "OTHER" }
    }
    const result = await client.query<{
      address: string | null; gstNumber: string | null; name: string; type: string
    }>(
      `SELECT name, address, gst_number AS "gstNumber", 'SUPPLIER' AS type FROM store.suppliers
       WHERE organization_id = $1 AND id::text = $2
       UNION ALL
       SELECT name, COALESCE(address, contact_details), gst_number, 'VENDOR' FROM store.vendors
       WHERE organization_id = $1 AND id::text = $2`,
      [organizationId, party.id]
    )
    if (!result.rows[0]) throw new MaterialSampleError("Choose who the samples are given to.")
    return result.rows[0]
  }
}
