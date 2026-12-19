import { salarySheetColumns, type SalarySlip } from "@workspace/db"

import { createEmploymentLetterPdf, LETTER_BODY_WIDTH, LETTER_GREEN, LETTER_LEFT, LETTER_WIDTH } from "./employment-letter-layout"
import { amountColumns, earnedSalary } from "./payroll-sheet"
import { bonusYear, monthLabel, rupees, userTypeLabel } from "./payroll-rules"

const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

function belowHundred(value: number) {
  return value < 20 ? ones[value]! : `${tens[Math.floor(value / 10)]} ${ones[value % 10]}`.trim()
}

/** Whole rupees in Indian words, e.g. 77057 → "Seventy Seven Thousand Fifty Seven". */
export function rupeesInWords(value: number) {
  let rest = Math.round(value)
  if (rest === 0) return "Zero"
  const parts: string[] = []
  for (const [size, name] of [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"], [100, "Hundred"]] as const) {
    const count = Math.floor(rest / size)
    if (count) parts.push(`${size === 10_000_000 ? rupeesInWords(count) : belowHundred(count)} ${name}`)
    rest %= size
  }
  if (rest) parts.push(belowHundred(rest))
  return parts.join(" ")
}

const columnLabel = (key: string) => salarySheetColumns.find((column) => column.key === key)?.label ?? key

export async function buildSalarySlipPdf(slip: SalarySlip) {
  const { doc, addPage, finish } = await createEmploymentLetterPdf("salary", slip.employeeName)
  const { figures } = slip
  const staff = slip.userType === "Employee"
  const right = LETTER_LEFT + LETTER_BODY_WIDTH
  const half = LETTER_BODY_WIDTH / 2

  addPage()
  doc.font("title").fontSize(22).fillColor(LETTER_GREEN)
    .text("SALARY SLIP", 0, 112, { width: LETTER_WIDTH, align: "center" })
  doc.font("regular").fontSize(11).fillColor("#000000")
    .text(`For the month of ${monthLabel(slip.month)}`, 0, 140, { width: LETTER_WIDTH, align: "center" })

  // Employee details
  const details: Array<[string, string]> = [
    ["Employee Name", slip.employeeName], ["Category", userTypeLabel(slip.userType)],
    ["Emp Code", slip.employeeCode], ["Monthly Gross Salary", `Rs. ${rupees(figures.grossSalary)}`],
    ["Department", slip.department ?? "—"], ["Working Days", String(figures.workingDays)],
    ["Designation", slip.designation ?? "—"], ["Pay Days", String(figures.totalPayDays)],
  ]
  let y = 168
  doc.lineWidth(0.75).strokeColor("#B5C9BF").rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, 82).stroke()
  details.forEach(([label, value], index) => {
    const x = LETTER_LEFT + 10 + (index % 2) * half
    const rowY = y + 8 + Math.floor(index / 2) * 18
    doc.font("regular").fontSize(9).fillColor("#555555").text(label, x, rowY, { width: 100 })
    doc.font("medium").fontSize(9.5).fillColor("#000000").text(value, x + 100, rowY, { width: half - 115, ellipsis: true, lineBreak: false })
  })

  // Attendance
  const attendance: Array<[string, string]> = [
    ["Present", String(figures.presentDays)], ["Absent", String(figures.absentDays)],
    ...(staff ? [["Paid Leave", String(figures.paidLeave)], ["Weekly Off", String(figures.weeklyOff)],
      ["Public Holiday", String(figures.publicHoliday)]] as Array<[string, string]> : []),
    ["Over Time (h)", figures.overTime], ["Extra Hours (h)", figures.extraHours],
  ]
  y = 264
  const cellWidth = LETTER_BODY_WIDTH / attendance.length
  attendance.forEach(([label, value], index) => {
    const x = LETTER_LEFT + index * cellWidth
    doc.rect(x, y, cellWidth, 36).stroke()
    doc.font("regular").fontSize(8).fillColor("#555555").text(label, x, y + 6, { width: cellWidth, align: "center" })
    doc.font("medium").fontSize(10).fillColor("#000000").text(value, x, y + 19, { width: cellWidth, align: "center" })
  })

  // Earnings and deductions
  const earnings: Array<[string, number]> = [
    ["Salary for Days Worked", earnedSalary(figures)],
    ...(["overtimeAmount", "extraHoursAmount", "leaveEncashment", "travelExpenses"] as const)
      .filter((key) => figures[key] !== 0).map((key) => [columnLabel(key), figures[key]] as [string, number]),
    ...(slip.bonus > 0 ? [[`Bonus ${bonusYear(slip.month).label} (8.33%)`, slip.bonus] as [string, number]] : []),
  ]
  const deductions = amountColumns
    .filter((column) => column.kind === "deduction" && figures[column.key] !== 0)
    .map((column): [string, number] => [column.label, figures[column.key]])
  const totalEarnings = figures.grossEarning + slip.bonus
  y = 316
  const rowHeight = 18
  const rows = Math.max(earnings.length, deductions.length, 1)
  for (const [index, [title, lines, total]] of ([
    ["Earnings", earnings, totalEarnings],
    ["Deductions", deductions, figures.totalDeduction],
  ] as const).entries()) {
    const x = LETTER_LEFT + index * half
    doc.fillColor(LETTER_GREEN).rect(x, y, half, rowHeight + 2).fill()
    doc.font("medium").fontSize(9.5).fillColor("#FFFFFF")
      .text(title, x + 8, y + 5, { width: half - 100 })
      .text("Amount (Rs.)", x + half - 98, y + 5, { width: 90, align: "right" })
    lines.forEach(([label, value], line) => {
      const rowY = y + rowHeight + 2 + line * rowHeight
      doc.font("regular").fontSize(9).fillColor("#000000")
        .text(label, x + 8, rowY + 5, { width: half - 110, lineBreak: false, ellipsis: true })
        .text(rupees(value), x + half - 98, rowY + 5, { width: 90, align: "right" })
    })
    const totalY = y + rowHeight + 2 + rows * rowHeight
    doc.strokeColor("#B5C9BF").rect(x, y, half, totalY - y + rowHeight + 2).stroke()
    doc.moveTo(x, totalY).lineTo(x + half, totalY).stroke()
    doc.font("medium").fontSize(9.5).fillColor("#000000")
      .text(`Total ${title}`, x + 8, totalY + 6, { width: half - 110 })
      .text(rupees(total), x + half - 98, totalY + 6, { width: 90, align: "right" })
  }
  y = y + rowHeight + 2 + rows * rowHeight + rowHeight + 2 + 16

  // Net pay
  const netPay = figures.netPay + slip.bonus
  doc.fillColor(LETTER_GREEN).rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, 30).fill()
  doc.font("medium").fontSize(12).fillColor("#FFFFFF")
    .text("NET PAY", LETTER_LEFT + 10, y + 9, { width: 200 })
    .text(`Rs. ${rupees(netPay)}`, right - 210, y + 9, { width: 200, align: "right" })
  doc.font("regular").fontSize(9.5).fillColor("#000000")
    .text(`In words: Rupees ${rupeesInWords(netPay)} Only`, LETTER_LEFT, y + 38, { width: LETTER_BODY_WIDTH })
  if (slip.bonus > 0) {
    doc.fontSize(8.5).fillColor("#555555")
      .text(`Includes yearly bonus of Rs. ${rupees(slip.bonus)} (${slip.bonusNote}).`, LETTER_LEFT, doc.y + 4, { width: LETTER_BODY_WIDTH })
  }
  doc.fontSize(8.5).fillColor("#555555")
    .text("This is a computer-generated salary slip and does not need a signature.", LETTER_LEFT, doc.y + 14, { width: LETTER_BODY_WIDTH, align: "center" })
  return finish()
}
