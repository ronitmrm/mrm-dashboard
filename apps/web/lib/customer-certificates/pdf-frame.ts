import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { readFile } from "node:fs/promises"
import path from "node:path"
import PDFDocument from "pdfkit"

import { registerPdfKitBrandFonts } from "../branding/pdfkit-fonts"
import {
  BLACK,
  CREAM,
  GREEN,
  drawLogo,
  drawPicture,
  type Box,
  type PdfContext,
} from "../branding/pdfkit-layout"

// Shared one-page A4 frame for Customer Certificates (CoC, PFAS, ...):
// brand header + title band, field tables, declaration text, signature stamp,
// green company footer. Content that does not fit one page is rejected.
const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
export const CERTIFICATE_MARGIN = 32
export const CERTIFICATE_CONTENT_WIDTH = PAGE_WIDTH - CERTIFICATE_MARGIN * 2
const CONTENT_TOP = 132
const FOOTER_TOP = 800
const BORDER = "#D7D9D5"
const WHITE = "#FFFFFF"
const COMPANY_NAME = "Mayank Raw Mint Pvt. Ltd."
const COMPANY_ADDRESS =
  "Plot no. 10 to 15, B/h Murlidhar Tractor, Hapa Industrial Area, Jamnagar, Gujarat, 361120, India"

export type TextRun = { text: string; bold?: boolean }

let signatureStamp: Promise<Buffer> | undefined
function loadSignatureStamp() {
  return (signatureStamp ??= readFile(
    path.join(process.cwd(), "lib/branding/assets/authorized-signature-stamp.png")
  ))
}

/** "NA" for blanks so every printed row has a value. */
export function printable(value: string | undefined) {
  return value?.trim() || "NA"
}

export function printableDate(value: string | undefined) {
  return value ? formatCalendarDate(value) : "NA"
}

function createPage(ctx: PdfContext, stamp: Buffer) {
  const { doc } = ctx
  const x = CERTIFICATE_MARGIN
  const width = CERTIFICATE_CONTENT_WIDTH

  function ensureFits(bottom: number) {
    if (bottom > FOOTER_TOP - 8)
      throw new Error(
        "The certificate does not fit on one page. Shorten the longest entries and try again."
      )
    return bottom
  }

  function cellHeight(text: string, cellWidth: number, font: string) {
    doc.font(font).fontSize(9)
    return Math.max(17, doc.heightOfString(text, { width: cellWidth - 12, lineGap: 1 }) + 5)
  }

  function cell(box: Box, text: string, label: boolean) {
    doc.lineWidth(0.5).rect(box.x, box.y, box.width, box.height).fillAndStroke(label ? CREAM : WHITE, BORDER)
    const font = label ? "Outfit-500" : "Outfit-600"
    const textHeight = cellHeight(text, box.width, font) - 5
    doc
      .font(font)
      .fontSize(9)
      .fillColor(BLACK)
      .text(text, box.x + 6, box.y + (box.height - textHeight) / 2, {
        align: label ? "left" : "center",
        lineGap: 1,
        width: box.width - 12,
      })
  }

  return {
    ctx,
    x,
    width,
    top: CONTENT_TOP,

    sectionHeading(title: string, y: number) {
      doc.font("Outfit-700").fontSize(11).fillColor(GREEN).text(title, x, y, { lineBreak: false, width })
      return ensureFits(y + 18)
    },

    /**
     * Label/value rows. `columns: 2` places two pairs side by side.
     * `area` narrows the table (e.g. beside a photo).
     */
    fieldTable(
      rows: readonly (readonly [label: string, value: string])[],
      y: number,
      options: { columns?: 1 | 2; labelWidth?: number; area?: { x: number; width: number } } = {}
    ) {
      const columns = options.columns ?? 1
      const areaX = options.area?.x ?? x
      const areaWidth = options.area?.width ?? width
      const pairWidth = areaWidth / columns
      const labelWidth = options.labelWidth ?? Math.min(150, pairWidth * 0.42)
      for (let index = 0; index < rows.length; index += columns) {
        const pairs = rows.slice(index, index + columns)
        const height = Math.max(
          ...pairs.flatMap(([label, value]) => [
            cellHeight(label, labelWidth, "Outfit-500"),
            cellHeight(value, pairWidth - labelWidth, "Outfit-600"),
          ])
        )
        ensureFits(y + height)
        pairs.forEach(([label, value], pair) => {
          const left = areaX + pair * pairWidth
          cell({ x: left, y, width: labelWidth, height }, label, true)
          cell({ x: left + labelWidth, y, width: pairWidth - labelWidth, height }, value, false)
        })
        y += height
      }
      return y
    },

    paragraph(runs: readonly TextRun[], y: number, align: "left" | "center" | "justify" = "center") {
      const plain = runs.map((run) => run.text).join("")
      doc.font("Outfit-600").fontSize(9)
      const height = doc.heightOfString(plain, { width, lineGap: 2 })
      ensureFits(y + height)
      doc.fillColor(BLACK)
      runs.forEach((run, index) => {
        doc.font(run.bold ? "Outfit-700" : "Outfit-400").fontSize(9)
        const options = { align, continued: index < runs.length - 1, lineGap: 2, width }
        if (index === 0) doc.text(run.text, x, y, options)
        else doc.text(run.text, options)
      })
      return y + height
    },

    photo(dataUrl: string, box: Box) {
      // Uploaded pictures are flattened onto cream (see prepareBrandingPicture).
      doc.lineWidth(0.5).rect(box.x, box.y, box.width, box.height).fillAndStroke(CREAM, BORDER)
      drawPicture(ctx, dataUrl, { x: box.x + 6, y: box.y + 6, width: box.width - 12, height: box.height - 12 }, true)
    },

    /** Company authorized-signatory stamp, in a bordered cell unless `framed: false`. */
    stamp(box: Box, { framed = true }: { framed?: boolean } = {}) {
      ensureFits(box.y + box.height)
      if (!framed) {
        doc.image(stamp, box.x, box.y, { fit: [box.width, box.height] })
        return
      }
      doc.lineWidth(0.5).rect(box.x, box.y, box.width, box.height).fillAndStroke(WHITE, BORDER)
      doc.image(stamp, box.x + 6, box.y + 4, {
        fit: [box.width - 12, box.height - 8],
        align: "center",
        valign: "center",
      })
    },

    /** Throws the one-page error when `bottom` runs into the footer. */
    ensureFits,
  }
}

export type CertificatePage = ReturnType<typeof createPage>

function drawHeader(
  ctx: PdfContext,
  meta: { title: string; referenceNumber: string; formNumber: string; date: string }
) {
  const { doc } = ctx
  drawLogo(ctx, CERTIFICATE_MARGIN, 22, 40)
  doc.font("Outfit-800").fontSize(22).fillColor(GREEN).text("MAYANK RAW MINT", CERTIFICATE_MARGIN + 52, 20, { lineBreak: false })
  doc.font("Outfit-400").fontSize(10.5).fillColor(GREEN).text("Precision Brass Fittings & Metal Components", CERTIFICATE_MARGIN + 52, 46, { lineBreak: false })
  const metaX = PAGE_WIDTH - CERTIFICATE_MARGIN - 190
  ;[
    ["Certificate No.", meta.referenceNumber],
    ["Form No.", meta.formNumber],
    ["Date", printableDate(meta.date)],
  ].forEach(([label, value], index) => {
    const y = 20 + index * 15
    doc.font("Outfit-500").fontSize(8.5).fillColor(GREEN).text(label!, metaX, y, { lineBreak: false, width: 80 })
    doc.font("Outfit-600").fontSize(8.5).fillColor(BLACK).text(value!, metaX + 80, y, { align: "right", lineBreak: false, width: 110 })
  })
  doc.rect(0, 80, PAGE_WIDTH, 40).fill(GREEN)
  doc.font("Outfit-800").fontSize(19).fillColor(WHITE).text(meta.title.toUpperCase(), 0, 90, {
    align: "center",
    lineBreak: false,
    width: PAGE_WIDTH,
  })
}

function drawFooter(doc: PDFKit.PDFDocument) {
  doc.rect(0, FOOTER_TOP, PAGE_WIDTH, PAGE_HEIGHT - FOOTER_TOP).fill(GREEN)
  doc.font("Outfit-600").fontSize(9.5).fillColor(WHITE).text(COMPANY_NAME, 0, FOOTER_TOP + 9, {
    align: "center",
    lineBreak: false,
    width: PAGE_WIDTH,
  })
  doc.font("Outfit-400").fontSize(8).fillColor(WHITE).text(COMPANY_ADDRESS, 0, FOOTER_TOP + 24, {
    align: "center",
    lineBreak: false,
    width: PAGE_WIDTH,
  })
}

function collectPdfBytes(doc: PDFKit.PDFDocument) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = []
    doc.on("data", (chunk: Buffer) => chunks.push(chunk))
    doc.once("error", reject)
    doc.once("end", () => resolve(Buffer.concat(chunks)))
  })
}

export async function renderCertificatePdf(
  meta: { title: string; referenceNumber: string; formNumber: string; date: string },
  draw: (page: CertificatePage) => void
) {
  const doc = new PDFDocument({
    autoFirstPage: false,
    compress: true,
    fontLayoutCache: false,
    info: {
      Author: COMPANY_NAME,
      Creator: "MRM Dashboard",
      Producer: "MRM Dashboard",
      Subject: meta.title,
      Title: `${meta.referenceNumber} ${meta.title}`,
    },
    margin: 0,
    size: [PAGE_WIDTH, PAGE_HEIGHT],
  })
  const output = collectPdfBytes(doc)
  try {
    const [fonts, stamp] = await Promise.all([registerPdfKitBrandFonts(doc), loadSignatureStamp()])
    const ctx = { doc, fonts }
    doc.addPage({ margin: 0, size: [PAGE_WIDTH, PAGE_HEIGHT] })
    drawHeader(ctx, meta)
    draw(createPage(ctx, stamp))
    drawFooter(doc)
  } catch (error) {
    doc.end()
    await output.catch(() => undefined)
    throw error
  }
  doc.end()
  return output
}
