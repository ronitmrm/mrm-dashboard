import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { readFile } from "node:fs/promises"
import path from "node:path"
import PDFDocument from "pdfkit"

import { registerPdfKitBrandFonts } from "../branding/pdfkit-fonts"
import { signatories, type SignatoryId } from "./signatories"
import {
  BLACK,
  GREEN,
  drawLogo,
  type Box,
  type PdfContext,
} from "../branding/pdfkit-layout"

// Shared one-page A4 frame for Customer Certificates (CoC, PFAS, ...):
// brand header + title band, signature stamp and
// green company footer. Content that does not fit one page is rejected.
const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
export const CERTIFICATE_MARGIN = 32
export const CERTIFICATE_CONTENT_WIDTH = PAGE_WIDTH - CERTIFICATE_MARGIN * 2
const CONTENT_TOP = 132
const FOOTER_TOP = 800
const WHITE = "#FFFFFF"
const COMPANY_NAME = "Mayank Raw Mint Pvt. Ltd."
const COMPANY_ADDRESS =
  "Plot no. 10 to 15, B/h Murlidhar Tractor, Hapa Industrial Area, Jamnagar, Gujarat, 361120, India"

export type TextRun = { text: string; bold?: boolean }

const assets = new Map<string, Promise<Buffer>>()
function loadAsset(file: string) {
  let asset = assets.get(file)
  if (!asset) {
    asset = readFile(path.join(process.cwd(), "lib/branding/assets", file))
    assets.set(file, asset)
  }
  return asset
}

type Images = { stamp: Buffer; signatures: Map<SignatoryId, Buffer> }
async function loadImages(): Promise<Images> {
  const entries = Object.entries(signatories) as [SignatoryId, (typeof signatories)[SignatoryId]][]
  const [stamp, ...signatures] = await Promise.all([
    loadAsset("authorized-signature-stamp.png"),
    ...entries.map(async ([id, person]) =>
      person.signatureFile ? ([id, await loadAsset(person.signatureFile)] as const) : undefined
    ),
  ])
  return { stamp, signatures: new Map(signatures.filter((entry) => entry !== undefined)) }
}

const SIGN_RULE = "#D7D9D5"
const SIGN_GREY = "#6E6E68"

/** "NA" for blanks so every printed row has a value. */
export function printable(value: string | undefined) {
  return value?.trim() || "NA"
}

export function printableDate(value: string | undefined) {
  return value ? formatCalendarDate(value) : "NA"
}

function createPage(ctx: PdfContext, { stamp, signatures }: Images) {
  const { doc } = ctx
  const x = CERTIFICATE_MARGIN
  const width = CERTIFICATE_CONTENT_WIDTH
  let contentBottom = CONTENT_TOP

  /** Records how far content reaches; renderCertificatePdf shrinks it to fit. */
  function ensureFits(bottom: number) {
    contentBottom = Math.max(contentBottom, bottom)
    return bottom
  }

  return {
    ctx,
    x,
    width,
    top: CONTENT_TOP,

    /** Company authorized-signatory stamp, fitted inside `box`. */
    stamp(box: Box) {
      ensureFits(box.y + box.height)
      doc.image(stamp, box.x, box.y, { fit: [box.width, box.height], valign: "center" })
    },

    /**
     * Left-aligned sign-off from the top `y`: signature (or blank signing
     * space when none is on file), a rule, then name, designation and company.
     * Returns the bottom.
     */
    signOff(signatoryId: SignatoryId, y: number, left = x) {
      const person = signatories[signatoryId]
      const signature = signatures.get(signatoryId)
      const signatureHeight = 30
      const lines = [
        ["Outfit-700", 12, BLACK, person.name],
        ["Outfit-500", 11.25, GREEN, person.designation],
        ["Outfit-400", 9.75, SIGN_GREY, COMPANY_NAME],
      ] as const
      const ruleY = y + signatureHeight + 4
      const bottom = ensureFits(ruleY + 8 + lines.length * 16)
      if (signature)
        doc.image(signature, left, y, { fit: [120, signatureHeight], valign: "bottom" })
      doc.moveTo(left, ruleY).lineTo(left + 200, ruleY).lineWidth(0.75).stroke(SIGN_RULE)
      lines.forEach(([font, size, color, text], index) => {
        doc.font(font).fontSize(size).fillColor(color).text(text, left, ruleY + 8 + index * 16, { lineBreak: false })
      })
      return bottom
    },

    /** Call with the bottom of everything drawn, so long content is shrunk to fit. */
    ensureFits,

    get contentBottom() {
      return contentBottom
    },
  }
}

export type CertificatePage = ReturnType<typeof createPage>

function drawHeader(
  ctx: PdfContext,
  meta: { title: string; referenceNumber: string; formReference: string; date: string }
) {
  const { doc } = ctx
  drawLogo(ctx, CERTIFICATE_MARGIN, 22, 40)
  doc.font("Outfit-800").fontSize(22).fillColor(GREEN).text("MAYANK RAW MINT", CERTIFICATE_MARGIN + 52, 20, { lineBreak: false })
  doc.font("Outfit-400").fontSize(10.5).fillColor(GREEN).text("Precision Brass Fittings & Metal Components", CERTIFICATE_MARGIN + 52, 46, { lineBreak: false })
  const metaX = PAGE_WIDTH - CERTIFICATE_MARGIN - 190
  ;[
    ["Certificate No.", meta.referenceNumber],
    ["Form No.", meta.formReference],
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

type CertificateMeta = { title: string; referenceNumber: string; formReference: string; date: string }

const CONTENT_LIMIT = FOOTER_TOP - 8
/** Below this, text gets too small to read; reject instead. */
const MIN_SCALE = 0.8

/**
 * Draws at full size; when the content runs into the footer, draws again with
 * the content area scaled down (anchored at its top, centred) so it fits.
 */
export async function renderCertificatePdf(
  meta: CertificateMeta,
  draw: (page: CertificatePage) => void
) {
  const first = await renderAt(meta, draw, 1)
  if (first.contentBottom <= CONTENT_LIMIT) return first.output
  first.output.catch(() => undefined)
  const scale = (CONTENT_LIMIT - CONTENT_TOP) / (first.contentBottom - CONTENT_TOP)
  if (scale < MIN_SCALE)
    throw new Error(
      "The certificate does not fit on one page. Shorten the longest entries and try again."
    )
  return (await renderAt(meta, draw, scale)).output
}

async function renderAt(
  meta: CertificateMeta,
  draw: (page: CertificatePage) => void,
  scale: number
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
    const [fonts, images] = await Promise.all([registerPdfKitBrandFonts(doc), loadImages()])
    const ctx = { doc, fonts }
    doc.addPage({ margin: 0, size: [PAGE_WIDTH, PAGE_HEIGHT] })
    drawHeader(ctx, meta)
    const page = createPage(ctx, images)
    doc.save()
    doc.translate((PAGE_WIDTH / 2) * (1 - scale), CONTENT_TOP * (1 - scale)).scale(scale)
    draw(page)
    doc.restore()
    drawFooter(doc)
    doc.end()
    return { output, contentBottom: page.contentBottom }
  } catch (error) {
    doc.end()
    await output.catch(() => undefined)
    throw error
  }
}
