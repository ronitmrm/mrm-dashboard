import type { QuartersRoom, QuartersStay, QuartersStayInput } from "@workspace/db"

/** Each Emp Code's name, department and designation from its current assignment, else its latest one. leftOn is set once they no longer work here. */
export function employeeDirectory(rows: readonly { employeeCode: string | null; employeeName: string; department: string | null; designation: string | null; joinedOn: string | null; endedOn: string | null }[]) {
  const directory = new Map<string, { name: string; department: string | null; designation: string | null; leftOn: string | null; latest: string }>()
  for (const row of rows) {
    const code = row.employeeCode?.trim()
    if (!code) continue
    const latest = `${row.endedOn ? 0 : 1}${row.joinedOn ?? ""}`
    const known = directory.get(code)
    if (!known || latest >= known.latest) directory.set(code, { name: row.employeeName, department: row.department, designation: row.designation, leftOn: row.endedOn, latest })
  }
  return directory
}

/** Name and department always follow the employee record; a stay only keeps what was typed when the person came in. */
export function withEmployeeRecord(stays: readonly QuartersStay[], directory: ReturnType<typeof employeeDirectory>) {
  return stays.map((stay) => {
    const employee = stay.employeeCode ? directory.get(stay.employeeCode) : undefined
    return employee ? { ...stay, personName: employee.name, workLocation: employee.department ?? stay.workLocation } : stay
  })
}

/** What HR must check in an uploaded register: codes not in the employee list, and one person inside twice. */
export function uploadedCodeProblems(stays: readonly QuartersStayInput[], directory: ReturnType<typeof employeeDirectory>) {
  const problems: string[] = []
  const missing = (codes: (string | null)[]) => [...new Set(codes.filter((code) => code !== null && !directory.has(code)))].join(", ")
  const unknown = missing(stays.map((stay) => stay.employeeCode))
  if (unknown) problems.push(`Emp Codes not in the employee list: ${unknown}.`)
  const unknownFamily = missing(stays.map((stay) => stay.familyOfCode))
  if (unknownFamily) problems.push(`Family Of codes not in the employee list: ${unknownFamily}.`)
  const inside = stays.flatMap((stay) => stay.employeeCode && !stay.outDate ? [stay.employeeCode] : [])
  const twice = [...new Set(inside.filter((code, index) => inside.indexOf(code) !== index))].join(", ")
  if (twice) problems.push(`Emp Codes inside more than once: ${twice}.`)
  return problems
}

/** When the employee, or the employee this family member belongs to, left the company. */
export const leftCompanyOn = (stay: QuartersStay, directory: ReturnType<typeof employeeDirectory>) =>
  directory.get(stay.employeeCode ?? stay.familyOfCode ?? "")?.leftOn ?? null

const pendingReasons = ["Waiting to Join", "Waiting to Leave", "Left Company"] as const
type PendingAction = { stay: QuartersStay; reason: (typeof pendingReasons)[number]; date: string }

/** Everyone HR still has to act on, once each, with why and the date. Joining and leaving come before the left company flag. */
export function pendingActions(inside: readonly QuartersStay[], directory: ReturnType<typeof employeeDirectory>) {
  const flagged: PendingAction[] = []
  for (const stay of inside) {
    const leftOn = leftCompanyOn(stay, directory)
    if (!stay.joinedOn) flagged.push({ stay, reason: "Waiting to Join", date: stay.inDate })
    else if (stay.leavingDate) flagged.push({ stay, reason: "Waiting to Leave", date: stay.leavingDate })
    else if (leftOn) flagged.push({ stay, reason: "Left Company", date: leftOn })
  }
  return flagged.sort((left, right) => pendingReasons.indexOf(left.reason) - pendingReasons.indexOf(right.reason))
}

/** Age today from a yyyy-mm-dd birth date: whole years, or months under one year. Blank when unknown or in the future. */
export function ageFromBirthDate(dateOfBirth: string | null, today: string) {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || dateOfBirth > today) return ""
  const months = (Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4))) * 12
    + Number(today.slice(5, 7)) - Number(dateOfBirth.slice(5, 7)) - (today.slice(8) < dateOfBirth.slice(8) ? 1 : 0)
  return months >= 12 ? String(Math.floor(months / 12)) : `${months} ${months === 1 ? "month" : "months"}`
}

/** People inside each room now, whether the room is taken, and its free beds (below zero when over capacity). */
export function roomOccupancy(rooms: readonly QuartersRoom[], inside: readonly QuartersStay[]) {
  return rooms.map((room) => {
    const people = inside.filter((stay) => stay.roomNo === room.roomNo)
    const space = room.capacity - people.length
    // One person is enough to make a room Occupied, even one still Waiting to Join or Leave.
    const status = people.length ? "Occupied" as const : "Available" as const
    return { room, people, space, status }
  })
}

/** The Quarters Rooms master page, where HR adds and edits rooms. */
/** Columns of the Quarters Rooms CSV template and upload. */
export const quartersRoomsCsvColumns = ["Room No.", "Floor No.", "Category", "People / Room"] as const

export const quartersRoomsMasterHref = (view: "dataEntry" | "masterTables" = "dataEntry") =>
  `/masters/quarters-rooms?masterView=${view}&masterUnit=universal&masterMain=hr_masters&masterSub=quarters_rooms`
