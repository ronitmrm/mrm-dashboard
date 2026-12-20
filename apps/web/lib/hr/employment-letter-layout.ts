import { readFile } from "node:fs/promises"
import path from "node:path"
import PDFDocument from "pdfkit"

export const LETTER_WIDTH = 595.5
export const LETTER_HEIGHT = 842.25
export const LETTER_LEFT = 59.55
export const LETTER_BODY_WIDTH = LETTER_WIDTH - LETTER_LEFT * 2
export const LETTER_GREEN = "#006B4A"
export const A5_WIDTH = 419.53
export const A5_HEIGHT = 595.28

export async function createEmploymentLetterPdf(
  type: "offer" | "appointment" | "relieving" | "increment" | "salary" | "ctc" | "quarters-in" | "quarters-out",
  employeeName: string
) {
  // Title fonts are subsets from the supplied templates; newer letters use Outfit Medium.
  const titleFont = type === "offer" || type === "appointment"
    ? path.join(process.cwd(), "lib/hr/assets", `${type}-title.ttf`)
    : path.join(process.cwd(), "lib/pricing/assets/Outfit-Medium.ttf")
  const [regular, medium, title, header, footer] = await Promise.all([
    readFile(path.join(process.cwd(), "lib/pricing/assets/Outfit-Regular.ttf")),
    readFile(path.join(process.cwd(), "lib/pricing/assets/Outfit-Medium.ttf")),
    readFile(titleFont),
    readFile(path.join(process.cwd(), "lib/hr/assets/offer-header.png")),
    readFile(path.join(process.cwd(), "lib/hr/assets/offer-footer.png")),
  ])
  const documentName = type === "salary" ? "Salary Slip"
    : type === "ctc" ? "CTC Letter"
      : type === "quarters-in" ? "Staff Quarters In Slip"
      : type === "quarters-out" ? "Staff Quarters Out Slip"
      : `${type[0]!.toUpperCase()}${type.slice(1)} Letter`
  const doc = new PDFDocument({
    autoFirstPage: false,
    size: [LETTER_WIDTH, LETTER_HEIGHT],
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    info: {
      Title: `${employeeName} ${documentName}`,
      Subject: documentName.toLowerCase(),
      Creator: "MRM Dashboard",
      Producer: "MRM Dashboard",
    },
  })
  doc.registerFont("regular", regular)
  doc.registerFont("medium", medium)
  doc.registerFont("title", title)
  const chunks: Buffer[] = []
  const result = new Promise<Uint8Array>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk))
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))))
    doc.on("error", reject)
  })
  /** A4 page. With fit, an A5 page with the A4 layout shrunk (by scale, moved left by offsetX) to fit it. */
  function addPage(fit?: { scale: number; offsetX: number }) {
    // A shrunk layout draws past the A5 height in its own units; a negative bottom margin stops pdfkit adding pages for it.
    doc.addPage({ size: fit ? [A5_WIDTH, A5_HEIGHT] : [LETTER_WIDTH, LETTER_HEIGHT], margins: { top: 0, bottom: fit ? -LETTER_HEIGHT : 0, left: 0, right: 0 } })
    if (fit) doc.translate(fit.offsetX, 0).scale(fit.scale)
    doc.image(header, 38.7, 23.5, { width: 521.1, height: 69.1 })
    // Quarters slips are kept short: no company footer.
    if (!type.startsWith("quarters")) doc.image(footer, 38.7, 737.1, { width: 524, height: 89.4 })
  }
  async function finish() {
    doc.end()
    return result
  }
  return { doc, addPage, finish }
}
