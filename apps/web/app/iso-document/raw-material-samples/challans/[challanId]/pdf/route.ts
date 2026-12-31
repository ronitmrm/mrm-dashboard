import { openMaterialSamples } from "@/lib/material-samples"
import { buildStoreChallanPdf } from "@/lib/store/challan-pdf"

export async function GET(_request: Request, { params }: { params: Promise<{ challanId: string }> }) {
  const [{ challanId }, { samples }] = await Promise.all([params, openMaterialSamples()])
  const challan = await samples.getChallan(challanId)
  if (!challan) return new Response("Challan not found.", { status: 404 })
  const pdf = await buildStoreChallanPdf({
    ...challan,
    codeHeadings: ["Code", "Type"],
    items: challan.items.map((item) => ({
      assetCode: item.code,
      assetName: "Raw material sample",
      makeModel: item.description === "-" ? "" : item.description,
      purpose: challan.purpose,
      quantity: item.given,
      typeCode: item.sampleType,
    })),
    storeName: "Quality",
  })
  return new Response(Buffer.from(pdf), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename="${challan.number.replaceAll("/", "-")}.pdf"`,
      "Content-Type": "application/pdf",
    },
  })
}
