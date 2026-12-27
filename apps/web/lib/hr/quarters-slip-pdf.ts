import PDFDocument from "pdfkit"

import type { QuartersStay } from "@workspace/db"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { registerPdfKitBrandFonts } from "@/lib/branding/pdfkit-fonts"
import { BLACK, drawLogo, GREEN, mm } from "@/lib/branding/pdfkit-layout"

type Direction = "in" | "out"
/** Gujarati, Hindi, English. On the floor the local languages lead and English supports (brand guide 11.1). */
type Label = readonly [string, string, string]

const DANGER = "#D32F2F"
const [WIDTH, HEIGHT] = [mm(148), mm(210)]
const MARGIN = mm(8)
const BODY = WIDTH - MARGIN * 2

const labels = {
  in: ["પ્રવેશ", "प्रवेश", "Entry"],
  out: ["નિષ્ક્રમણ", "निकास", "Exit"],
  name: ["નામ", "नाम", "Name"],
  date: ["તારીખ", "तारीख", "Date"],
  time: ["સમય", "समय", "Time"],
  sign: ["સહી", "हस्ताक्षर", "Sign"],
  empCode: ["કોડ", "कोड", "Emp Code"],
  department: ["વિભાગ", "विभाग", "Department"],
  familyOf: ["પરિવાર", "परिवार", "Family of"],
  check: ["રૂમ ચેક", "कमरे की जाँच", "Room check"],
} as const satisfies Record<string, Label>

const guardNote: Record<Direction, Label> = {
  in: [
    "ગાર્ડ: ફક્ત ઉપર લખેલા લોકોને જ અંદર આવવા દો, સમય લખો અને આ સ્લિપ HR ને આપો.",
    "गार्ड: केवल ऊपर लिखे लोगों को ही अंदर आने दें, समय लिखें और यह पर्ची HR को दें।",
    "Guard: let in only the people listed above, write the time and hand this slip to HR.",
  ],
  out: [
    "ગાર્ડ: લોકો અને સામાન તપાસો, ફક્ત ઉપર લખેલા લોકોને જ બહાર જવા દો, સમય લખો અને આ સ્લિપ HR ને આપો.",
    "गार्ड: लोगों और सामान की जाँच करें, केवल ऊपर लिखे लोगों को ही बाहर जाने दें, समय लिखें और यह पर्ची HR को दें।",
    "Guard: check the people and their luggage, let out only the people listed above, write the time and hand this slip to HR.",
  ],
}

/** Checked by HR or the warden when the last people leave a room. */
const exitCheckPoints: Label[] = [
  ["બાથરૂમનું બારણું", "बाथरूम का दरवाज़ा", "Bathroom door"],
  ["બાથરૂમની લાઇટ", "बाथरूम की लाइट", "Bathroom light"],
  ["દિવાલો", "दीवारें", "Walls"],
  ["મુખ્ય બારણું", "मुख्य दरवाज़ा", "Main door"],
  ["જમીન", "फर्श", "Floor"],
  ["રૂમની બારી", "कमरे की खिड़की", "Room window"],
  ["રૂમની લાઇટો", "कमरे की लाइट्स", "Room lights"],
  ["રૂમનો પંખો", "कमरे का पंखा", "Room fan"],
  ["તાળું અને ચાવી", "ताला और चाबी", "Lock and key"],
]

export const quartersSlipNumber = (direction: Direction, roomNo: string, date: string) =>
  `${direction === "in" ? "IN" : "OUT"}-R${roomNo}-${date.replaceAll("-", "")}`

/**
 * A5 entry or exit slip for everyone moving into or out of one room on one day, in the brand's operational register:
 * block logo and title, a green panel with the room, then cards. HR prints it, the people sign it, and the guard lets
 * them through only against it and writes the time. The room check points print only when the room is left empty.
 */
export async function buildQuartersSlipPdf(input: {
  direction: Direction
  roomNo: string
  date: string
  members: QuartersStay[]
  roomEmptied: boolean
}) {
  const { direction, roomNo, date, members } = input
  if (!members.length) throw new Error("No one is recorded for this slip.")
  const slipNumber = quartersSlipNumber(direction, roomNo, date)
  const doc = new PDFDocument({
    autoFirstPage: false,
    size: [WIDTH, HEIGHT],
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    info: { Title: `Staff Quarters ${direction === "in" ? "Entry" : "Exit"} Slip ${slipNumber}`, Creator: "MRM Dashboard", Producer: "MRM Dashboard" },
  })
  const chunks: Buffer[] = []
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk))
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))))
    doc.on("error", reject)
  })
  const fonts = await registerPdfKitBrandFonts(doc)
  doc.addPage()

  type Font = "Outfit-400" | "Outfit-500" | "Outfit-600" | "Outfit-800" | "HindVadodara-400" | "HindVadodara-700" | "Hind-400" | "Hind-700"
  const write = (text: string, font: Font, size: number, color: string, x: number, y: number, options: PDFKit.Mixins.TextOptions = {}) =>
    doc.font(font).fontSize(size).fillColor(color).text(text, x, y, { lineBreak: false, ...options })
  const eyebrow = (text: string, x: number, y: number, color = GREEN, options: PDFKit.Mixins.TextOptions = {}) =>
    write(text.toUpperCase(), "Outfit-600", 6.5, color, x, y, { characterSpacing: 0.9, ...options })
  /** English eyebrow, then Gujarati · Hindi on the line below, each in its own face. */
  const label = ([gu, hi, en]: Label, x: number, y: number) => {
    eyebrow(en, x, y)
    write(gu, "HindVadodara-400", 7, BLACK, x, y + 8.5, { continued: true })
      .font("Outfit-400").text(" · ", { continued: true })
      .font("Hind-400").text(hi)
  }
  const card = (x: number, y: number, width: number, height: number) =>
    doc.save().lineWidth(0.7).strokeColor(GREEN).roundedRect(x, y, width, height, 6).stroke().restore()
  const hairline = (x: number, y: number, width: number) =>
    doc.save().lineWidth(0.5).strokeOpacity(0.3).strokeColor(GREEN).moveTo(x, y).lineTo(x + width, y).stroke().restore()

  // 1 · Header: block logo, title, slip number. Internal paper: no tagline.
  let y = MARGIN
  drawLogo({ doc, fonts }, MARGIN, y, 18)
  // Title cap top lines up with the logo top, subtitle baseline with the logo bottom.
  write("STAFF QUARTERS", "Outfit-800", 11, GREEN, MARGIN + 26, y - 4)
  write(direction === "in" ? "Entry slip" : "Exit slip", "Outfit-500", 8, BLACK, MARGIN + 26, y + 9.2)
  eyebrow("Slip No.", MARGIN, y + 1, GREEN, { width: BODY, align: "right" })
  write(slipNumber, "Outfit-600", 8.5, BLACK, MARGIN, y + 10, { width: BODY, align: "right" })
  y += 28

  // 2 · Title panel: the movement in Gujarati and Hindi, and the room in large figures. Outlined, not filled, to save printer ink.
  const panelHeight = 58
  doc.save().lineWidth(1.2).strokeColor(GREEN).roundedRect(MARGIN, y, BODY, panelHeight, 8).stroke().restore()
  const [gu, hi] = labels[direction]
  write(gu, "HindVadodara-700", 17, GREEN, MARGIN + 14, y + 6)
  write(hi, "Hind-700", 17, GREEN, MARGIN + 14, y + 29)
  eyebrow("Room", MARGIN, y + 10, GREEN, { width: BODY - 14, align: "right" })
  write(roomNo, "Outfit-800", 28, BLACK, MARGIN, y + 18, { width: BODY - 14, align: "right" })
  y += panelHeight + 8

  // 3 · Date (filled) and Time (written by the guard).
  const half = (BODY - 8) / 2
  ;([[labels.date, formatCalendarDate(date)], [labels.time, ""]] as const).forEach(([text, value], index) => {
    const x = MARGIN + index * (half + 8)
    card(x, y, half, 40)
    label(text, x + 10, y + 6)
    if (value) write(value, "Outfit-600", 11, BLACK, x + 10, y + 24)
  })
  y += 48

  // Everything below the people fits above the fixed signature line at the foot.
  const withCheckPoints = direction === "out" && input.roomEmptied
  const checkRowHeight = 21
  const checkHeight = withCheckPoints ? 26 + Math.ceil(exitCheckPoints.length / 2) * checkRowHeight + 8 : 0
  const noteHeight = direction === "in" ? 40 : 48
  const signY = HEIGHT - MARGIN - 14
  const tableHeadHeight = 26
  const rowHeight = Math.max(13, Math.min(20, (signY - 26 - noteHeight - checkHeight - y - tableHeadHeight - 8) / members.length))

  // 4 · People: one card, rules only between rows.
  const columns: Array<{ title: Label | string; width: number }> = [
    { title: "#", width: 18 },
    { title: labels.name, width: 110 },
    { title: labels.empCode, width: 50 },
    { title: labels.department, width: 92 },
    { title: labels.familyOf, width: 50 },
    { title: labels.sign, width: BODY - 18 - 110 - 50 - 92 - 50 },
  ]
  const tableHeight = tableHeadHeight + members.length * rowHeight
  card(MARGIN, y, BODY, tableHeight)
  let x = MARGIN
  for (const column of columns) {
    // Same as the Date box: English, then Gujarati · Hindi on one line below.
    if (typeof column.title === "string") eyebrow(column.title, x + 7, y + 6)
    else label(column.title, x + 7, y + 6)
    x += column.width
  }
  members.forEach((member, index) => {
    const rowY = y + tableHeadHeight + index * rowHeight
    hairline(MARGIN, rowY, BODY)
    const cells = [String(index + 1), member.personName, member.employeeCode ?? "—", member.workLocation || "—", member.familyOfCode ?? "—", ""]
    let cellX = MARGIN
    cells.forEach((cell, cellIndex) => {
      const width = columns[cellIndex]!.width
      // A long department name takes two smaller lines instead of being cut.
      if (cellIndex === 3 && doc.font("Outfit-400").fontSize(8).widthOfString(cell) > width - 10) {
        const size = Math.min(7, rowHeight / 2.7)
        const height = Math.min(2 * doc.fontSize(size).currentLineHeight(), doc.heightOfString(cell, { width: width - 8 }))
        write(cell, "Outfit-400", size, BLACK, cellX + 7, rowY + (rowHeight - height) / 2, { width: width - 8, height, ellipsis: true, lineBreak: true })
        cellX += width
        return
      }
      write(cell, cellIndex === 1 ? "Outfit-500" : "Outfit-400", 8, BLACK, cellX + (cellIndex === 0 ? 5 : 7), rowY + (rowHeight - 8) / 2 - 1,
        cellIndex === 0 ? {} : { width: width - 10, height: 10, ellipsis: true })
      cellX += width
    })
  })
  y += tableHeight + 8

  // 5 · Room check, only when the room is left empty.
  if (withCheckPoints) {
    card(MARGIN, y, BODY, checkHeight - 8)
    label(labels.check, MARGIN + 10, y + 6)
    write("Tick OK or Damage", "Outfit-400", 7, BLACK, MARGIN, y + 7, { width: BODY - 10, align: "right" })
    const pointWidth = BODY / 2
    exitCheckPoints.forEach(([pointGu, pointHi, pointEn], index) => {
      const pointX = MARGIN + (index % 2) * pointWidth
      const pointY = y + 26 + Math.floor(index / 2) * checkRowHeight
      if (index % 2 === 0) hairline(MARGIN, pointY, BODY)
      write(pointEn, "Outfit-500", 7.5, BLACK, pointX + 10, pointY + 3)
      write(pointGu, "HindVadodara-400", 6, BLACK, pointX + 10, pointY + 11.5, { continued: true })
        .font("Outfit-400").text(" · ", { continued: true })
        .font("Hind-400").text(pointHi)
      ;(["OK", "Damage"] as const).forEach((choice, choiceIndex) => {
        const boxX = pointX + pointWidth - 78 + choiceIndex * 32
        doc.save().lineWidth(0.7).strokeColor(choice === "Damage" ? DANGER : GREEN).roundedRect(boxX, pointY + 6, 8, 8, 1.5).stroke().restore()
        write(choice, "Outfit-400", 6.5, BLACK, boxX + 10.5, pointY + 7)
      })
    })
    y += checkHeight
  }

  // 6 · Guard instruction, Gujarati and Hindi first.
  const [noteGu, noteHi, noteEn] = guardNote[direction]
  doc.font("HindVadodara-400").fontSize(7).fillColor(BLACK).text(noteGu, MARGIN, y, { width: BODY, lineGap: 0.5 })
  doc.font("Hind-400").fontSize(7).text(noteHi, MARGIN, doc.y + 1, { width: BODY, lineGap: 0.5 })
  doc.font("Outfit-400").fontSize(6.5).fillColor(GREEN).text(noteEn, MARGIN, doc.y + 1, { width: BODY })

  // 7 · Signatures at the foot.
  const signers = ["Issued by (HR)", ...(withCheckPoints ? ["Room checked by"] : []), "Guard"]
  const signWidth = BODY / signers.length
  signers.forEach((text, index) => {
    const signX = MARGIN + signWidth * index
    doc.save().lineWidth(0.6).strokeColor(BLACK).moveTo(signX + 6, signY).lineTo(signX + signWidth - 6, signY).stroke().restore()
    write(text, "Outfit-500", 7, BLACK, signX, signY + 4, { width: signWidth, align: "center" })
  })

  doc.end()
  return done
}
