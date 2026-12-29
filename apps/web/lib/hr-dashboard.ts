import type { HrVacancyRow, RecruitmentEmployeeAssignmentRow } from "@workspace/db"
import { isIsoCalendarDate } from "@workspace/ui/lib/calendar-date"

import { formatIstDate, istDateValue } from "./date-time"
import { splitProbationAssignments } from "./hr/probation-reminder"

export const hrDashboardCards = {
  "hr-dashboard-active": [
    "Active employees",
    "People working today. Someone on two posts counts once.",
  ],
  "hr-dashboard-recorded": [
    "Recorded employees",
    "Every employee code ever entered, working or left.",
  ],
  "hr-dashboard-left": [
    "Employees left",
    "People whose last working day is in the selected dates.",
  ],
  "hr-dashboard-joined": [
    "New employees joined",
    "People who joined in the selected dates, including rejoining.",
  ],
  "hr-dashboard-on-target": [
    "Vacancies completed in target time",
    "Vacancies where the person joined on or before the target date.",
  ],
  "hr-dashboard-probation": [
    "Probation due",
    "People whose probation end date has come, and those due in the next 30 days.",
  ],
  "hr-dashboard-vacancies": [
    "Open vacancies",
    "Vacancies where nobody has joined yet, most overdue first.",
  ],
  "hr-dashboard-monthly": [
    "Joined and left, month by month",
    "People who joined and left in each of the last 12 months.",
  ],
  "hr-dashboard-departments": [
    "Department-wise employees",
    "Working, vacant posts, joined and left in each department.",
  ],
} as const

export type HrDashboardCardId = keyof typeof hrDashboardCards
export const hrDashboardCardIds = Object.keys(
  hrDashboardCards
) as HrDashboardCardId[]
export const hrDashboardHref = "/home/hr"
/** Everyone who may open Employee Data may open the HR dashboard. */
export const hrDashboardRequiredHref = "/hr?panel=employeeDataPanel"

export function isHrDashboardCard(id: string): id is HrDashboardCardId {
  return Object.hasOwn(hrDashboardCards, id)
}

/** "all" or a department name. */
export type HrDashboardFilters = { from: string; to: string; department: string }

const monthEnd = (month: string) => {
  const [year, number] = month.split("-").map(Number)
  return new Date(Date.UTC(year!, number!, 0)).toISOString().slice(0, 10)
}
const shiftMonth = (month: string, by: number) => {
  const [year, number] = month.split("-").map(Number)
  return new Date(Date.UTC(year!, number! - 1 + by, 1)).toISOString().slice(0, 7)
}
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

export function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(`${month}-01T00:00:00Z`))
}

/** Opens on the current month, from the 1st to its last day. */
export function hrDashboardFilters(
  query: Record<string, string | string[] | undefined>,
  today = istDateValue()
): HrDashboardFilters {
  const date = (value: unknown) =>
    typeof value === "string" && isIsoCalendarDate(value) ? value : null
  const department =
    typeof query.department === "string" && query.department
      ? query.department
      : "all"
  const month =
    query.applyMonth === "1" && date(`${String(query.month)}-01`)
      ? String(query.month)
      : null
  if (month) return { from: `${month}-01`, to: monthEnd(month), department }
  const from = date(query.from) ?? `${today.slice(0, 7)}-01`
  return { from, to: date(query.to) ?? monthEnd(from.slice(0, 7)), department }
}

type Assignment = Pick<
  RecruitmentEmployeeAssignmentRow,
  | "appointmentLetterIssuedOn"
  | "department"
  | "designation"
  | "employeeCode"
  | "employeeName"
  | "endedOn"
  | "exitType"
  | "joinedOn"
  | "legacyProbationCompleted"
  | "plannedEndOn"
  | "probationDueOn"
>
type Movement = {
  key: string
  code: string
  name: string
  on: string
  departments: string[]
  designations: string[]
  note: string
}
type Cell = string | number
export type HrTable = { columns: string[]; rows: Cell[][] }

const unrecorded = "Not recorded"
const person = (row: Assignment) =>
  row.employeeCode?.trim().toUpperCase() || `name:${row.employeeName.trim().toUpperCase()}`
// A resigned post keeps its employee until replaced, so the last working day also ends it.
const leftOn = (row: Assignment) => row.endedOn ?? row.plannedEndOn ?? null
const distinct = (values: string[]) => [...new Set(values)]

/** Joining and leaving days of people, not posts: moving between posts is neither. */
export function employeeMovements(rows: readonly Assignment[]) {
  const people = new Map<string, Assignment[]>()
  for (const row of rows) {
    const posts = people.get(person(row)) ?? []
    posts.push(row)
    people.set(person(row), posts)
  }
  const joined = new Map<string, Movement>()
  const left = new Map<string, Movement>()
  const add = (
    movements: Map<string, Movement>,
    row: Assignment,
    on: string,
    note: string
  ) => {
    const id = `${person(row)}|${on}`
    const department = row.department ?? unrecorded
    const designation = row.designation ?? unrecorded
    const found = movements.get(id)
    if (found) {
      found.departments = distinct([...found.departments, department])
      found.designations = distinct([...found.designations, designation])
      return
    }
    movements.set(id, {
      key: person(row),
      code: row.employeeCode ?? "—",
      name: row.employeeName,
      on,
      departments: [department],
      designations: [designation],
      note,
    })
  }
  for (const posts of people.values()) {
    for (const row of posts) {
      const start = row.joinedOn
      if (
        start &&
        !posts.some((other) => {
          const end = leftOn(other)
          return (
            other !== row &&
            (other.joinedOn ?? "") < start &&
            (!end || end >= addDays(start, -1))
          )
        })
      )
        add(
          joined,
          row,
          start,
          posts.some((other) => (other.joinedOn ?? leftOn(other) ?? start) < start)
            ? "Rejoined"
            : "New"
        )
      const end = leftOn(row)
      if (
        end &&
        row.exitType !== "Role Changed" &&
        !posts.some((other) => {
          const otherEnd = leftOn(other)
          return (
            other !== row &&
            (other.joinedOn ?? "") <= addDays(end, 1) &&
            (!otherEnd || otherEnd > end)
          )
        })
      )
        add(left, row, end, row.exitType ?? "Unspecified")
    }
  }
  const newest = (a: Movement, b: Movement) => b.on.localeCompare(a.on)
  return {
    joined: [...joined.values()].sort(newest),
    left: [...left.values()].sort(newest),
  }
}

export function hrDashboardData(
  assignments: readonly Assignment[],
  vacancies: readonly HrVacancyRow[],
  posts: readonly { department: string; vacant: number }[],
  filters: HrDashboardFilters,
  today = istDateValue()
) {
  const inDepartment = (department: string | null) =>
    filters.department === "all" || (department ?? unrecorded) === filters.department
  const rows = assignments.filter((row) => inDepartment(row.department))
  const working = rows.filter((row) => {
    const end = leftOn(row)
    return (!end || end > today) && (row.joinedOn ?? "") <= today
  })
  // Movements need every post of a person, so the department is applied afterwards.
  const movements = employeeMovements(assignments)
  const shown = (all: Movement[]) =>
    all.filter(({ departments, on }) => on <= today && departments.some(inDepartment))
  const joined = shown(movements.joined)
  const left = shown(movements.left)
  const between = (from: string, to: string) => ({ on }: { on: string }) =>
    on >= from && on <= to
  const selected = between(filters.from, filters.to)
  const joinedNow = joined.filter(selected)
  const leftNow = left.filter(selected)
  const previousMonth = shiftMonth(filters.from.slice(0, 7), -1)

  const jobs = vacancies.filter((row) => inDepartment(row.department))
  const filled = jobs.flatMap((job) =>
    job.joinedOn && job.targetDate && job.joinedOn <= today
      ? [{ ...job, joinedOn: job.joinedOn, targetDate: job.targetDate }]
      : []
  )
  const filledNow = filled.filter(({ joinedOn }) =>
    selected({ on: joinedOn })
  )
  const onTarget = (all: typeof filled) =>
    all.filter(({ joinedOn, targetDate }) => joinedOn <= targetDate).length
  const open = jobs
    .filter(
      (job) =>
        job.status !== "Closed" ||
        job.waitingToJoin ||
        (job.joinedOn !== null && job.joinedOn > today)
    )
    .map((job) => ({
      ...job,
      late: job.targetDate ? daysBetween(job.targetDate, today) : null,
    }))
    .sort((a, b) => (b.late ?? -Infinity) - (a.late ?? -Infinity))

  const soon = addDays(today, 30)
  const probation = new Map<string, Assignment & { probationDueOn: string }>()
  for (const row of splitProbationAssignments(rows, today, soon).open) {
    if (!row.probationDueOn || row.probationDueOn > soon) continue
    const known = probation.get(person(row))
    if (!known || row.probationDueOn < known.probationDueOn)
      probation.set(person(row), { ...row, probationDueOn: row.probationDueOn })
  }
  const probations = [...probation.values()].sort((a, b) =>
    a.probationDueOn.localeCompare(b.probationDueOn)
  )

  const departments = distinct([
    ...posts.map(({ department }) => department),
    ...assignments.map(({ department }) => department ?? unrecorded),
  ]).sort((a, b) => a.localeCompare(b))
  const inOne = (all: Movement[], department: string) =>
    all.filter((row) => row.departments.includes(department)).length
  const lastMonth = filters.to < today ? filters.to.slice(0, 7) : today.slice(0, 7)
  const movementTable = (all: Movement[], day: string, note: string): HrTable => ({
    columns: ["Employee code", "Name", "Department", "Designation", day, note],
    rows: all.map((row) => [
      row.code,
      row.name,
      row.departments.join(", "),
      row.designations.join(", "),
      formatIstDate(row.on),
      row.note,
    ]),
  })
  const people = (all: readonly Assignment[]) => new Set(all.map(person)).size

  return {
    departments,
    active: people(working),
    activePosts: working.length,
    recorded: people(rows),
    joined: joinedNow.length,
    rejoined: joinedNow.filter(({ note }) => note === "Rejoined").length,
    left: leftNow.length,
    previousMonth: {
      label: monthLabel(previousMonth),
      joined: joined.filter(({ on }) => on.startsWith(previousMonth)).length,
      left: left.filter(({ on }) => on.startsWith(previousMonth)).length,
    },
    vacancies: {
      filled: filledNow.length,
      onTarget: onTarget(filledNow),
      allFilled: filled.length,
      allOnTarget: onTarget(filled),
      open: open.length,
      late: open.filter(({ late }) => (late ?? 0) > 0).length,
    },
    probation: {
      due: probations.filter((row) => row.probationDueOn <= today).length,
      soon: probations.filter((row) => row.probationDueOn > today).length,
      over30: probations.filter((row) => daysBetween(row.probationDueOn, today) > 30)
        .length,
    },
    monthly: Array.from({ length: 12 }, (_, index) => {
      const month = shiftMonth(lastMonth, index - 11)
      return {
        label: monthLabel(month),
        joined: joined.filter(({ on }) => on.startsWith(month)).length,
        left: left.filter(({ on }) => on.startsWith(month)).length,
      }
    }),
    tables: {
      joined: movementTable(joinedNow, "Joined on", "New or rejoined"),
      left: movementTable(leftNow, "Last working day", "How they left"),
      onTarget: {
        columns: ["Vacancy", "Department", "Joined by", "Target date", "Joined on", "Result"],
        rows: filledNow.map((job) => {
          const late = daysBetween(job.targetDate, job.joinedOn)
          return [
            `${job.jobNumber} · ${job.title}`,
            job.department ?? unrecorded,
            [job.employeeName, job.employeeCode].filter(Boolean).join(" · ") || "—",
            formatIstDate(job.targetDate),
            formatIstDate(job.joinedOn),
            late > 0 ? `${late} ${late === 1 ? "day" : "days"} late` : "In time",
          ]
        }),
      } satisfies HrTable,
      open: {
        columns: ["Vacancy", "Department", "Posted on", "Target date", "Days late", "Status"],
        rows: open.map((job) => [
          `${job.jobNumber} · ${job.title}`,
          job.department ?? unrecorded,
          formatIstDate(job.postDate),
          job.targetDate ? formatIstDate(job.targetDate) : "Not set",
          Math.max(0, job.late ?? 0),
          job.status === "Closed" ? "Selected, waiting to join" : job.status,
        ]),
      } satisfies HrTable,
      probation: {
        columns: ["Employee code", "Name", "Department", "Designation", "Joined on", "Probation ends", "Days late"],
        rows: probations.map((row) => [
          row.employeeCode ?? "—",
          row.employeeName,
          row.department ?? unrecorded,
          row.designation ?? unrecorded,
          row.joinedOn ? formatIstDate(row.joinedOn) : "—",
          formatIstDate(row.probationDueOn),
          Math.max(0, daysBetween(row.probationDueOn, today)),
        ]),
      } satisfies HrTable,
      departments: {
        columns: ["Department", "Working", "Vacant posts", "Joined", "Left"],
        rows: departments
          .filter(inDepartment)
          .map((department) => [
            department,
            people(working.filter((row) => (row.department ?? unrecorded) === department)),
            posts.find((row) => row.department === department)?.vacant ?? 0,
            inOne(joinedNow, department),
            inOne(leftNow, department),
          ])
          .filter((row) => row.slice(1).some(Boolean))
          .sort((a, b) => Number(b[1]) - Number(a[1])),
      } satisfies HrTable,
    },
  }
}

export type HrDashboardData = ReturnType<typeof hrDashboardData>
