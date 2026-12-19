import { requireCapability } from "@/lib/auth/require-capability"
import { companyCalendarTemplate } from "@/lib/hr/company-calendar-sheet"
import { xlsxResponse } from "@/lib/xlsx-response"

export async function GET() {
  await requireCapability("hr.calendar.manage", "/account/calendar")
  return xlsxResponse(companyCalendarTemplate(), "company-calendar-template.xlsx")
}
