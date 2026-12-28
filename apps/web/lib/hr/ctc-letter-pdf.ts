import { salarySplitParts, type SalarySlip } from "@workspace/db"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { istDateValue } from "@/lib/date-time"

import { createEmploymentLetterPdf, LETTER_BODY_WIDTH, LETTER_GREEN, LETTER_LEFT, LETTER_WIDTH } from "./employment-letter-layout"
import { annualCtc, bonusYear, monthLabel, rupees, splitSalary, userTypeLabel, type CtcInputs, type CtcSwitches } from "./payroll-rules"
import { rupeesInWords } from "./salary-slip-pdf"

type Amounts = { monthly: number; yearly: number }
type Line = Amounts & { label: string; remark?: string }

const line = (label: string, yearly: number, remark = ""): Line => ({ label, yearly, monthly: Math.round(yearly / 12 * 100) / 100, remark })
/** Adds the amounts as printed, so every column adds up on paper. */
const total = (lines: readonly Amounts[]): Amounts => ({
  monthly: Math.round(lines.reduce((sum, { monthly }) => sum + monthly, 0) * 100) / 100,
  yearly: Math.round(lines.reduce((sum, { yearly }) => sum + yearly, 0) * 100) / 100,
})
const plain = (value: number) => value.toLocaleString("en-IN")

/** Yearly CTC letter from the slip the CTC is based on (April, or the joining month), in the CTC structure format HR supplied. */
export async function buildCtcLetterPdf(slip: SalarySlip, cover: CtcSwitches & { accommodation: boolean }, rates: CtcInputs) {
  const { doc, addPage, finish } = await createEmploymentLetterPdf("ctc", slip.employeeName)
  const ctc = annualCtc(slip, cover, rates)
  const year = bonusYear(slip.month)
  const staff = slip.userType === "Employee"

  // Same split as the slip this CTC is based on.
  const earnings = splitSalary(ctc.monthlyGross, slip.salarySplit ?? rates).map(({ key, amount }): Line =>
    ({ label: salarySplitParts.find((part) => part.key === key)!.label, monthly: amount, yearly: Math.round(amount * 1200) / 100 }))
  const payments = [
    line("Bonus (8.33%)", ctc.bonus, staff ? "Paid with March salary" : "March, 180 present days"),
    line("Leave Encashment", ctc.leaveEncashment, staff ? `${plain(rates.leaveEncashmentDays)} days a year` : ""),
    line("Yearly Trip", ctc.trip),
  ]
  const costs = [
    line("PF Employer Contribution", ctc.employerPf, cover.pf ? `${plain(rates.employerPfPercent)}%, with pension` : ""),
    line("PF Insurance (EDLI) and Admin", ctc.pfEdliAndAdmin),
    line("ESIC Employer Contribution", ctc.employerEsic),
    line("Uniform", ctc.uniform),
    line("Meal Subsidy", ctc.mealSubsidy, ctc.mealSubsidy ? `Rs. ${plain(rates.mealCostPerPlate - rates.mealPricePerPlate)} per plate` : ""),
    line("Accommodation", ctc.accommodation),
  ]
  const [gross, otherPayments, otherCosts] = [total(earnings), total(payments), total(costs)]
  const ctcTotal = total([gross, otherPayments, otherCosts])

  addPage()
  doc.font("title").fontSize(20).fillColor(LETTER_GREEN).text("CTC STRUCTURE", 0, 102, { width: LETTER_WIDTH, align: "center" })
  doc.font("medium").fontSize(10.5).text(`Financial Year ${year.label}`, 0, 127, { width: LETTER_WIDTH, align: "center" })
  doc.font("regular").fontSize(9).fillColor("#000000")
    .text(formatCalendarDate(istDateValue()), LETTER_LEFT, 128, { width: LETTER_BODY_WIDTH, align: "right" })

  const columns = [188, 82, 88, LETTER_BODY_WIDTH - 358]
  const rowHeight = 16.5
  const shade = "#E8F1EC"
  let y = 146
  doc.lineWidth(0.5).strokeColor("#B5C9BF")
  const row = (values: readonly string[], widths: readonly number[], style: { fill?: string; color?: string; bold?: boolean; align?: "center" } = {}) => {
    if (style.fill) doc.rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, rowHeight).fill(style.fill)
    let x = LETTER_LEFT
    values.forEach((value, index) => {
      doc.rect(x, y, widths[index]!, rowHeight).stroke()
      const amount = widths === columns && (index === 1 || index === 2)
      doc.font(style.bold ? "medium" : "regular").fontSize(widths === columns && index === 3 ? 8 : 9).fillColor(style.color ?? "#000000")
        .text(value, x + 6, y + 2.8, { width: widths[index]! - 12, height: 12, ellipsis: true, align: style.align ?? (amount ? "right" : "left") })
      x += widths[index]!
    })
    y += rowHeight
  }
  const money = (value: number) => value ? rupees(value) : "-"
  const section = (title: string) => row([title], [LETTER_BODY_WIDTH], { fill: shade, color: LETTER_GREEN, bold: true, align: "center" })
  const lines = (items: readonly Line[]) => items.forEach((item) => row([item.label, money(item.monthly), money(item.yearly), item.remark ?? ""], columns))
  const subtotal = (label: string, amounts: Amounts) => row([label, money(amounts.monthly), money(amounts.yearly), ""], columns, { fill: shade, bold: true })

  const facts = [90, LETTER_BODY_WIDTH / 2 - 90, 90, LETTER_BODY_WIDTH / 2 - 90]
  row(["Name", slip.employeeName, "Employee Code", slip.employeeCode], facts)
  row(["Designation", slip.designation ?? "-", "Department", slip.department ?? "-"], facts)
  row(["Type", userTypeLabel(slip.userType), "PF Option Availed", cover.pf ? "Yes" : "No"], facts)
  row(["Salary Description", "Monthly (Rs.)", "Yearly (Rs.)", "Remarks"], columns, { fill: LETTER_GREEN, color: "#FFFFFF", bold: true })
  subtotal("Gross Salary", gross)
  subtotal("CTC", ctcTotal)
  section("Earnings")
  lines(earnings)
  subtotal("A. Gross Salary", gross)
  section("Other Employer Payments")
  lines(payments)
  subtotal("B. Other Payments", otherPayments)
  section("Employer Cost Contributions")
  lines(costs)
  subtotal("C. Other Cost to Employer", otherCosts)
  row(["D. Total CTC (A+B+C)", money(ctcTotal.monthly), money(ctcTotal.yearly), ""], columns, { fill: LETTER_GREEN, color: "#FFFFFF", bold: true })

  doc.font("medium").fontSize(9).fillColor("#000000")
    .text(`Yearly CTC in words: Rupees ${rupeesInWords(ctcTotal.yearly)} Only`, LETTER_LEFT, y + 6, { width: LETTER_BODY_WIDTH })
  doc.font("regular").fontSize(8).fillColor("#555555")
    .text(`Based on the gross salary of ${monthLabel(slip.month)}. Items paid once a year are shown monthly as one twelfth. Bonus and leave are paid as per company rules, and deductions are as per law.`,
      LETTER_LEFT, doc.y + 2, { width: LETTER_BODY_WIDTH })
  doc.font("medium").fontSize(9.5).fillColor("#000000")
    .text("For Mayank Raw Mint Pvt. Ltd.", LETTER_LEFT, 676, { width: LETTER_BODY_WIDTH })
    .text("Authorised Signatory", LETTER_LEFT, 717, { width: LETTER_BODY_WIDTH })
  return finish()
}
