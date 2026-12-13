import Link from "next/link"
import { redirect } from "next/navigation"
import { createStoreRenewalRepository } from "@workspace/db"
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
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"

import { MetricSummary, PageHeader } from "@/components/ui/golden-patterns"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { formatIstDate } from "@/lib/date-time"
import { renewalRegister } from "@/lib/iso-documents"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import { readRenewalAccess } from "@/lib/store/renewal-access"
import { renewalHref, renewalSteps } from "@/lib/store/renewal-labels"

type Check = { checkedAt: string; checkedBy: string; result: "OK" | "NOT_OK"; remark: string | null }

function CheckCell({ check, okLabel, notOkLabel }: { check: Check | null; okLabel: string; notOkLabel: string }) {
  if (!check) return "—"
  return (
    <div className="grid gap-0.5">
      <StatusBadge
        tone={check.result === "OK" ? "positive" : "danger"}
        value={check.result === "OK" ? okLabel : notOkLabel}
      />
      <span className="text-xs text-muted-foreground">
        {formatIstDate(new Date(check.checkedAt))} · {check.checkedBy}
      </span>
      {check.remark ? <span className="text-xs">{check.remark}</span> : null}
    </div>
  )
}

export default async function RenewalRegisterPage() {
  const session = await requireAuthenticatedSession(renewalRegister.href)
  if (!(await readRenewalAccess(session.user.id, null)).canView) redirect("/unauthorized")
  const renewals = createStoreRenewalRepository({ pool: getWebPostgresPool() })
  const rows = await renewals.listRenewalRequests(await renewals.organizationIdForCode("MRMPL"))

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={renewalRegister.title}
        description="Every die and asset renewal: sample checks, vendor trips and bills. Entries are made in Store › Renewals."
      />
      <MetricSummary
        scope="Renewal requests · before table filters"
        items={[
          { label: "Requests", value: rows.length, tone: "information" },
          { label: "Rejected", value: rows.filter((row) => row.status === "REJECTED").length, tone: "inactive" },
          { label: "Completed", value: rows.filter((row) => row.status === "COMPLETED").length, tone: "positive" },
        ]}
      />
      <OperationalTable
        containerClassName="rounded-md border"
        filterStorageKey="iso-renewal-register"
        toolbarStart={<span className="font-medium">Renewals</span>}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Sr No</TableHead>
            <TableHead>Raised On</TableHead>
            <TableHead>Unit ID</TableHead>
            <TableHead>Asset</TableHead>
            <TableHead>Store</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Raised By</TableHead>
            <TableHead>First Check</TableHead>
            <TableHead>Vendor</TableHead>
            <TableHead>Trips</TableHead>
            <TableHead>Final Check</TableHead>
            <TableHead>Cost</TableHead>
            <TableHead>Bill</TableHead>
            <TableHead>Completed On</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={row.id}>
              <TableCell>{rows.length - index}</TableCell>
              <TableCell>{formatIstDate(row.createdAt)}</TableCell>
              <TableCell className="font-medium">
                <Link className="text-primary underline underline-offset-4" href={renewalHref(row.id)}>
                  {row.assetCode}
                </Link>
              </TableCell>
              <TableCell>{row.typeCode} · {row.assetName}</TableCell>
              <TableCell>{row.storeName}</TableCell>
              <TableCell>{row.reason}</TableCell>
              <TableCell>{row.requestedBy}</TableCell>
              <TableCell><CheckCell check={row.firstCheck} notOkLabel="Rejected" okLabel="Approved" /></TableCell>
              <TableCell>{row.vendorName || "—"}</TableCell>
              <TableCell>{row.trips}</TableCell>
              <TableCell><CheckCell check={row.finalCheck} notOkLabel="Not OK" okLabel="OK" /></TableCell>
              <TableCell>{row.cost ? `₹ ${row.cost}` : "—"}</TableCell>
              <TableCell>
                {[row.billNumber, row.billDate ? formatCalendarDate(row.billDate) : null].filter(Boolean).join(" · ") || "—"}
              </TableCell>
              <TableCell>{row.completedOn ? formatCalendarDate(row.completedOn) : "—"}</TableCell>
              <TableCell>
                <StatusBadge tone={renewalSteps[row.status].tone} value={renewalSteps[row.status].label} />
              </TableCell>
            </TableRow>
          ))}
          {!rows.length ? (
            <TableRow>
              <TableCell colSpan={15}>
                <StandardState
                  title="No renewals yet"
                  description="Renewal requests raised in Store appear here automatically."
                />
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </OperationalTable>
    </div>
  )
}
