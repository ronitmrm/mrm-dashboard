import Link from "next/link"
import { ArrowLeft, DoorOpen, LogOut, Pencil, Printer, Undo2, UserCheck, UserPlus, UserX } from "lucide-react"

import {
  createRecruitmentRepository, createStaffQuartersRepository, type QuartersRoom, type QuartersStay,
} from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button, buttonVariants } from "@workspace/ui/components/button"
import { CardAction, CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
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
import { ageFromBirthDate, employeeDirectory, leftCompanyOn, pendingActions, quartersRoomsMasterHref, roomOccupancy, withEmployeeRecord } from "@/lib/hr/quarters"
import { quartersSlipNumber } from "@/lib/hr/quarters-slip-pdf"

import {
  addPersonInAction, cancelLeavingAction, cancelStaysAction, confirmJoinedAction, confirmLeftAction, markLeavingAction, updateStayAction,
  uploadQuartersRegisterAction,
} from "./actions"

export const dynamic = "force-dynamic"

type Occupancy = ReturnType<typeof roomOccupancy>[number]
type Directory = ReturnType<typeof employeeDirectory>
type Pending = ReturnType<typeof pendingActions>

const statusTone: Record<Occupancy["status"], SemanticTone> = { Available: "positive", Occupied: "information" }
const RoomStatus = ({ status }: { status: Occupancy["status"] }) => <StatusBadge tone={statusTone[status]}>{status}</StatusBadge>
const leavingReasons = ["Native Place", "Went Out for Vacation", "Did Not Want To Work With Us", "Terminated", "Left the Company"]
const roomHref = (roomNo: string, extra = "") => `/hr/quarters?room=${encodeURIComponent(roomNo)}${extra}`
const tableTitle = (title: string) => <span className="font-medium">{title}</span>

export default async function StaffQuartersPage({ searchParams }: {
  searchParams: Promise<{ view?: string; room?: string; tab?: string; edit?: string; add?: string; date?: string; success?: string; error?: string }>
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
      quarters.listStays(organizationId, { withWaiting: true, withCancelled: true }),
      recruitment.listEmployeeAssignments(organizationId).then(employeeDirectory),
    ])
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
  stays = withEmployeeRecord(stays, directory)
  const inside = stays.filter((stay) => !stay.outDate && !stay.cancelledOn)
  const occupancy = roomOccupancy(rooms, inside)
  const room = occupancy.find((entry) => entry.room.roomNo === params.room)
  const view = params.view === "people" || params.view === "pending" || params.view === "history" ? params.view : "rooms"
  const employees = inside.filter((stay) => stay.employeeCode).length
  const waiting = inside.filter((stay) => !stay.joinedOn).length
  const leaving = inside.filter((stay) => stay.leavingDate).length
  const withSpace = occupancy.filter((entry) => entry.space > 0)
  const over = occupancy.filter((entry) => entry.space < 0)
  const pending = pendingActions(inside, directory)

  return <main className="grid min-w-0 gap-4">
    <PageHeader
      title="Staff Quarters"
      description="Rooms, who is staying in them, and every in and out. Only HR allots rooms; print the In or Out Slip for the guard."
      actions={<MasterDataCsvImportButton accept=".xlsx,.xls" action={uploadQuartersRegisterAction} fileField="quarters_file" label="Upload Quarters Excel" />}
    />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    {!rooms.length ? <StandardState title="No Rooms Yet"
      description="Add the rooms in Masters → HR → Quarters Rooms. Then add people here, or upload the old records once with Upload Quarters Excel."
      action={<Button asChild variant="outline"><Link href={quartersRoomsMasterHref()}><DoorOpen data-icon="inline-start" /> Add Rooms</Link></Button>} />
      : room ? <RoomView adding={params.add === "1"} date={params.date} directory={directory} edit={params.edit} entry={room} occupancy={occupancy} stays={stays} tab={params.tab} />
        : <>
          <MetricSummary scope="Staying in the quarters now" items={[
            { label: "People Inside", value: inside.length, tone: "brand", description: `${employees} employees · ${inside.length - employees} family / others${waiting ? ` · ${waiting} waiting to join` : ""}${leaving ? ` · ${leaving} waiting to leave` : ""}` },
            { label: "Rooms with Space", value: withSpace.length, tone: "positive", description: `${withSpace.reduce((sum, entry) => sum + entry.space, 0)} beds free` },
            { label: "Rooms Over Capacity", value: over.length, tone: "warning", description: `${over.reduce((sum, entry) => sum - entry.space, 0)} people more than capacity` },
          ]} />
          <ViewTabs active={view} label="Staff Quarters view" views={[
            { key: "rooms", label: "Rooms", href: "/hr/quarters", count: rooms.length },
            { key: "people", label: "People Inside", href: "/hr/quarters?view=people", count: inside.length },
            { key: "pending", label: "Pending Actions", href: "/hr/quarters?view=pending", count: pending.length },
            { key: "history", label: "In / Out History", href: "/hr/quarters?view=history", count: stays.length },
          ]} />
          {view === "rooms" ? <RoomsTable occupancy={occupancy} />
            : view === "people" ? <StaysTable directory={directory} storageKey="hr-quarters-inside" stays={inside} title="People Inside" />
              : view === "pending" ? <PendingView directory={directory} pending={pending} />
              : <StaysTable directory={directory} history storageKey="hr-quarters-history" stays={stays} title="In / Out History" />}
        </>}
  </main>
}

function RoomsTable({ occupancy }: { occupancy: Occupancy[] }) {
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-quarters-rooms" fitViewport toolbarStart={tableTitle("Rooms")}>
    <TableHeader><TableRow>
      <TableHead>Room</TableHead><TableHead>Floor</TableHead><TableHead>Category</TableHead>
      <TableHead className="text-right">Capacity</TableHead><TableHead className="text-right">Inside</TableHead>
      <TableHead className="text-right">Free Beds</TableHead><TableHead>Status</TableHead><TableHead>People</TableHead>
    </TableRow></TableHeader>
    <TableBody>{occupancy.map((entry) => <TableRow key={entry.room.roomNo}>
      <TableCell>
        <Button asChild size="sm" variant="outline">
          <Link aria-label={`Open Room ${entry.room.roomNo}`} href={roomHref(entry.room.roomNo)}><DoorOpen data-icon="inline-start" /> {entry.room.roomNo}</Link>
        </Button>
      </TableCell>
      <TableCell>{entry.room.floor}</TableCell>
      <TableCell>{entry.room.category}</TableCell>
      <TableCell className="text-right tabular-nums">{entry.room.capacity}</TableCell>
      <TableCell className="text-right tabular-nums">{entry.people.length}</TableCell>
      <TableCell className="text-right tabular-nums">{entry.space < 0 ? `Over by ${-entry.space}` : entry.space}</TableCell>
      <TableCell><RoomStatus status={entry.status} /></TableCell>
      <TableCell className="min-w-64 whitespace-normal text-muted-foreground">{entry.people.map((stay) => stay.personName).join(", ")}</TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

const familyOf = (stay: QuartersStay, directory: Directory) =>
  stay.familyOfCode ? `${stay.familyOfCode} ${directory.get(stay.familyOfCode)?.name ?? ""}`.trim() : ""

function SlipLink({ direction, roomNo, date, size = "xs", label = "" }: {
  direction: "in" | "out"; roomNo: string; date: string; size?: "xs" | "default"; label?: string
}) {
  return <AttachmentViewerLink className={buttonVariants({ size, variant: "outline" })} fileName={`${quartersSlipNumber(direction, roomNo, date)}.pdf`}
    href={`/hr/quarters/slip?${new URLSearchParams({ direction, room: roomNo, date })}`} mediaType="application/pdf">
    <Printer data-icon="inline-start" /> {label}{quartersSlipNumber(direction, roomNo, date)}
  </AttachmentViewerLink>
}

function StaysTable({ stays, directory, title, storageKey, history = false, showRoom = true }: {
  stays: QuartersStay[]; directory: Directory; title: string; storageKey: string; history?: boolean; showRoom?: boolean
}) {
  // OperationalTable keeps the first row order it saw; remount when entries change so new ones land in place.
  const version = `${stays.length}-${stays.reduce((latest, stay) => stay.updatedAt > latest ? stay.updatedAt : latest, "")}`
  const today = istDateValue()
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey={storageKey} fitViewport key={version} toolbarStart={tableTitle(title)}>
    <TableHeader><TableRow>
      {showRoom ? <TableHead>Room</TableHead> : null}
      <TableHead>Name</TableHead><TableHead>In Date</TableHead>{history ? <><TableHead>Out Date</TableHead><TableHead>Reason</TableHead></> : null}
      <TableHead>Slips</TableHead><TableHead>Emp Code</TableHead><TableHead>Family Of</TableHead><TableHead>Department</TableHead><TableHead>Designation</TableHead>
      <TableHead>Gender</TableHead><TableHead>Birth Date</TableHead><TableHead>Age</TableHead><TableHead>Mobile</TableHead>
    </TableRow></TableHeader>
    <TableBody>{stays.map((stay) => <TableRow key={stay.id}>
      {showRoom ? <TableCell>
        <Link className="font-medium text-primary underline underline-offset-4" href={roomHref(stay.roomNo)}>{stay.roomNo}</Link>
      </TableCell> : null}
      <TableCell className="font-medium">{stay.personName}{stay.joinedOn || stay.cancelledOn ? null : <div><WaitingBadge /></div>}
        {stay.leavingDate && !history ? <div><LeavingBadge stay={stay} /></div> : null}
        {!stay.outDate && !stay.cancelledOn && leftCompanyOn(stay, directory) ? <div><LeftCompanyBadge /></div> : null}</TableCell>
      <TableCell>{formatCalendarDate(stay.inDate)}{stay.inRemark ? <div className="text-xs text-muted-foreground">{stay.inRemark}</div> : null}</TableCell>
      {history ? <>
        <TableCell>{stay.cancelledOn ? <StatusBadge tone="warning">Did Not Come</StatusBadge>
          : stay.outDate ? `${formatCalendarDate(stay.outDate)}${stay.outTime ? `, ${stay.outTime}` : ""}` : stay.leavingDate ? <LeavingBadge stay={stay} /> : <StatusBadge tone="positive">Inside</StatusBadge>}</TableCell>
        <TableCell>{stay.cancelledOn ? `Cancelled on ${formatCalendarDate(stay.cancelledOn)}${stay.cancelReason ? `: ${stay.cancelReason}` : ""}` : stay.outRemark || stay.leavingReason}</TableCell>
      </> : null}
      <TableCell>
        {stay.cancelledOn ? "—" : <span className="flex gap-2">
          <SlipLink date={stay.inDate} direction="in" roomNo={stay.roomNo} />
          <OutSlipLink stay={stay} />
        </span>}
      </TableCell>
      <TableCell>{stay.employeeCode ?? "—"}</TableCell>
      <TableCell>{familyOf(stay, directory)}</TableCell>
      <TableCell>{stay.workLocation}</TableCell>
      <TableCell>{(stay.employeeCode && directory.get(stay.employeeCode)?.designation) || "—"}</TableCell>
      <TableCell>{stay.gender}</TableCell>
      <TableCell>{stay.dateOfBirth ? formatCalendarDate(stay.dateOfBirth) : "—"}</TableCell>
      <TableCell>{ageFromBirthDate(stay.dateOfBirth, today) || stay.age}</TableCell>
      <TableCell className="tabular-nums">{stay.mobile}</TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

const WaitingBadge = () => <StatusBadge tone="warning">Waiting to Join</StatusBadge>
const LeavingBadge = ({ stay }: { stay: QuartersStay }) =>
  <StatusBadge tone="warning">Waiting to Leave · {formatCalendarDate(stay.leavingDate)}{stay.outTime ? `, ${stay.outTime}` : ""}</StatusBadge>
/** The Out Slip, once a leaving date is entered. */
function OutSlipLink({ stay }: { stay: QuartersStay }) {
  const date = stay.outDate ?? stay.leavingDate
  return date ? <SlipLink date={date} direction="out" roomNo={stay.roomNo} /> : null
}
const LeftCompanyBadge = () => <StatusBadge tone="danger">Left Company</StatusBadge>

function PersonFields({ stay, idPrefix }: { stay?: Partial<QuartersStay>; idPrefix: string }) {
  const id = (name: string) => `${idPrefix}-${name}`
  return <FormGrid className="max-w-none 2xl:grid-cols-4">
    <Field>
      <FieldLabel htmlFor={id("employeeCode")}>Emp Code</FieldLabel>
      <Input defaultValue={stay?.employeeCode ?? ""} id={id("employeeCode")} maxLength={40} name="employeeCode" placeholder="Leave blank until they join" />
      <FieldDescription>Once given, name, department, gender, birth date, mobile and Aadhaar come from their joining record.</FieldDescription>
    </Field>
    <Field>
      <FieldLabel htmlFor={id("familyOfCode")}>Family Of (Emp Code)</FieldLabel>
      <Input defaultValue={stay?.familyOfCode ?? ""} id={id("familyOfCode")} maxLength={40} name="familyOfCode" placeholder="Family members only" />
    </Field>
    <Field><FieldLabel htmlFor={id("personName")}>Name</FieldLabel><Input defaultValue={stay?.personName ?? ""} id={id("personName")} maxLength={200} name="personName" placeholder="Needed when there is no Emp Code" /></Field>
    <Field>
      <FieldLabel htmlFor={id("gender")}>Gender</FieldLabel>
      <NativeSelect className="w-full" defaultValue={stay?.gender ?? ""} id={id("gender")} name="gender">
        <NativeSelectOption value="">Choose</NativeSelectOption>
        <NativeSelectOption value="Male">Male</NativeSelectOption>
        <NativeSelectOption value="Female">Female</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field>
      <FieldLabel htmlFor={id("dateOfBirth")}>Birth Date</FieldLabel>
      <Input defaultValue={stay?.dateOfBirth ?? ""} id={id("dateOfBirth")} max={istDateValue()} name="dateOfBirth" type="date" />
      {stay?.age && !stay.dateOfBirth ? <><input name="age" type="hidden" value={stay.age} /><FieldDescription>Old record says age {stay.age}. Enter the birth date to replace it.</FieldDescription></> : null}
    </Field>
    <Field><FieldLabel htmlFor={id("mobile")}>Mobile No.</FieldLabel><Input defaultValue={stay?.mobile ?? ""} id={id("mobile")} maxLength={20} name="mobile" /></Field>
    <Field><FieldLabel htmlFor={id("aadhaar")}>Aadhaar Card No</FieldLabel><Input defaultValue={stay?.aadhaar ?? ""} id={id("aadhaar")} maxLength={20} name="aadhaar" /></Field>
    <Field><FieldLabel htmlFor={id("inDate")}>In Date</FieldLabel><Input defaultValue={stay?.inDate ?? istDateValue()} id={id("inDate")} name="inDate" required type="date" /></Field>
    <Field><FieldLabel htmlFor={id("inRemark")}>In Remark</FieldLabel><Input defaultValue={stay?.inRemark ?? ""} id={id("inRemark")} maxLength={500} name="inRemark" /></Field>
  </FormGrid>
}

/** The buttons on each flagged person's line: confirm in one click, or go to the room when the leaving entry is not made yet. */
function PendingButtons({ stay, reason }: Pending[number]) {
  if (reason === "Left Company") {
    return <Button asChild size="xs" variant="outline"><Link href={roomHref(stay.roomNo)}><LogOut data-icon="inline-start" /> Mark Leaving</Link></Button>
  }
  const joining = reason === "Waiting to Join"
  return <form action={joining ? confirmJoinedAction : confirmLeftAction} className="flex justify-end gap-2">
    <input name="stayId" type="hidden" value={stay.id} />
    <Button aria-label={`Confirm ${stay.personName} ${joining ? "Joined" : "Left"}`} size="xs" type="submit">
      {joining ? <><UserCheck data-icon="inline-start" /> Confirm Joined</> : <><LogOut data-icon="inline-start" /> Confirm Left</>}
    </Button>
    <Button aria-label={`${stay.personName} ${joining ? "Did Not Come" : "Did Not Leave"}`} formAction={joining ? cancelStaysAction : cancelLeavingAction} size="xs" type="submit" variant="outline">
      {joining ? <><UserX data-icon="inline-start" /> Did Not Come</> : <><Undo2 data-icon="inline-start" /> Did Not Leave</>}
    </Button>
  </form>
}

/** Only what HR needs to confirm someone. The buttons stay in view on the right, however wide the table is. */
function PendingTable({ pending, directory }: { pending: Pending; directory: Directory }) {
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-quarters-pending" key={pending.map(({ stay }) => `${stay.id}${stay.updatedAt}`).join("|")}>
    <TableHeader><TableRow>
      <TableHead>Room</TableHead><TableHead>Name</TableHead><TableHead>Reason</TableHead><TableHead>Date</TableHead><TableHead>Emp Code</TableHead>
      <TableHead>Family Of</TableHead><TableHead>Department</TableHead><TableHead>Mobile</TableHead><TableHead>Slips</TableHead>
      <TableHead className="sticky right-0 bg-muted text-right">Action</TableHead>
    </TableRow></TableHeader>
    <TableBody>{pending.map(({ stay, reason, date }) => <TableRow key={stay.id}>
      <TableCell><Link className="font-medium text-primary underline underline-offset-4" href={roomHref(stay.roomNo)}>{stay.roomNo}</Link></TableCell>
      <TableCell className="font-medium">{stay.personName}</TableCell>
      <TableCell><StatusBadge tone={reason === "Left Company" ? "danger" : "warning"}>{reason}</StatusBadge></TableCell>
      <TableCell>{formatCalendarDate(date)}{reason === "Waiting to Leave" && stay.outTime ? `, ${stay.outTime}` : ""}</TableCell>
      <TableCell>{stay.employeeCode ?? "—"}</TableCell>
      <TableCell>{familyOf(stay, directory) || "—"}</TableCell>
      <TableCell>{stay.workLocation}</TableCell>
      <TableCell className="tabular-nums">{stay.mobile}</TableCell>
      <TableCell><span className="flex gap-2"><SlipLink date={stay.inDate} direction="in" roomNo={stay.roomNo} /><OutSlipLink stay={stay} /></span></TableCell>
      <TableCell className="sticky right-0 border-l bg-card text-right"><PendingButtons date={date} reason={reason} stay={stay} /></TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

/** Who is in the room now, one row each, with every detail HR needs and a tick box for confirming, leaving or moving. */
function StayingNowTable({ people, directory }: { people: QuartersStay[]; directory: Directory }) {
  const version = people.map((stay) => `${stay.id}${stay.updatedAt}`).join("|")
  const today = istDateValue()
  return <OperationalTable containerClassName="rounded-md border" filteredSelection={{ checkboxName: "stayId", label: "Select All" }}
    filterStorageKey="hr-quarters-staying-now" key={version}>
    <TableHeader><TableRow>
      <TableHead>Select</TableHead><TableHead>Name</TableHead><TableHead>Joined</TableHead><TableHead>Leaving</TableHead><TableHead>Type</TableHead><TableHead>Emp Code</TableHead>
      <TableHead>Family Of</TableHead><TableHead>Department</TableHead><TableHead>Designation</TableHead><TableHead>Gender</TableHead><TableHead>Birth Date</TableHead><TableHead>Age</TableHead>
      <TableHead>Mobile</TableHead><TableHead>In Date</TableHead><TableHead>Slips</TableHead><TableHead className="text-right">Actions</TableHead>
    </TableRow></TableHeader>
    <TableBody>{people.map((stay) => <TableRow key={stay.id}>
      <TableCell><input aria-label={`Select ${stay.personName}`} className="size-4 accent-primary" name="stayId" type="checkbox" value={stay.id} /></TableCell>
      <TableCell className="font-medium">{stay.personName}{leftCompanyOn(stay, directory)
        ? <div><StatusBadge tone="danger">Left Company · {formatCalendarDate(leftCompanyOn(stay, directory))}</StatusBadge></div> : null}</TableCell>
      <TableCell>{stay.joinedOn ? formatCalendarDate(stay.joinedOn) : <WaitingBadge />}</TableCell>
      <TableCell>{stay.leavingDate ? <><LeavingBadge stay={stay} /><div className="text-xs text-muted-foreground">{stay.leavingReason}</div></> : "—"}</TableCell>
      <TableCell>{stay.employeeCode ? <StatusBadge tone="information">Employee</StatusBadge>
        : stay.familyOfCode ? <StatusBadge tone="accent">Family</StatusBadge>
          : <StatusBadge tone="neutral">No Emp Code</StatusBadge>}</TableCell>
      <TableCell>{stay.employeeCode ?? "—"}</TableCell>
      <TableCell>{familyOf(stay, directory) || "—"}</TableCell>
      <TableCell>{stay.workLocation}</TableCell>
      <TableCell>{(stay.employeeCode && directory.get(stay.employeeCode)?.designation) || "—"}</TableCell>
      <TableCell>{stay.gender}</TableCell>
      <TableCell>{stay.dateOfBirth ? formatCalendarDate(stay.dateOfBirth) : "—"}</TableCell>
      <TableCell>{ageFromBirthDate(stay.dateOfBirth, today) || stay.age}</TableCell>
      <TableCell className="tabular-nums">{stay.mobile}</TableCell>
      <TableCell>{formatCalendarDate(stay.inDate)}{stay.inRemark ? <div className="text-xs text-muted-foreground">{stay.inRemark}</div> : null}</TableCell>
      <TableCell><span className="flex gap-2"><SlipLink date={stay.inDate} direction="in" roomNo={stay.roomNo} /><OutSlipLink stay={stay} /></span></TableCell>
      <TableCell className="text-right">
        <Button asChild size="xs" variant="outline">
          <Link href={roomHref(stay.roomNo, `&edit=${stay.id}`)} scroll={false}><Pencil data-icon="inline-start" /> Correct</Link>
        </Button>
      </TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

function LeavingFields({ rooms }: { rooms: Occupancy[] }) {
  const id = (name: string) => `room-${name}`
  return <FormGrid className="max-w-none 2xl:grid-cols-4">
    <Field><FieldLabel htmlFor={id("outDate")}>Leaving / Move Date</FieldLabel><Input defaultValue={istDateValue()} id={id("outDate")} name="outDate" required type="date" /></Field>
    <Field>
      <FieldLabel htmlFor={id("outTime")}>Leaving Time</FieldLabel>
      <Input id={id("outTime")} name="outTime" type="time" />
      <FieldDescription>Enter it now, or when you click Confirm Left. If blank, the guard writes it on the Out Slip.</FieldDescription>
    </Field>
    <Field>
      <FieldLabel htmlFor={id("outRemark")}>Reason</FieldLabel>
      <Input id={id("outRemark")} list={id("leaving-reasons")} maxLength={500} name="outRemark" placeholder="e.g. Native Place" />
      <datalist id={id("leaving-reasons")}>{leavingReasons.map((reason) => <option key={reason} value={reason} />)}</datalist>
    </Field>
    <Field>
      <FieldLabel htmlFor={id("toRoom")}>Move To Room</FieldLabel>
      <NativeSelect className="w-full" defaultValue="" id={id("toRoom")} name="toRoom">
        <NativeSelectOption value="">Leaving the quarters</NativeSelectOption>
        {rooms.map(({ room, people }) => <NativeSelectOption key={room.roomNo} value={room.roomNo}>
          Room {room.roomNo} ({people.length} of {room.capacity})
        </NativeSelectOption>)}
      </NativeSelect>
      <FieldDescription>Only when they shift to another room.</FieldDescription>
    </Field>
  </FormGrid>
}

/**
 * Everyone in any room HR still has to act on, so nothing is missed. Only confirming happens here: the date, time and
 * reason were entered in the room. People who left the company have no leaving entry yet, so they link to their room.
 */
function PendingView({ pending, directory }: { pending: Pending; directory: Directory }) {
  if (!pending.length) {
    return <StandardState title="Nothing Pending" description="No one is waiting to join or leave, and no one who left the company is still in a room." />
  }
  return <SectionCard>
    <CardHeader>
      <CardTitle>Pending Actions</CardTitle>
      <CardDescription>
        Confirm each person when they have really come or gone. Left Company means still in a room with no leaving entry: click Mark Leaving to make it in their room.
      </CardDescription>
    </CardHeader>
    <CardContent className="min-w-0">
      <PendingTable directory={directory} pending={pending} />
    </CardContent>
  </SectionCard>
}

function RoomView({ entry, occupancy, stays, directory, edit, adding, date, tab }: {
  entry: Occupancy
  adding: boolean
  occupancy: Occupancy[]
  stays: QuartersStay[]
  directory: Directory
  edit: string | undefined
  date: string | undefined
  tab: string | undefined
}) {
  const { room, people, space, status } = entry
  const roomStays = stays.filter((stay) => stay.roomNo === room.roomNo)
  const editing = people.find((stay) => stay.id === edit)
  const anyJoining = people.some((stay) => !stay.joinedOn)
  const anyLeaving = people.some((stay) => stay.leavingDate)
  const showHistory = tab === "history"
  return <>
    <Button asChild className="w-fit" size="sm" variant="ghost">
      <Link href="/hr/quarters"><ArrowLeft data-icon="inline-start" /> All Rooms</Link>
    </Button>
    <MetricSummary scope={[`Room ${room.roomNo}`, room.category, room.floor ? `Floor ${room.floor}` : ""].filter(Boolean).join(" · ")} items={[
      { label: "Staying Now", value: people.length, tone: "brand", description: <RoomStatus status={status} /> },
      { label: "Capacity", value: room.capacity, tone: "information" },
      space < 0
        ? { label: "Over Capacity By", value: -space, tone: "warning" }
        : { label: "Free Beds", value: space, tone: space > 0 ? "positive" : "information" },
    ]} />
    <ViewTabs active={showHistory ? "history" : "room"} label={`Room ${room.roomNo} view`} views={[
      { key: "room", label: `Room ${room.roomNo}`, href: roomHref(room.roomNo), count: people.length },
      { key: "history", label: "History", href: roomHref(room.roomNo, "&tab=history"), count: roomStays.length },
    ]} />
    {showHistory ? <StaysTable directory={directory} history showRoom={false} stays={roomStays} storageKey="hr-quarters-room-history" title={`Room ${room.roomNo} History`} />
      : <>
        {adding ? <FormSection title={`Add Person In to Room ${room.roomNo}`} width="full"
          description="Add everyone coming in together with the same In Date, then print the one In Slip (button next to Add In) that lists them all. They show as Waiting to Join until you tick them and click Confirm Joined. New person: leave Emp Code blank; after they join, use Correct to add the Emp Code. Rejoining employee: enter the Emp Code and their details fill in. Family member: enter the employee's code under Family Of.">
          <form action={addPersonInAction} className="grid gap-4" key={`${room.roomNo}-${date ?? ""}`}>
            <input name="roomNo" type="hidden" value={room.roomNo} />
            <PersonFields idPrefix="add" stay={date ? { inDate: date } : undefined} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit"><UserPlus data-icon="inline-start" /> Add In</Button>
              {date && people.some((stay) => stay.inDate === date) ? <SlipLink date={date} direction="in" label="Print In Slip " roomNo={room.roomNo} size="default" /> : null}
              <Button asChild variant="outline"><Link href={roomHref(room.roomNo)} scroll={false}>Close</Link></Button>
            </div>
          </form>
        </FormSection> : null}
        <SectionCard>
          <CardHeader>
            <CardTitle>Staying Now</CardTitle>
            <CardDescription>
              Waiting to Join: tick them and click Confirm Joined when they really come, or Did Not Come if they never come.
              Leaving: tick them, enter the date, time and reason below and click Mark Leaving, then print the Out Slip. They show as Waiting to Leave until you tick them and click Confirm Left, or Did Not Leave if they stay.
              Shifting: choose the room under Move To Room as well; they move at once. People who come in or leave on the same day share one slip.
              Use Correct to fix details or add an Emp Code after joining.
            </CardDescription>
            {adding ? null : <CardAction>
              <Button asChild><Link href={roomHref(room.roomNo, "&add=1")} scroll={false}><UserPlus data-icon="inline-start" /> Add Person</Link></Button>
            </CardAction>}
          </CardHeader>
          <CardContent className="min-w-0">
            {people.length ? <form action={markLeavingAction} className="grid gap-4">
              <input name="roomNo" type="hidden" value={room.roomNo} />
              <StayingNowTable directory={directory} people={people} />
              <div className="grid gap-4 border-t pt-4">
                <p className="font-medium">Leaving or Moving</p>
                <LeavingFields rooms={occupancy.filter((other) => other.room.roomNo !== room.roomNo)} />
                {/* Before the confirm buttons, so that Enter in a box never confirms anyone. */}
                <div><Button type="submit"><LogOut data-icon="inline-start" /> Mark Leaving / Move Ticked People</Button></div>
              </div>
              {anyJoining || anyLeaving ? <div className="grid gap-2 border-t pt-4">
                <p className="font-medium">Confirm Ticked People</p>
                <div className="flex flex-wrap gap-2">
                  {anyJoining ? <>
                    <Button formAction={confirmJoinedAction} formNoValidate type="submit" variant="outline"><UserCheck data-icon="inline-start" /> Confirm Joined</Button>
                    <Button formAction={cancelStaysAction} formNoValidate type="submit" variant="outline"><UserX data-icon="inline-start" /> Did Not Come</Button>
                  </> : null}
                  {anyLeaving ? <>
                    <Button formAction={confirmLeftAction} formNoValidate type="submit" variant="outline"><LogOut data-icon="inline-start" /> Confirm Left</Button>
                    <Button formAction={cancelLeavingAction} formNoValidate type="submit" variant="outline"><Undo2 data-icon="inline-start" /> Did Not Leave</Button>
                  </> : null}
                </div>
              </div> : null}
            </form> : <StandardState title="Room Is Empty" description="Use Add Person to put someone in this room." />}
          </CardContent>
        </SectionCard>
        {editing ? <FormSection title={`Correct ${editing.personName}`} width="full" description="Fix details or the In Date. When this person has joined, enter their Emp Code here: their details are then taken from the joining record. To record someone leaving, use Mark Leaving above.">
          <form action={updateStayAction} className="grid gap-4" key={editing.id}>
            <input name="roomNo" type="hidden" value={room.roomNo} />
            <input name="stayId" type="hidden" value={editing.id} />
            <PersonFields idPrefix="correct" stay={editing} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Save Correction</Button>
              <Button asChild variant="outline"><Link href={roomHref(room.roomNo)} scroll={false}>Cancel</Link></Button>
            </div>
          </form>
        </FormSection> : null}
      </>}
  </>
}
