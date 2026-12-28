"use server"

import { createEmployeeDataRepository, createPayrollRepository, createRecruitmentRepository, groupEmployeeTerms, salarySplitParts, type SalarySplit } from "@workspace/db"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { ctcSwitchesForMonth } from "@/lib/hr/payroll-cover"
import { istDateValue } from "@/lib/date-time"
import { bonusYear, FIRST_SALARY_MONTH, monthLabel, yearStartOf } from "@/lib/hr/payroll-rules"
import { buildMonthSlips, salaryTerms } from "@/lib/hr/payroll-slips"
import { readSalarySheet } from "@/lib/hr/payroll-sheet"

const manageCapability = "hr.payroll.manage"

function monthFrom(formData: FormData) {
  const month = formData.get("month")?.toString() ?? ""
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a valid salary month.")
  return month
}

export async function uploadSalarySheetAction(formData: FormData) {
  return withCsvImportFeedback(async () => {
    const session = await requireCapability(manageCapability, "/hr/payroll")
    const month = monthFrom(formData)
    const file = formData.get("salary_file")
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose the salary Excel file.")
    if (!/\.xlsx?$/i.test(file.name)) throw new Error("Only Excel files (.xlsx) are accepted.")
    const rows = readSalarySheet(Buffer.from(await file.arrayBuffer()))

    const connectionString = readAuthEnvironment().connectionString
    const recruitment = createRecruitmentRepository({ connectionString })
    const payroll = createPayrollRepository({ connectionString })
    const employeeData = createEmployeeDataRepository({ connectionString })
    try {
      const organizationId = await recruitment.organizationIdForCode("MRMPL")
      const year = bonusYear(month)
      const assignments = await recruitment.listEmployeeAssignments(organizationId)
      const slips = buildMonthSlips({
        month, rows, terms: salaryTerms(assignments),
        earlierSlips: await payroll.listSlips(organizationId, { fromMonth: year.fromMonth, toMonth: month }),
        cover: await ctcSwitchesForMonth({ employeeData, organizationId, terms: groupEmployeeTerms(assignments), month }),
      })
      const bonuses = slips.filter((slip) => slip.bonus > 0).length
      await payroll.replaceMonth({ organizationId, month, fileName: file.name, actorUserId: session.user.id, slips })
      revalidatePath("/hr/payroll")
      return {
        message: `${slips.length} salary slips saved for ${monthLabel(month)} as Draft.${bonuses ? ` Bonus added for ${bonuses} employee${bonuses === 1 ? "" : "s"}.` : ""} Check them, then Finalise.`,
      }
    } finally {
      await Promise.all([recruitment.close(), payroll.close(), employeeData.close()])
    }
  }, "Salary sheet was not uploaded.")
}

async function changeMonthStatus(formData: FormData, status: "FINAL" | "DRAFT") {
  const session = await requireCapability(manageCapability, "/hr/payroll")
  let month = ""
  let outcome: { error?: string; success?: string }
  const payroll = createPayrollRepository({ connectionString: readAuthEnvironment().connectionString })
  const recruitment = createRecruitmentRepository({ connectionString: readAuthEnvironment().connectionString })
  try {
    month = monthFrom(formData)
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    await payroll.setMonthStatus({ organizationId, month, status, actorUserId: session.user.id })
    outcome = {
      success: status === "FINAL"
        ? `${monthLabel(month)} is Final. Employees can now see their slips.`
        : `${monthLabel(month)} is reopened. Employees cannot see these slips until it is Final again.`,
    }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : "Month was not updated." }
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  revalidatePath("/hr/payroll")
  redirect(`/hr/payroll?${new URLSearchParams({ ...(month ? { month } : {}), ...outcome })}`)
}

export async function finalizeSalaryMonthAction(formData: FormData) {
  await changeMonthStatus(formData, "FINAL")
}

export async function reopenSalaryMonthAction(formData: FormData) {
  await changeMonthStatus(formData, "DRAFT")
}

type YearSettingsView = "rates"
type PayrollRepository = ReturnType<typeof createPayrollRepository>

/** Saves one year's settings from a Salary settings tab, then returns to that tab with the outcome. */
async function saveYearSettings(formData: FormData, view: YearSettingsView, savedLabel: string, save: (input: {
  payroll: PayrollRepository; organizationId: string; yearStart: number; actorUserId: string; amount: (name: string, label: string) => number
}) => Promise<void>) {
  const session = await requireCapability(manageCapability, `/hr/payroll?view=${view}`)
  const year = Number(formData.get("year"))
  let outcome: { error?: string; success?: string }
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  try {
    if (!Number.isInteger(year) || year < yearStartOf(FIRST_SALARY_MONTH) || year > yearStartOf(istDateValue().slice(0, 7)) + 1) {
      throw new Error("Choose a valid year.")
    }
    const amount = (name: string, label: string) => {
      const value = Number(formData.get(name)?.toString().trim() || Number.NaN)
      if (!Number.isFinite(value) || value < 0) throw new Error(`Enter ${label} as 0 or more.`)
      return Math.round(value * 100) / 100
    }
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    await save({ payroll, organizationId, yearStart: year, actorUserId: session.user.id, amount })
    outcome = { success: `${savedLabel} saved for ${bonusYear(`${year}-04`).label}.` }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : `${savedLabel} not saved.` }
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  revalidatePath("/hr/payroll")
  redirect(`/hr/payroll?${new URLSearchParams({ view, ...(Number.isInteger(year) ? { year: String(year) } : {}), ...outcome })}`)
}

export async function saveCtcRatesAction(formData: FormData) {
  await saveYearSettings(formData, "rates", "CTC rates", async ({ payroll, amount, ...input }) => {
    const rates = {
      mealPricePerPlate: amount("mealPricePerPlate", "Meal Price Charged per Plate"),
      mealCostPerPlate: amount("mealCostPerPlate", "Company Meal Cost per Plate"),
      uniformYearly: amount("uniformYearly", "Uniform per Year"),
      accommodationMonthly: amount("accommodationMonthly", "Room per Month"),
      leaveEncashmentDays: amount("leaveEncashmentDays", "Leave Encashment Days"),
      tripYearly: amount("tripYearly", "Trip per Year"),
      basicCap: amount("basicCap", "PF Basic Cap"),
      employerPfPercent: amount("employerPfPercent", "Company PF %"),
      edliPercent: amount("edliPercent", "EDLI Insurance %"),
      adminPercent: amount("adminPercent", "PF Admin Charges %"),
    }
    if (rates.basicCap <= 0) throw new Error("PF Basic Cap must be more than 0.")
    if ([rates.employerPfPercent, rates.edliPercent, rates.adminPercent].some((percent) => percent > 100)) throw new Error("A PF percentage cannot be more than 100.")
    if (rates.mealPricePerPlate <= 0) throw new Error("Meal Price Charged per Plate must be more than 0.")
    if (rates.mealCostPerPlate < rates.mealPricePerPlate) throw new Error("Company Meal Cost per Plate cannot be less than the price charged.")
    await payroll.saveCtcRates({ ...input, rates })
  })
}

export async function saveSalarySplitAction(formData: FormData) {
  const session = await requireCapability(manageCapability, "/hr/payroll?view=split")
  let outcome: { error?: string; success?: string }
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const payroll = createPayrollRepository({ connectionString })
  try {
    const percentages = Object.fromEntries(salarySplitParts.map(({ key, label }) => {
      const value = Number(formData.get(key)?.toString().trim() || Number.NaN)
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`Enter ${label} as a percentage from 0 to 100.`)
      return [key, Math.round(value * 100) / 100]
    })) as SalarySplit
    const total = Math.round(Object.values(percentages).reduce((sum, value) => sum + value, 0) * 100) / 100
    if (total !== 100) throw new Error(`The percentages add up to ${total}%. They must add up to 100%. Nothing was saved.`)
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    await payroll.saveSalarySplit({ organizationId, percentages, actorUserId: session.user.id })
    outcome = { success: "Salary split saved. Draft months and new months use it; Final months keep the split they were issued with." }
  } catch (error) {
    outcome = { error: error instanceof Error ? error.message : "Salary split not saved." }
  } finally {
    await Promise.all([recruitment.close(), payroll.close()])
  }
  revalidatePath("/hr/payroll")
  redirect(`/hr/payroll?${new URLSearchParams({ view: "split", ...outcome })}`)
}
