import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import PDFDocument from "pdfkit"

import { registerPdfKitBrandFonts } from "../branding/pdfkit-fonts"
import {
  cleanText,
  collectPdfBytes,
  COMPANY_ADDRESS,
  COMPANY_GSTIN,
  COMPANY_NAME,
  CONTENT_WIDTH,
  drawBrandHeader,
  drawContinuationHeader,
  drawFooter,
  drawParty,
  FOOTER_TOP,
  loadSignatureStamp,
  MARGIN,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  PARTY_RIGHT_X,
  PARTY_WIDTH,
} from "./purchase-order-pdf"

export type StoreChallanDocument = {
  challanDate: string
  /** Headings of the first two item columns, for items that are not Unit IDs. */
  codeHeadings?: [string, string]
  items: Array<{
    assetCode: string
    assetName: string
    makeModel: string
    purpose: string | null
    /** Left out for a Unit ID, which is always one piece. */
    quantity?: number
    typeCode: string
  }>
  number: string
  partyAddress: string | null
  partyGstNumber: string | null
  partyName: string
  partyType: "DEPARTMENT" | "SUPPLIER" | "VENDOR" | "OTHER"
  /** Our person who sent the items. */
  sentBy: string | null
  storeName: string
}

const TITLE = "DELIVERY CHALLAN"
const GREEN = "#006A49"
const BLACK = "#050505"
const CREAM = "#F7F7F2"
const BORDER = "#D7D9D5"
const HEADER_HEIGHT = 25
const SIGN_HEIGHT = 150
const CLOSING_HEIGHT = 27 + 14 + 14 + 14 + SIGN_HEIGHT
const PAGE_BOTTOM = FOOTER_TOP - 6

const columns = [
  { align: "center", label: "Sr.", width: 32 },
  { align: "left", label: "Unit ID", width: 96 },
  { align: "left", label: "Code", width: 66 },
  { align: "left", label: "Item", width: 165 },
  { align: "left", label: "Purpose", width: CONTENT_WIDTH - 32 - 96 - 66 - 165 - 38 },
  { align: "center", label: "Qty", width: 38 },
] as const

function drawRow(doc: PDFKit.PDFDocument, values: string[], y: number, height: number, heading = false) {
  let x = MARGIN
  doc.lineWidth(0.55)
  values.forEach((value, index) => {
    const { align, width } = columns[index]!
    doc.rect(x, y, width, height).fillAndStroke(heading ? CREAM : "#FFFFFF", BORDER)
    doc.font(heading ? "Outfit-600" : "Outfit-400").fontSize(9.2).fillColor(BLACK)
      .text(value, x + 5, y + 7, { align, height: height - 10, lineGap: 1, width: width - 10 })
    x += width
  })
  return y + height
}

function rowHeight(doc: PDFKit.PDFDocument, values: string[]) {
  doc.font("Outfit-400").fontSize(9.2)
  return Math.max(...values.map((value, index) =>
    doc.heightOfString(value, { lineGap: 1, width: columns[index]!.width - 10 }))) + 13
}

function drawSignBox(doc: PDFKit.PDFDocument, x: number, y: number, title: string, lines: Array<[label: string, value?: string]>) {
  const width = (CONTENT_WIDTH - 14) / 2
  doc.lineWidth(0.55).rect(x, y, width, SIGN_HEIGHT).stroke(BORDER)
  doc.font("Outfit-600").fontSize(10).fillColor(GREEN)
    .text(title, x + 10, y + 9, { ellipsis: true, lineBreak: false, width: width - 20 })
  lines.forEach(([label, value], index) => {
    const lineY = y + SIGN_HEIGHT - 22 * (lines.length - index) + 6
    doc.font("Outfit-400").fontSize(9).fillColor(BLACK).text(`${label}:`, x + 10, lineY, { lineBreak: false })
    if (value) doc.font("Outfit-500").text(value, x + 74, lineY, { ellipsis: true, lineBreak: false, width: width - 88 })
    doc.moveTo(x + 70, lineY + 11).lineTo(x + width - 12, lineY + 11).stroke(BORDER)
  })
}

export async function buildStoreChallanPdf(challan: StoreChallanDocument) {
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    compress: true,
    fontLayoutCache: false,
    info: {
      Author: COMPANY_NAME,
      Creator: "MRM Dashboard",
      Producer: "MRM Dashboard",
      Subject: "Delivery Challan",
      Title: `${challan.number} Delivery Challan`,
    },
    margin: 0,
    size: [PAGE_WIDTH, PAGE_HEIGHT],
  })
  const output = collectPdfBytes(doc)
  const [fonts, stamp] = await Promise.all([registerPdfKitBrandFonts(doc), loadSignatureStamp()])
  const ctx = { doc, fonts }
  const addPage = () => doc.addPage({ margin: 0, size: [PAGE_WIDTH, PAGE_HEIGHT] })
  const headings: string[] = columns.map((column) => column.label)
  if (challan.codeHeadings) headings.splice(1, 2, ...challan.codeHeadings)

  addPage()
  drawBrandHeader(ctx, TITLE)
  ;[
    { label: "CHALLAN No.", value: challan.number, x: MARGIN },
    { label: "DATE", value: cleanText(formatCalendarDate(challan.challanDate)), x: PARTY_RIGHT_X },
  ].forEach(({ label, value, x }) => {
    doc.font("Outfit-600").fontSize(11.5).fillColor(GREEN).text(label, x, 200, { lineBreak: false })
    doc.font("Outfit-500").fontSize(10.5).fillColor(BLACK).text(value, x, 216, { lineBreak: false, width: PARTY_WIDTH })
  })
  drawParty(doc, MARGIN, {
    address: COMPANY_ADDRESS,
    gstNumber: COMPANY_GSTIN,
    heading: `Sender (${challan.storeName})`,
    name: COMPANY_NAME,
  })
  const internal = challan.partyType === "DEPARTMENT"
  drawParty(doc, PARTY_RIGHT_X, {
    address: internal ? COMPANY_ADDRESS : challan.partyAddress || "Address not recorded",
    gstNumber: internal ? COMPANY_GSTIN : challan.partyGstNumber || "-",
    heading: { DEPARTMENT: "Receiver (Department)", OTHER: "Receiver", SUPPLIER: "Receiver (Supplier)", VENDOR: "Receiver (Vendor)" }[challan.partyType],
    name: challan.partyName,
  })

  let y = drawRow(doc, headings, 340, HEADER_HEIGHT, true)
  challan.items.forEach((item, index) => {
    const values = [
      String(index + 1),
      cleanText(item.assetCode),
      cleanText(item.typeCode),
      cleanText([item.assetName, item.makeModel].filter(Boolean).join(" - ")),
      cleanText(item.purpose || "-"),
      String(item.quantity ?? 1),
    ]
    const height = rowHeight(doc, values)
    if (y + height > PAGE_BOTTOM) {
      addPage()
      drawContinuationHeader(ctx, challan.number, TITLE)
      y = drawRow(doc, headings, 156, HEADER_HEIGHT, true)
    }
    y = drawRow(doc, values, y, height)
  })
  if (y + CLOSING_HEIGHT > PAGE_BOTTOM) {
    addPage()
    drawContinuationHeader(ctx, challan.number, TITLE)
    y = 156
  }
  const total = columns.at(-1)!.width
  doc.lineWidth(0.55)
  doc.rect(MARGIN, y, CONTENT_WIDTH - total, 27).fillAndStroke(CREAM, BORDER)
  doc.rect(MARGIN + CONTENT_WIDTH - total, y, total, 27).fillAndStroke(CREAM, BORDER)
  doc.font("Outfit-600").fontSize(9.7).fillColor(BLACK)
    .text("TOTAL", MARGIN + 6, y + 8, { align: "right", lineBreak: false, width: CONTENT_WIDTH - total - 14 })
    .text(String(challan.items.reduce((sum, item) => sum + (item.quantity ?? 1), 0)), MARGIN + CONTENT_WIDTH - total, y + 8, { align: "center", lineBreak: false, width: total })
  y += 27 + 14
  doc.font("Outfit-400").fontSize(9).fillColor(BLACK)
    .text("Returnable. Not for sale. Write this challan number on your bill and when sending the items back.", MARGIN, y, { lineBreak: false })
  y += 14 + 14

  drawSignBox(doc, MARGIN, y, `Sent by ${COMPANY_NAME}`, [
    ["Name", cleanText(challan.sentBy ?? "")],
    ["Date", cleanText(formatCalendarDate(challan.challanDate))],
  ])
  doc.image(stamp, MARGIN + 10, y + 26, { fit: [150, 80] })
  drawSignBox(doc, MARGIN + (CONTENT_WIDTH + 14) / 2, y, `Received by ${cleanText(challan.partyName)}`,
    [["Name"], ["Date"], ["Sign / stamp"]])

  const range = doc.bufferedPageRange()
  for (let index = range.start; index < range.start + range.count; index++) {
    doc.switchToPage(index)
    drawFooter(doc)
  }
  doc.end()
  return output
}
