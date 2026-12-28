import { salarySheetColumns, salarySplitParts, type SalarySlip } from "@workspace/db"

import { createEmploymentLetterPdf, LETTER_GREEN, LETTER_HEIGHT, LETTER_WIDTH } from "./employment-letter-layout"
import { amountColumns, earnedSalary } from "./payroll-sheet"
import { bonusYear, DEFAULT_SALARY_SPLIT, monthLabel, rupees, splitSalary } from "./payroll-rules"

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

export const SLIP_LEFT = 60
export const SLIP_RIGHT = LETTER_WIDTH - SLIP_LEFT
const LEFT = SLIP_LEFT
const RIGHT = SLIP_RIGHT
const RED = "#FF3131"

/** "16" or "16.5" hours and "7:30" all show as HH:MM. */
function hoursLabel(value: string | undefined) {
  if (!value) return "—"
  const [hours, minutes] = value.includes(":") ? value.split(":").map(Number)
    : [Math.floor(Math.round(Number(value) * 60) / 60), Math.round(Number(value) * 60) % 60]
  return Number.isFinite(hours) && Number.isFinite(minutes) ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}` : value
}

function slipDetails(slip: SalarySlip): Array<[string, string]> {
  const { figures } = slip
  const details = figures.details ?? {}
  const hours: Array<[string, string]> = [
    ["Over Time", hoursLabel(figures.overTime)], ["Extra Hours", hoursLabel(figures.extraHours)],
    ["Late Entry Hours", hoursLabel(details.lateEntryHours)], ["Early Leave Hours", hoursLabel(details.earlyLeaveHours)],
    ["Other Ded. Hours", hoursLabel(details.otherDeductionHours)],
  ]
  return [
    ["Employee Code", slip.employeeCode], ["Employee Name", slip.employeeName], ["Department", slip.department ?? "—"],
    ["Designation", slip.designation ?? "—"], ["D.O.J.", details.joinedOn?.split("-").reverse().join("/") ?? "—"],
    ["Bank Name", details.bankName ?? "—"], ["Bank A/C No", details.accountLast4 ? `XXXX${details.accountLast4}` : "—"],
    ...(slip.userType === "Worker" ? [
      ["Total Working Hours", hoursLabel(details.totalWorkingHours)],
      ["Per Hour Rate", details.perHourRate ? `Rs. ${rupees(details.perHourRate)}` : "—"], ["Present Days", String(figures.presentDays)],
    ] : [
      ["Monthly Gross Salary", `Rs. ${rupees(figures.grossSalary)}`], ["Working Days", String(figures.workingDays)],
      ["Present Days", String(figures.presentDays)], ["Absent Days", String(figures.absentDays)],
      ["Paid Leave", String(figures.paidLeave)], ["Public Holidays", String(figures.publicHoliday)],
      ["Weekly Off", String(figures.weeklyOff)], ["Pay Days", String(figures.totalPayDays)],
    ]) as Array<[string, string]>,
    ...hours,
  ]
}

type LetterPdf = Awaited<ReturnType<typeof createEmploymentLetterPdf>>

/** New page in the company payslip look: logo, green title band and green address footer. */
export function drawSlipPage(doc: LetterPdf["doc"], header: LetterPdf["header"], title: string) {
  doc.addPage()
  doc.image(header, 38.7, 28, { width: 521.1, height: 69.1 })
  doc.rect(0, 120, LETTER_WIDTH, 67).fill(LETTER_GREEN)
  doc.font("regular").fontSize(22).fillColor("#FFFFFF")
    .text(title, 0, 140, { width: LETTER_WIDTH, align: "center" })
  doc.rect(0, 792, LETTER_WIDTH, LETTER_HEIGHT - 792).fill(LETTER_GREEN)
  doc.font("medium").fontSize(9.5).fillColor("#FFFFFF")
    .text("MAYANK RAW MINT PVT. LTD.", 0, 803, { width: LETTER_WIDTH, align: "center" })
  doc.fontSize(8.5)
    .text("Plot no. 10 to 15, B/h Murlidhar Tractor, Hapa Industrial Area, Jamnagar, Gujarat, 361120, India.", 0, 819, { width: LETTER_WIDTH, align: "center" })
}

/** Label over value, five in a row. */
export function drawSlipDetails(doc: LetterPdf["doc"], details: ReadonlyArray<readonly [string, string]>, top: number, rowPitch: number) {
  const columns = [60, 158, 258, 362, 455]
  details.forEach(([label, value], index) => {
    const column = index % 5
    const x = columns[column]!
    const y = top + Math.floor(index / 5) * rowPitch
    const width = (columns[column + 1] ?? RIGHT + 10) - x - 6
    doc.font("medium").fontSize(8.5).fillColor("#000000").text(label, x, y, { width, lineBreak: false })
    doc.font("regular").fontSize(8.5).text(value, x, y + 12, { width, height: 22, ellipsis: true })
  })
}

/** The company's own payslip format (supplied 2026-12-28). Lines with no amount are left out. */
export async function buildSalarySlipPdf(slip: SalarySlip) {
  const { doc, finish, header } = await createEmploymentLetterPdf("salary", slip.employeeName)
  const { figures } = slip

  drawSlipPage(doc, header, `Payslip for the Month of ${monthLabel(slip.month).replace(" ", " - ")}`)
  const details = slipDetails(slip)
  const tall = details.length > 15
  drawSlipDetails(doc, details, tall ? 207 : 226, tall ? 38 : 45)

  // Earnings and deductions
  const partLabel = new Map<string, string>(salarySplitParts.map(({ key, label }) => [key, label]))
  const earnings: Array<[string, number]> = [
    ...splitSalary(earnedSalary(figures), slip.salarySplit ?? DEFAULT_SALARY_SPLIT)
      .map(({ key, amount }): [string, number] => [partLabel.get(key)!, amount]),
    ...(["overtimeAmount", "extraHoursAmount", "leaveEncashment", "travelExpenses"] as const)
      .filter((key) => figures[key] !== 0).map((key): [string, number] => [columnLabel(key), figures[key]]),
    ...(slip.bonus > 0 ? [[`Bonus ${bonusYear(slip.month).label} (8.33%)`, slip.bonus] as [string, number]] : []),
  ]
  const deductions = amountColumns
    .filter((column) => column.kind === "deduction" && figures[column.key] !== 0)
    .map((column): [string, number] => [column.label, figures[column.key]])
  const boxTop = 372
  const boxHeight = 300
  const boxWidth = 227
  const totalHeight = 46
  const linePitch = Math.min(18.3, 206 / Math.max(earnings.length, deductions.length, 1))
  for (const { x, color, sign, title, lines, total } of [
    { x: LEFT, color: LETTER_GREEN, sign: "+", title: "Earnings", lines: earnings, total: figures.grossEarning + slip.bonus },
    { x: RIGHT - boxWidth, color: RED, sign: "-", title: "Deductions", lines: deductions, total: figures.totalDeduction },
  ]) {
    const badge = (cx: number, cy: number, circle: string, mark: string) => {
      doc.circle(cx, cy, 8).fill(circle)
      doc.lineWidth(2).strokeColor(mark).moveTo(cx - 4, cy).lineTo(cx + 4, cy).stroke()
      if (sign === "+") doc.moveTo(cx, cy - 4).lineTo(cx, cy + 4).stroke()
    }
    doc.save()
    doc.roundedRect(x, boxTop, boxWidth, boxHeight, 16).clip()
    doc.rect(x, boxTop + boxHeight - totalHeight, boxWidth, totalHeight).fill(color)
    doc.restore()
    doc.lineWidth(2.5).strokeColor(color).roundedRect(x, boxTop, boxWidth, boxHeight, 16).stroke()
    badge(x + 27, boxTop + 24, color, "#FFFFFF")
    doc.font("medium").fontSize(13).fillColor("#000000").text(title, x + 40, boxTop + 16, { lineBreak: false })
    lines.forEach(([label, value], line) => {
      const y = boxTop + 45 + line * linePitch
      doc.font("regular").fontSize(9.5).fillColor("#000000").text(label, x + 19, y, { width: 118, height: 12, ellipsis: true })
      doc.font("medium").text(`Rs. ${rupees(value)}`, x + 117, y, { width: boxWidth - 137, align: "right" })
    })
    const totalY = boxTop + boxHeight - totalHeight / 2
    badge(x + 20, totalY, "#FFFFFF", color)
    doc.font("regular").fontSize(12.5).fillColor("#FFFFFF")
      .text(`Total ${title}`, x + 33, totalY - 8, { lineBreak: false })
      .text(`Rs. ${rupees(total)}`, x + 120, totalY - 8, { width: boxWidth - 134, align: "right", lineBreak: false })
  }

  // Net salary
  const netPay = figures.netPay + slip.bonus
  const netTop = 688
  const netHeight = 54
  const netSplit = 340
  doc.save()
  doc.roundedRect(LEFT - 4, netTop, RIGHT - LEFT + 8, netHeight, netHeight / 2).clip()
  doc.roundedRect(netSplit, netTop, RIGHT - netSplit + 40, netHeight, 20).fill(LETTER_GREEN)
  doc.restore()
  doc.lineWidth(2.5).strokeColor(LETTER_GREEN).roundedRect(LEFT - 4, netTop, RIGHT - LEFT + 8, netHeight, netHeight / 2).stroke()
  doc.font("medium").fontSize(22).fillColor(LETTER_GREEN)
    .text("Net Salary", LEFT, netTop + 13, { width: netSplit - LEFT, align: "center" })
  doc.fontSize(20).fillColor("#FFFFFF")
    .text(`Rs. ${rupees(netPay)}`, netSplit, netTop + 15, { width: RIGHT - netSplit, align: "center" })

  doc.font("regular").fontSize(8.5).fillColor("#000000")
    .text(`In words: Rupees ${rupeesInWords(netPay)} Only`, LEFT, 751, { width: RIGHT - LEFT, align: "center" })
  doc.fontSize(7.5).fillColor("#555555")
    .text("This is a computer-generated salary slip and does not need a signature.", LEFT, 768, { width: RIGHT - LEFT, align: "center" })

  return finish()
}
