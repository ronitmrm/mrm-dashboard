import {
  createRecruitmentEmploymentLetterRepository,
  createRecruitmentRepository,
} from "@workspace/db"
import { Button } from "@workspace/ui/components/button"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import { redirect } from "next/navigation"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { MetricSummary, PageHeader, StandardState } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { getUnifiedNavigationAccess } from "@/lib/auth/unified-navigation-access"
import { appointmentLetterRegister, canOpenLetterRegister } from "@/lib/iso-documents"

export default async function AppointmentLetterRegisterPage() {
  const session = await requireAuthenticatedSession(appointmentLetterRegister.href)
  const { hrHrefs } = await getUnifiedNavigationAccess(session.user.id)
  if (!canOpenLetterRegister(appointmentLetterRegister, hrHrefs)) redirect("/unauthorized")
  const { connectionString } = readAuthEnvironment()
  const recruitment = createRecruitmentRepository({ connectionString })
  const repository = createRecruitmentEmploymentLetterRepository({ connectionString })
  const letters = await (async () =>
    repository.list(await recruitment.organizationIdForCode("MRMPL"))
  )().finally(() => Promise.all([recruitment.close(), repository.close()]))
  const appointments = letters.filter((letter) => letter.letterType === "appointment" && letter.fileAvailable)
  const revised = new Set(letters.flatMap((letter) => letter.supersedesLetterId ? [letter.supersedesLetterId] : []))

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={appointmentLetterRegister.title}
        description="Every Appointment Letter given to an employee. Letters are generated from the Employee Master."
      />
      <MetricSummary
        scope="Appointment Letters · before table filters"
        items={[
          { label: "Letters Given", value: appointments.length, tone: "information" },
          { label: "Replaced By A Revision", value: appointments.filter((letter) => revised.has(letter.id)).length, tone: "neutral" },
        ]}
      />
      <OperationalTable
        fitViewport
        filterStorageKey="iso-appointment-letter-register"
        containerClassName="rounded-md border"
        toolbarStart={<span className="font-medium">Appointment Letters</span>}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Appointment Letter</TableHead>
            <TableHead>Letter Date</TableHead>
            <TableHead>Employee</TableHead>
            <TableHead>Employee Code</TableHead>
            <TableHead>Designation</TableHead>
            <TableHead>Department</TableHead>
            <TableHead>Joining Date</TableHead>
            <TableHead>Confirmed From</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {appointments.map((letter) => {
            const confirmedFrom = letter.details.confirmationEffectiveDate
            return (
              <TableRow key={letter.id}>
                <TableCell>
                  <Button asChild size="sm" variant="outline">
                    <AttachmentViewerLink
                      fileName={`${letter.referenceNumber}-appointment-letter.pdf`}
                      href={`/hr/employment-letters/${letter.id}/download`}
                      mediaType="application/pdf"
                    >
                      {letter.referenceNumber}
                    </AttachmentViewerLink>
                  </Button>
                </TableCell>
                <TableCell>{formatCalendarDate(letter.issuedOn)}</TableCell>
                <TableCell className="font-medium">{letter.employeeName}</TableCell>
                <TableCell>{letter.employeeCode ?? "—"}</TableCell>
                <TableCell>{letter.designation}</TableCell>
                <TableCell>{letter.department || "—"}</TableCell>
                <TableCell>{formatCalendarDate(letter.joiningDate)}</TableCell>
                <TableCell>{typeof confirmedFrom === "string" ? formatCalendarDate(confirmedFrom) : "—"}</TableCell>
                <TableCell>{revised.has(letter.id) ? "Replaced By Revision" : "Current"}</TableCell>
              </TableRow>
            )
          })}
          {!appointments.length ? (
            <TableRow>
              <TableCell colSpan={9}>
                <StandardState
                  title="No Appointment Letters"
                  description="Letters generated from the Employee Master appear here automatically."
                />
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </OperationalTable>
    </div>
  )
}
