import { readFile } from "node:fs/promises"
import path from "node:path"

import { BLACK, CREAM, GREEN } from "../branding/pdfkit-layout"
import type { CertificateValues, pfasCertificate } from "./definitions"
import { printable, renderCertificatePdf, type TextRun } from "./pdf-frame"

type PfasValues = CertificateValues<typeof pfasCertificate>

// Brand Guide B: tennis accent, body ink, grey captions; type roles in pt
// (CSS px × 0.75): lede 17px, body 15px, caption 13px, eyebrow 12px.
const TENNIS = "#8BC341"
const TENNIS_TINT = "#F3F9EC"
const INK = "#2A2A26"
const GREY = "#6E6E68"
const RULE = "#D7D9D5"
const LEDE = 12.75
const BODY = 11.25
const CAPTION = 9.75
const EYEBROW = 9
const SUPPLIER = "Mayank Raw Mint Pvt. Ltd."
// PFAS declarations are always signed by the Director, using the matching signature image.
const SIGNATORY = { name: "Shivam Pansara", designation: "Director" }

let signatureImage: Promise<Buffer> | undefined
const loadSignature = () =>
  (signatureImage ??= readFile(
    path.join(process.cwd(), "lib/branding/assets/shivam-pansara-signature.png")
  ))

export async function renderPfasPdf(
  referenceNumber: string,
  values: PfasValues,
  meta: { title: string; formNumber: string }
) {
  const signature = await loadSignature()
  return renderCertificatePdf(
    { ...meta, referenceNumber, date: values.declarationDate },
    (page) => {
      const { doc } = page.ctx
      const x = page.x + 16
      const width = page.width - 32

      // Key facts strip: eyebrow label over a large value, per column.
      const customer = values.customerName.trim()
      const facts = [
        { label: "Part Number", value: printable(values.partNumber), note: values.partDescription.trim() },
        { label: "Purchase Order", value: printable(values.poNumber), note: "" },
        ...(customer ? [{ label: "Customer", value: customer, note: "" }] : []),
      ]
      const pad = 14
      const columnWidth = width / facts.length
      const textWidth = columnWidth - pad * 2
      const factHeight = (fact: (typeof facts)[number]) => {
        doc.font("Outfit-700").fontSize(15)
        let height = 14 + doc.heightOfString(fact.value, { width: textWidth })
        if (fact.note) {
          doc.font("Outfit-400").fontSize(CAPTION)
          height += 3 + doc.heightOfString(fact.note, { width: textWidth })
        }
        return height
      }
      const panelTop = page.top + 18
      const panelHeight = Math.max(...facts.map(factHeight)) + pad * 2
      page.ensureFits(panelTop + panelHeight)
      doc.roundedRect(x, panelTop, width, panelHeight, 10).fill(CREAM)
      facts.forEach((fact, index) => {
        const left = x + index * columnWidth
        if (index > 0)
          doc
            .moveTo(left, panelTop + pad)
            .lineTo(left, panelTop + panelHeight - pad)
            .lineWidth(0.75)
            .stroke(RULE)
        doc
          .font("Outfit-600")
          .fontSize(EYEBROW)
          .fillColor(GREEN)
          .text(fact.label.toUpperCase(), left + pad, panelTop + pad, {
            characterSpacing: 1.4,
            lineBreak: false,
            width: textWidth,
          })
        doc
          .font("Outfit-700")
          .fontSize(15)
          .fillColor(BLACK)
          .text(fact.value, left + pad, panelTop + pad + 14, { width: textWidth })
        if (fact.note)
          doc
            .font("Outfit-400")
            .fontSize(CAPTION)
            .fillColor(GREY)
            .text(fact.note, { width: textWidth })
      })

      // The declaration itself, in the brand "principle" callout.
      const statement: TextRun[] = [
        { text: "We hereby declare that part number " },
        { text: printable(values.partNumber), bold: true },
        { text: `, supplied by ${SUPPLIER}${customer ? " to " : ""}` },
        ...(customer ? [{ text: customer, bold: true }] : []),
        { text: " against purchase order " },
        { text: printable(values.poNumber), bold: true },
        { text: ", is free from intentionally added PFAS (Per- and Polyfluoroalkyl Substances)." },
      ]
      const calloutTop = panelTop + panelHeight + 26
      const calloutPad = 18
      const calloutTextWidth = width - calloutPad * 2 - 4
      doc.font("Outfit-700").fontSize(LEDE)
      const statementHeight = doc.heightOfString(statement.map((run) => run.text).join(""), {
        lineGap: 4,
        width: calloutTextWidth,
      })
      const calloutHeight = statementHeight + calloutPad * 2
      page.ensureFits(calloutTop + calloutHeight)
      doc.rect(x, calloutTop, width, calloutHeight).fill(TENNIS_TINT)
      doc.rect(x, calloutTop, 4, calloutHeight).fill(TENNIS)
      doc.fillColor(BLACK)
      statement.forEach((run, index) => {
        doc.font(run.bold ? "Outfit-700" : "Outfit-500").fontSize(LEDE)
        const options = { continued: index < statement.length - 1, lineGap: 4, width: calloutTextWidth }
        if (index === 0) doc.text(run.text, x + calloutPad + 4, calloutTop + calloutPad, options)
        else doc.text(run.text, options)
      })

      // Basis and validity, in body type.
      const body = (text: string, top: number, indent = 0) => {
        doc.font("Outfit-400").fontSize(BODY)
        const height = doc.heightOfString(text, { lineGap: 3, width: width - indent })
        page.ensureFits(top + height)
        doc.fillColor(INK).text(text, x + indent, top, { lineGap: 3, width: width - indent })
        return top + height
      }
      let y = body("This declaration is based on:", calloutTop + calloutHeight + 24)
      for (const basis of [
        "Raw material specifications",
        "Supplier declarations",
        "Internal material control processes",
      ]) {
        doc.rect(x + 2, y + 10, 5, 5).fill(TENNIS)
        y = body(basis, y + 6, 18)
      }
      y = body(
        "To the best of our knowledge, this product does not contain PFAS substances above regulatory threshold limits.",
        y + 16
      )
      y = body(
        "This declaration is valid unless there are changes in material composition or regulatory requirements.",
        y + 10
      )

      // Centred sign-off: signature over a rule, then name, designation, company.
      const signatureTop = y + 30
      const signatureHeight = 62
      page.ensureFits(signatureTop + signatureHeight)
      doc.image(signature, x, signatureTop, {
        align: "center",
        fit: [width, signatureHeight],
        valign: "bottom",
      })
      y = signatureTop + signatureHeight + 6
      page.ensureFits(y + 52)
      const ruleWidth = 180
      doc
        .moveTo(x + (width - ruleWidth) / 2, y)
        .lineTo(x + (width + ruleWidth) / 2, y)
        .lineWidth(0.75)
        .stroke(RULE)
      const centred = { align: "center", lineBreak: false, width } as const
      doc.font("Outfit-700").fontSize(12).fillColor(BLACK).text(SIGNATORY.name, x, y + 8, centred)
      doc.font("Outfit-500").fontSize(BODY).fillColor(GREEN).text(SIGNATORY.designation, x, y + 25, centred)
      doc.font("Outfit-400").fontSize(CAPTION).fillColor(GREY).text(SUPPLIER, x, y + 41, centred)
    }
  )
}
