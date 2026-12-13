import { BLACK, CREAM, GREEN, drawPicture } from "../branding/pdfkit-layout"
import type { CertificateValues, cocCertificate } from "./definitions"
import {
  printable,
  printableDate,
  renderCertificatePdf,
  type CertificatePage,
  type TextRun,
} from "./pdf-frame"

type CocValues = CertificateValues<typeof cocCertificate>
type Item = readonly [label: string, value: string]

// Same palette and type roles as the PFAS letter (Brand Guide B).
const TENNIS = "#8BC341"
const TENNIS_TINT = "#F3F9EC"
const GREY = "#6E6E68"
const RULE = "#E2E4DF"
const EYEBROW = 8.25
const LABEL = 8.75
const VALUE = 9.75
const COLUMN_GAP = 24
const LABEL_WIDTH = 96
const ROW_PADDING = 4.5

const number = (value: string) => (value.trim() ? Number(value) : undefined)
const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`
const decimals = (value: number, digits: number) => value.toFixed(digits)

export function cocMeasures(values: CocValues) {
  const lengthMm = number(values.totalLengthMm)
  const weightGrams = number(values.weightGrams)
  const hexMm = number(values.hexMm)
  const widthMm = number(values.widthMm)
  const psi = number(values.pressurePsi)
  const minC = number(values.temperatureMinC)
  const maxC = number(values.temperatureMaxC)
  const fahrenheit = (celsius: number) => Math.round((celsius * 9) / 5 + 32)
  return {
    totalLength:
      lengthMm === undefined ? "NA" : `${decimals(lengthMm / 25.4, 3)} in (${decimals(lengthMm, 2)} mm)`,
    weight:
      weightGrams === undefined
        ? "NA"
        : `${decimals(weightGrams / 453.59237, 4)} LBS (${decimals(weightGrams, 2)} Gram)`,
    hex: hexMm === undefined ? "NA" : `${decimals(hexMm / 25.4, 3)} in (${decimals(hexMm, 2)} mm)`,
    /** Only some parts have a width; undefined leaves the row off the PDF. */
    width: widthMm === undefined ? undefined : `${decimals(widthMm / 25.4, 3)} in (${decimals(widthMm, 2)} mm)`,
    pressure: psi === undefined ? "NA" : `Up to ${psi} psi; Up to ${Math.round(psi * 0.0689476)} bar`,
    temperature:
      minC === undefined || maxC === undefined
        ? "NA"
        : `${signed(minC)}°C to ${signed(maxC)}°C\n${signed(fahrenheit(minC))}°F to ${signed(fahrenheit(maxC))}°F`,
  }
}

/** Layout helpers on the PFAS letter grid: content inset 16pt inside the header margin. */
function layout(page: CertificatePage) {
  const { doc } = page.ctx
  const x = page.x + 16
  const width = page.width - 32
  const columnWidth = (width - COLUMN_GAP) / 2
  const valueWidth = columnWidth - LABEL_WIDTH

  const eyebrow = (text: string, left: number, top: number, color = GREEN, textWidth = width) =>
    doc
      .font("Outfit-600")
      .fontSize(EYEBROW)
      .fillColor(color)
      .text(text.toUpperCase(), left, top, { characterSpacing: 1.2, lineBreak: false, width: textWidth })

  const textHeight = (text: string, font: string, size: number, textWidth: number) => {
    doc.font(font).fontSize(size)
    return doc.heightOfString(text, { lineGap: 1, width: textWidth })
  }

  return {
    x,
    width,
    columnWidth,

    /** Eyebrow title over a green rule; returns where rows start. */
    section(title: string, top: number) {
      eyebrow(title, x, top)
      page.ensureFits(top + 16)
      doc.moveTo(x, top + 14).lineTo(x + width, top + 14).lineWidth(0.9).stroke(GREEN)
      return top + 14
    },

    /** Two columns of label/value rows, each row closed by a hairline. */
    rows(items: readonly Item[], top: number, columns: 1 | 2 = 2) {
      let y = top
      for (let index = 0; index < items.length; index += columns) {
        const row = items.slice(index, index + columns)
        const height =
          Math.max(
            ...row.map(([label, value]) =>
              Math.max(
                textHeight(label, "Outfit-500", LABEL, LABEL_WIDTH - 8),
                textHeight(value, "Outfit-600", VALUE, valueWidth)
              )
            )
          ) +
          ROW_PADDING * 2
        page.ensureFits(y + height)
        row.forEach(([label, value], column) => {
          const left = x + column * (columnWidth + COLUMN_GAP)
          doc
            .font("Outfit-500")
            .fontSize(LABEL)
            .fillColor(GREY)
            .text(label, left, y + ROW_PADDING + 0.75, { lineGap: 1, width: LABEL_WIDTH - 8 })
          doc
            .font("Outfit-600")
            .fontSize(VALUE)
            .fillColor(BLACK)
            .text(value, left + LABEL_WIDTH, y + ROW_PADDING, { lineGap: 1, width: valueWidth })
          doc
            .moveTo(left, y + height)
            .lineTo(left + columnWidth, y + height)
            .lineWidth(0.6)
            .stroke(RULE)
        })
        y += height
      }
      return y
    },

    /** Cream product panel: photo, description and four key facts. */
    hero(values: CocValues, top: number) {
      const pad = 12
      const photoSize = 100
      const hasPhoto = Boolean(values.productPhoto)
      const textX = x + pad + (hasPhoto ? photoSize + 18 : 0)
      const textWidth = x + width - pad - textX
      const facts: Item[] = [
        ["Part Number", printable(values.partNumber)],
        ["Drawing No.", printable(values.drawingNumber)],
        ["Material", printable(values.productMaterial)],
        ["Grade", printable(values.productGrade)],
        ["Brand", printable(values.brand)],
      ]
      const factWidth = textWidth / facts.length
      const descriptionHeight = textHeight(printable(values.partDescription), "Outfit-700", 15, textWidth)
      const factsHeight = Math.max(
        ...facts.map(([, value]) => textHeight(value, "Outfit-600", 10.5, factWidth - 10))
      )
      const contentHeight = 13 + descriptionHeight + 14 + 13 + factsHeight
      const height = Math.max(hasPhoto ? photoSize : 0, contentHeight) + pad * 2
      page.ensureFits(top + height)
      doc.roundedRect(x, top, width, height, 10).fill(CREAM)
      if (hasPhoto)
        // Uploaded photos are flattened onto the same cream (prepareBrandingPicture).
        drawPicture(page.ctx, values.productPhoto, { x: x + pad, y: top + (height - photoSize) / 2, width: photoSize, height: photoSize }, true, 6)
      let y = top + (height - contentHeight) / 2
      eyebrow("Part Description", textX, y, GREEN, textWidth)
      doc.font("Outfit-700").fontSize(15).fillColor(BLACK).text(printable(values.partDescription), textX, y + 13, { lineGap: 1, width: textWidth })
      y += 13 + descriptionHeight + 14
      facts.forEach(([label, value], index) => {
        const left = textX + index * factWidth
        doc.font("Outfit-500").fontSize(LABEL).fillColor(GREY).text(label, left, y, { lineBreak: false, width: factWidth - 10 })
        doc.font("Outfit-600").fontSize(10.5).fillColor(BLACK).text(value, left, y + 13, { lineGap: 1, width: factWidth - 10 })
      })
      return top + height
    },

    /** Tennis-tint callout with a left accent bar, as on the PFAS letter. */
    callout(runs: readonly TextRun[], top: number) {
      const pad = 12
      const textWidth = width - pad * 2 - 4
      const height = textHeight(runs.map((run) => run.text).join(""), "Outfit-600", 9.5, textWidth) + pad * 2 + 2
      page.ensureFits(top + height)
      doc.rect(x, top, width, height).fill(TENNIS_TINT)
      doc.rect(x, top, 4, height).fill(TENNIS)
      doc.fillColor(BLACK)
      runs.forEach((run, index) => {
        doc.font(run.bold ? "Outfit-700" : "Outfit-500").fontSize(9.5)
        const options = { continued: index < runs.length - 1, lineGap: 1.5, width: textWidth }
        if (index === 0) doc.text(run.text, x + pad + 4, top + pad, options)
        else doc.text(run.text, options)
      })
      return top + height
    },
  }
}

export function renderCocPdf(
  referenceNumber: string,
  values: CocValues,
  meta: { title: string; formNumber: string }
) {
  const measures = cocMeasures(values)
  return renderCertificatePdf(
    { ...meta, referenceNumber, date: values.completionDate },
    (page) => {
      const grid = layout(page)
      let y = grid.hero(values, page.top + 6)

      y = grid.section("Technical Specification", y + 14)
      y = grid.rows(
        [
          ["A (Total Length)", measures.totalLength],
          ...(measures.width ? [["Width", measures.width] as const] : []),
          ["Connection", printable(values.connection)],
          ["Hex", measures.hex],
          ["Thread Size", printable(values.threadSize)],
          ["Weight", measures.weight],
          ["Pressure Rating", measures.pressure],
          ["Temperature Rating", measures.temperature],
          ["Vibration", printable(values.vibration)],
          ["Typical Application", printable(values.typicalApplication)],
          ["Application", printable(values.application)],
        ],
        y
      )

      y = grid.section("Supplier And Product Lot Details", y + 14)
      y = grid.rows(
        [
          ["Supplier Name", printable(values.supplierName)],
          ["Purchase Order", printable(values.poNumber)],
          ["Supplier Number", printable(values.supplierNumber)],
          ["Purchase Order Date", printableDate(values.poDate)],
          ["Lot/Heat Number", printable(values.lotNumber)],
          ["Quantity", printable(values.quantity)],
        ],
        y
      )

      y = grid.section("Product Requirement And Evidence", y + 14)
      y = grid.rows(
        [
          ["Quality System", printable(values.qualitySystemStandard)],
          ["Material Standard", printable(values.materialStandard)],
          ["Thread Standard", printable(values.threadStandard)],
          ["Dimensions", printable(values.dimensionRequirement)],
        ],
        y
      )

      y = grid.callout(
        [
          {
            text: "All technical requirements of the contract are satisfied. Quality and performance are in accordance with the contract, the specifications, and all references and associated contractual drawings and documents. I, as a supplier to ",
          },
          { text: printable(values.customerName), bold: true },
          {
            text: ", acknowledge and certify that the material covered under this document is produced in accordance with the above.",
          },
        ],
        y + 14
      )

      // Sign-off: details in the left column, stamp aligned to the right column.
      const signTop = y + 10
      const signEnd = grid.rows(
        [
          ["Signed By", printable(values.signatoryName)],
          ["Designation", printable(values.signatoryDesignation)],
          ["Completion Date", printableDate(values.completionDate)],
        ],
        signTop,
        1
      )
      page.stamp({
        x: grid.x + grid.columnWidth + COLUMN_GAP,
        y: signTop + 4,
        width: grid.columnWidth,
        height: Math.max(66, signEnd - signTop - 4),
      })
    }
  )
}
