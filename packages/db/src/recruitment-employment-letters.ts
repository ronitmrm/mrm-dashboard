export const employmentLetterTypes = [
  "offer",
  "appointment",
  "experience",
  "relieving",
  "increment",
] as const
export type EmploymentLetterType = (typeof employmentLetterTypes)[number]

export type EmploymentLetterIdentity = {
  combinedPosts?: true
  department: string
  designation: string
  employeeCode: string | null
  employeeName: string
  joiningDate: string
  lastWorkingDate?: string | null
}

type Signatory = { signatoryDesignation: string; signatoryName: string }
export type OfferLetterDetails = Signatory & {
  dutyStartTime: string
  dutyEndTime: string
  salaryAfterProbationMinimum: number
  salaryAfterProbationMaximum: number
  payPeriod: "day" | "month"
  postalAddress: string
  probationLength: number
  probationUnit: "days" | "months"
}
export type AppointmentLetterDetails = Signatory & {
  confirmationEffectiveDate: string
  dutyStartTime: string
  dutyEndTime: string
  grossMonthlySalary: number
  minimumWeeklyHours: number
  postalAddress: string
  probationCompletedOn: string
  probationLength: number
  probationUnit: "days" | "months"
  reportsTo: string
  workLocation: string
}
export type ExperienceLetterDetails = Signatory & {
  keyResponsibilities: string
  pronouns: "he-him" | "she-her" | "they-them"
  title: "Mr." | "Ms." | "Mx."
  workLocation: string
}
export type RelievingLetterDetails = Signatory & {
  probationEndedOn: string
  title: "Mr." | "Ms." | "Mx."
}

// Increments are only given in April, so the letter carries the April year.
export type IncrementLetterDetails = Signatory & {
  // Optional promise of a yearly percentage increase over the following Aprils.
  annualIncrement?: { percent: number; years: number } | null
  currentGrossMonthlySalary: number
  effectiveYear: number
  postalAddress: string
  revisedGrossMonthlySalary: number
}

type BaseRequest = {
  identity: EmploymentLetterIdentity
  issuedOn: string
  ordinal: number
}
export type EmploymentLetterRequest =
  | (BaseRequest & {
      applicationStatus: string
      details: OfferLetterDetails
      salary: number
      type: "offer"
      willingToJoin: boolean
    })
  | (BaseRequest & {
      details: AppointmentLetterDetails
      postStatus: string
      type: "appointment"
    })
  | (BaseRequest & {
      details: ExperienceLetterDetails
      exitType: string | null
      type: "experience"
    })
  | (BaseRequest & {
      details: RelievingLetterDetails
      exitType: string | null
      type: "relieving"
    })
  | (BaseRequest & {
      details: IncrementLetterDetails
      postStatus: string
      type: "increment"
    })
export type PreparedEmploymentLetter<
  Request extends EmploymentLetterRequest = EmploymentLetterRequest,
> = Request & { reference: string }
type OfferLetterRequest = Extract<EmploymentLetterRequest, { type: "offer" }>
type AppointmentLetterRequest = Extract<
  EmploymentLetterRequest,
  { type: "appointment" }
>
type ExperienceLetterRequest = Extract<
  EmploymentLetterRequest,
  { type: "experience" }
>
type RelievingLetterRequest = Extract<
  EmploymentLetterRequest,
  { type: "relieving" }
>
type IncrementLetterRequest = Extract<
  EmploymentLetterRequest,
  { type: "increment" }
>

function text(value: string, label: string) {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}

function positive(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${label} must be greater than zero.`)
  return value
}

function time(value: string, label: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw new Error(`${label} must be a valid time.`)
  return value
}

function date(value: string, label: string) {
  const normalized = value.trim()
  const parsed = new Date(`${normalized}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(normalized) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== normalized
  )
    throw new Error(`${label} is required.`)
  return normalized
}

function reference(
  type: EmploymentLetterType,
  issuedOn: string,
  ordinal: number
) {
  const year = Number(issuedOn.slice(0, 4))
  const start = Number(issuedOn.slice(5, 7)) >= 4 ? year : year - 1
  const code = ({ offer: "OL", appointment: "AL", experience: "EL", relieving: "RL", increment: "IL" } as const)[type]
  return `MRMPL-HR-${start}${String(start + 1).slice(-2)}-${code}-${ordinal}`
}

function identity(value: EmploymentLetterIdentity) {
  return {
    ...(value.combinedPosts ? { combinedPosts: true as const } : {}),
    department: text(value.department, "Department"),
    designation: text(value.designation, "Designation"),
    employeeCode: value.employeeCode?.trim() || null,
    employeeName: text(value.employeeName, "Employee name"),
    joiningDate: date(value.joiningDate, "Joining date"),
    lastWorkingDate: value.lastWorkingDate
      ? date(value.lastWorkingDate, "Last Working Date")
      : null,
  }
}

const experienceLetterExits = new Set(["Resigned", "Left Without Process", "Probation Not Confirmed"])

export function prepareEmploymentLetter(
  request: OfferLetterRequest
): PreparedEmploymentLetter<OfferLetterRequest>
export function prepareEmploymentLetter(
  request: AppointmentLetterRequest
): PreparedEmploymentLetter<AppointmentLetterRequest>
export function prepareEmploymentLetter(
  request: ExperienceLetterRequest
): PreparedEmploymentLetter<ExperienceLetterRequest>
export function prepareEmploymentLetter(
  request: RelievingLetterRequest
): PreparedEmploymentLetter<RelievingLetterRequest>
export function prepareEmploymentLetter(
  request: IncrementLetterRequest
): PreparedEmploymentLetter<IncrementLetterRequest>
export function prepareEmploymentLetter(
  request: EmploymentLetterRequest
): PreparedEmploymentLetter
export function prepareEmploymentLetter(
  request: EmploymentLetterRequest
): PreparedEmploymentLetter {
  const issuedOn = date(request.issuedOn, "Issue date")
  const ordinal = positive(request.ordinal, "Letter number")
  const person = identity(request.identity)
  const signer = {
    signatoryDesignation: text(
      request.details.signatoryDesignation,
      "Signatory designation"
    ),
    signatoryName: text(request.details.signatoryName, "Signatory name"),
  }
  const letterReference = reference(request.type, issuedOn, ordinal)
  if (request.type === "offer") {
    if (request.applicationStatus !== "Approved" || !request.willingToJoin)
      throw new Error(
        "An Offer Letter requires an approved candidate who is willing to join."
      )
    const minimum = positive(
      request.details.salaryAfterProbationMinimum,
      "Minimum salary after probation"
    )
    const maximum = positive(
      request.details.salaryAfterProbationMaximum,
      "Maximum salary after probation"
    )
    if (maximum < minimum)
      throw new Error(
        "Maximum salary after probation must be at least the minimum salary."
      )
    return {
      ...request,
      details: {
        ...request.details,
        ...signer,
        dutyStartTime: time(request.details.dutyStartTime, "Duty start time"),
        dutyEndTime: time(request.details.dutyEndTime, "Duty end time"),
        salaryAfterProbationMinimum: minimum,
        salaryAfterProbationMaximum: maximum,
        postalAddress: text(request.details.postalAddress, "Postal address"),
        probationLength: positive(
          request.details.probationLength,
          "Probation period"
        ),
      },
      identity: { ...person, employeeCode: null },
      issuedOn,
      reference: letterReference,
      salary: positive(request.salary, "Salary"),
    }
  }
  if (request.type === "appointment") {
    if (request.postStatus !== "Occupied")
      throw new Error(
        "An Appointment Letter requires an employee who has joined."
      )
    const probationCompletedOn = date(
      request.details.probationCompletedOn,
      "Probation completion date"
    )
    if (probationCompletedOn > issuedOn)
      throw new Error(
        "Probation must be completed before issuing an Appointment Letter."
      )
    if (
      request.details.probationUnit !== "days" &&
      request.details.probationUnit !== "months"
    )
      throw new Error("Probation unit must be days or months.")
    return {
      ...request,
      details: {
        ...request.details,
        ...signer,
        confirmationEffectiveDate: date(
          request.details.confirmationEffectiveDate,
          "Confirmation effective date"
        ),
        dutyStartTime: time(request.details.dutyStartTime, "Duty start time"),
        dutyEndTime: time(request.details.dutyEndTime, "Duty end time"),
        grossMonthlySalary: positive(
          request.details.grossMonthlySalary,
          "Gross monthly salary"
        ),
        minimumWeeklyHours: positive(
          request.details.minimumWeeklyHours,
          "Minimum weekly working hours"
        ),
        postalAddress: text(request.details.postalAddress, "Postal address"),
        probationCompletedOn,
        probationLength: positive(
          request.details.probationLength,
          "Probation period"
        ),
        reportsTo: text(request.details.reportsTo, "Reports to"),
        workLocation: text(request.details.workLocation, "Work location"),
      },
      identity: person,
      issuedOn,
      reference: letterReference,
    }
  }
  if (request.type === "relieving") {
    if (request.exitType !== "Probation Not Confirmed" || !person.lastWorkingDate)
      throw new Error(
        "A Relieving Letter requires an employee relieved with a last working date."
      )
    return {
      ...request,
      details: {
        ...request.details,
        ...signer,
        probationEndedOn: date(
          request.details.probationEndedOn,
          "Probation end date"
        ),
      },
      identity: person,
      issuedOn,
      reference: letterReference,
    }
  }
  if (request.type === "increment") {
    if (request.postStatus !== "Occupied")
      throw new Error("An Increment Letter requires a current employee.")
    const effectiveYear = request.details.effectiveYear
    if (!Number.isInteger(effectiveYear) || effectiveYear < 2000 || effectiveYear > 2100)
      throw new Error("Increment year must be a valid year.")
    const current = positive(
      request.details.currentGrossMonthlySalary,
      "Current gross monthly salary"
    )
    const revised = positive(
      request.details.revisedGrossMonthlySalary,
      "Revised gross monthly salary"
    )
    if (revised <= current)
      throw new Error("Revised salary must be more than the current salary.")
    const annual = request.details.annualIncrement
    if (annual) {
      if (!Number.isFinite(annual.percent) || annual.percent <= 0 || annual.percent > 100)
        throw new Error("Yearly increase must be more than 0% and at most 100%.")
      if (!Number.isInteger(annual.years) || annual.years < 1 || annual.years > 10)
        throw new Error("Enter the number of years (1 to 10) for the yearly increase.")
    }
    return {
      ...request,
      details: {
        ...request.details,
        ...signer,
        annualIncrement: annual ?? null,
        currentGrossMonthlySalary: current,
        effectiveYear,
        postalAddress: text(request.details.postalAddress, "Postal address"),
        revisedGrossMonthlySalary: revised,
      },
      identity: person,
      issuedOn,
      reference: letterReference,
    }
  }
  if (!request.exitType || !experienceLetterExits.has(request.exitType))
    throw new Error("An Experience Letter requires a resigned employee.")
  if (!person.lastWorkingDate || person.lastWorkingDate > issuedOn)
    throw new Error(
      "Last Working Date must be reached before issuing an Experience Letter."
    )
  return {
    ...request,
    details: {
      ...request.details,
      ...signer,
      keyResponsibilities: text(
        request.details.keyResponsibilities,
        "Key responsibilities"
      ),
      workLocation: text(request.details.workLocation, "Work location"),
    },
    identity: person,
    issuedOn,
    reference: letterReference,
  }
}
