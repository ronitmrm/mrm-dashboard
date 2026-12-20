import { readFile } from "node:fs/promises"
import path from "node:path"

import type { QuartersStay } from "@workspace/db"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { A5_HEIGHT, A5_WIDTH, createEmploymentLetterPdf, LETTER_BODY_WIDTH, LETTER_GREEN, LETTER_LEFT, LETTER_WIDTH } from "./employment-letter-layout"

type Direction = "in" | "out"
/** Gujarati, Hindi, English: the order on the slip HR used before. */
type Label = readonly [string, string, string]

const labels = {
  entry: ["પ્રવેશ", "प्रवेश", "Entry"],
  exit: ["નિષ્ક્રમણ", "निकास", "Exit"],
  name: ["નામ", "नाम", "Name"],
  room: ["રૂમ નં.", "रूम नं.", "Room No."],
  date: ["તારીખ", "तारीख", "Date"],
  time: ["સમય", "समय", "Time"],
  member: ["સભ્ય", "सदस्य", "Member"],
  sign: ["સહી", "हस्ताक्षर", "Sign"],
  damage: ["નુકસાન", "नुकसान", "Damage"],
} as const satisfies Record<string, Label>

/** Checked by HR or the warden when the last people leave a room. */
const exitCheckPoints: Label[] = [
  ["બાથરૂમનું બારણું", "बाथरूम का दरवाज़ा", "Bathroom Door"],
  ["બાથરૂમની લાઇટ", "बाथरूम की लाइट", "Bathroom Light"],
  ["દિવાલો", "दीवारें", "Walls"],
  ["મુખ્ય બારણું", "मुख्य दरवाज़ा", "Main Door"],
  ["જમીન", "फर्श", "Floor"],
  ["રૂમની બારી", "कमरे की खिड़की", "Room Window"],
  ["રૂમની લાઇટો", "कमरे की लाइट्स", "Room Lights"],
  ["રૂમનો પંખો", "कमरे का पंखा", "Room Fan"],
  ["તાળું અને ચાવી", "ताला और चाबी", "Lock and Key"],
]

export const quartersSlipNumber = (direction: Direction, roomNo: string, date: string) =>
  `${direction === "in" ? "IN" : "OUT"}-R${roomNo}-${date.replaceAll("-", "")}`

/**
 * Entry or exit slip for everyone moving into or out of one room on one day. HR prints it, the people sign it,
 * and the guard lets them through only against it and writes the time. The room check points print only when
 * the room is left empty.
 */
export async function buildQuartersSlipPdf(input: {
  direction: Direction
  roomNo: string
  date: string
  members: QuartersStay[]
  employeeNames: ReadonlyMap<string, string>
  roomEmptied: boolean
}) {
  const { direction, roomNo, date, members } = input
  const head = members.find((member) => member.employeeCode) ?? members[0]
  if (!head) throw new Error("No one is recorded for this slip.")
  const { doc, addPage, finish } = await createEmploymentLetterPdf(direction === "in" ? "quarters-in" : "quarters-out", head.personName)
  const [gujarati, hindi] = await Promise.all([
    readFile(path.join(process.cwd(), "lib/branding/assets/HindVadodara-Regular.ttf")),
    readFile(path.join(process.cwd(), "lib/branding/assets/Hind-Regular.ttf")),
  ])
  doc.registerFont("gujarati", gujarati)
  doc.registerFont("hindi", hindi)

  /** "Gujarati / Hindi / English", each part in a font that has its script. */
  const label = ([gu, hi, en]: Label, x: number, y: number, size = 9) => {
    doc.fillColor("#000000").fontSize(size)
      .font("gujarati").text(`${gu} / `, x, y, { continued: true, lineBreak: false })
      .font("hindi").text(`${hi} / `, { continued: true, lineBreak: false })
      .font("medium").text(en, { lineBreak: false })
  }
  const value = (text: string, x: number, y: number, width: number, size = 11) =>
    doc.font("regular").fontSize(size).fillColor("#000000").text(text, x, y, { width, lineBreak: false, ellipsis: true })
  const box = (x: number, y: number, width: number, height: number) =>
    doc.lineWidth(0.6).strokeColor("#8FB3A2").rect(x, y, width, height).stroke()

  const withCheckPoints = direction === "out" && input.roomEmptied
  const memberRowHeight = 26
  const pointRowHeight = 30
  // Printed on A5: the layout (letterhead 38.7–559.8 wide) shrinks to fit the width with a small margin,
  // and further if many people would run past the bottom.
  const layoutHeight = 178 + 54 + 30 + members.length * memberRowHeight + 14
    + (withCheckPoints ? 16 + Math.ceil(exitCheckPoints.length / 2) * pointRowHeight + 12 : 0) + 26 + 46 + 30
  const scale = Math.min((A5_WIDTH - 24) / (559.8 - 38.7), A5_HEIGHT / layoutHeight)
  addPage({ scale, offsetX: (A5_WIDTH - LETTER_WIDTH * scale) / 2 })
  const [gu, hi, en] = direction === "in" ? labels.entry : labels.exit
  doc.font("title").fontSize(20).fillColor(LETTER_GREEN)
    .text(`STAFF QUARTERS ${en.toUpperCase()} SLIP`, 0, 112, { width: LETTER_WIDTH, align: "center" })
  doc.fontSize(11).font("gujarati")
  const subtitleWidth = doc.widthOfString(`${gu} / `) + doc.font("hindi").widthOfString(`${hi} / `) + doc.font("medium").widthOfString(en)
  label(direction === "in" ? labels.entry : labels.exit, (LETTER_WIDTH - subtitleWidth) / 2, 138, 11)
  doc.font("medium").fontSize(10).fillColor(LETTER_GREEN)
    .text(`Slip No. ${quartersSlipNumber(direction, roomNo, date)}`, LETTER_LEFT, 160, { width: LETTER_BODY_WIDTH, align: "right" })

  // Room, Date, Time (written by the guard).
  let y = 178
  const half = LETTER_BODY_WIDTH / 2
  const third = LETTER_BODY_WIDTH / 3
  const details: Array<[Label, string]> = [[labels.room, roomNo], [labels.date, formatCalendarDate(date)], [labels.time, ""]]
  details.forEach(([text, filled], index) => {
    const x = LETTER_LEFT + index * third
    box(x, y, third, 40)
    label(text, x + 8, y + 5, 8.5)
    value(filled, x + 8, y + 20, third - 16)
  })
  y += 40 + 14

  // Members: everyone in this room going in or out together.
  const widths = [58, 58, 135, LETTER_BODY_WIDTH - 58 - 58 - 135 - 80, 80]
  const headers: Array<Label | string> = [labels.member, "Emp Code", labels.name, "Works At / Family Of", labels.sign]
  doc.fillColor("#E8F1EC").rect(LETTER_LEFT, y, LETTER_BODY_WIDTH, 30).fill()
  let x = LETTER_LEFT
  headers.forEach((header, index) => {
    if (typeof header === "string") doc.font("medium").fontSize(9).fillColor("#000000").text(header, x + 6, y + 10, { width: widths[index]! - 12, lineBreak: false })
    else {
      doc.font("medium").fontSize(9).fillColor("#000000").text(header[2], x + 6, y + 4, { width: widths[index]! - 12, lineBreak: false })
      doc.fontSize(7.5).font("gujarati").text(`${header[0]} / `, x + 6, y + 16, { width: widths[index]! - 12, continued: true, lineBreak: false })
        .font("hindi").text(header[1], { lineBreak: false })
    }
    box(x, y, widths[index]!, 30)
    x += widths[index]!
  })
  y += 30
  members.forEach((member, index) => {
    const familyOf = member.familyOfCode
      ? `Family of ${member.familyOfCode} ${input.employeeNames.get(member.familyOfCode) ?? ""}`.trim()
      : member.workLocation || ""
    const cells = [String(index + 1), member.employeeCode ?? "—", member.personName, member.employeeCode ? member.workLocation : familyOf, ""]
    let cellX = LETTER_LEFT
    cells.forEach((cell, cellIndex) => {
      box(cellX, y, widths[cellIndex]!, memberRowHeight)
      doc.font("regular").fontSize(9.5).fillColor("#000000")
        .text(cell, cellX + 6, y + 8, { width: widths[cellIndex]! - 12, height: 12, ellipsis: true })
      cellX += widths[cellIndex]!
    })
    y += memberRowHeight
  })
  y += 14

  if (withCheckPoints) {
    // Damage check points, ticked at the room before the people leave.
    const pointWidth = half
    doc.font("medium").fontSize(10).fillColor(LETTER_GREEN).text("CHECK POINTS WHILE EXIT", LETTER_LEFT, y, { continued: true, lineBreak: false })
      .fillColor("#000000").text("  (tick OK or Damage)", { lineBreak: false })
    y += 16
    exitCheckPoints.forEach(([pointGu, pointHi, pointEn], index) => {
      const pointX = LETTER_LEFT + (index % 2) * pointWidth
      const pointY = y + Math.floor(index / 2) * pointRowHeight
      box(pointX, pointY, pointWidth, pointRowHeight)
      doc.font("medium").fontSize(9).fillColor("#000000").text(pointEn, pointX + 6, pointY + 4, { lineBreak: false })
      doc.fontSize(7.5).font("gujarati").text(`${pointGu} / `, pointX + 6, pointY + 16, { continued: true, lineBreak: false })
        .font("hindi").text(pointHi, { lineBreak: false })
      ;(["OK", "Damage"] as const).forEach((choice, choiceIndex) => {
        const boxX = pointX + pointWidth - 100 + choiceIndex * 48
        doc.lineWidth(0.8).strokeColor("#000000").rect(boxX, pointY + 10, 9, 9).stroke()
        doc.font("regular").fontSize(8).text(choice, boxX + 12, pointY + 11, { lineBreak: false })
      })
    })
    y += Math.ceil(exitCheckPoints.length / 2) * pointRowHeight + 12
  }

  doc.font("regular").fontSize(9).fillColor("#000000").text(
    direction === "in"
      ? "Guard: let only the people listed above into the staff quarters, write the time, and send this slip to HR."
      : "Guard: check the people and their luggage, let only the people listed above leave, write the time, and send this slip to HR.",
    LETTER_LEFT, y, { width: LETTER_BODY_WIDTH, lineGap: 1.5 },
  )
  const signY = doc.y + 46
  const signers = ["Issued By (HR)", ...(withCheckPoints ? ["Room Checked By"] : []), "Guard"]
  const signWidth = LETTER_BODY_WIDTH / signers.length
  signers.forEach((text, index) => {
    const signX = LETTER_LEFT + signWidth * index
    doc.lineWidth(0.75).strokeColor("#000000").moveTo(signX + 8, signY).lineTo(signX + signWidth - 8, signY).stroke()
    doc.font("medium").fontSize(9.5).text(text, signX, signY + 5, { width: signWidth, align: "center" })
  })
  return finish()
}
