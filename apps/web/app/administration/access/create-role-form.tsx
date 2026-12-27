"use client"

import { useActionState, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

import { createRoleAction } from "./actions"
import type { PermissionOption } from "./permission-access"
import { PermissionSelector } from "./permission-selector"

export function CreateRoleForm({
  permissions,
  roles,
}: {
  permissions: readonly PermissionOption[]
  roles: readonly { key: string; name: string; permissionKeys: string[] }[]
}) {
  const [state, action, pending] = useActionState(createRoleAction, {})
  const [name, setName] = useState("")
  const nameTaken = roles.some(
    (role) => role.name.trim().toLowerCase() === name.trim().toLowerCase()
  )
  const error = nameTaken
    ? "A role with this name already exists."
    : state.error
  return (
    <form action={action}>
      <FieldGroup className="gap-4">
        <Field className="max-w-sm" data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="role-name">Role Name</FieldLabel>
          <Input
            aria-invalid={Boolean(error)}
            autoComplete="off"
            id="role-name"
            name="name"
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
          {error ? <FieldError>{error}</FieldError> : null}
        </Field>
        <PermissionSelector copyFromRoles={roles} permissions={permissions} />
        <Button
          className="w-fit"
          disabled={pending || nameTaken}
          type="submit"
        >
          {pending ? "Creating…" : "Create Role"}
        </Button>
      </FieldGroup>
    </form>
  )
}
