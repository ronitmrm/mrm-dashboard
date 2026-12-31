import type {
  HrNotJoinedRow,
  HrPostWithoutHiringRow,
  HrSalaryTotalsRow,
  HrVacancyRow,
  RecruitmentEmployeeAssignmentRow,
} from "@workspace/db"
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
  "hr-dashboard-no-hiring": [
    "Vacant posts with no hiring started",
    "Empty approved posts with no open vacancy, longest empty first.",
  ],
  "hr-dashboard-not-joined": [
    "Selected but did not join",
    "Selected people who refused the offer or did not come on the joining day.",
  ],
  "hr-dashboard-monthly": [
    "Joined and left, month by month",
    "People who joined and left in each of the last 12 months.",
  ],
  "hr-dashboard-reasons": [
    "Why people left",
    "How people left, with the remark HR wrote.",
  ],
  "hr-dashboard-early": [
    "Left within 90 days of joining",
    "New people who left in their first 90 days.",
  ],
  "hr-dashboard-departments": [
    "Department-wise employees",
    "Working, vacant posts, joined and left in each department.",
  ],
  "hr-dashboard-service": [
    "How long people have worked here",
    "Working people by the time since they joined.",
  ],
  "hr-dashboard-gender": [
    "Men and women",
    "Working men and women in each department.",
  ],
  "hr-dashboard-attendance": [
    "Present and absent days",
    "Attendance from the uploaded salary sheets, by month and department.",
  ],
  "hr-dashboard-overtime": [
    "Overtime",
    "Overtime hours and amount from the uploaded salary sheets.",
  ],
  "hr-dashboard-salary-cost": [
    "Total salary cost",
    "Company salary cost from the uploaded salary sheets, by month and department.",
  ],
} as const

export type HrDashboardCardId = keyof typeof hrDashboardCards
export const hrDashboardCardIds = Object.keys(
  hrDashboardCards
) as HrDashboardCardId[]
export const hrDashboardHref = "/home/hr"
/** Everyone who may open Employee Data may open the HR dashboard. */
export const hrDashboardRequiredHref = "/hr?panel=employeeDataPanel"

/** Figures from the salary sheets also need access to Salary. */
export const hrDashboardSalaryHref = "/hr/payroll"
const salaryCards: readonly HrDashboardCardId[] = [
  "hr-dashboard-attendance",
  "hr-dashboard-overtime",
  "hr-dashboard-salary-cost",
]
export const canOpenHrDashboardCard = (
  id: HrDashboardCardId,
  hrHrefs: readonly string[]
) =>
  hrHrefs.includes(hrDashboardRequiredHref) &&
  (!salaryCards.includes(id) || hrHrefs.includes(hrDashboardSalaryHref))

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
const round1 = (value: number) => Math.round(value * 10) / 10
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
  | "exitNote"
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
  remark: string
}
type Cell = string | number
export type HrTable = { columns: string[]; rows: Cell[][] }

const unrecorded = "Not recorded"
const person = (row: Assignment) =>
  row.employeeCode?.trim().toUpperCase() || `name:${row.employeeName.trim().toUpperCase()}`
// A resigned post keeps its employee until replaced, so the last working day also ends it.
const leftOn = (row: Assignment) => row.endedOn ?? row.plannedEndOn ?? null
const distinct = (values: string[]) => [...new Set(values)]
// The words Assignment History uses.
const howLeft = (exitType: string | null) =>
  exitType === "Left Without Process"
    ? "Resigned Without Process"
    : (exitType ?? "Unspecified")
const earlyDays = 90
const serviceBands = [
  ["Under 6 months", 183],
  ["6 months to 1 year", 365],
  ["1 to 3 years", 1096],
  ["3 to 5 years", 1826],
  ["Over 5 years", Infinity],
] as const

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
      remark: row.exitNote?.trim() ?? "",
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
        add(left, row, end, howLeft(row.exitType))
    }
  }
  const newest = (a: Movement, b: Movement) => b.on.localeCompare(a.on)
  return {
    joined: [...joined.values()].sort(newest),
    left: [...left.values()].sort(newest),
  }
}

/** With EDLI and PF admin charges, which HR's sheet does not have. */
export type HrSalaryTotals = HrSalaryTotalsRow & { edliAndAdmin: number }

/** The uploaded salary sheets of the selected months, else of the latest month before them. */
function salaryData(
  totals: readonly HrSalaryTotals[],
  filters: HrDashboardFilters,
  lastMonth: string,
  inDepartment: (department: string | null) => boolean
) {
  const rows = totals.filter(({ department }) => inDepartment(department))
  const [from, to] = [filters.from.slice(0, 7), filters.to.slice(0, 7)]
  const uploaded = distinct(totals.map(({ month }) => month)).sort()
  const selected = uploaded.filter((month) => month >= from && month <= to)
  const latest = uploaded.filter((month) => month <= to).at(-1)
  const months = selected.length ? selected : latest ? [latest] : []
  const add = (all: readonly HrSalaryTotals[]) => {
    const sum = (key: Exclude<keyof HrSalaryTotals, "month" | "draft" | "department" | "codes">) =>
      all.reduce((total, row) => total + row[key], 0)
    const present = sum("presentDays")
    const absent = sum("absentDays")
    const gross = sum("grossEarning")
    const company = sum("employerPf") + sum("employerEsic") + sum("edliAndAdmin")
    const bonus = sum("bonus")
    return {
      people: new Set(all.flatMap(({ codes }) => codes)).size,
      present,
      absent,
      paidLeave: sum("paidLeave"),
      absentPercent: present + absent ? round1((100 * absent) / (present + absent)) : 0,
      overtimeHours: round1(sum("overtimeHours")),
      extraHours: round1(sum("extraHours")),
      overtimeAmount: Math.round(sum("overtimeAmount") + sum("extraHoursAmount")),
      gross: Math.round(gross),
      company: Math.round(company),
      bonus: Math.round(bonus),
      cost: Math.round(gross + company + bonus),
    }
  }
  const now = rows.filter(({ month }) => months.includes(month))
  const departments = distinct(now.map(({ department }) => department ?? unrecorded)).map(
    (department) => ({
      department,
      ...add(now.filter((row) => (row.department ?? unrecorded) === department)),
    })
  )
  type Totals = (typeof departments)[number]
  const table = (
    columns: string[],
    by: keyof Totals,
    cells: (row: Totals) => Cell[]
  ): HrTable => ({
    columns: ["Department", "People", ...columns],
    rows: [...departments]
      .sort((a, b) => Number(b[by]) - Number(a[by]))
      .map((row) => [row.department, row.people, ...cells(row)]),
  })
  return {
    /** Whether any salary sheet is in the software at all. */
    uploaded: uploaded.length > 0,
    label:
      months.length > 1
        ? `${monthLabel(months[0]!)} – ${monthLabel(months.at(-1)!)}`
        : months.map(monthLabel).join(""),
    drafts: distinct(now.filter(({ draft }) => draft).map(({ month }) => monthLabel(month))),
    total: add(now),
    monthly: uploaded
      .filter((month) => month <= lastMonth && month >= shiftMonth(lastMonth, -11))
      .map((month) => ({
        label: monthLabel(month),
        ...add(rows.filter((row) => row.month === month)),
      })),
    tables: {
      attendance: table(
        ["Present days", "Absent days", "Of which paid leave", "Absent %"],
        "absentPercent",
        (row) => [row.present, row.absent, row.paidLeave, row.absentPercent]
      ),
      overtime: table(
        ["Overtime hours", "Extra hours", "Amount (Rs)"],
        "overtimeAmount",
        (row) => [row.overtimeHours, row.extraHours, row.overtimeAmount]
      ),
      cost: table(
        ["Salary earned (Rs)", "Employer PF, EDLI, Admin and ESIC (Rs)", "Bonus (Rs)", "Total cost (Rs)"],
        "cost",
        (row) => [row.gross, row.company, row.bonus, row.cost]
      ),
    },
  }
}

export function hrDashboardData(
  {
    assignments,
    vacancies,
    posts,
    withoutHiring,
    notJoined,
    genders,
    salary,
  }: {
    assignments: readonly Assignment[]
    vacancies: readonly HrVacancyRow[]
    posts: readonly { department: string; vacant: number }[]
    withoutHiring: readonly HrPostWithoutHiringRow[]
    notJoined: readonly HrNotJoinedRow[]
    genders: readonly { code: string; gender: string }[]
    /** Null for someone without access to Salary. */
    salary: readonly HrSalaryTotals[] | null
  },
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

  // Service counts from the start of the present stay, so moving posts does not restart it.
  const stayStart = (key: string, on: string) =>
    movements.joined.find((row) => row.key === key && row.on <= on)?.on ?? null
  const year = left.filter(
    between(`${shiftMonth(lastMonth, -11)}-01`, monthEnd(lastMonth))
  )
  const early = (all: Movement[]) =>
    all.flatMap((row) => {
      const since = stayStart(row.key, row.on)
      const days = since ? daysBetween(since, row.on) : null
      return since && days !== null && days <= earlyDays ? [{ ...row, since, days }] : []
    })
  const earlyNow = early(leftNow)
  const reasonCount = (all: Movement[], reason: string) =>
    all.filter(({ note }) => note === reason).length

  const noHiring = withoutHiring.filter((row) => inDepartment(row.department))
  const refused = notJoined.filter((row) => inDepartment(row.department))

  const band = (key: string) => {
    const since = stayStart(key, today)
    if (!since) return unrecorded
    const days = daysBetween(since, today)
    return serviceBands.find(([, limit]) => days < limit)![0]
  }
  const genderOf = new Map(genders.map(({ code, gender }) => [code, gender]))
  const gender = (key: string) => {
    const value = genderOf.get(key) ?? ""
    return /^(m|male|man)$/.test(value)
      ? "Men"
      : /^(f|female|woman)$/.test(value)
        ? "Women"
        : value
          ? "Other"
          : unrecorded
  }
  /** Working people split into groups, in all and in each department. */
  const split = (names: readonly string[], group: (key: string) => string) => {
    const everyone = distinct(working.map(person))
    const groupOf = new Map(everyone.map((key) => [key, group(key)]))
    const count = (keys: string[], name: string) =>
      keys.filter((key) => groupOf.get(key) === name).length
    const shownNames = [
      ...names,
      ...["Other", unrecorded].filter((name) => count(everyone, name)),
    ]
    return {
      totals: shownNames.map((name) => ({ name, count: count(everyone, name) })),
      table: {
        columns: ["Department", ...shownNames],
        rows: departments
          .map((department) => ({
            department,
            keys: distinct(
              working
                .filter((row) => (row.department ?? unrecorded) === department)
                .map(person)
            ),
          }))
          .filter(({ keys }) => keys.length)
          .sort((a, b) => b.keys.length - a.keys.length)
          .map(({ department, keys }) => [
            department,
            ...shownNames.map((name) => count(keys, name)),
          ]),
      } satisfies HrTable,
    }
  }
  const service = split(serviceBands.map(([name]) => name), band)
  const menAndWomen = split(["Men", "Women"], gender)

  return {
    salary: salary && salaryData(salary, filters, lastMonth, inDepartment),
    service: service.totals,
    gender: menAndWomen.totals,
    noHiring: noHiring.length,
    notJoined: {
      now: refused.filter(selected).length,
      all: refused.length,
    },
    reasons: distinct(year.concat(leftNow).map(({ note }) => note))
      .map((name) => ({
        name,
        now: reasonCount(leftNow, name),
        year: reasonCount(year, name),
      }))
      .sort((a, b) => b.year - a.year),
    leftYear: year.length,
    early: { now: earlyNow.length, year: early(year).length },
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
      reasons: {
        columns: ["Employee code", "Name", "Department", "Last working day", "How they left", "Remark"],
        rows: leftNow.map((row) => [
          row.code,
          row.name,
          row.departments.join(", "),
          formatIstDate(row.on),
          row.note,
          row.remark || "—",
        ]),
      } satisfies HrTable,
      early: {
        columns: ["Employee code", "Name", "Department", "Joined on", "Last working day", "Days after joining", "How they left"],
        rows: earlyNow.map((row) => [
          row.code,
          row.name,
          row.departments.join(", "),
          formatIstDate(row.since),
          formatIstDate(row.on),
          row.days,
          row.note,
        ]),
      } satisfies HrTable,
      noHiring: {
        columns: ["Post", "Department", "Designation", "Empty since", "Days empty"],
        rows: noHiring.map((row) => [
          row.postCode,
          row.department,
          row.designation,
          row.vacantSince ? formatIstDate(row.vacantSince) : "Never filled",
          row.vacantSince ? Math.max(0, daysBetween(row.vacantSince, today)) : "—",
        ]),
      } satisfies HrTable,
      notJoined: {
        columns: ["Name", "Vacancy", "Department", "Joining date given", "What happened", "Recorded on", "Reason"],
        rows: refused.map((row) => [
          row.candidate,
          `${row.jobNumber} · ${row.title}`,
          row.department ?? unrecorded,
          row.joiningDate ? formatIstDate(row.joiningDate) : "—",
          row.declined ? "Refused the offer" : "Did not come",
          formatIstDate(row.on),
          row.reason?.trim() || "—",
        ]),
      } satisfies HrTable,
      service: service.table,
      gender: menAndWomen.table,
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
