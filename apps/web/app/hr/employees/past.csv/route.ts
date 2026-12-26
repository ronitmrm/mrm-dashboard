import { createEmployeeDataRepository, createRecruitmentRepository } from "@workspace/db"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { masterCapability } from "@/lib/auth/master-capabilities"
import { requireCapability } from "@/lib/auth/require-capability"
import { masterCsvResponse } from "@/lib/master-data-csv"
import { pastEmploymentCsvColumns, pastEmploymentCsvRow } from "@/lib/past-employment-csv"

export const dynamic = "force-dynamic"

export async function GET() {
  await requireCapability(masterCapability("employee_assignments", "read"), "/hr?panel=employeeAssignmentHistoryPanel")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const employeeData = createEmployeeDataRepository({ connectionString })
  try {
    const rows = await employeeData.listPastEmployment(await recruitment.organizationIdForCode("MRMPL"))
    const response = masterCsvResponse(rows.map(pastEmploymentCsvRow), "past-employment.csv", pastEmploymentCsvColumns)
    response.headers.set("Cache-Control", "private, no-store")
    return response
  } finally {
    await Promise.all([recruitment.close(), employeeData.close()])
  }
}
