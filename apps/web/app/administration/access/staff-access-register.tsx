import Link from "next/link"
import { ChevronDown, Pencil, UsersRound } from "lucide-react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { StandardState } from "@workspace/ui/components/standard-state"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

type StaffAccessUser = {
  canEdit: boolean
  departments: string[]
  designations: string[]
  email: string
  employeeCode: string | null
  id: string
  inheritedRoleKeys: string[]
  name: string
  overrides: {
    effect: "allow" | "deny"
    label: string
    permissionKey: string
  }[]
  roleKeys: string[]
}

function overrideText({ effect, label }: StaffAccessUser["overrides"][number]) {
  return `${effect === "deny" ? "Block" : "Allow"}: ${label}`
}

function RolesCell({
  roleNames,
  user,
}: {
  roleNames: Record<string, string>
  user: StaffAccessUser
}) {
  // A role can come both directly and from the post; show it once.
  const roles = [...new Set([...user.roleKeys, ...user.inheritedRoleKeys])].map(
    (key) => ({ key, name: roleNames[key] ?? key })
  )
  return (
    <TableCell
      className="align-top whitespace-normal"
      data-filter-values={JSON.stringify(
        roles.length ? roles.map(({ name }) => name) : ["No role"]
      )}
    >
      <div className="flex flex-wrap gap-1.5">
        {roles.length ? (
          roles.map(({ key, name }) => (
            <Badge
              asChild
              className="h-auto min-h-7 min-w-0 shrink text-left whitespace-normal"
              key={key}
              variant="secondary"
            >
              <Link
                aria-label={`Open role ${name}`}
                href={{
                  pathname: "/administration/access",
                  query: { section: "roles", role: key, from: "staff" },
                }}
              >
                <span className="wrap-anywhere">{name}</span>
              </Link>
            </Badge>
          ))
        ) : (
          <span className="text-muted-foreground">No role</span>
        )}
      </div>
    </TableCell>
  )
}

export function StaffAccessRegister({
  roleNames,
  users,
}: {
  roleNames: Record<string, string>
  users: StaffAccessUser[]
}) {
  if (!users.length) {
    return (
      <StandardState
        description="Create the first staff account to start."
        icon={UsersRound}
        title="No Staff Accounts"
      />
    )
  }

  return (
    <OperationalTable
      className="min-w-[54rem] table-fixed"
      filterStorageKey="access-administration-staff"
    >
      <TableHeader>
        <TableRow>
          <TableHead className="w-[11%]">ID</TableHead>
          <TableHead className="w-[17%]">Name</TableHead>
          <TableHead className="w-[12%]">Designation</TableHead>
          <TableHead className="w-[15%]">Department</TableHead>
          <TableHead className="w-[18%]">Roles</TableHead>
          <TableHead className="w-[17%] whitespace-normal">
            Individual Permissions
          </TableHead>
          <TableHead className="w-[10%]">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((user) => (
          <TableRow key={user.id}>
            <TableCell className="align-top font-medium whitespace-normal">
              {user.employeeCode ?? "—"}
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              <div className="grid min-w-0 grid-cols-1 gap-0.5 wrap-anywhere">
                <span className="font-medium">{user.name}</span>
                <span className="text-xs text-muted-foreground">
                  {user.email}
                </span>
              </div>
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              {user.designations.join(", ") || "—"}
            </TableCell>
            <TableCell className="align-top whitespace-normal">
              {user.departments.join(", ") || "—"}
            </TableCell>
            <RolesCell roleNames={roleNames} user={user} />
            <TableCell
              className="align-top whitespace-normal"
              data-filter-values={JSON.stringify(
                user.overrides.length
                  ? user.overrides.map(overrideText)
                  : ["None"]
              )}
            >
              {user.overrides.length ? (
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-1 font-medium whitespace-nowrap text-primary [&::-webkit-details-marker]:hidden">
                    {user.overrides.length}{" "}
                    {user.overrides.length === 1 ? "permission" : "permissions"}
                    <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="mt-2 grid gap-1.5 text-xs">
                    {user.overrides.map((override) => (
                      <li
                        className={
                          override.effect === "deny"
                            ? "wrap-anywhere text-destructive"
                            : "wrap-anywhere"
                        }
                        key={override.permissionKey}
                      >
                        {overrideText(override)}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
            <TableCell
              className="align-top text-right whitespace-normal"
              data-filter-value=""
            >
              {user.canEdit ? (
                <Button asChild size="sm" variant="outline">
                  <Link
                    href={`/administration/access?section=staff&staff=${encodeURIComponent(user.id)}`}
                  >
                    <Pencil data-icon="inline-start" />
                    Edit
                    <span className="sr-only"> {user.name}</span>
                  </Link>
                </Button>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </OperationalTable>
  )
}
