"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { createDeviceApprovalRepository } from "@workspace/db"

import { createAccessAdministrationService } from "@/lib/auth/access-administration"
import { getAuth, readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { readStaffLoginsSheet } from "@/lib/auth/staff-logins-sheet"
import { administrationTaskCapabilities } from "@/lib/auth/task-capabilities"
import { withCsvImportFeedback } from "@/lib/csv-import-action-feedback"
import { optionalText, requiredText } from "@/lib/form-data"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

import { staffOverrideChanges } from "./permission-access"

const accessPath = "/administration/access"

function employeeReference(formData: FormData) {
  const value = requiredText(formData, "employee")
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error("employee selection is invalid")
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("employeeCode" in parsed) ||
    typeof parsed.employeeCode !== "string" ||
    !("organizationId" in parsed) ||
    typeof parsed.organizationId !== "string"
  ) {
    throw new Error("employee selection is invalid")
  }
  return {
    employeeCode: parsed.employeeCode,
    organizationId: parsed.organizationId,
  }
}

async function withAccessService<T>(
  capability: string,
  operation: (
    access: ReturnType<typeof createAccessAdministrationService>,
    actorUserId: string
  ) => Promise<T>
) {
  const session = await requireCapability(capability, accessPath)
  const environment = readAuthEnvironment()
  const access = createAccessAdministrationService({
    auth: getAuth(),
    connectionString: environment.connectionString,
  })

  try {
    return await operation(access, session.user.id)
  } finally {
    await access.close()
  }
}

export type StaffActionState = { error?: string; success?: string }

function staffActionError(error: unknown): StaffActionState {
  const message = error instanceof Error ? error.message : ""
  const expected = [
    "Password must contain at least 6 characters",
    "Select existing non-system application roles",
    "The selected staff account no longer exists",
    "Enter a valid email / login ID",
    "This email / login ID already belongs to another account",
    "The selected active employee does not exist",
    "The selected employee already has a login account",
    "The selected user or active employee does not exist",
    "name is required",
    "email is required",
    "password is required",
    "employee is required",
    "userId is required",
    "A selected permission is not available",
    "A permission cannot be both allowed and blocked",
    "The selected user or capability does not exist",
  ]
  if (expected.includes(message)) return { error: message }
  if (/user already exists|email already exists/i.test(message)) {
    return {
      error:
        "This email already has an account. Select it below to assign roles.",
    }
  }
  return { error: "Could not save. Check the details, refresh and try again." }
}

export async function provisionStaffAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const result = await withAccessService(
    administrationTaskCapabilities.provisionStaff,
    async (access, actorUserId) => {
      try {
        const password = formData.get("password")
        if (typeof password !== "string" || password.length < 6) {
          throw new Error("Password must contain at least 6 characters")
        }
        const user = await access.provisionStaff({
          actorUserId,
          email: requiredText(formData, "email").toLowerCase(),
          ...employeeReference(formData),
          password,
        })
        return { userId: user.id }
      } catch (error) {
        return staffActionError(error)
      }
    }
  )
  if (!("userId" in result)) return result
  revalidatePath(accessPath)
  redirect(
    `${accessPath}?section=staff&staff=${encodeURIComponent(result.userId)}&created=1`
  )
}

export async function uploadStaffLoginsAction(formData: FormData) {
  return withCsvImportFeedback(
    () =>
      withAccessService(
        administrationTaskCapabilities.provisionStaff,
        async (access, actorUserId) => {
          const file = formData.get("logins_file")
          if (!(file instanceof File) || !/\.xlsx?$/i.test(file.name)) {
            throw new Error("Choose the filled Excel file (.xlsx).")
          }
          const { employees, roles, users } = await access.getSnapshot({
            actorUserId,
          })
          const { alreadyHaveLogin, leftBlank, logins } = readStaffLoginsSheet(
            Buffer.from(await file.arrayBuffer()),
            {
              employees,
              roles: roles.filter(({ isSystem }) => !isSystem),
              takenLoginIds: users.map(({ email }) => email),
            }
          )
          await access.provisionStaffLogins(actorUserId, logins)
          revalidatePath(accessPath)
          return {
            message: [
              `${logins.length} logins made.`,
              alreadyHaveLogin
                ? `${alreadyHaveLogin} people already had a login and were not changed.`
                : "",
              leftBlank ? `${leftBlank} rows without a Login ID were left out.` : "",
            ]
              .filter(Boolean)
              .join(" "),
          }
        }
      ),
    "Logins were not made."
  )
}

export async function assignStaffRolesAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const result = await withAccessService(
    administrationTaskCapabilities.assignStaffRole,
    async (access, actorUserId) => {
      try {
        await access.replaceDirectRoles({
          actorUserId,
          userId: requiredText(formData, "userId"),
          roleKeys: formData
            .getAll("roleKeys")
            .filter((key): key is string => typeof key === "string"),
        })
        return {
          success: "Roles saved.",
        }
      } catch (error) {
        return staffActionError(error)
      }
    }
  )
  if (!result.error) revalidatePath(accessPath)
  return result
}

export async function updateStaffLoginIdAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const result = await withAccessService(
    administrationTaskCapabilities.provisionStaff,
    async (access, actorUserId) => {
      try {
        await access.updateStaffLoginId({
          actorUserId,
          email: requiredText(formData, "email"),
          userId: requiredText(formData, "userId"),
        })
        return { success: "Login ID saved." }
      } catch (error) {
        return staffActionError(error)
      }
    }
  )
  if (!result.error) revalidatePath(accessPath)
  return result
}

export async function createRoleAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const permissionKeys = formData
    .getAll("permissionKeys")
    .filter((value): value is string => typeof value === "string")

  const state = await withAccessService(
    administrationTaskCapabilities.createRole,
    async (access, actorUserId): Promise<StaffActionState> => {
      try {
        const name = requiredText(formData, "name")
        // The key is only an internal ID, made from the name.
        await access.createRole({ actorUserId, key: name, name, permissionKeys })
        return {}
      } catch (error) {
        if ((error as { code?: string }).code === "23505") {
          return { error: "A role with this name already exists." }
        }
        const message = error instanceof Error ? error.message : ""
        return {
          error: message.startsWith("Role keys must start with a letter")
            ? "Role name must start with a letter."
            : "Could not create the role. Refresh and try again.",
        }
      }
    }
  )
  if (state.error) return state
  revalidatePath(accessPath)
  redirect(`${accessPath}?section=roles`)
}

export type DeleteRoleActionState = { error?: string }

export async function deleteRoleAction(
  _previousState: DeleteRoleActionState,
  formData: FormData
): Promise<DeleteRoleActionState> {
  const state = await withAccessService(
    administrationTaskCapabilities.deleteRole,
    async (access, actorUserId): Promise<DeleteRoleActionState> => {
      try {
        await access.deleteRole({
          actorUserId,
          confirmation: requiredText(formData, "confirmation"),
          roleId: requiredText(formData, "roleId"),
        })
        return {}
      } catch (error) {
        const message = error instanceof Error ? error.message : ""
        const expectedErrors = [
          "The selected role no longer exists",
          "System roles cannot be deleted",
          "Role name does not match",
        ]
        return {
          error: expectedErrors.includes(message)
            ? message
            : "Could not delete the role. Refresh and try again.",
        }
      }
    }
  )
  if (state.error) return state
  revalidatePath(accessPath)
  const section = formData.get("section") === "staff" ? "staff" : "roles"
  redirect(`${accessPath}?section=${section}`)
}

export async function updateRolePermissionsAction(formData: FormData) {
  const permissionKeys = formData
    .getAll("permissionKeys")
    .filter((value): value is string => typeof value === "string")

  await withAccessService(
    administrationTaskCapabilities.updateRolePermissions,
    (access, actorUserId) =>
      access.updateRolePermissions({
        actorUserId,
        permissionKeys,
        roleKey: requiredText(formData, "roleKey"),
      })
  )
  revalidatePath(accessPath)
}

export async function setPostRoleAction(formData: FormData) {
  const effect = requiredText(formData, "effect")
  if (effect !== "assign" && effect !== "remove") {
    throw new Error("effect must be assign or remove")
  }
  await withAccessService(
    administrationTaskCapabilities.assignPostAccess,
    (access, actorUserId) =>
      access.setPostRole({
        actorUserId,
        enabled: effect === "assign",
        postId: requiredText(formData, "postId"),
        roleKey: requiredText(formData, "roleKey"),
      })
  )
  revalidatePath(accessPath)
}

async function withDevices<T>(
  operation: (
    devices: ReturnType<typeof createDeviceApprovalRepository>,
    actorUserId: string
  ) => Promise<T>
) {
  const session = await requireCapability(
    administrationTaskCapabilities.manageDevices,
    accessPath
  )
  const result = await operation(
    createDeviceApprovalRepository({ pool: getWebPostgresPool() }),
    session.user.id
  )
  revalidatePath(accessPath)
  return result
}

export type DeviceActionState = { error?: string }

export async function approveDeviceAction(
  _previousState: DeviceActionState,
  formData: FormData
): Promise<DeviceActionState> {
  try {
    await withDevices((devices, actorUserId) =>
      devices.approve({
        actorUserId,
        deviceId: requiredText(formData, "deviceId"),
        name: optionalText(formData, "name")?.slice(0, 80) ?? null,
      })
    )
    return {}
  } catch (error) {
    if (error instanceof Error && error.message === "The selected device no longer exists") {
      return { error: error.message }
    }
    throw error
  }
}

export async function revokeDeviceAction(formData: FormData) {
  await withDevices((devices, actorUserId) =>
    devices.revoke({ actorUserId, deviceId: requiredText(formData, "deviceId") })
  )
}

export async function setDeviceEnforcementAction(formData: FormData) {
  await withDevices((devices, actorUserId) =>
    devices.setEnforced({
      actorUserId,
      enforced: requiredText(formData, "enforced") === "on",
    })
  )
}

const screenProtections = {
  blockPrint: administrationTaskCapabilities.printScreen,
  hideUnfocused: administrationTaskCapabilities.unfocusedScreenView,
  watermark: administrationTaskCapabilities.screenWithoutWatermark,
} as const

/** Each checked protection denies its exemption for this user; unchecked allows it. */
export async function setScreenProtectionAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const result = await withAccessService(
    administrationTaskCapabilities.managePermissionOverrides,
    async (access, actorUserId) => {
      const userId = requiredText(formData, "userId")
      for (const [protection, permissionKey] of Object.entries(screenProtections)) {
        await access.setPermissionOverride({
          actorUserId,
          effect: formData.get(protection) === "on" ? "deny" : "allow",
          permissionKey,
          reason: "Screen protection set in Staff Accounts",
          userId,
        })
      }
      return { success: "Screen protection saved. It applies on the person's next page load." }
    }
  )
  revalidatePath(accessPath)
  return result
}

function formKeys(formData: FormData, name: string) {
  return formData
    .getAll(name)
    .filter((value): value is string => typeof value === "string")
}

/** Saves one person's allow/block exceptions; unlisted actions follow their roles. */
export async function setStaffPermissionOverridesAction(
  _previousState: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const result = await withAccessService(
    administrationTaskCapabilities.managePermissionOverrides,
    async (access, actorUserId) => {
      try {
        const userId = requiredText(formData, "userId")
        const { permissions } = await access.getSnapshot({ actorUserId })
        const { overrides, scopeKeys } = staffOverrideChanges(
          permissions,
          formKeys(formData, "allow"),
          formKeys(formData, "deny")
        )
        const { changed } = await access.replacePermissionOverrides({
          actorUserId,
          overrides,
          reason: "Individual permissions set in Staff Accounts",
          scopeKeys,
          userId,
        })
        return {
          success: changed
            ? "Individual permissions saved. They apply on the person's next page load."
            : "No changes to save.",
        }
      } catch (error) {
        return staffActionError(error)
      }
    }
  )
  revalidatePath(accessPath)
  return result
}
