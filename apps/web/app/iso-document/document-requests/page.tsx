import Link from "next/link"
import { redirect } from "next/navigation"
import { FilePlus2 } from "lucide-react"
import { brandingTypeSingularLabels } from "@workspace/db/branding-domain"
import { StatusBadge } from "@workspace/ui/components/badge"
import { StandardState } from "@workspace/ui/components/standard-state"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { DocumentRequestActions } from "@/components/document-requests/request-actions"
import { DocumentRequestForm } from "@/components/document-requests/request-form"
import { PageHeader } from "@/components/ui/golden-patterns"
import { formatIstDate } from "@/lib/date-time"
import { withDocumentRequests } from "@/lib/document-requests"
import { documentRequests } from "@/lib/iso-documents"

const statusTones = {
  Requested: "warning",
  "Being Made": "information",
  "Waiting for Approval": "warning",
  Released: "positive",
  Declined: "danger",
} as const

export default async function DocumentRequestsPage() {
  const { rows, documents, hodDepartments, canMake, seesAll } =
    await withDocumentRequests(
      async ({ repository, organizationId, ...access }) => {
        if (!access.seesAll && !access.hodDepartments.length)
          redirect("/unauthorized")
        return {
          ...access,
          documents: access.hodDepartments.length
            ? await repository.revisable(
                organizationId,
                access.seesAll ? null : access.hodDepartments
              )
            : [],
          rows: await repository.list(
            organizationId,
            access.seesAll ? null : access.hodDepartments
          ),
        }
      }
    )
  const headings = [
    "Requested on",
    "Request for",
    "Document",
    "Type",
    "Department",
    "What is needed",
    "Requested by",
    "Status",
    ...(canMake ? ["Action"] : []),
  ]
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        title={documentRequests.title}
        icon={FilePlus2}
        description="Any HOD can ask for a new document or a revision for their department. Design & Engineering HOD makes it and Design & Engineering Manager approves it."
      />
      {hodDepartments.length ? (
        <DocumentRequestForm
          departments={hodDepartments}
          documents={documents}
        />
      ) : null}
      <OperationalTable
        filterStorageKey="document-requests"
        containerClassName="max-h-[65vh] rounded-lg border"
        toolbarStart={<span className="text-sm font-medium">Requests</span>}
      >
        <TableHeader>
          <TableRow>
            {headings.map((label) => (
              <TableHead key={label}>{label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length ? (
            rows.map((row) => {
              const href =
                row.documentId && seesAll
                  ? `/branding/${row.type}/${row.documentId}`
                  : row.status === "Released"
                    ? `/registers/${row.type}`
                    : null
              return (
                <TableRow key={row.id}>
                  <TableCell>{formatIstDate(row.requestedAt)}</TableCell>
                  <TableCell>
                    {row.revisesDocumentId ? "Revision" : "New Document"}
                  </TableCell>
                  <TableCell className="font-medium">
                    {href ? (
                      <Link
                        className="text-primary hover:underline"
                        href={href}
                      >
                        {row.title}
                      </Link>
                    ) : (
                      row.title
                    )}
                    {row.documentNumber ? (
                      <span className="block text-xs text-muted-foreground">
                        {row.documentNumber}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>{brandingTypeSingularLabels[row.type]}</TableCell>
                  <TableCell>{row.department}</TableCell>
                  <TableCell className="min-w-64 whitespace-pre-wrap">
                    {row.details}
                  </TableCell>
                  <TableCell>{row.requestedByName}</TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={statusTones[row.status]}
                      value={row.status}
                    />
                    {row.declineReason ? (
                      <span className="mt-1 block text-xs whitespace-pre-wrap text-muted-foreground">
                        {row.declineReason}
                      </span>
                    ) : null}
                  </TableCell>
                  {canMake ? (
                    <TableCell>
                      {row.status === "Requested" ? (
                        <DocumentRequestActions
                          makeHref={`/branding/${row.type}?request=${row.id}`}
                          makeLabel={
                            row.revisesDocumentId
                              ? "Make Revision"
                              : "Make Document"
                          }
                          requestId={row.id}
                        />
                      ) : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              )
            })
          ) : (
            <TableRow>
              <TableCell colSpan={headings.length}>
                <StandardState
                  variant="empty"
                  title="No requests yet"
                  description="Requests from HODs appear here."
                />
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </OperationalTable>
    </div>
  )
}
