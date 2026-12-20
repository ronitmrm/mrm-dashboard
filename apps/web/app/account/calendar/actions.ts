"use server"

import { companyCalendarKinds, companyCalendarShifts, createCompanyCalendarRepository, type CompanyCalendarKind, type CompanyCalendarShift } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { readCompanyCalendarSheet } from "@/lib/hr/company-calendar-sheet"

const manageCapability = "hr.calendar.manage"
const pagePath = "/account/calendar"

export async function uploadCompanyCalendarAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const session = await requireCapability(manageCapability, pagePath)
    const file = formData.get("calendar_file")
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the calendar Excel file.")
    if (!/\.xlsx?$/i.test(file.name)) throw new Error("Only Excel files (.xlsx) are accepted.")
    const { year, days } = readCompanyCalendarSheet(Buffer.from(await file.arrayBuffer()))
    const calendar = createCompanyCalendarRepository({ connectionString: readAuthEnvironment().connectionString })
    try {
      await calendar.replaceYear({ year, fileName: file.name, actorUserId: session.user.id, days })
    } finally {
      await calendar.close()
    }
    revalidatePath(pagePath)
    return { message: `${year} calendar saved with ${days.length} days. It replaced any earlier ${year} calendar.` }
  }, "Calendar was not uploaded.")
}

export async function changeCompanyCalendarDayAction(formData: FormData) {
  const session = await requireCapability(manageCapability, pagePath)
  const day = formData.get("day")?.toString() ?? ""
  const kindValue = formData.get("kind")?.toString() ?? ""
  const kind = kindValue in companyCalendarKinds ? (kindValue as CompanyCalendarKind) : null
  const name = (formData.get("name")?.toString() ?? "").trim().slice(0, 200)
  const shiftsOff = formData.getAll("shifts_off").map(String)
    .filter((shift): shift is CompanyCalendarShift => shift in companyCalendarShifts)
  const workStopsAt = formData.get("work_stops_at")?.toString() || null
  let outcome: { error?: string; success?: string }
  const calendar = createCompanyCalendarRepository({ connectionString: readAuthEnvironment().connectionString })
  try {
    if (!kind && kindValue !== "REMOVE") throw new Error("Choose what the day is.")
    await calendar.changeDay({ day, entry: kind && { kind, name, shiftsOff, workStopsAt }, actorUserId: session.user.id })
    const shown = day.split("-").reverse().join("-")
    outcome = { success: kind ? `${shown} is now ${companyCalendarKinds[kind]}.` : `${shown} is now a normal working day.` }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : "Day was not changed." }
  } finally {
    await calendar.close()
  }
  revalidatePath(pagePath)
  redirect(`${pagePath}?${new URLSearchParams({ year: day.slice(0, 4), ...outcome })}`)
}
