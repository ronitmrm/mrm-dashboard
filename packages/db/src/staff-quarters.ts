import type { Pool, PoolClient } from "pg"

import { randomUUID } from "node:crypto"

import { repositoryPool, withTransaction, type RepositoryPoolOptions } from "./postgres-runtime"

export const quartersRoomCategories = ["Delux Room", "Family Room", "General Room"] as const

export type QuartersRoom = {
  roomNo: string
  floor: string
  category: string
  capacity: number
}

export type QuartersPerson = {
  employeeCode: string | null
  personName: string
  gender: string
  /** Old age text from the HR Excel; shown only when there is no birth date. */
  age: string
  dateOfBirth: string | null
  workLocation: string
  mobile: string
  aadhaar: string
  familyOfCode: string | null
}

export type QuartersStayInput = QuartersPerson & {
  roomNo: string
  inDate: string
  inRemark: string
  outDate: string | null
  outRemark: string
}

export type QuartersStay = QuartersStayInput & {
  id: string
  updatedAt: string
  updatedBy: string | null
  /** Blank while the person is still to come: the bed is held and they are on the In Slip, but nothing counts in salary. */
  joinedOn: string | null
  /** Set while the person is Waiting to Leave: on the Out Slip, but still inside until HR confirms they left. */
  leavingDate: string | null
  leavingReason: string
  /** HH:MM, 24 hour. Entered with the leaving date or at confirming; stays with the Out date. */
  outTime: string | null
  /** Set when the person never came: the entry no longer counts anywhere. */
  cancelledOn: string | null
  cancelReason: string
}

/** Throws a plain message when a room's details are not usable. */
export function checkRoom(room: QuartersRoom) {
  if (!room.roomNo.trim()) throw new Error("Enter the room number.")
  if (!quartersRoomCategories.some((category) => category === room.category)) throw new Error("Choose the room category.")
  if (!Number.isInteger(room.capacity) || room.capacity < 1) throw new Error("People per room must be 1 or more.")
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/

function checkDate(value: string, label: string) {
  if (!isoDate.test(value)) throw new Error(`Enter a valid ${label}.`)
  return value
}

const stayColumns = `stay.id, stay.room_no AS "roomNo", stay.employee_code AS "employeeCode", stay.person_name AS "personName",
  stay.gender, stay.age, stay.date_of_birth::text AS "dateOfBirth", stay.work_location AS "workLocation", stay.mobile,
  COALESCE(NULLIF(stay.aadhaar, ''), profile.details->>'aadhaarCardNo', '') AS aadhaar, stay.family_of_code AS "familyOfCode",
  stay.in_date::text AS "inDate", stay.in_remark AS "inRemark", stay.out_date::text AS "outDate", stay.out_remark AS "outRemark",
  stay.leaving_date::text AS "leavingDate", stay.leaving_reason AS "leavingReason",
  to_char(stay.out_time, 'HH24:MI') AS "outTime",
  stay.updated_at::text AS "updatedAt", COALESCE(updater.name, updater.email) AS "updatedBy",
  stay.joined_on::text AS "joinedOn", stay.cancelled_on::text AS "cancelledOn", stay.cancel_reason AS "cancelReason"`

async function insertStays(client: PoolClient, organizationId: string, stays: (QuartersStayInput & { joinedOn: string | null })[], actorUserId: string | null) {
  await client.query(
    `INSERT INTO recruitment.quarters_stays (organization_id, room_no, employee_code, person_name, gender, age, date_of_birth,
       work_location, mobile, aadhaar, family_of_code, in_date, in_remark, out_date, out_remark, joined_on, updated_by)
     SELECT $1, stay."roomNo", NULLIF(btrim(stay."employeeCode"), ''), btrim(stay."personName"), stay.gender, stay.age, stay."dateOfBirth",
       stay."workLocation", stay.mobile, COALESCE(stay.aadhaar, ''), NULLIF(btrim(stay."familyOfCode"), ''), stay."inDate", stay."inRemark",
       stay."outDate", stay."outRemark", stay."joinedOn", $3
     FROM jsonb_to_recordset($2::jsonb) AS stay("roomNo" text, "employeeCode" text, "personName" text, gender text,
       age text, "dateOfBirth" date, "workLocation" text, mobile text, aadhaar text, "familyOfCode" text, "inDate" date, "inRemark" text,
       "outDate" date, "outRemark" text, "joinedOn" date)`,
    [organizationId, JSON.stringify(stays), actorUserId]
  )
}

export function createStaffQuartersRepository(options: RepositoryPoolOptions) {
  const { close, pool } = repositoryPool(options)
  async function audit(client: Pool | PoolClient, organizationId: string, eventType: string, targetId: string | null, actorUserId: string | null, metadata: object) {
    await client.query(
      `INSERT INTO audit.events (
         organization_id, event_type, target_schema, target_table, target_id,
         actor_user_id, metadata, source_system, source_table, source_id
       ) VALUES ($1, $2, 'recruitment', 'quarters_stays', $3, $4, $5::jsonb,
         'mrm-dashboard', 'quarters_stays', $6)`,
      [organizationId, eventType, targetId, actorUserId, JSON.stringify(metadata), randomUUID()]
    )
  }
  async function openStayOf(client: Pool | PoolClient, organizationId: string, employeeCode: string, exceptId?: string) {
    const result = await client.query<{ room_no: string }>(
      `SELECT room_no FROM recruitment.quarters_stays
       WHERE organization_id = $1 AND employee_code = $2 AND out_date IS NULL AND cancelled_on IS NULL
         AND ($3::uuid IS NULL OR id <> $3)
       LIMIT 1`,
      [organizationId, employeeCode, exceptId ?? null]
    )
    return result.rows[0]?.room_no ?? null
  }
  return {
    async listRooms(organizationId: string) {
      const result = await pool.query<QuartersRoom>(
        `SELECT room_no AS "roomNo", floor, category, capacity FROM recruitment.quarters_rooms
         WHERE organization_id = $1
         ORDER BY CASE WHEN room_no ~ '^\\d+$' THEN room_no::int END, room_no`,
        [organizationId]
      )
      return result.rows
    },
    /**
     * Stays, latest In first. By default only people who joined (what salary counts);
     * withWaiting adds people still to come, withCancelled adds those who never came.
     */
    async listStays(organizationId: string, filter: { insideOnly?: boolean; employeeCode?: string; withWaiting?: boolean; withCancelled?: boolean } = {}) {
      const result = await pool.query<QuartersStay>(
        `SELECT ${stayColumns}
         FROM recruitment.quarters_stays stay
         LEFT JOIN identity.users updater ON updater.id = stay.updated_by
         LEFT JOIN recruitment.employee_profiles profile
           ON profile.organization_id = stay.organization_id AND profile.employee_code = stay.employee_code
         WHERE stay.organization_id = $1 AND (NOT $2 OR stay.out_date IS NULL)
           AND ($3::text IS NULL OR stay.employee_code = $3) AND ($4 OR stay.cancelled_on IS NULL)
           AND ($5 OR stay.joined_on IS NOT NULL OR stay.cancelled_on IS NOT NULL)
         ORDER BY stay.in_date DESC, stay.room_no, stay.person_name`,
        [organizationId, filter.insideOnly ?? false, filter.employeeCode ?? null, filter.withCancelled ?? false, filter.withWaiting ?? false]
      )
      return result.rows
    },
    /** Adds a new room, or changes an existing room's floor, category and capacity. The room number never changes. */
    async saveRoom(input: { organizationId: string; room: QuartersRoom; isNew: boolean; actorUserId: string | null }) {
      const { room } = input
      checkRoom(room)
      const values = [input.organizationId, room.roomNo.trim(), room.floor, room.category, room.capacity]
      const saved = input.isNew
        ? await pool.query(
          `INSERT INTO recruitment.quarters_rooms (organization_id, room_no, floor, category, capacity)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, values)
        : await pool.query(
          `UPDATE recruitment.quarters_rooms SET floor = $3, category = $4, capacity = $5
           WHERE organization_id = $1 AND room_no = $2`, values)
      if (!saved.rowCount) throw new Error(input.isNew ? `Room ${room.roomNo} already exists.` : `Room ${room.roomNo} no longer exists.`)
      await audit(pool, input.organizationId, input.isNew ? "recruitment.quarters.room_added" : "recruitment.quarters.room_changed",
        null, input.actorUserId, room)
    },
    /** Adds the rooms from an uploaded list; rooms already there get the uploaded floor, category and people per room. */
    async importRooms(input: { organizationId: string; rooms: QuartersRoom[]; actorUserId: string | null }) {
      return withTransaction(pool, async (client) => {
        const result = await client.query<{ added: boolean }>(
          `INSERT INTO recruitment.quarters_rooms (organization_id, room_no, floor, category, capacity)
           SELECT $1, room."roomNo", room.floor, room.category, room.capacity
           FROM jsonb_to_recordset($2::jsonb) AS room("roomNo" text, floor text, category text, capacity integer)
           ON CONFLICT (organization_id, room_no) DO UPDATE
             SET floor = EXCLUDED.floor, category = EXCLUDED.category, capacity = EXCLUDED.capacity
           RETURNING (xmax = 0) AS added`,
          [input.organizationId, JSON.stringify(input.rooms)]
        )
        const added = result.rows.filter((row) => row.added).length
        await audit(client, input.organizationId, "recruitment.quarters.rooms_uploaded", null, input.actorUserId,
          { added, changed: result.rows.length - added })
        return { added, changed: result.rows.length - added }
      })
    },
    /** Deletes a room nobody has ever stayed in. */
    async deleteRoom(input: { organizationId: string; roomNo: string; actorUserId: string | null }) {
      const deleted = await pool.query(
        `DELETE FROM recruitment.quarters_rooms room
         WHERE room.organization_id = $1 AND room.room_no = $2
           AND NOT EXISTS (SELECT 1 FROM recruitment.quarters_stays stay
             WHERE stay.organization_id = room.organization_id AND stay.room_no = room.room_no)`,
        [input.organizationId, input.roomNo]
      )
      if (!deleted.rowCount) throw new Error(`Room ${input.roomNo} has people in its in/out records, so it cannot be deleted.`)
      await audit(pool, input.organizationId, "recruitment.quarters.room_deleted", null, input.actorUserId, { roomNo: input.roomNo })
    },
    /** Personal details HR filled in Employee Data at joining, for an Emp Code. Blank when not filled. */
    async joiningDetails(organizationId: string, employeeCode: string) {
      const result = await pool.query<{ details: Record<string, unknown> }>(
        `SELECT details FROM recruitment.employee_profiles WHERE organization_id = $1 AND employee_code = $2`,
        [organizationId, employeeCode]
      )
      const details = result.rows[0]?.details
      const text = (key: string) => {
        const value = details?.[key]
        return typeof value === "string" ? value.trim() : ""
      }
      return { gender: text("gender"), dateOfBirth: text("dateOfBirth"), mobile: text("contactNo"), aadhaar: text("aadhaarCardNo") }
    },
    /** Room numbers that have any in/out record. */
    async usedRoomNumbers(organizationId: string) {
      const result = await pool.query<{ room_no: string }>(
        `SELECT DISTINCT room_no FROM recruitment.quarters_stays WHERE organization_id = $1`,
        [organizationId]
      )
      return new Set(result.rows.map((row) => row.room_no))
    },
    /** A person is given a bed and goes on the In Slip; they count once HR confirms they joined. An employee already inside must be moved or marked out instead. */
    async addStay(input: { organizationId: string; stay: QuartersStayInput; actorUserId: string | null }) {
      const { stay } = input
      checkDate(stay.inDate, "In date")
      await withTransaction(pool, async (client) => {
        if (stay.employeeCode) {
          const room = await openStayOf(client, input.organizationId, stay.employeeCode)
          if (room) throw new Error(`Emp Code ${stay.employeeCode} is already in Room ${room}. Move them, or mark them as leaving and confirm they left.`)
        }
        await insertStays(client, input.organizationId, [{ ...stay, joinedOn: null }], input.actorUserId)
        await audit(client, input.organizationId, "recruitment.quarters.person_in", null, input.actorUserId,
          { roomNo: stay.roomNo, employeeCode: stay.employeeCode, personName: stay.personName, inDate: stay.inDate })
      })
    },
    /**
     * Corrects the details or In date of someone still inside. Leaving goes through markLeaving and confirmLeft.
     * Without an Emp Code before or after, the work location already recorded (from the HR Excel) is kept.
     */
    async updateStay(input: { organizationId: string; stayId: string; stay: QuartersPerson & { roomNo: string; inDate: string; inRemark: string }; actorUserId: string | null }) {
      const { stay } = input
      checkDate(stay.inDate, "In date")
      await withTransaction(pool, async (client) => {
        if (stay.employeeCode) {
          const room = await openStayOf(client, input.organizationId, stay.employeeCode, input.stayId)
          if (room) throw new Error(`Emp Code ${stay.employeeCode} is already in Room ${room}.`)
        }
        const updated = await client.query(
          `UPDATE recruitment.quarters_stays SET room_no = $3, employee_code = NULLIF(btrim($4), ''), person_name = btrim($5),
             gender = $6, age = $7, mobile = $9, family_of_code = NULLIF(btrim($10), ''),
             work_location = CASE WHEN btrim($4) = '' AND employee_code IS NULL AND work_location <> '' THEN work_location ELSE $8 END,
             in_date = $11, in_remark = $12, updated_by = $13, updated_at = now(), aadhaar = $14, date_of_birth = $15
           WHERE organization_id = $1 AND id = $2 AND out_date IS NULL AND (leaving_date IS NULL OR leaving_date >= $11)`,
          [input.organizationId, input.stayId, stay.roomNo, stay.employeeCode ?? "", stay.personName, stay.gender, stay.age,
            stay.workLocation, stay.mobile, stay.familyOfCode ?? "", stay.inDate, stay.inRemark,
            input.actorUserId, stay.aadhaar, stay.dateOfBirth]
        )
        if (!updated.rowCount) throw new Error("Nothing was saved. The person has already left, or the In Date is after their leaving date.")
        await audit(client, input.organizationId, "recruitment.quarters.stay_corrected", input.stayId, input.actorUserId, stay)
      })
    },
    /**
     * People leave together: they go on the Out Slip as Waiting to Leave until confirmLeft. Doing it again changes the date or reason.
     * With toRoom, they move at once: each stay ends and a new one starts in the other room the same day.
     */
    async markLeaving(input: { organizationId: string; stayIds: string[]; outDate: string; outTime: string | null; outRemark: string; toRoom?: string; actorUserId: string | null }) {
      checkDate(input.outDate, "leaving date")
      if (!input.stayIds.length) throw new Error("Tick the people who are leaving.")
      await withTransaction(pool, async (client) => {
        const result = await client.query<QuartersStay>(
          `SELECT ${stayColumns} FROM recruitment.quarters_stays stay
           LEFT JOIN identity.users updater ON updater.id = stay.updated_by
           LEFT JOIN recruitment.employee_profiles profile
             ON profile.organization_id = stay.organization_id AND profile.employee_code = stay.employee_code
           WHERE stay.organization_id = $1 AND stay.id = ANY($2::uuid[]) AND stay.out_date IS NULL AND stay.cancelled_on IS NULL
           FOR UPDATE OF stay`,
          [input.organizationId, input.stayIds]
        )
        if (result.rows.length !== new Set(input.stayIds).size) throw new Error("Someone ticked has already left. Refresh the page.")
        const waiting = result.rows.find((stay) => !stay.joinedOn)
        if (waiting && !input.toRoom) throw new Error(`${waiting.personName} has not joined yet. Use Confirm Joined or Did Not Come.`)
        const early = result.rows.find((stay) => input.outDate < stay.inDate)
        if (early) throw new Error(`${early.personName} came in on ${early.inDate.split("-").reverse().join("/")}; the leaving date cannot be earlier.`)
        if (input.toRoom && result.rows.some((stay) => stay.roomNo === input.toRoom)) throw new Error("Choose a different room to move to.")
        await client.query(
          input.toRoom
            ? `UPDATE recruitment.quarters_stays SET out_date = $3, out_remark = $4, leaving_date = NULL, leaving_reason = '',
                 out_time = $6::time, updated_by = $5, updated_at = now()
               WHERE organization_id = $1 AND id = ANY($2::uuid[])`
            : `UPDATE recruitment.quarters_stays SET leaving_date = $3, leaving_reason = $4, out_time = $6::time, updated_by = $5, updated_at = now()
               WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
          [input.organizationId, input.stayIds, input.outDate, input.outRemark, input.actorUserId, input.toRoom ? null : input.outTime]
        )
        if (input.toRoom) {
          await insertStays(client, input.organizationId, result.rows.map((stay) => ({
            ...stay, roomNo: input.toRoom!, inDate: input.outDate, inRemark: `Moved from Room ${stay.roomNo}`, outDate: null, outRemark: "",
          })), input.actorUserId)
        }
        await audit(client, input.organizationId, input.toRoom ? "recruitment.quarters.people_moved" : "recruitment.quarters.people_leaving",
          null, input.actorUserId, { stayIds: input.stayIds, toRoom: input.toRoom ?? null, outDate: input.outDate, outRemark: input.outRemark })
      })
    },
    /** People Waiting to Leave who have really gone: their leaving date becomes the Out date and the bed is free. A time given now replaces the one entered before. */
    async confirmLeft(input: { organizationId: string; stayIds: string[]; outTime: string | null; actorUserId: string | null }) {
      if (!input.stayIds.length) throw new Error("Tick the people who have left.")
      await withTransaction(pool, async (client) => {
        const left = await client.query<{ early: boolean }>(
          `UPDATE recruitment.quarters_stays
           SET out_date = leaving_date, out_remark = leaving_reason, leaving_date = NULL, leaving_reason = '',
             out_time = COALESCE($4::time, out_time), updated_by = $3, updated_at = now()
           WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND out_date IS NULL AND cancelled_on IS NULL AND leaving_date IS NOT NULL
           RETURNING out_date > (now() AT TIME ZONE 'Asia/Kolkata')::date AS early`,
          [input.organizationId, input.stayIds, input.actorUserId, input.outTime]
        )
        if (left.rowCount !== new Set(input.stayIds).size) throw new Error("Tick only people marked Waiting to Leave. Refresh the page if this looks wrong.")
        if (left.rows.some((row) => row.early)) throw new Error("The leaving date has not come yet. If they left earlier, enter the correct date with Mark Leaving first.")
        await audit(client, input.organizationId, "recruitment.quarters.people_out", null, input.actorUserId, { stayIds: input.stayIds })
      })
    },
    /** People Waiting to Leave who are staying after all: they come off the Out Slip. */
    async cancelLeaving(input: { organizationId: string; stayIds: string[]; actorUserId: string | null }) {
      if (!input.stayIds.length) throw new Error("Tick the people who did not leave.")
      await withTransaction(pool, async (client) => {
        const kept = await client.query(
          `UPDATE recruitment.quarters_stays SET leaving_date = NULL, leaving_reason = '', out_time = NULL, updated_by = $3, updated_at = now()
           WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND out_date IS NULL AND leaving_date IS NOT NULL`,
          [input.organizationId, input.stayIds, input.actorUserId]
        )
        if (kept.rowCount !== new Set(input.stayIds).size) throw new Error("Did Not Leave is only for people Waiting to Leave. Refresh the page if this looks wrong.")
        await audit(client, input.organizationId, "recruitment.quarters.leaving_cancelled", null, input.actorUserId, { stayIds: input.stayIds })
      })
    },
    /** People still to come who have now really joined. */
    async confirmJoined(input: { organizationId: string; stayIds: string[]; actorUserId: string | null }) {
      if (!input.stayIds.length) throw new Error("Tick the people who have joined.")
      await withTransaction(pool, async (client) => {
        const joined = await client.query(
          `UPDATE recruitment.quarters_stays
           SET joined_on = (now() AT TIME ZONE 'Asia/Kolkata')::date, updated_by = $3, updated_at = now()
           WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND out_date IS NULL AND cancelled_on IS NULL AND joined_on IS NULL`,
          [input.organizationId, input.stayIds, input.actorUserId]
        )
        if (joined.rowCount !== new Set(input.stayIds).size) throw new Error("Tick only people marked Waiting to Join. Refresh the page if this looks wrong.")
        await audit(client, input.organizationId, "recruitment.quarters.people_joined", null, input.actorUserId, { stayIds: input.stayIds })
      })
    },
    /** People given a room who never came: their entries stay in History as cancelled and stop counting. */
    async cancelStays(input: { organizationId: string; stayIds: string[]; reason: string; actorUserId: string | null }) {
      if (!input.stayIds.length) throw new Error("Tick the people who did not come.")
      await withTransaction(pool, async (client) => {
        const cancelled = await client.query(
          `UPDATE recruitment.quarters_stays
           SET cancelled_on = (now() AT TIME ZONE 'Asia/Kolkata')::date, cancel_reason = $3, updated_by = $4, updated_at = now()
           WHERE organization_id = $1 AND id = ANY($2::uuid[]) AND out_date IS NULL AND cancelled_on IS NULL AND joined_on IS NULL`,
          [input.organizationId, input.stayIds, input.reason, input.actorUserId]
        )
        if (cancelled.rowCount !== new Set(input.stayIds).size) throw new Error("Did Not Come is only for people Waiting to Join. Use Mark Leaving for people who have joined.")
        await audit(client, input.organizationId, "recruitment.quarters.stays_cancelled", null, input.actorUserId,
          { stayIds: input.stayIds, reason: input.reason })
      })
    },
    /** Replaces every in/out entry with an uploaded register (the HR quarters Excel). Rooms are kept; each must already exist. */
    async replaceStays(input: { organizationId: string; stays: QuartersStayInput[]; actorUserId: string | null }) {
      await withTransaction(pool, async (client) => {
        const existing = await client.query<{ room_no: string }>(
          `SELECT room_no FROM recruitment.quarters_rooms WHERE organization_id = $1`, [input.organizationId])
        const known = new Set(existing.rows.map((row) => row.room_no))
        const missing = [...new Set(input.stays.map((stay) => stay.roomNo).filter((roomNo) => !known.has(roomNo)))]
        if (missing.length) {
          throw new Error(`Nothing was uploaded. Add these rooms in Masters → HR → Quarters Rooms first: ${
            missing.sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).join(", ")}.`)
        }
        await client.query(`DELETE FROM recruitment.quarters_stays WHERE organization_id = $1`, [input.organizationId])
        // The old register only has people who really came.
        await insertStays(client, input.organizationId, input.stays.map((stay) => ({ ...stay, joinedOn: stay.inDate })), input.actorUserId)
        await audit(client, input.organizationId, "recruitment.quarters.register_uploaded", null, input.actorUserId,
          { stays: input.stays.length })
      })
    },
    close,
  }
}
