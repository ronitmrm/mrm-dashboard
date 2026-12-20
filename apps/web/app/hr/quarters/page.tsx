import Link from "next/link"
import { ArrowLeft, DoorOpen, LogOut, Pencil, UserPlus } from "lucide-react"

import {
  createRecruitmentRepository, createStaffQuartersRepository, type QuartersRoom, type QuartersStay,
} from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { formatCalendarDate } from "@workspace/ui/lib/calendar-date"
import type { SemanticTone } from "@workspace/ui/lib/semantic-tone"

import { AttachmentViewerLink } from "@/components/attachment-viewer-link"
import { MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { FormGrid, FormSection, MetricSummary, PageHeader, StandardState, ViewTabs } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { istDateValue } from "@/lib/date-time"
import { employeeDirectory, roomOccupancy } from "@/lib/hr/quarters"
import { quartersSlipNumber } from "@/lib/hr/quarters-slip-pdf"

import { addPersonInAction, markOutAction, updateStayAction, uploadQuartersRegisterAction } from "./actions"

export const dynamic = "force-dynamic"

const linkClass = "font-medium text-primary underline underline-offset-4"
const statusTone: Record<ReturnType<typeof roomOccupancy>[number]["status"], SemanticTone> = {
  Empty: "inactive", Space: "positive", Full: "information", Over: "warning",
}
const leavingReasons = ["Native Place", "Went Out for Vacation", "Did Not Want To Work With Us", "Terminated", "Left the Company"]
type Directory = ReturnType<typeof employeeDirectory>

export default async function StaffQuartersPage({ searchParams }: {
  searchParams: Promise<{ view?: string; room?: string; edit?: string; date?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  await requireCapability("hr.quarters.manage", "/hr/quarters")
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  let rooms: QuartersRoom[] = []
  let stays: QuartersStay[] = []
  let directory: Directory = new Map()
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    ;[rooms, stays, directory] = await Promise.all([
      quarters.listRooms(organizationId),
      quarters.listStays(organizationId),
      recruitment.listEmployeeAssignments(organizationId).then(employeeDirectory),
    ])
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
  const inside = stays.filter((stay) => !stay.outDate)
  const occupancy = roomOccupancy(rooms, inside)
  const room = occupancy.find((entry) => entry.room.roomNo === params.room)
  const view = params.view === "people" || params.view === "history" ? params.view : "rooms"

  return <main className="grid min-w-0 gap-6">
    <PageHeader
      title="Staff Quarters"
      description="Rooms, who is staying in them, and every in and out. Only HR allots rooms; print the In or Out Slip for the guard."
      actions={<MasterDataCsvImportButton accept=".xlsx,.xls" action={uploadQuartersRegisterAction} fileField="quarters_file" label="Upload Quarters Excel" />}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    {!rooms.length ? <StandardState title="No Rooms Yet"
      description="Upload the Staff Quarters Excel (the INWARD OUTWARD and STRUCTURE sheets). It replaces all rooms and in/out entries." />
      : <>
        <MetricSummary scope="Now" items={[
          { label: "People Inside", value: inside.length, tone: "brand" },
          { label: "Employees", value: inside.filter((stay) => stay.employeeCode).length, tone: "information" },
          { label: "Family / Others", value: inside.filter((stay) => !stay.employeeCode).length, tone: "accent" },
          { label: "Rooms with Space", value: occupancy.filter((entry) => entry.status === "Space" || entry.status === "Empty").length, tone: "positive" },
          { label: "Rooms Over Capacity", value: occupancy.filter((entry) => entry.status === "Over").length, tone: "warning" },
        ]} />
        {room ? <RoomView date={params.date} directory={directory} edit={params.edit} entry={room} occupancy={occupancy} stays={stays} />
          : <>
            <ViewTabs active={view} label="Staff Quarters view" views={[
              { key: "rooms", label: "Rooms", href: "/hr/quarters", count: rooms.length },
              { key: "people", label: "People Inside", href: "/hr/quarters?view=people", count: inside.length },
              { key: "history", label: "In / Out History", href: "/hr/quarters?view=history", count: stays.length },
            ]} />
            {view === "rooms" ? <RoomsTable occupancy={occupancy} />
              : <StaysTable directory={directory} history={view === "history"} stays={view === "history" ? stays : inside} />}
          </>}
      </>}
  </main>
}

function RoomsTable({ occupancy }: { occupancy: ReturnType<typeof roomOccupancy> }) {
  return <SectionCard>
    <CardHeader>
      <CardTitle>Rooms</CardTitle>
      <CardDescription>Capacity is the number of people a room is meant for. Open a room to add people, mark them out, move them or print slips.</CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">
      <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-quarters-rooms">
        <TableHeader><TableRow>
          <TableHead>Room</TableHead><TableHead>Floor</TableHead><TableHead>Category</TableHead>
          <TableHead className="text-right">Capacity</TableHead><TableHead className="text-right">Inside</TableHead>
          <TableHead className="text-right">Space</TableHead><TableHead>Status</TableHead><TableHead>People</TableHead><TableHead>Actions</TableHead>
        </TableRow></TableHeader>
        <TableBody>{occupancy.map(({ room, people, space, status }) => <TableRow key={room.roomNo}>
          <TableCell className="font-medium">{room.roomNo}</TableCell>
          <TableCell>{room.floor}</TableCell>
          <TableCell>{room.category}</TableCell>
          <TableCell className="text-right">{room.capacity}</TableCell>
          <TableCell className="text-right">{people.length}</TableCell>
          <TableCell className="text-right">{space}</TableCell>
          <TableCell><StatusBadge tone={statusTone[status]}>{status}</StatusBadge></TableCell>
          <TableCell className="max-w-80 truncate">{people.map((stay) => stay.personName).join(", ")}</TableCell>
          <TableCell>
            <Button asChild size="sm" variant="outline">
              <Link href={`/hr/quarters?room=${encodeURIComponent(room.roomNo)}`}><DoorOpen data-icon="inline-start" /> Open</Link>
            </Button>
          </TableCell>
        </TableRow>)}</TableBody>
      </OperationalTable>
    </CardContent>
  </SectionCard>
}

const familyOf = (stay: QuartersStay, directory: Directory) =>
  stay.familyOfCode ? `${stay.familyOfCode} ${directory.get(stay.familyOfCode)?.name ?? ""}`.trim() : ""

function slipLink(direction: "in" | "out", roomNo: string, date: string) {
  const number = quartersSlipNumber(direction, roomNo, date)
  return <AttachmentViewerLink className={linkClass} fileName={`${number}.pdf`} mediaType="application/pdf"
    href={`/hr/quarters/slip?${new URLSearchParams({ direction, room: roomNo, date })}`}>{direction === "in" ? "In Slip" : "Out Slip"}</AttachmentViewerLink>
}

function StaysTable({ stays, directory, history, roomLinks = true }: { stays: QuartersStay[]; directory: Directory; history: boolean; roomLinks?: boolean }) {
  // OperationalTable keeps the first row order it saw; remount when entries change so new ones land in place.
  const version = `${stays.length}-${stays.reduce((latest, stay) => stay.updatedAt > latest ? stay.updatedAt : latest, "")}`
  const table = <OperationalTable containerClassName="rounded-md border" key={version} filterStorageKey={!roomLinks ? "hr-quarters-room-history" : history ? "hr-quarters-history" : "hr-quarters-inside"}>
    <TableHeader><TableRow>
      <TableHead>Room</TableHead><TableHead>Emp Code</TableHead><TableHead>Name</TableHead><TableHead>Family Of</TableHead>
      <TableHead>Gender</TableHead><TableHead>Age</TableHead><TableHead>Works At</TableHead><TableHead>Mobile</TableHead>
      <TableHead>In Date</TableHead>{history ? <><TableHead>Out Date</TableHead><TableHead>Reason</TableHead></> : null}<TableHead>Slips</TableHead>
    </TableRow></TableHeader>
    <TableBody>{stays.map((stay) => <TableRow key={stay.id}>
      <TableCell className="font-medium">
        {roomLinks ? <Link className={linkClass} href={`/hr/quarters?room=${encodeURIComponent(stay.roomNo)}`}>{stay.roomNo}</Link> : stay.roomNo}
      </TableCell>
      <TableCell>{stay.employeeCode ?? "—"}</TableCell>
      <TableCell>{stay.personName}</TableCell>
      <TableCell>{familyOf(stay, directory)}</TableCell>
      <TableCell>{stay.gender}</TableCell>
      <TableCell>{stay.age}</TableCell>
      <TableCell>{stay.workLocation}</TableCell>
      <TableCell>{stay.mobile}</TableCell>
      <TableCell>{formatCalendarDate(stay.inDate)}{stay.inRemark ? <span className="block text-xs text-muted-foreground">{stay.inRemark}</span> : null}</TableCell>
      {history ? <>
        <TableCell>{stay.outDate ? formatCalendarDate(stay.outDate) : <StatusBadge tone="positive">Inside</StatusBadge>}</TableCell>
        <TableCell>{stay.outRemark}</TableCell>
      </> : null}
      <TableCell>
        <div className="flex flex-wrap gap-3">
          {slipLink("in", stay.roomNo, stay.inDate)}
          {stay.outDate ? slipLink("out", stay.roomNo, stay.outDate) : null}
        </div>
      </TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
  return roomLinks ? <SectionCard>
    <CardHeader>
      <CardTitle>{history ? "In / Out History" : "People Inside"}</CardTitle>
      <CardDescription>{history ? "Every stay, latest first. Use the column filters to find a person or room." : "Everyone staying in the quarters now."}</CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">{table}</CardContent>
  </SectionCard> : table
}

function PersonFields({ stay, withOut = false, idPrefix }: { stay?: Partial<QuartersStay>; withOut?: boolean; idPrefix: string }) {
  const id = (name: string) => `${idPrefix}-${name}`
  return <FormGrid>
    <Field>
      <FieldLabel htmlFor={id("employeeCode")}>Emp Code</FieldLabel>
      <Input defaultValue={stay?.employeeCode ?? ""} id={id("employeeCode")} maxLength={40} name="employeeCode" />
      <FieldDescription>For an employee. Leave blank for family; the name fills in from Employee Master.</FieldDescription>
    </Field>
    <Field>
      <FieldLabel htmlFor={id("familyOfCode")}>Family Of (Emp Code)</FieldLabel>
      <Input defaultValue={stay?.familyOfCode ?? ""} id={id("familyOfCode")} maxLength={40} name="familyOfCode" />
      <FieldDescription>For a family member who does not work here: the employee&apos;s Emp Code.</FieldDescription>
    </Field>
    <Field><FieldLabel htmlFor={id("personName")}>Name</FieldLabel><Input defaultValue={stay?.personName ?? ""} id={id("personName")} maxLength={200} name="personName" /></Field>
    <Field>
      <FieldLabel htmlFor={id("gender")}>Gender</FieldLabel>
      <NativeSelect className="w-full" defaultValue={stay?.gender ?? ""} id={id("gender")} name="gender">
        <NativeSelectOption value="">Choose</NativeSelectOption>
        <NativeSelectOption value="Male">Male</NativeSelectOption>
        <NativeSelectOption value="Female">Female</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field><FieldLabel htmlFor={id("age")}>Age</FieldLabel><Input defaultValue={stay?.age ?? ""} id={id("age")} maxLength={20} name="age" placeholder="e.g. 34 or 8 months" /></Field>
    <Field><FieldLabel htmlFor={id("workLocation")}>Works At</FieldLabel><Input defaultValue={stay?.workLocation ?? ""} id={id("workLocation")} maxLength={200} name="workLocation" placeholder="Department, or Not Working" /></Field>
    <Field><FieldLabel htmlFor={id("mobile")}>Mobile No.</FieldLabel><Input defaultValue={stay?.mobile ?? ""} id={id("mobile")} maxLength={20} name="mobile" /></Field>
    <Field><FieldLabel htmlFor={id("aadhaar")}>Aadhaar Card No</FieldLabel><Input defaultValue={stay?.aadhaar ?? ""} id={id("aadhaar")} maxLength={20} name="aadhaar" /></Field>
    <Field><FieldLabel htmlFor={id("inDate")}>In Date</FieldLabel><Input defaultValue={stay?.inDate ?? istDateValue()} id={id("inDate")} name="inDate" required type="date" /></Field>
    <Field><FieldLabel htmlFor={id("inRemark")}>In Remark</FieldLabel><Input defaultValue={stay?.inRemark ?? ""} id={id("inRemark")} maxLength={500} name="inRemark" /></Field>
    {withOut ? <>
      <Field><FieldLabel htmlFor={id("outDate")}>Out Date</FieldLabel><Input defaultValue={stay?.outDate ?? ""} id={id("outDate")} name="outDate" type="date" /></Field>
      <Field><FieldLabel htmlFor={id("outRemark")}>Out Reason</FieldLabel><Input defaultValue={stay?.outRemark ?? ""} id={id("outRemark")} maxLength={500} name="outRemark" /></Field>
    </> : null}
  </FormGrid>
}

function RoomView({ entry, occupancy, stays, directory, edit, date }: {
  entry: ReturnType<typeof roomOccupancy>[number]
  occupancy: ReturnType<typeof roomOccupancy>
  stays: QuartersStay[]
  directory: Directory
  edit: string | undefined
  date: string | undefined
}) {
  const { room, people, space, status } = entry
  const roomStays = stays.filter((stay) => stay.roomNo === room.roomNo)
  const editing = roomStays.find((stay) => stay.id === edit)
  const slips = [
    ...new Set(roomStays.map((stay) => `in|${stay.inDate}`)),
    ...new Set(roomStays.flatMap((stay) => stay.outDate ? [`out|${stay.outDate}`] : [])),
  ].map((key) => {
    const [direction, slipDate] = key.split("|") as ["in" | "out", string]
    const count = roomStays.filter((stay) => (direction === "in" ? stay.inDate : stay.outDate) === slipDate).length
    return { direction, slipDate, count }
  }).sort((left, right) => right.slipDate.localeCompare(left.slipDate) || left.direction.localeCompare(right.direction)).slice(0, 12)

  return <>
    <Button asChild className="w-fit" variant="ghost">
      <Link href="/hr/quarters"><ArrowLeft data-icon="inline-start" /> All Rooms</Link>
    </Button>
    <SectionCard>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>Room {room.roomNo}</CardTitle>
          <StatusBadge tone={statusTone[status]}>{status}</StatusBadge>
        </div>
        <CardDescription>
          {[room.category, room.floor ? `Floor ${room.floor}` : "", `Capacity ${room.capacity}`, `${people.length} inside`, `Space ${space}`].filter(Boolean).join(" · ")}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-4">
        {people.length ? <form action={markOutAction} className="grid gap-4">
          <input name="roomNo" type="hidden" value={room.roomNo} />
          <div className="grid gap-2">
            {people.map((stay) => <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2" key={stay.id}>
              <Checkbox aria-label={`Select ${stay.personName}`} id={`stay-${stay.id}`} name="stayId" value={stay.id} />
              <label className="min-w-48 flex-1 text-sm" htmlFor={`stay-${stay.id}`}>
                <span className="font-medium">{stay.personName}</span>
                <span className="text-muted-foreground"> · {stay.employeeCode ? `Emp Code ${stay.employeeCode}` : stay.familyOfCode ? `Family of ${familyOf(stay, directory)}` : "Not an employee"}
                  {stay.workLocation ? ` · ${stay.workLocation}` : ""} · In {formatCalendarDate(stay.inDate)}</span>
              </label>
              <Link className={linkClass} href={`/hr/quarters?room=${encodeURIComponent(room.roomNo)}&edit=${stay.id}`} scroll={false}>
                <Pencil className="inline size-3.5" /> Correct
              </Link>
            </div>)}
          </div>
          <FormGrid>
            <Field><FieldLabel htmlFor="outDate">Out / Move Date</FieldLabel><Input defaultValue={istDateValue()} id="outDate" name="outDate" required type="date" /></Field>
            <Field>
              <FieldLabel htmlFor="outRemark">Reason</FieldLabel>
              <Input id="outRemark" list="quarters-leaving-reasons" maxLength={500} name="outRemark" placeholder="e.g. Native Place" />
              <datalist id="quarters-leaving-reasons">{leavingReasons.map((reason) => <option key={reason} value={reason} />)}</datalist>
            </Field>
            <Field>
              <FieldLabel htmlFor="toRoom">Move To Room</FieldLabel>
              <NativeSelect className="w-full" defaultValue="" id="toRoom" name="toRoom">
                <NativeSelectOption value="">— Leaving the quarters —</NativeSelectOption>
                {occupancy.filter((other) => other.room.roomNo !== room.roomNo).map((other) => <NativeSelectOption key={other.room.roomNo} value={other.room.roomNo}>
                  Room {other.room.roomNo} ({other.people.length}/{other.room.capacity})
                </NativeSelectOption>)}
              </NativeSelect>
              <FieldDescription>Choose a room only when they shift inside the quarters.</FieldDescription>
            </Field>
          </FormGrid>
          <Button className="w-fit" type="submit"><LogOut data-icon="inline-start" /> Mark Ticked People Out / Move</Button>
        </form> : <StandardState title="Room Is Empty" description="Add people below." />}
      </CardContent>
    </SectionCard>
    {editing ? <FormSection title={`Correct ${editing.personName}`} description="Fix details or dates for this entry. To record someone leaving, use Mark Out above so the Out Slip is right.">
      <form action={updateStayAction} className="grid gap-4" key={editing.id}>
        <input name="roomNo" type="hidden" value={room.roomNo} />
        <input name="stayId" type="hidden" value={editing.id} />
        <PersonFields idPrefix="correct" stay={editing} withOut />
        <Button className="w-fit" type="submit">Save Correction</Button>
      </form>
    </FormSection> : null}
    <FormSection title={`Add Person In to Room ${room.roomNo}`}
      description="Add each member one by one with the same In Date; the In Slip then lists everyone who came in that day.">
      <form action={addPersonInAction} className="grid gap-4" key={`${room.roomNo}-${date ?? ""}`}>
        <input name="roomNo" type="hidden" value={room.roomNo} />
        <PersonFields idPrefix="add" stay={date ? { inDate: date } : undefined} />
        <Button className="w-fit" type="submit"><UserPlus data-icon="inline-start" /> Add In</Button>
      </form>
    </FormSection>
    <SectionCard>
      <CardHeader>
        <CardTitle>Slips</CardTitle>
        <CardDescription>One slip per day for everyone who came in or went out together. Print it and give it to the guard.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-quarters-room-slips"
          key={slips.map(({ direction, slipDate, count }) => `${direction}${slipDate}${count}`).join()}>
          <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type</TableHead><TableHead className="text-right">People</TableHead><TableHead>Slip</TableHead></TableRow></TableHeader>
          <TableBody>{slips.map(({ direction, slipDate, count }) => <TableRow key={`${direction}-${slipDate}`}>
            <TableCell>{formatCalendarDate(slipDate)}</TableCell>
            <TableCell><StatusBadge tone={direction === "in" ? "positive" : "warning"}>{direction === "in" ? "In" : "Out"}</StatusBadge></TableCell>
            <TableCell className="text-right">{count}</TableCell>
            <TableCell>{slipLink(direction, room.roomNo, slipDate)}</TableCell>
          </TableRow>)}</TableBody>
        </OperationalTable>
      </CardContent>
    </SectionCard>
    <SectionCard>
      <CardHeader><CardTitle>Room {room.roomNo} History</CardTitle></CardHeader>
      <CardContent className="min-w-0"><StaysTable directory={directory} history roomLinks={false} stays={roomStays} /></CardContent>
    </SectionCard>
  </>
}
