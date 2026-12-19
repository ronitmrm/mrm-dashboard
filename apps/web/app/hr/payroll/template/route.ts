import { requireCapability } from "@/lib/auth/require-capability"
import { salarySheetTemplate } from "@/lib/hr/payroll-sheet"
import { xlsxResponse } from "@/lib/xlsx-response"

export async function GET() {
  await requireCapability("hr.payroll.read", "/hr/payroll")
  return xlsxResponse(salarySheetTemplate(), "salary-sheet-template.xlsx")
}
