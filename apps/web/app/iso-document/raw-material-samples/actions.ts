"use server"

import { MaterialSampleError, type MaterialSampleType } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect, unstable_rethrow } from "next/navigation"

import { rawMaterialSampleList } from "@/lib/iso-documents"
import { openMaterialSamples, sampleChallanHref } from "@/lib/material-samples"

export type SampleFormState = { error: string; saved?: boolean }

const text = (data: FormData, name: string) => data.get(name)?.toString() ?? ""
const quantity = (value: unknown) => (String(value ?? "").trim() === "" ? NaN : Number(value))

/** Runs one change to the list and shows its problem, if any, on the form. */
async function change(
  save: (list: Awaited<ReturnType<typeof openMaterialSamples>>) => Promise<unknown>
): Promise<SampleFormState> {
  try {
    await save(await openMaterialSamples("update"))
    revalidatePath(rawMaterialSampleList.href, "layout")
    return { error: "", saved: true }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof MaterialSampleError) return { error: error.message }
    console.error("Raw material sample list was not saved.", error)
    return { error: "Could not save. Try again." }
  }
}

export async function addSampleAction(_state: SampleFormState, data: FormData) {
  return change(({ actorUserId, samples }) => samples.add({
    actorUserId,
    code: text(data, "code"),
    descriptions: data.getAll("description").map(String),
    location: text(data, "location"),
    quantity: quantity(data.get("quantity")),
    sampleType: text(data, "sample_type") as MaterialSampleType,
  }))
}

export async function editSampleAction(_state: SampleFormState, data: FormData) {
  return change(({ actorUserId, samples }) => samples.edit({
    actorUserId,
    code: text(data, "code"),
    location: text(data, "location"),
    quantity: quantity(data.get("quantity")),
    reason: text(data, "reason"),
    sampleId: text(data, "sample_id"),
  }))
}

export async function receiveNewSampleAction(_state: SampleFormState, data: FormData) {
  return change(({ actorUserId, samples }) => samples.receiveNew({
    actorUserId,
    location: text(data, "location"),
    partyChallanNumber: text(data, "party_challan_number"),
    partyName: text(data, "party_name"),
    quantity: quantity(data.get("quantity")),
    sampleId: text(data, "sample_id"),
  }))
}

/** Each sample's quantity arrives as `quantity:<sample id>`. */
function sampleQuantities(data: FormData) {
  return [...data.entries()].flatMap(([name, value]) =>
    name.startsWith("quantity:")
      ? [{ quantity: String(value).trim() === "" ? 0 : Number(value), sampleId: name.slice(9) }]
      : []
  )
}

export async function giveOutSamplesAction(_state: SampleFormState, data: FormData) {
  let challanId = ""
  const party = text(data, "party")
  const state = await change(async ({ actorUserId, samples }) => {
    challanId = await samples.giveOut({
      actorUserId,
      items: sampleQuantities(data),
      party: party === "OTHER"
        ? { address: text(data, "party_address"), name: text(data, "party_name") }
        : { id: party },
      purpose: text(data, "purpose"),
    })
  })
  if (state.saved) redirect(sampleChallanHref(challanId))
  return state
}

export async function receiveBackSamplesAction(_state: SampleFormState, data: FormData) {
  return change(({ actorUserId, samples }) => samples.receiveBack({
    actorUserId,
    challanId: text(data, "challan_id"),
    items: sampleQuantities(data),
    partyChallanNumber: text(data, "party_challan_number"),
    remark: text(data, "remark"),
  }))
}
