import { formatIstDate } from "@/lib/date-time"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import Link from "next/link"
import type { BrandingRegisterRow } from "@workspace/db"
import {
  brandingLanguageLabels,
  brandingTypeSingularLabels,
  revisionLabel,
  type BrandingLanguage,
  type BrandingType,
} from "@workspace/db/branding-domain"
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
export function BrandingDocumentTable({
  rows,
  type,
}: {
  rows: BrandingRegisterRow[]
  type: BrandingType
}) {
  return (
    <OperationalTable
      filterStorageKey={
        type === "notice" ? "branding:notice:register" : "branding:documents"
      }
      containerClassName="max-h-[65vh] rounded-lg border"
      toolbarStart={
        <span className="text-sm font-medium">Document register</span>
      }
    >
      <TableHeader>
        <TableRow>
          {[
            "Number",
            "Name",
            ...(type === "notice" ? [] : ["Document Type"]),
            "Department",
            ...(type === "notice" ? ["Languages"] : []),
            ...(type === "notice" ? [] : ["Revision"]),
            "Status",
            "Effective date",
            "Author",
            "Updated",
          ].map((label) => (
            <TableHead key={label}>{label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length ? (
          rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell>{row.number ?? "Assigned on approval"}</TableCell>
              <TableCell>
                <Link
                  className="font-medium text-primary hover:underline"
                  href={`/branding/${row.type}/${row.id}`}
                >
                  {row.title}
                </Link>
              </TableCell>
              {type !== "notice" ? (
                <TableCell>{brandingTypeSingularLabels[row.type]}</TableCell>
              ) : null}
              <TableCell>{row.department}</TableCell>
              {type === "notice" ? (
                <TableCell>
                  {row.languages
                    .map(
                      (language) =>
                        brandingLanguageLabels[language as BrandingLanguage]
                    )
                    .join(", ")}
                </TableCell>
              ) : null}
              {type !== "notice" ? (
                <TableCell>{revisionLabel(row.revision)}</TableCell>
              ) : null}
              <TableCell>
                <StatusBadge
                  tone={row.state === "issued" ? "positive" : "neutral"}
                  value={row.state === "issued" ? "Issued" : "Draft"}
                />
                {row.awaitingApproval ? (
                  <StatusBadge
                    className="ml-2"
                    tone="warning"
                    value="Waiting for Approval"
                  />
                ) : null}
                {type !== "notice" &&
                row.state === "issued" &&
                row.hasDraft &&
                !row.awaitingApproval ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Revision draft
                  </span>
                ) : null}
              </TableCell>
              <TableCell>
                {formatCalendarDate(row.effectiveDate || "—")}
              </TableCell>
              <TableCell>{row.authorName}</TableCell>
              <TableCell>{formatIstDate(row.updatedAt)}</TableCell>
            </TableRow>
          ))
        ) : (
          <TableRow>
            <TableCell colSpan={type === "notice" ? 8 : 9}>
              <StandardState
                variant="empty"
                title="No documents yet"
                description="Use Data Entry to create the first document."
              />
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </OperationalTable>
  )
}
