import type { CertificateValues, cocCertificate } from "./definitions"
import { printable, printableDate, renderCertificatePdf } from "./pdf-frame"

type CocValues = CertificateValues<typeof cocCertificate>

const number = (value: string) => (value.trim() ? Number(value) : undefined)
const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`
const decimals = (value: number, digits: number) => value.toFixed(digits)

export function cocMeasures(values: CocValues) {
  const lengthMm = number(values.totalLengthMm)
  const weightGrams = number(values.weightGrams)
  const hexMm = number(values.hexMm)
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
    pressure: psi === undefined ? "NA" : `Up to ${psi} psi; Up to ${Math.round(psi * 0.0689476)} bar`,
    temperature:
      minC === undefined || maxC === undefined
        ? "NA"
        : `${signed(minC)}°C to ${signed(maxC)}°C; ${signed(fahrenheit(minC))}°F to ${signed(fahrenheit(maxC))}°F`,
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
      let y = page.sectionHeading("Product Specification", page.top)
      const productRows = [
        ["Part Description", printable(values.partDescription)],
        ["Part Number", printable(values.partNumber)],
        ["Drawing Number", printable(values.drawingNumber)],
        ["Product Material", printable(values.productMaterial)],
        ["Brand", printable(values.brand)],
        ["A (Total Length)", measures.totalLength],
        ["Connection", printable(values.connection)],
        ["Thread Size", printable(values.threadSize)],
        ["Weight", measures.weight],
        ["Hex", measures.hex],
        ["Pressure Rating", measures.pressure],
        ["Typical Application", printable(values.typicalApplication)],
        ["Vibration", printable(values.vibration)],
        ["Temperature Rating", measures.temperature],
        ["Application", printable(values.application)],
      ] as const
      if (values.productPhoto) {
        const photoWidth = 150
        const tableTop = y
        y = page.fieldTable(productRows, y, {
          area: { x: page.x + photoWidth, width: page.width - photoWidth },
          labelWidth: 125,
        })
        page.photo(values.productPhoto, { x: page.x, y: tableTop, width: photoWidth, height: y - tableTop })
      } else {
        y = page.fieldTable(productRows, y, { labelWidth: 170 })
      }

      y = page.sectionHeading("Supplier And Product Lot Details", y + 12)
      y = page.fieldTable(
        [
          ["Supplier Name", printable(values.supplierName)],
          ["Supplier Number", printable(values.supplierNumber)],
          ["Purchase Order", printable(values.poNumber)],
          ["Purchase Order Date", printableDate(values.poDate)],
          ["Quantity", printable(values.quantity)],
          ["Lot/Heat Number", printable(values.lotNumber)],
        ],
        y,
        { columns: 2, labelWidth: 105 }
      )

      y = page.sectionHeading("Product Requirement And Evidence Details", y + 12)
      y = page.fieldTable(
        [
          ["Quality System Standard", printable(values.qualitySystemStandard)],
          ["Material Standard", printable(values.materialStandard)],
          ["Thread Standard", printable(values.threadStandard)],
          ["Dimension Requirement", printable(values.dimensionRequirement)],
        ],
        y,
        { labelWidth: 170 }
      )

      y = page.paragraph(
        [
          {
            text: "All technical requirements of the contract are satisfied. Quality and performance are in accordance with the contract, the specifications, and all references and associated contractual drawings and documents. I, as a supplier to ",
          },
          { text: printable(values.customerName), bold: true },
          {
            text: ", acknowledge and certify the material covered under this document is produced in accordance with the above.",
          },
        ],
        y + 12,
        "left"
      )

      const signTop = y + 10
      const stampWidth = 160
      const signRowsEnd = page.fieldTable(
        [
          ["Signed By", printable(values.signatoryName)],
          ["Designation", printable(values.signatoryDesignation)],
          ["Completion Date", printableDate(values.completionDate)],
        ],
        signTop,
        { area: { x: page.x, width: page.width - stampWidth }, labelWidth: 170 }
      )
      page.stamp({
        x: page.x + page.width - stampWidth,
        y: signTop,
        width: stampWidth,
        height: Math.max(80, signRowsEnd - signTop),
      })
    }
  )
}
