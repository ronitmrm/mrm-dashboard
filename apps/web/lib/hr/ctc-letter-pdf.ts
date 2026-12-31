import { salarySplitParts, type SalarySlip } from "@workspace/db"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { istDateValue } from "@/lib/date-time"

import { createEmploymentLetterPdf, LETTER_GREEN } from "./employment-letter-layout"
import { annualCtc, bonusYear, monthLabel, rupees, splitSalary, userTypeLabel, type CtcInputs, type CtcSwitches } from "./payroll-rules"
import { drawSlipDetails, drawSlipPage, rupeesInWords, SLIP_LEFT, SLIP_RIGHT } from "./salary-slip-pdf"

type Amounts = { monthly: number; yearly: number }
type Line = Amounts & { label: string; remark?: string }

const line = (label: string, yearly: number, remark = ""): Line => ({ label, yearly, monthly: Math.round(yearly / 12 * 100) / 100, remark })
/** Adds the amounts as printed, so every column adds up on paper. */
const total = (lines: readonly Amounts[]): Amounts => ({
  monthly: Math.round(lines.reduce((sum, { monthly }) => sum + monthly, 0) * 100) / 100,
  yearly: Math.round(lines.reduce((sum, { yearly }) => sum + yearly, 0) * 100) / 100,
})
const plain = (value: number) => value.toLocaleString("en-IN")

/** Yearly CTC letter from the slip the CTC is based on (April, or the joining month): monthly and yearly for every line, in the look of the salary slip. */
export async function buildCtcLetterPdf(slip: SalarySlip, cover: CtcSwitches & { accommodation: boolean }, rates: CtcInputs) {
  const { doc, finish, header } = await createEmploymentLetterPdf("ctc", slip.employeeName)
  const ctc = annualCtc(slip, cover, rates)
  const year = bonusYear(slip.month)
  const staff = slip.userType === "Employee"

  // The split its month was finalised with, else the one saved now.
  const earnings = splitSalary(ctc.monthlyGross, slip.salarySplit ?? rates).map(({ key, amount }): Line =>
    ({ label: salarySplitParts.find((part) => part.key === key)!.label, monthly: amount, yearly: Math.round(amount * 1200) / 100 }))
  const payments = [
    line("Bonus (8.33%)", ctc.bonus, staff ? "Paid with March salary" : "March, 180 present days"),
    line("Leave Encashment", ctc.leaveEncashment, staff ? `${plain(rates.leaveEncashmentDays)} days a year` : ""),
    line("Yearly Trip", ctc.trip),
  ]
  const costs = [
    line("Employer EPS (Pension)", ctc.employerEps, cover.pf ? `${plain(rates.employerEpsPercent)}%` : ""),
    line("Employer EPF", ctc.employerEpf, cover.pf ? `${plain(rates.employerEpfPercent)}%` : ""),
    line("Employer EDLI and PF Admin", ctc.pfEdliAndAdmin, cover.pf ? `${plain(rates.edliPercent)}% + ${plain(rates.adminPercent)}%` : ""),
    line("Employer ESIC", ctc.employerEsic, ctc.employerEsic ? `${plain(rates.employerEsicPercent)}%` : ""),
    line("Uniform", ctc.uniform),
    line("Meal Subsidy", ctc.mealSubsidy, ctc.mealSubsidy ? `Rs. ${plain(rates.mealCostPerPlate - rates.mealPricePerPlate)} per plate` : ""),
    line("Accommodation", ctc.accommodation),
  ]
  const [gross, otherPayments, otherCosts] = [total(earnings), total(payments), total(costs)]
  const ctcTotal = total([gross, otherPayments, otherCosts])

  drawSlipPage(doc, header, `CTC for the Year ${year.label}`)
  drawSlipDetails(doc, [
    ["Employee Code", slip.employeeCode], ["Employee Name", slip.employeeName], ["Department", slip.department ?? "—"],
    ["Designation", slip.designation ?? "—"], ["D.O.J.", slip.figures.details?.joinedOn?.split("-").reverse().join("/") ?? "—"],
    ["Type", userTypeLabel(slip.userType)], ["PF Option Availed", cover.pf ? "Yes" : "No"], ["Based on Salary of", monthLabel(slip.month)],
    ["Letter Date", formatCalendarDate(istDateValue())],
  ], 203, 36)

  // One box per section: heading, lines and a green total, each with monthly and yearly
  const width = SLIP_RIGHT - SLIP_LEFT
  const money = (value: number) => value ? rupees(value) : "-"
  const cells = (y: number, amounts: readonly [string, string]) => {
    doc.text(amounts[0], SLIP_LEFT + 165, y, { width: 95, align: "right", lineBreak: false })
    doc.text(amounts[1], SLIP_LEFT + 265, y, { width: 95, align: "right", lineBreak: false })
  }
  const linePitch = 13.5
  let top = 279
  for (const { title, lines, label, sum } of [
    { title: "Earnings", lines: earnings, label: "A. Gross Salary", sum: gross },
    { title: "Other Payments", lines: payments, label: "B. Other Payments", sum: otherPayments },
    { title: "Employer Contributions", lines: costs, label: "C. Other Cost to Company", sum: otherCosts },
  ]) {
    const height = 25 + lines.length * linePitch + 23
    doc.save()
    doc.roundedRect(SLIP_LEFT, top, width, height, 11).clip()
    doc.rect(SLIP_LEFT, top + height - 20, width, 20).fill(LETTER_GREEN)
    doc.restore()
    doc.lineWidth(2).strokeColor(LETTER_GREEN).roundedRect(SLIP_LEFT, top, width, height, 11).stroke()
    doc.font("medium").fontSize(11.5).fillColor(LETTER_GREEN).text(title, SLIP_LEFT + 16, top + 6, { lineBreak: false })
    doc.fontSize(8.5)
    cells(top + 9, ["Monthly (Rs.)", "Yearly (Rs.)"])
    lines.forEach((item, index) => {
      const y = top + 25 + index * linePitch
      doc.font("regular").fontSize(9.5).fillColor("#000000").text(item.label, SLIP_LEFT + 16, y, { width: 160, height: 12, ellipsis: true })
      doc.font("medium")
      cells(y, [money(item.monthly), money(item.yearly)])
      doc.font("regular").fontSize(8).fillColor("#555555").text(item.remark ?? "", SLIP_LEFT + 374, y + 1, { width: 98, lineBreak: false })
    })
    doc.font("medium").fontSize(10.5).fillColor("#FFFFFF").text(label, SLIP_LEFT + 16, top + height - 17, { lineBreak: false })
    cells(top + height - 17, [money(sum.monthly), money(sum.yearly)])
    top += height + 7
  }

  // Total CTC, like Net Salary on the slip
  const barHeight = 44
  const split = 218
  doc.save()
  doc.roundedRect(SLIP_LEFT - 4, top, width + 8, barHeight, barHeight / 2).clip()
  doc.roundedRect(split, top, SLIP_RIGHT - split + 40, barHeight, 16).fill(LETTER_GREEN)
  doc.restore()
  doc.lineWidth(2.5).strokeColor(LETTER_GREEN).roundedRect(SLIP_LEFT - 4, top, width + 8, barHeight, barHeight / 2).stroke()
  doc.font("medium").fontSize(16).fillColor(LETTER_GREEN).text("Total CTC", SLIP_LEFT, top + 7, { width: split - SLIP_LEFT, align: "center" })
  doc.font("regular").fontSize(8.5).text("A + B + C", SLIP_LEFT, top + 27, { width: split - SLIP_LEFT, align: "center" })
  const half = (SLIP_RIGHT - split) / 2
  for (const [index, [label, value]] of ([["Monthly", ctcTotal.monthly], ["Yearly", ctcTotal.yearly]] as const).entries()) {
    doc.font("regular").fontSize(8.5).fillColor("#FFFFFF").text(label, split + index * half, top + 6, { width: half, align: "center" })
    doc.font("medium").fontSize(15).text(`Rs. ${rupees(value)}`, split + index * half, top + 18, { width: half, align: "center" })
  }
  top += barHeight + 6

  doc.font("regular").fontSize(8.5).fillColor("#000000")
    .text(`Yearly CTC in words: Rupees ${rupeesInWords(ctcTotal.yearly)} Only`, SLIP_LEFT, top, { width, align: "center" })
  doc.fontSize(7.5).fillColor("#555555")
    .text("CTC is the total cost to the company. It is not the take-home salary. Items paid once a year are shown monthly as one twelfth.", SLIP_LEFT, top + 13, { width, align: "center" })
  doc.font("medium").fontSize(9).fillColor("#000000")
    .text("For Mayank Raw Mint Pvt. Ltd.", SLIP_LEFT, 731, { width, align: "right" })
    .text("Authorised Signatory", SLIP_LEFT, 772, { width, align: "right" })
  return finish()
}
