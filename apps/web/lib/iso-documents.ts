export const measuringInstrumentRegister = {
  title: "Measuring Instrument Register",
  number: "MRMPL/ISO/REG/001",
  href: "/iso-document/measuring-instruments",
} as const

/** Opens with the former Costing > Drawing History permissions. */
export const masterListOfDrawings = {
  title: "Master List of Drawings",
  number: "MRM-QA-003",
  href: "/iso-document/master-list-of-drawings",
} as const

export const rawMaterialSampleList = {
  title: "Raw Material Sample List",
  number: "MRM-QA-012",
  href: "/iso-document/raw-material-samples",
} as const

export const machineMaintenanceRegister = {
  title: "Maintenance Register",
  href: "/iso-document/machine-maintenance-register",
} as const

export const machineMaintenancePlan = {
  title: "Maintenance Plan",
  href: "/iso-document/machine-maintenance-plan",
} as const

// Letter registers open for anyone who can open these HR pages.
export const offerLetterRegister = {
  title: "Offer Letter Register",
  href: "/iso-document/offer-letters",
  hrHrefs: ["/hr?panel=employeeMasterPanel", "/hr?panel=interviewWorkspacePanel"],
} as const

export const appointmentLetterRegister = {
  title: "Appointment Letter Register",
  href: "/iso-document/appointment-letters",
  hrHrefs: ["/hr?panel=employeeMasterPanel"],
} as const

export function canOpenLetterRegister(
  register: { hrHrefs: readonly string[] },
  hrHrefs: readonly string[]
) {
  return register.hrHrefs.some((href) => hrHrefs.includes(href))
}

/** Any HOD asks for a document; Design & Engineering makes it. */
export const documentRequests = {
  title: "Document Requests",
  href: "/iso-document/document-requests",
} as const

export const calibrationPlan = {
  title: "Calibration Plan",
  href: "/iso-document/calibration-plan",
} as const

export function isMeasuringInstrumentCategory(category: string) {
  return /^measuring instruments?$/i.test(category.trim().replace(/\s+/g, " "))
}
