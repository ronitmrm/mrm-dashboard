import { Plus } from "lucide-react"
import Link from "next/link"
import { cookies } from "next/headers"

import { createDeviceApprovalRepository } from "@workspace/db"

import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { createAccessAdministrationService } from "@/lib/auth/access-administration"
import { getAuth, readAuthEnvironment } from "@/lib/auth/auth"
import { hashDeviceToken } from "@/lib/auth/device-approval"
import { deviceCookieName, isDeviceToken } from "@/lib/auth/device-cookie"
import {
  listGrantedCapabilities,
  requireCapability,
} from "@/lib/auth/require-capability"
import { administrationTaskCapabilities } from "@/lib/auth/task-capabilities"
import { describeDevice } from "@/lib/device-description"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { DataDownloadButton } from "@/components/data-download-button"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"

import {
  setDeviceEnforcementAction,
  updateRolePermissionsAction,
  uploadStaffLoginsAction,
} from "./actions"
import { DeviceApprovalRegister } from "./device-approval-register"
import { PermissionSelector } from "./permission-selector"
import { configuredPermissionCount, permissionAccessRows } from "./permission-access"
import { AccessWorkspaceTabs } from "./access-workspace-tabs"
import { CreateRoleForm } from "./create-role-form"
import { RoleDeleteControl } from "./role-delete-control"
import { StaffAccessRegister } from "./staff-access-register"
import {
  CreateStaffAccountForm,
  StaffAccountEditor,
} from "./staff-account-workflow"

export const dynamic = "force-dynamic"

function firstQueryValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default async function AccessAdministrationPage({
  searchParams,
}: {
  searchParams: Promise<{
    section?: string | string[]
    role?: string | string[]
    from?: string | string[]
    staff?: string | string[]
    created?: string | string[]
    new?: string | string[]
  }>
}) {
  const query = await searchParams
  const session = await requireCapability(
    "administration.access.read",
    "/administration/access"
  )
  const grantedTasks = new Set(
    await listGrantedCapabilities(session.user.id, [
      administrationTaskCapabilities.assignStaffRole,
      administrationTaskCapabilities.createRole,
      administrationTaskCapabilities.deleteRole,
      administrationTaskCapabilities.manageDevices,
      administrationTaskCapabilities.managePermissionOverrides,
      administrationTaskCapabilities.provisionStaff,
      administrationTaskCapabilities.updateRolePermissions,
    ])
  )
  const canCreateRole = grantedTasks.has(
    administrationTaskCapabilities.createRole
  )
  const canDeleteRole = grantedTasks.has(
    administrationTaskCapabilities.deleteRole
  )
  const canManageDevices = grantedTasks.has(
    administrationTaskCapabilities.manageDevices
  )
  const requestedSection = firstQueryValue(query.section)
  const activeSection =
    requestedSection === "staff" ||
    (requestedSection === "devices" && canManageDevices)
      ? requestedSection
      : "roles"
  const creating = firstQueryValue(query.new) === "1"
  const canAssignRoles = grantedTasks.has(
    administrationTaskCapabilities.assignStaffRole
  )
  const canManageOverrides = grantedTasks.has(
    administrationTaskCapabilities.managePermissionOverrides
  )
  const canProvisionStaff = grantedTasks.has(
    administrationTaskCapabilities.provisionStaff
  )
  const canUpdateRolePermissions = grantedTasks.has(
    administrationTaskCapabilities.updateRolePermissions
  )
  const environment = readAuthEnvironment()
  const access = createAccessAdministrationService({
    auth: getAuth(),
    connectionString: environment.connectionString,
  })
  const snapshot = await access
    .getSnapshot({ actorUserId: session.user.id })
    .finally(() => access.close())
  const permissionRows = permissionAccessRows(snapshot.permissions)
  // Readable name for each assignable key; hidden companion keys have none.
  const permissionActionLabels = new Map(
    permissionRows.flatMap((row) =>
      row.actions.flatMap((action) =>
        action.permissionKeys.map(
          (key) => [key, `${action.label} · ${[...new Set([row.module, row.submodule])].join(" / ")}`] as const
        )
      )
    )
  )
  const unlinkedEmployees = snapshot.employees.filter(
    (employee) => !employee.linkedUserId
  )
  const employeesWithoutLogin = snapshot.employeeMaster.filter(
    (employee) => !employee.linkedUserId
  ).length
  const selectedRole = snapshot.roles.find(
    (role) => role.key === firstQueryValue(query.role)
  )
  const roleNames = Object.fromEntries(
    snapshot.roles.map(({ key, name }) => [key, name])
  )
  const selectedUser = snapshot.users.find(
    (user) => user.id === firstQueryValue(query.staff)
  )
  const returnToStaff = firstQueryValue(query.from) === "staff"
  // Mirrors authorization: an override wins, then any direct or post role.
  const screenProtectionFor = (user: (typeof snapshot.users)[number]) => {
    const roleKeys = new Set([
      ...user.roleKeys,
      ...(user.employee?.inheritedRoleKeys ?? []),
    ])
    const exempt = (permissionKey: string) => {
      const override = user.overrides.find(
        (candidate) =>
          candidate.permissionKey === permissionKey &&
          (!candidate.expiresAt || new Date(candidate.expiresAt) > new Date())
      )
      if (override) return override.effect === "allow"
      return (
        roleKeys.has("administrative") ||
        snapshot.roles.some(
          (role) =>
            roleKeys.has(role.key) && role.permissionKeys.includes(permissionKey)
        )
      )
    }
    return {
      blockPrint: !exempt(administrationTaskCapabilities.printScreen),
      hideUnfocused: !exempt(administrationTaskCapabilities.unfocusedScreenView),
      watermark: !exempt(administrationTaskCapabilities.screenWithoutWatermark),
    }
  }
  const deviceToken = (await cookies()).get(deviceCookieName)?.value
  const deviceSnapshot =
    activeSection === "devices"
      ? await createDeviceApprovalRepository({
          pool: getWebPostgresPool(),
        }).snapshot(isDeviceToken(deviceToken) ? hashDeviceToken(deviceToken) : null)
      : null

  return (
    <>
      <AccessWorkspaceTabs
        activeSection={activeSection}
        canManageDevices={canManageDevices}
      >
        {deviceSnapshot ? (
          <>
            <SectionCard size="sm" width="standard">
              <CardHeader className="border-b">
                <CardTitle>Device Approval</CardTitle>
                <CardDescription>
                  {deviceSnapshot.enforced
                    ? "Enforced. Staff without Use Any Device can sign in only on approved devices."
                    : "Recording only. Devices register as staff use them; nobody is blocked yet."}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <p className="text-sm text-muted-foreground">
                  {
                    deviceSnapshot.devices.filter(
                      (device) => device.status === "approved"
                    ).length
                  }{" "}
                  approved ·{" "}
                  {
                    deviceSnapshot.devices.filter(
                      (device) => device.status === "pending"
                    ).length
                  }{" "}
                  pending ·{" "}
                  {deviceSnapshot.blockedLastDay}{" "}
                  blocked in the last 24 hours. Grant Use Any Device under Access Administration to
                  exempt a role or person.
                </p>
                <form action={setDeviceEnforcementAction}>
                  <input
                    name="enforced"
                    type="hidden"
                    value={deviceSnapshot.enforced ? "off" : "on"}
                  />
                  <Button
                    className="w-fit"
                    size="sm"
                    type="submit"
                    variant={deviceSnapshot.enforced ? "outline" : "default"}
                  >
                    {deviceSnapshot.enforced
                      ? "Stop Enforcing"
                      : "Enforce Device Approval"}
                  </Button>
                </form>
              </CardContent>
            </SectionCard>
            <SectionCard size="sm">
              <CardHeader className="border-b">
                <CardTitle>Devices</CardTitle>
                <CardDescription>
                  Match a device by its last user, model and times. Once
                  enforced, an unapproved device shows its code on the sign-in
                  screen; ask the person there to read it out.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DeviceApprovalRegister
                  devices={deviceSnapshot.devices.map((device) => ({
                    ...describeDevice(device),
                    awaitingFirstVisit: device.awaitingFirstVisit,
                    blockedAttempts: device.blockedAttempts,
                    lastBlockedAt: device.lastBlockedAt?.toISOString() ?? null,
                    code: device.code,
                    firstSeenAt: device.firstSeenAt.toISOString(),
                    id: device.id,
                    isCurrent: device.isCurrent,
                    lastSeenAt: device.lastSeenAt.toISOString(),
                    lastUserName: device.lastUserName,
                    name: device.name,
                    reviewedAt: device.reviewedAt?.toISOString() ?? null,
                    reviewedByName: device.reviewedByName,
                    status: device.status,
                  }))}
                />
              </CardContent>
            </SectionCard>
          </>
        ) : null}
        {activeSection === "staff" && creating && canProvisionStaff ? (
          <CreateStaffAccountForm
            employees={unlinkedEmployees.map(
              ({
                departments,
                designations,
                employeeCode,
                employeeName,
                organizationId,
              }) => ({
                departments,
                designations,
                employeeCode,
                employeeName,
                organizationId,
              })
            )}
          />
        ) : null}
        {activeSection === "staff" && selectedUser ? (
          <StaffAccountEditor
            key={selectedUser.id}
            canAssignRoles={canAssignRoles}
            canManageOverrides={canManageOverrides}
            canProvision={canProvisionStaff}
            created={firstQueryValue(query.created) === "1"}
            permissions={snapshot.permissions}
            roleNames={roleNames}
            rolePermissionKeys={Object.fromEntries(
              snapshot.roles.map(({ key, permissionKeys }) => [
                key,
                permissionKeys,
              ])
            )}
            roles={snapshot.roles
              .filter((role) => !role.isSystem)
              .map(({ key, name }) => ({ key, name }))}
            user={{
              departments: selectedUser.employee?.departments ?? [],
              designations: selectedUser.employee?.designations ?? [],
              email: selectedUser.email,
              employeeCode: selectedUser.employee?.employeeCode ?? null,
              id: selectedUser.id,
              inheritedRoleKeys: selectedUser.employee?.inheritedRoleKeys ?? [],
              name:
                snapshot.employees.find(
                  (employee) => employee.linkedUserId === selectedUser.id
                )?.employeeName ?? selectedUser.name,
              overrides: selectedUser.overrides.map(
                ({ effect, expiresAt, permissionKey }) => ({
                  effect,
                  expiresAt: expiresAt
                    ? new Date(expiresAt).toISOString()
                    : null,
                  permissionKey,
                })
              ),
              roleKeys: selectedUser.roleKeys,
              screenProtection: screenProtectionFor(selectedUser),
            }}
          />
        ) : null}
        {activeSection === "staff" &&
        !selectedUser &&
        !(creating && canProvisionStaff) ? (
          <SectionCard size="sm">
            <CardHeader className="border-b">
              <CardTitle>Staff</CardTitle>
              <CardDescription>
                {snapshot.employeeMaster.length - employeesWithoutLogin}{" "}
                employees have a login, {employeesWithoutLogin} do not.
              </CardDescription>
              {canProvisionStaff ? (
                <CardAction>
                  <Button asChild size="sm">
                    <Link href="/administration/access?section=staff&new=1">
                      <Plus data-icon="inline-start" /> Create Account
                    </Link>
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent className="grid gap-4">
              {canProvisionStaff && canAssignRoles ? (
                <div className="flex flex-wrap items-center gap-2">
                  <DataDownloadButton
                    href="/administration/access/logins-template"
                    label="Download Logins Excel"
                  />
                  <MasterDataCsvImportButton
                    accept=".xlsx,.xls"
                    action={uploadStaffLoginsAction}
                    fileField="logins_file"
                    label="Upload Logins Excel"
                  />
                </div>
              ) : null}
              <StaffAccessRegister
                roleNames={roleNames}
                users={snapshot.users.map((user) => ({
                  canEdit:
                    canAssignRoles ||
                    canManageOverrides ||
                    (canProvisionStaff && Boolean(user.employee?.employeeCode)),
                  departments: user.employee?.departments ?? [],
                  designations: user.employee?.designations ?? [],
                  email: user.email,
                  employeeCode: user.employee?.employeeCode ?? null,
                  id: user.id,
                  inheritedRoleKeys: user.employee?.inheritedRoleKeys ?? [],
                  name: user.name,
                  overrides: user.overrides.flatMap(
                    ({ effect, permissionKey }) => {
                      const label = permissionActionLabels.get(permissionKey)
                      return label ? [{ effect, label, permissionKey }] : []
                    }
                  ),
                  roleKeys: user.roleKeys,
                }))}
              />
            </CardContent>
          </SectionCard>
        ) : null}

        {activeSection === "roles" && creating && canCreateRole ? (
          <SectionCard size="sm">
            <CardHeader className="border-b">
              <CardTitle>Create Role</CardTitle>
              <CardAction>
                <Button asChild size="sm" variant="outline">
                  <Link href="/administration/access?section=roles">
                    Back to Roles
                  </Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <CreateRoleForm
                permissions={snapshot.permissions}
                roles={snapshot.roles
                  .filter((role) => !role.isSystem)
                  .map(({ key, name, permissionKeys }) => ({
                    key,
                    name,
                    permissionKeys,
                  }))}
              />
            </CardContent>
          </SectionCard>
        ) : null}

        {activeSection === "roles" &&
        !selectedRole &&
        !(creating && canCreateRole) ? (
          <SectionCard size="sm">
            <CardHeader className="border-b">
              <CardTitle>Roles</CardTitle>
              {canCreateRole ? (
                <CardAction>
                  <Button asChild size="sm">
                    <Link href="/administration/access?section=roles&new=1">
                      <Plus data-icon="inline-start" /> Create Role
                    </Link>
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent>
              <OperationalTable filterStorageKey="access-administration-roles">
                <TableHeader>
                  <TableRow>
                    <TableHead>Role</TableHead>
                    <TableHead>Permissions</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {snapshot.roles.map((role) => (
                    <TableRow key={role.id}>
                      <TableCell className="font-medium">{role.name}</TableCell>
                      <TableCell>
                        {configuredPermissionCount(permissionRows, role.permissionKeys)}
                      </TableCell>
                      <TableCell className="text-right" data-filter-value="">
                        <div className="flex justify-end gap-2">
                          <Button asChild size="sm" variant="outline">
                            <Link
                              href={{
                                pathname: "/administration/access",
                                query: { section: "roles", role: role.key },
                              }}
                            >
                              {role.isSystem || !canUpdateRolePermissions
                                ? "View"
                                : "Edit"}
                              <span className="sr-only"> for {role.name}</span>
                            </Link>
                          </Button>
                          {canDeleteRole && !role.isSystem ? (
                            <RoleDeleteControl
                              roleId={role.id}
                              roleName={role.name}
                              section="roles"
                            />
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </OperationalTable>
            </CardContent>
          </SectionCard>
        ) : null}

        {activeSection === "roles" && selectedRole ? (
          <SectionCard size="sm">
            <CardHeader className="border-b">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <CardTitle>{selectedRole.name}</CardTitle>
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={
                      returnToStaff
                        ? "/administration/access?section=staff"
                        : "/administration/access?section=roles"
                    }
                  >
                    {returnToStaff
                      ? "Back to Staff"
                      : "Back to Roles"}
                  </Link>
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {!selectedRole.isSystem && canUpdateRolePermissions ? (
                <form
                  action={updateRolePermissionsAction}
                  className="grid gap-4"
                >
                  <input
                    name="roleKey"
                    type="hidden"
                    value={selectedRole.key}
                  />
                  <PermissionSelector
                    key={selectedRole.key}
                    initialPermissionKeys={selectedRole.permissionKeys}
                    permissions={snapshot.permissions}
                  />
                  <Button className="w-fit" type="submit">
                    Save
                  </Button>
                </form>
              ) : (
                <div className="grid gap-3">
                  <p className="text-sm text-muted-foreground">
                    {selectedRole.isSystem
                      ? "This role is managed by the software and cannot be changed."
                      : "You can see this role but not change it."}
                  </p>
                  <ul className="grid list-inside list-disc gap-1 text-sm">
                    {snapshot.permissions
                      .filter((permission) =>
                        selectedRole.permissionKeys.includes(permission.key)
                      )
                      .map((permission) => (
                        <li key={permission.key}>{permission.name}</li>
                      ))}
                  </ul>
                  {!selectedRole.permissionKeys.length ? (
                    <p className="text-sm text-muted-foreground">
                      No access given.
                    </p>
                  ) : null}
                </div>
              )}
            </CardContent>
          </SectionCard>
        ) : null}
      </AccessWorkspaceTabs>
    </>
  )
}
