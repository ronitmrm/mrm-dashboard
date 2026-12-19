import { createPayrollRepository, createRecruitmentRepository } from "@workspace/db"
import * as XLSX from "xlsx"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { userTypeLabel } from "@/lib/hr/payroll-rules"
import { xlsxResponse } from "@/lib/xlsx-response"

/** What to pay each employee for one month: salary Net Pay plus any bonus the app added. */
export async function GET(request: Request) {
  await requireCapability("hr.payroll.read", "/hr/payroll")
  const month = new URL(request.url).searchParams.get("month") ?? ""
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Choose a valid month.", { status: 400 })
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    const slips = await payroll.listSlips(organizationId, { fromMonth: month, toMonth: month })
    const rows = slips.map((slip) => ({
      "Emp Code": slip.employeeCode,
      "Emp Name": slip.employeeName,
      Category: userTypeLabel(slip.userType),
      "Salary Net Pay": slip.figures.netPay,
      Bonus: slip.bonus,
      "Total to Pay": slip.figures.netPay + slip.bonus,
    }))
    rows.push({
      "Emp Code": "", "Emp Name": "TOTAL", Category: "",
      "Salary Net Pay": rows.reduce((total, row) => total + row["Salary Net Pay"], 0),
      Bonus: rows.reduce((total, row) => total + row.Bonus, 0),
      "Total to Pay": rows.reduce((total, row) => total + row["Total to Pay"], 0),
    })
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "Payment List")
    return xlsxResponse(workbook, `salary-payment-list-${month}.xlsx`)
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
}
