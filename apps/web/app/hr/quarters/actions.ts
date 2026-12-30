"use server"

import { createRecruitmentRepository, createStaffQuartersRepository, type QuartersStayInput } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { istDateValue } from "@/lib/date-time"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { employeeDirectory, uploadedCodeProblems } from "@/lib/hr/quarters"
import { readQuartersWorkbook } from "@/lib/hr/quarters-sheet"
import { quartersSlipNumber } from "@/lib/hr/quarters-slip-pdf"

const manageCapability = "hr.quarters.manage"
const pagePath = "/hr/quarters"
const field = (formData: FormData, name: string, max = 200) => (formData.get(name)?.toString() ?? "").trim().slice(0, max)

function repositories() {
  const connectionString = readAuthEnvironment().connectionString
  return { recruitment: createRecruitmentRepository({ connectionString }), quarters: createStaffQuartersRepository({ connectionString }) }
}

type Context = { session: Awaited<ReturnType<typeof requireCapability>>; organizationId: string } & ReturnType<typeof repositories>

/** Runs a change and returns to the page with a success or error message. */
async function withFeedback(params: Record<string, string>, change: (context: Context) => Promise<string>) {
  const session = await requireCapability(manageCapability, pagePath)
  const { recruitment, quarters } = repositories()
  let outcome: { error?: string; success?: string }
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    outcome = { success: await change({ session, recruitment, quarters, organizationId }) }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : "Nothing was saved." }
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
  revalidatePath(pagePath)
  redirect(`${pagePath}?${new URLSearchParams({ ...params, ...outcome })}`)
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/

/**
 * Person details from the form. With an Emp Code found in Employee Master, the joining record wins:
 * name and department from the employee, gender, birth date, mobile and Aadhaar from Employee Data.
 * Form values are kept only where the joining record is blank.
 */
async function personFrom(formData: FormData, { recruitment, quarters, organizationId }: Context) {
  const employeeCode = field(formData, "employeeCode", 40) || null
  const familyOfCode = field(formData, "familyOfCode", 40) || null
  const employee = employeeCode || familyOfCode
    ? employeeDirectory(await recruitment.listEmployeeAssignments(organizationId))
    : new Map()
  const known = employeeCode ? employee.get(employeeCode) : undefined
  const joined = employeeCode && known ? await quarters.joiningDetails(organizationId, employeeCode) : undefined
  const typedBirthDate = field(formData, "dateOfBirth", 10)
  if (typedBirthDate && (!datePattern.test(typedBirthDate) || typedBirthDate > istDateValue())) throw new Error("Check the Birth Date.")
  const dateOfBirth = (joined?.dateOfBirth && datePattern.test(joined.dateOfBirth) ? joined.dateOfBirth : typedBirthDate) || null
  const personName = known?.name || field(formData, "personName")
  if (!personName) throw new Error(employeeCode ? `Emp Code ${employeeCode} is not in Employee Master; enter the name.` : "Enter the name.")
  if (employeeCode && familyOfCode) throw new Error("Enter either an Emp Code (employee) or Family Of (family member), not both.")
  if (familyOfCode && !employee.has(familyOfCode)) throw new Error(`Family Of: Emp Code ${familyOfCode} is not in Employee Master.`)
  return {
    employeeCode,
    personName,
    gender: joined?.gender || field(formData, "gender", 20),
    // The old Excel age is kept only until a birth date is known.
    age: dateOfBirth ? "" : field(formData, "age", 20),
    dateOfBirth,
    // The department is never typed: it comes with the Emp Code.
    workLocation: known?.department || (employeeCode ? "" : "Not Working"),
    mobile: joined?.mobile || field(formData, "mobile", 20),
    aadhaar: joined?.aadhaar || field(formData, "aadhaar", 20),
    familyOfCode,
  }
}

function dateFrom(formData: FormData, name: string, label: string) {
  const value = field(formData, name, 10)
  if (!datePattern.test(value)) throw new Error(`Enter the ${label}.`)
  const latest = new Date(`${istDateValue()}T00:00:00Z`)
  latest.setUTCDate(latest.getUTCDate() + 31)
  if (value < "2020-01-01" || value > latest.toISOString().slice(0, 10)) throw new Error(`Check the ${label}: ${value.split("-").reverse().join("/")} is not a valid date for the quarters.`)
  return value
}

export async function addPersonInAction(formData: FormData) {
  const roomNo = field(formData, "roomNo", 20)
  const inDate = field(formData, "inDate", 10)
  await withFeedback({ room: roomNo, add: "1", date: inDate }, async (context) => {
    const { session, quarters, organizationId } = context
    if (!roomNo) throw new Error("Choose the room.")
    const stay: QuartersStayInput = {
      ...(await personFrom(formData, context)),
      roomNo,
      inDate: dateFrom(formData, "inDate", "In date"),
      inRemark: field(formData, "inRemark", 500),
      outDate: null,
      outRemark: "",
    }
    await quarters.addStay({ organizationId, stay, actorUserId: session.user.id })
    return `${stay.personName} added to Room ${roomNo} as Waiting to Join, on In Slip ${quartersSlipNumber("in", roomNo, stay.inDate)}. ` +
      "Add the others with the same In Date, then print the In Slip. Click Confirm Joined when they really come."
  })
}

/** Blank, or HH:MM (24 hour) from the time box. */
function outTimeFrom(formData: FormData) {
  const value = field(formData, "outTime", 5)
  if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error("Check the Leaving Time.")
  return value || null
}

/**
 * Changes for ticked people, sent from a room or, without a room, from the Pending Actions tab; returns to where it came from.
 * `who` reads like "2 people in Room 5".
 */
async function changeTicked(formData: FormData, change: (context: Context & { stayIds: string[]; roomNo: string; who: string }) => Promise<string>) {
  const roomNo = field(formData, "roomNo", 20)
  await withFeedback(roomNo ? { room: roomNo } : { view: "pending" }, (context) => {
    const stayIds = formData.getAll("stayId").map(String)
    const who = `${stayIds.length} ${stayIds.length === 1 ? "person" : "people"}${roomNo ? ` in Room ${roomNo}` : ""}`
    return change({ ...context, stayIds, roomNo, who })
  })
}

/** Leaving: on the Out Slip as Waiting to Leave until Confirm Left. With a room to move to, they shift at once. */
export async function markLeavingAction(formData: FormData) {
  await changeTicked(formData, async ({ session, quarters, organizationId, stayIds, roomNo, who }) => {
    const toRoom = field(formData, "toRoom", 20)
    const outDate = dateFrom(formData, "outDate", toRoom ? "move date" : "leaving date")
    const outRemark = field(formData, "outRemark", 500) || (toRoom ? `Shifted to Room ${toRoom}` : "")
    if (!toRoom && !outRemark) throw new Error("Enter the reason for leaving.")
    await quarters.markLeaving({
      organizationId, stayIds, outDate, outTime: outTimeFrom(formData), outRemark, toRoom: toRoom || undefined, actorUserId: session.user.id,
    })
    return toRoom ? `${who} moved to Room ${toRoom}.`
      : `${who} marked as Waiting to Leave${roomNo ? `, on Out Slip ${quartersSlipNumber("out", roomNo, outDate)}` : ""}. ` +
        "Print the Out Slip from the list. Click Confirm Left when they have really gone."
  })
}

/** People on an Out Slip who have now really gone. */
export async function confirmLeftAction(formData: FormData) {
  await changeTicked(formData, async ({ session, quarters, organizationId, stayIds, who }) => {
    await quarters.confirmLeft({ organizationId, stayIds, outTime: outTimeFrom(formData), actorUserId: session.user.id })
    return `${who} confirmed as left. History shows them.`
  })
}

/** People marked as leaving who are staying after all. */
export async function cancelLeavingAction(formData: FormData) {
  await changeTicked(formData, async ({ session, quarters, organizationId, stayIds, who }) => {
    await quarters.cancelLeaving({ organizationId, stayIds, actorUserId: session.user.id })
    return `${who} no longer leaving, and off the Out Slip.`
  })
}

/** People on an In Slip who have now really come. */
export async function confirmJoinedAction(formData: FormData) {
  await changeTicked(formData, async ({ session, quarters, organizationId, stayIds, who }) => {
    await quarters.confirmJoined({ organizationId, stayIds, actorUserId: session.user.id })
    return `${who} confirmed as joined.`
  })
}

/** People given a room (and an In Slip) who never came. */
export async function cancelStaysAction(formData: FormData) {
  await changeTicked(formData, async ({ session, quarters, organizationId, stayIds, who }) => {
    await quarters.cancelStays({ organizationId, stayIds, reason: field(formData, "outRemark", 500), actorUserId: session.user.id })
    return `${who} cancelled as Did Not Come. They are off the room and its In Slip; History still shows them.`
  })
}

export async function updateStayAction(formData: FormData) {
  const roomNo = field(formData, "roomNo", 20)
  await withFeedback({ room: roomNo }, async (context) => {
    const { session, quarters, organizationId } = context
    const stay = {
      ...(await personFrom(formData, context)),
      roomNo,
      inDate: dateFrom(formData, "inDate", "In date"),
      inRemark: field(formData, "inRemark", 500),
    }
    await quarters.updateStay({ organizationId, stayId: field(formData, "stayId", 40), stay, actorUserId: session.user.id })
    return `${stay.personName}'s entry is corrected.`
  })
}

export async function uploadQuartersRegisterAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const session = await requireCapability(manageCapability, pagePath)
    const file = formData.get("quarters_file")
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the Staff Quarters Excel file.")
    if (!/\.xlsx?$/i.test(file.name)) throw new Error("Only Excel files (.xlsx) are accepted.")
    const { stays, notes } = readQuartersWorkbook(Buffer.from(await file.arrayBuffer()))
    const { recruitment, quarters } = repositories()
    let problems: string[] = []
    try {
      const organizationId = await recruitment.organizationIdForCode("MRMPL")
      problems = uploadedCodeProblems(stays, employeeDirectory(await recruitment.listEmployeeAssignments(organizationId)))
      await quarters.replaceStays({ organizationId, stays, actorUserId: session.user.id })
    } finally {
      await Promise.all([recruitment.close(), quarters.close()])
    }
    revalidatePath(pagePath)
    const inside = stays.filter((stay) => !stay.outDate).length
    const shown = notes.slice(0, 8).join(" ")
    return {
      message: `${stays.length} in/out entries loaded; ${inside} people are inside now.` +
        (problems.length ? ` Please check: ${problems.join(" ")}` : "") +
        (notes.length ? ` ${notes.length} rows were skipped or corrected: ${shown}${notes.length > 8 ? ` …and ${notes.length - 8} more.` : ""}` : ""),
    }
  }, "Staff Quarters Excel was not uploaded.")
}
