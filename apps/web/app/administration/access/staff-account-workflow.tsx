"use client"

import { useActionState, useState } from "react"
import Link from "next/link"
import type { ReactNode } from "react"
import { ChevronDown, UserRoundPlus } from "lucide-react"

import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Button } from "@workspace/ui/components/button"
import {
  SectionCard,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSet,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

import {
  assignStaffRolesAction,
  provisionStaffAction,
  setScreenProtectionAction,
  updateStaffLoginIdAction,
  type StaffActionState,
} from "./actions"
import type { PermissionOption } from "./permission-access"
import {
  StaffPermissionOverridesForm,
  type StaffPermissionOverride,
} from "./staff-permission-overrides"

type StaffAccount = {
  departments: string[]
  designations: string[]
  id: string
  employeeCode: string | null
  name: string
  email: string
  roleKeys: string[]
  inheritedRoleKeys: string[]
  overrides: StaffPermissionOverride[]
  screenProtection: ScreenProtectionState
}

export type ScreenProtectionState = {
  blockPrint: boolean
  hideUnfocused: boolean
  watermark: boolean
}

const screenProtectionOptions = [
  {
    description: "Shows their name, employee ID and time on every page.",
    key: "watermark",
    label: "Watermark",
  },
  {
    description: "Covers the page when they switch to another window.",
    key: "hideUnfocused",
    label: "Hide When Unfocused",
  },
  {
    description: "Prints a blank page.",
    key: "blockPrint",
    label: "Block Print & Print Screen",
  },
] as const satisfies readonly { key: keyof ScreenProtectionState; description: string; label: string }[]

type StaffAccountEditorProps = {
  /** Every key each role grants, for showing what a person gets from roles. */
  rolePermissionKeys: Record<string, string[]>
  permissions: readonly PermissionOption[]
  canManageOverrides: boolean
  canProvision: boolean
  canAssignRoles: boolean
  created: boolean
  roleNames: Record<string, string>
  roles: { key: string; name: string }[]
  user: StaffAccount
}

type UnlinkedEmployee = {
  departments: string[]
  designations: string[]
  employeeCode: string
  employeeName: string
  organizationId: string
}

function StaffFeedback({ state }: { state: StaffActionState }) {
  if (!state.error && !state.success) return null
  return (
    <Alert
      variant={state.error ? "destructive" : "default"}
      role={state.error ? "alert" : "status"}
    >
      <AlertDescription>{state.error ?? state.success}</AlertDescription>
    </Alert>
  )
}

export function CreateStaffAccountForm({
  employees,
}: {
  employees: UnlinkedEmployee[]
}) {
  const [state, action, pending] = useActionState(provisionStaffAction, {})
  const [employee, setEmployee] = useState("")
  const unavailable = !employees.length
  return (
    <SectionCard width="wide" size="sm">
      <CardHeader className="border-b">
        <CardTitle>Create Account</CardTitle>
        <CardAction>
          <BackToStaff />
        </CardAction>
      </CardHeader>
      <CardContent>
        <form action={action}>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="staff-employee">Employee</FieldLabel>
              <NativeSelect
                aria-label="Employee"
                className="w-full"
                disabled={pending || unavailable}
                id="staff-employee"
                onChange={(event) => setEmployee(event.target.value)}
                searchPlaceholder="Search by code, name or department"
                value={employee}
              >
                <NativeSelectOption value="">
                  {unavailable
                    ? "Every employee already has an account"
                    : "Choose employee"}
                </NativeSelectOption>
                {employees.map((option) => {
                  const value = JSON.stringify({
                    employeeCode: option.employeeCode,
                    organizationId: option.organizationId,
                  })
                  return (
                    <NativeSelectOption key={value} value={value}>
                      {[
                        option.employeeCode,
                        option.employeeName,
                        option.designations.join(", "),
                        option.departments.join(", "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </NativeSelectOption>
                  )
                })}
              </NativeSelect>
              <input name="employee" type="hidden" value={employee} />
            </Field>
            <FieldGroup className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="staff-email">Login ID</FieldLabel>
                <Input
                  id="staff-email"
                  name="email"
                  autoCapitalize="none"
                  autoComplete="off"
                  required
                  disabled={pending || unavailable}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="staff-password">
                  Temporary Password
                </FieldLabel>
                <Input
                  id="staff-password"
                  name="password"
                  type="password"
                  minLength={6}
                  autoComplete="new-password"
                  required
                  disabled={pending || unavailable}
                />
                <FieldDescription>At least 6 characters.</FieldDescription>
              </Field>
            </FieldGroup>
            <StaffFeedback state={state} />
            <Button
              className="w-fit"
              type="submit"
              disabled={pending || !employee}
            >
              <UserRoundPlus data-icon="inline-start" />
              {pending ? "Creating…" : "Create Account"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </SectionCard>
  )
}

function StaffRoleForm({
  user,
  roleNames,
  roles,
}: Pick<StaffAccountEditorProps, "roleNames" | "roles" | "user">) {
  const [state, action, pending] = useActionState(assignStaffRolesAction, {})
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={user.id} />
      <FieldGroup className="gap-4">
        <FieldSet className="min-w-0" disabled={pending}>
          <FieldGroup className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {roles.map((role) => {
              const assigned = user.roleKeys.includes(role.key)
              return (
                <Field
                  key={`${role.key}:${assigned}`}
                  orientation="horizontal"
                  data-disabled={pending}
                >
                  <Checkbox
                    id={`staff-role-${role.key}`}
                    name="roleKeys"
                    value={role.key}
                    defaultChecked={assigned}
                    disabled={pending}
                  />
                  <FieldLabel
                    className="min-w-0 flex-wrap"
                    htmlFor={`staff-role-${role.key}`}
                  >
                    {role.name}
                  </FieldLabel>
                </Field>
              )
            })}
          </FieldGroup>
          {!roles.length ? (
            <FieldDescription>
              No roles yet. Create one in the Roles tab first.
            </FieldDescription>
          ) : null}
        </FieldSet>
        {user.inheritedRoleKeys.length ? (
          <FieldDescription>
            Also given by their post:{" "}
            {user.inheritedRoleKeys
              .map((key) => roleNames[key] ?? key)
              .join(", ")}
            .
          </FieldDescription>
        ) : null}
        <StaffFeedback state={state} />
        <Button
          className="w-fit"
          type="submit"
          disabled={pending || !roles.length}
        >
          {pending ? "Saving…" : "Save Roles"}
        </Button>
      </FieldGroup>
    </form>
  )
}

function StaffLoginIdForm({ user }: { user: StaffAccount }) {
  const [state, action, pending] = useActionState(updateStaffLoginIdAction, {})
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={user.id} />
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor="staff-login-id">Login ID</FieldLabel>
          <Input
            key={user.email}
            id="staff-login-id"
            name="email"
            autoCapitalize="none"
            autoComplete="off"
            defaultValue={user.email}
            required
            disabled={pending}
          />
          <FieldDescription>
            They sign in again with the new ID. The password stays the same.
          </FieldDescription>
        </Field>
        <StaffFeedback state={state} />
        <Button className="w-fit" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save Login ID"}
        </Button>
      </FieldGroup>
    </form>
  )
}

function StaffScreenProtectionForm({ user }: { user: StaffAccount }) {
  const [state, action, pending] = useActionState(setScreenProtectionAction, {})
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={user.id} />
      <FieldGroup className="gap-4">
        <FieldSet className="min-w-0" disabled={pending}>
          <FieldGroup className="grid gap-3">
            {screenProtectionOptions.map((option) => (
              <Field
                key={`${option.key}:${user.screenProtection[option.key]}`}
                orientation="horizontal"
                data-disabled={pending}
              >
                <Checkbox
                  id={`screen-protection-${option.key}`}
                  name={option.key}
                  defaultChecked={user.screenProtection[option.key]}
                  disabled={pending}
                />
                <div className="grid gap-1">
                  <FieldLabel htmlFor={`screen-protection-${option.key}`}>
                    {option.label}
                  </FieldLabel>
                  <FieldDescription>{option.description}</FieldDescription>
                </div>
              </Field>
            ))}
          </FieldGroup>
        </FieldSet>
        <StaffFeedback state={state} />
        <Button className="w-fit" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save Screen Protection"}
        </Button>
      </FieldGroup>
    </form>
  )
}

// Mirrors authorization: Administrative holds every registered permission.
function roleGrantedKeys({
  permissions,
  rolePermissionKeys,
  user,
}: StaffAccountEditorProps) {
  const roleKeys = [...user.roleKeys, ...user.inheritedRoleKeys]
  if (roleKeys.includes("administrative")) {
    return new Set(permissions.map(({ key }) => key))
  }
  return new Set(
    roleKeys.flatMap((roleKey) => rolePermissionKeys[roleKey] ?? [])
  )
}

function BackToStaff() {
  return (
    <Button asChild size="sm" variant="outline">
      <Link href="/administration/access?section=staff">Back to Staff</Link>
    </Button>
  )
}

function EditorSection({
  children,
  defaultOpen = false,
  title,
}: {
  children: ReactNode
  defaultOpen?: boolean
  title: string
}) {
  return (
    <details className="group rounded-lg border" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t p-4">{children}</div>
    </details>
  )
}

export function StaffAccountEditor(props: StaffAccountEditorProps) {
  const { user } = props
  return (
    <SectionCard size="sm">
      <CardHeader className="border-b">
        <CardTitle>{user.name}</CardTitle>
        <CardDescription>
          {[user.employeeCode, ...user.designations, ...user.departments]
            .filter(Boolean)
            .join(" · ")}
        </CardDescription>
        <CardAction>
          <BackToStaff />
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {props.created ? (
          <StaffFeedback
            state={{ success: "Account created. Now choose the roles." }}
          />
        ) : null}
        {props.canAssignRoles ? (
          <EditorSection defaultOpen title="Roles">
            <StaffRoleForm
              roleNames={props.roleNames}
              roles={props.roles}
              user={user}
            />
          </EditorSection>
        ) : null}
        {user.employeeCode && props.canProvision ? (
          <EditorSection title="Login ID">
            <StaffLoginIdForm user={user} />
          </EditorSection>
        ) : null}
        {props.canManageOverrides ? (
          <>
            <EditorSection title="Screen Protection">
              <StaffScreenProtectionForm user={user} />
            </EditorSection>
            <EditorSection title="Individual Permissions">
              <StaffPermissionOverridesForm
                overrides={user.overrides}
                permissions={props.permissions}
                roleGrantedKeys={roleGrantedKeys(props)}
                userId={user.id}
              />
            </EditorSection>
          </>
        ) : null}
      </CardContent>
    </SectionCard>
  )
}
