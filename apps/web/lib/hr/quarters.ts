import type { QuartersRoom, QuartersStay } from "@workspace/db"

/** Each Emp Code's name and department from its latest assignment. */
export function employeeDirectory(rows: readonly { employeeCode: string | null; employeeName: string; department: string | null; joinedOn: string | null }[]) {
  const directory = new Map<string, { name: string; department: string | null; joinedOn: string }>()
  for (const row of rows) {
    const code = row.employeeCode?.trim()
    if (!code) continue
    const known = directory.get(code)
    if (!known || (row.joinedOn ?? "") >= known.joinedOn) directory.set(code, { name: row.employeeName, department: row.department, joinedOn: row.joinedOn ?? "" })
  }
  return directory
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
