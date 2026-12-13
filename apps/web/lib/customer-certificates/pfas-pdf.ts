import type { CertificateValues, pfasCertificate } from "./definitions"
import { printable, printableDate, renderCertificatePdf } from "./pdf-frame"

type PfasValues = CertificateValues<typeof pfasCertificate>

const SUPPLIER = "Mayank Raw Mint Pvt. Ltd."

export function renderPfasPdf(
  referenceNumber: string,
  values: PfasValues,
  meta: { title: string; formNumber: string }
) {
  return renderCertificatePdf(
    { ...meta, referenceNumber, date: values.declarationDate },
    (page) => {
      let y = page.sectionHeading("Part And Order Details", page.top)
      y = page.fieldTable(
        [
          ["Part Number", printable(values.partNumber)],
          ["Part Description", printable(values.partDescription)],
          ["Purchase Order", printable(values.poNumber)],
          ["Customer", printable(values.customerName)],
          ["Supplier", SUPPLIER],
        ],
        y,
        { labelWidth: 170 }
      )

      y = page.sectionHeading("Declaration", y + 16)
      const customer = values.customerName.trim()
      y = page.paragraph(
        [
          { text: "We hereby declare that part number " },
          { text: printable(values.partNumber), bold: true },
          { text: `, supplied by ${SUPPLIER}${customer ? " to " : ""}` },
          ...(customer ? [{ text: customer, bold: true }] : []),
          { text: " against purchase order " },
          { text: printable(values.poNumber), bold: true },
          {
            text: ", is free from intentionally added PFAS (Per- and Polyfluoroalkyl Substances).",
          },
        ],
        y,
        "left"
      )
      y = page.paragraph([{ text: "This declaration is based on:" }], y + 10, "left")
      for (const basis of [
        "Raw material specifications",
        "Supplier declarations",
        "Internal material control processes",
      ])
        y = page.paragraph([{ text: `•  ${basis}` }], y + 3, "left")
      y = page.paragraph(
        [
          {
            text: "To the best of our knowledge, this product does not contain PFAS substances above regulatory threshold limits.",
          },
        ],
        y + 10,
        "left"
      )
      y = page.paragraph(
        [
          {
            text: "This declaration is valid unless there are changes in material composition or regulatory requirements.",
          },
        ],
        y + 8,
        "left"
      )

      const signTop = y + 20
      const stampWidth = 160
      const signRowsEnd = page.fieldTable(
        [
          ["For", SUPPLIER],
          ["Signed By", printable(values.signatoryName)],
          ["Designation", printable(values.signatoryDesignation)],
          ["Declaration Date", printableDate(values.declarationDate)],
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
