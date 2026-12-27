import type { QuartersRoom, QuartersStay } from "@workspace/db"

/** Each Emp Code's name and department from its current assignment, else its latest one. leftOn is set once they no longer work here. */
export function employeeDirectory(rows: readonly { employeeCode: string | null; employeeName: string; department: string | null; joinedOn: string | null; endedOn: string | null }[]) {
  const directory = new Map<string, { name: string; department: string | null; leftOn: string | null; latest: string }>()
  for (const row of rows) {
    const code = row.employeeCode?.trim()
    if (!code) continue
    const latest = `${row.endedOn ? 0 : 1}${row.joinedOn ?? ""}`
    const known = directory.get(code)
    if (!known || latest >= known.latest) directory.set(code, { name: row.employeeName, department: row.department, leftOn: row.endedOn, latest })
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

/** When the employee, or the employee this family member belongs to, left the company. */
export const leftCompanyOn = (stay: QuartersStay, directory: ReturnType<typeof employeeDirectory>) =>
  directory.get(stay.employeeCode ?? stay.familyOfCode ?? "")?.leftOn ?? null

/** Age today from a yyyy-mm-dd birth date: whole years, or months under one year. Blank when unknown or in the future. */
export function ageFromBirthDate(dateOfBirth: string | null, today: string) {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || dateOfBirth > today) return ""
  const months = (Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4))) * 12
    + Number(today.slice(5, 7)) - Number(dateOfBirth.slice(5, 7)) - (today.slice(8) < dateOfBirth.slice(8) ? 1 : 0)
  return months >= 12 ? String(Math.floor(months / 12)) : `${months} ${months === 1 ? "month" : "months"}`
}

/** People inside each room now, and how full each room is against its capacity. */
export function roomOccupancy(rooms: readonly QuartersRoom[], inside: readonly QuartersStay[]) {
  return rooms.map((room) => {
    const people = inside.filter((stay) => stay.roomNo === room.roomNo)
    const space = room.capacity - people.length
    const status = !people.length ? "Empty" as const : space > 0 ? "Space" as const : space === 0 ? "Full" as const : "Over" as const
    return { room, people, space, status }
  })
}

/** The Quarters Rooms master page, where HR adds and edits rooms. */
/** Columns of the Quarters Rooms CSV template and upload. */
export const quartersRoomsCsvColumns = ["Room No.", "Floor No.", "Category", "People / Room"] as const

export const quartersRoomsMasterHref = (view: "dataEntry" | "masterTables" = "dataEntry") =>
  `/masters/quarters-rooms?masterView=${view}&masterUnit=universal&masterMain=hr_masters&masterSub=quarters_rooms`
