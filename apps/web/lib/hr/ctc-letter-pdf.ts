import { salarySplitParts, type SalarySlip } from "@workspace/db"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { istDateValue } from "@/lib/date-time"

import { createEmploymentLetterPdf, LETTER_BODY_WIDTH, LETTER_GREEN, LETTER_LEFT, LETTER_WIDTH } from "./employment-letter-layout"
import { annualCtc, bonusYear, monthLabel, rupees, splitSalary, type CtcInputs, type CtcSwitches } from "./payroll-rules"
import { rupeesInWords } from "./salary-slip-pdf"

/** Yearly CTC letter from the slip the CTC is based on (April, or the joining month). */
export async function buildCtcLetterPdf(slip: SalarySlip, cover: CtcSwitches & { accommodation: boolean }, rates: CtcInputs) {
  const { doc, addPage, finish } = await createEmploymentLetterPdf("ctc", slip.employeeName)
  const ctc = annualCtc(slip, cover, rates)
  const mealShare = (rates.mealCostPerPlate - rates.mealPricePerPlate).toLocaleString("en-IN")
  const year = bonusYear(slip.month)
  const staff = slip.userType === "Employee"

  const text = (value: string, y: number, bold = false) => {
    doc.font(bold ? "medium" : "regular").fontSize(10).fillColor("#000000")
      .text(value, LETTER_LEFT, y, { width: LETTER_BODY_WIDTH, lineGap: 1.5 })
    return doc.y
  }

  addPage()
  doc.font("title").fontSize(24).fillColor(LETTER_GREEN)
    .text("CTC LETTER", 0, 108, { width: LETTER_WIDTH, align: "center" })
  doc.font("medium").fontSize(12)
    .text(`Financial Year ${year.label}`, 0, 140, { width: LETTER_WIDTH, align: "center" })
  doc.font("medium").fontSize(10).fillColor("#000000")
    .text(formatCalendarDate(istDateValue()), LETTER_LEFT, 168, { width: LETTER_BODY_WIDTH, align: "right" })
  text("To,", 168)
  text(slip.employeeName, 184, true)
  text(`Employee Code: ${slip.employeeCode}`, 200)
  let y = text([slip.designation, slip.department].filter(Boolean).join(", ") || " ", 216)
  y = text(`Subject: Cost to Company (CTC) for ${year.label}`, y + 10, true)
  y = text(`Dear ${slip.employeeName},`, y + 8)
  y = text(
    `Your yearly Cost to Company at Mayank Raw Mint Pvt. Ltd. for April ${year.fromMonth.slice(0, 4)} to March ${year.toMonth.slice(0, 4)}, ` +
    `based on your gross salary from ${monthLabel(slip.month)}, is as follows:`,
    y + 8,
  )

  // Same split as the slip this CTC is based on.
  const grossLabel = "Gross Salary (total of above)"
  const salaryParts = splitSalary(ctc.monthlyGross, slip.salarySplit ?? rates).map(({ key, amount }): [string, number, number] =>
    [salarySplitParts.find((part) => part.key === key)!.label, amount, amount * 12])
  const rows: Array<[string, number | null, number]> = [
    ...salaryParts,
    [grossLabel, ctc.monthlyGross, ctc.yearlySalary],
    ...([["Company Contribution to PF", ctc.employerPf], ["PF Insurance (EDLI) and Admin Charges", ctc.pfEdliAndAdmin], ["Company Contribution to ESIC", ctc.employerEsic]] as const)
      .filter(([, yearly]) => yearly > 0)
      .map(([label, yearly]): [string, number, number] => [label, yearly / 12, yearly]),
    ["Bonus (8.33% of yearly salary)", null, ctc.bonus],
    ...(([
      [`Leave Encashment (${rates.leaveEncashmentDays.toLocaleString("en-IN")} days)`, null, ctc.leaveEncashment],
      ["Yearly Trip", null, ctc.trip],
    ] as Array<[string, null, number]>).filter(([, , yearly]) => yearly > 0)),
    ...(ctc.mealSubsidy > 0 ? [[`Meal Subsidy (Rs. ${mealShare} per plate)`, ctc.mealSubsidy / 12, ctc.mealSubsidy] as [string, number, number]] : []),
    ...(ctc.uniform > 0 ? [["Uniform", null, ctc.uniform] as [string, null, number]] : []),
    ...(ctc.accommodation > 0 ? [["Accommodation", ctc.accommodation / 12, ctc.accommodation] as [string, number, number]] : []),
  ]
  const columns = [LETTER_BODY_WIDTH - 220, 110, 110]
  const rowHeight = 15.5
  const cells = (values: string[], rowY: number, font: "regular" | "medium", color = "#000000") => {
    let x = LETTER_LEFT
    values.forEach((value, index) => {
      doc.font(font).fontSize(9.5).fillColor(color)
        .text(value, x + 8, rowY + 2, { width: columns[index]! - 16, align: index ? "right" : "left", lineBreak: false })
      x += columns[index]!
    })
  }
  y += 8
  doc.fillColor(LETTER_GREEN).rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, rowHeight).fill()
  cells(["Component", "Monthly (Rs.)", "Yearly (Rs.)"], y, "medium", "#FFFFFF")
  y += rowHeight
  for (const [label, monthly, yearly] of rows) {
    if (label === grossLabel) doc.fillColor("#E8F1EC").rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, rowHeight).fill()
    cells([label, monthly === null ? "—" : rupees(monthly), rupees(yearly)], y, label === grossLabel ? "medium" : "regular")
    doc.lineWidth(0.5).strokeColor("#B5C9BF").moveTo(LETTER_LEFT, y + rowHeight).lineTo(LETTER_LEFT + LETTER_BODY_WIDTH, y + rowHeight).stroke()
    y += rowHeight
  }
  doc.fillColor("#E8F1EC").rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, rowHeight + 2).fill()
  cells(["Total Yearly CTC", "", rupees(ctc.total)], y + 1, "medium")
  doc.lineWidth(0.75).strokeColor("#B5C9BF").rect(LETTER_LEFT, y - rows.length * rowHeight - rowHeight, LETTER_BODY_WIDTH, (rows.length + 1) * rowHeight + rowHeight + 2).stroke()
  y += rowHeight + 10

  y = text(`In words: Rupees ${rupeesInWords(ctc.total)} Only`, y, true)
  y = text(
    staff
      ? "Bonus is paid with the March salary, or with the last salary on leaving, as per company rules. Statutory deductions from salary are as per law."
      : "Bonus is paid with the March salary to workers with at least 180 present days in the year, as per company rules. Statutory deductions from salary are as per law.",
    y + 8,
  )
  // Even the longest letter (every line filled) must leave room to sign above the footer.
  const signY = Math.max(y + 12, 640)
  text("For Mayank Raw Mint Pvt. Ltd.", signY, true)
  text("Authorised Signatory", Math.max(signY + 48, 700), true)
  return finish()
}
