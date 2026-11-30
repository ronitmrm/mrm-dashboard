import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import type { PreparedEmploymentLetter } from "@workspace/db"
import {
  createEmploymentLetterPdf,
  LETTER_BODY_WIDTH,
  LETTER_GREEN,
  LETTER_LEFT,
  LETTER_WIDTH,
} from "./employment-letter-layout"

type Increment = Extract<PreparedEmploymentLetter, { type: "increment" }>
type Segment = string | { bold: string } | { company: true }

const rupees = (value: number) =>
  `Rs. ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/-`

// Same single-page layout as the Appointment Letter's first page.
export async function buildIncrementLetterPdf(letter: Increment) {
  const { doc, addPage, finish } = await createEmploymentLetterPdf(
    "increment",
    letter.identity.employeeName
  )
  const { identity, details } = letter
  const position = identity.combinedPosts
    ? identity.designation
    : `${identity.designation} (${identity.department})`
  const effectiveOn = `${details.effectiveYear}-04-01`

  function text(
    value: string,
    y: number,
    options: { bold?: boolean; size?: number; green?: boolean; center?: boolean } = {}
  ) {
    doc
      .font(options.bold ? "medium" : "regular")
      .fontSize(options.size ?? 10)
      .fillColor(options.green ? LETTER_GREEN : "#000000")
      .text(value, LETTER_LEFT, y, {
        width: LETTER_BODY_WIDTH,
        align: options.center ? "center" : "left",
        lineGap: 1.5,
      })
    return doc.y
  }

  function paragraph(segments: Segment[], y: number) {
    doc.fontSize(10).text("", LETTER_LEFT, y, { width: LETTER_BODY_WIDTH, lineGap: 1.5, continued: true })
    segments.forEach((segment, index) => {
      const continued = index < segments.length - 1
      if (typeof segment === "string") {
        doc.font("regular").fillColor("#000000").text(segment, { continued })
      } else if ("bold" in segment) {
        doc.font("medium").fillColor("#000000").text(segment.bold, { continued })
      } else {
        doc.font("medium").fillColor(LETTER_GREEN).text("Mayank Raw Mint Pvt. Ltd.", { continued })
      }
    })
    return doc.y
  }

  addPage()
  doc
    .font("title")
    .fontSize(25)
    .fillColor(LETTER_GREEN)
    .text("INCREMENT LETTER", 0, 130, { width: LETTER_WIDTH, align: "center" })
  text(`Ref: ${letter.reference}`, 171, { bold: true, size: 14, green: true, center: true })
  text(formatCalendarDate(letter.issuedOn), 200, { bold: true })
  text("To,", 228)
  text(identity.employeeName, 246, { bold: true })
  text(`Employee Code: ${identity.employeeCode}`, 264)
  const addressEnd = text(details.postalAddress, 282)
  const subjectEnd = text(
    "Subject: Confirmation of Annual Salary Increment",
    Math.max(338, addressEnd + 35),
    { bold: true }
  )
  let y = text(`Dear ${identity.employeeName},`, subjectEnd + 16)
  y = paragraph([
    "We are pleased to confirm that, as part of the annual salary revision at ", { company: true },
    ", your gross salary as ", { bold: position },
    effectiveOn <= letter.issuedOn ? " has been revised from " : " will be revised from ",
    { bold: rupees(details.currentGrossMonthlySalary) }, " to ",
    { bold: rupees(details.revisedGrossMonthlySalary) }, " per month with effect from ",
    { bold: formatCalendarDate(effectiveOn) }, ".",
  ], y + 16)
  const annual = details.annualIncrement
  if (annual) {
    const first = details.effectiveYear + 1
    const last = details.effectiveYear + annual.years
    y = paragraph([
      "Further, your gross salary will be increased by ", { bold: `${annual.percent}%` },
      annual.years === 1
        ? " in "
        : ` every April for the next ${annual.years} years, from April ${first} to `,
      { bold: `April ${last}` }, ".",
    ], y + 16)
  }
  y = text("All other terms and conditions of your employment remain unchanged.", y + 16)
  y = text(
    "We appreciate your contribution and look forward to your continued growth with us.",
    y + 16
  )
  if (y > 580)
    throw new Error("Increment letter content exceeds the letter format. Shorten the postal address.")
  text("Warm Regards,", Math.max(596, y + 18), { bold: true })
  text(details.signatoryName, 678, { bold: true })
  if (text(details.signatoryDesignation, 699, { bold: true }) > 729)
    throw new Error("Increment letter signatory details exceed the letter format. Shorten the signatory designation.")
  return finish()
}
