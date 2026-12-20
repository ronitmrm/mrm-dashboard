import Link from "next/link"
import { ArrowLeft, DoorOpen, LogOut, Pencil, Printer, UserPlus } from "lucide-react"

import {
  createRecruitmentRepository, createStaffQuartersRepository, type QuartersRoom, type QuartersStay,
} from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button, buttonVariants } from "@workspace/ui/components/button"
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
import { employeeDirectory, quartersRoomsMasterHref, roomOccupancy } from "@/lib/hr/quarters"
import { quartersSlipNumber } from "@/lib/hr/quarters-slip-pdf"

import { addPersonInAction, markOutAction, updateStayAction, uploadQuartersRegisterAction } from "./actions"

export const dynamic = "force-dynamic"

type Occupancy = ReturnType<typeof roomOccupancy>[number]
type Directory = ReturnType<typeof employeeDirectory>

const statusTone: Record<Occupancy["status"], SemanticTone> = {
  Empty: "inactive", Space: "positive", Full: "information", Over: "warning",
}
const statusLabel = ({ status, space }: Occupancy) =>
  status === "Space" ? `${space} Free` : status === "Over" ? `Over by ${-space}` : status
const leavingReasons = ["Native Place", "Went Out for Vacation", "Did Not Want To Work With Us", "Terminated", "Left the Company"]
const roomHref = (roomNo: string, extra = "") => `/hr/quarters?room=${encodeURIComponent(roomNo)}${extra}`
const tableTitle = (title: string) => <span className="font-medium">{title}</span>

export default async function StaffQuartersPage({ searchParams }: {
  searchParams: Promise<{ view?: string; room?: string; tab?: string; edit?: string; date?: string; success?: string; error?: string }>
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
  const employees = inside.filter((stay) => stay.employeeCode).length
  const withSpace = occupancy.filter((entry) => entry.space > 0)
  const over = occupancy.filter((entry) => entry.status === "Over")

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
      : room ? <RoomView date={params.date} directory={directory} edit={params.edit} entry={room} occupancy={occupancy} stays={stays} tab={params.tab} />
        : <>
          <MetricSummary scope="Staying in the quarters now" items={[
            { label: "People Inside", value: inside.length, tone: "brand", description: `${employees} employees · ${inside.length - employees} family / others` },
            { label: "Rooms with Space", value: withSpace.length, tone: "positive", description: `${withSpace.reduce((sum, entry) => sum + entry.space, 0)} beds free` },
            { label: "Rooms Over Capacity", value: over.length, tone: "warning", description: `${over.reduce((sum, entry) => sum - entry.space, 0)} people more than capacity` },
          ]} />
          <ViewTabs active={view} label="Staff Quarters view" views={[
            { key: "rooms", label: "Rooms", href: "/hr/quarters", count: rooms.length },
            { key: "people", label: "People Inside", href: "/hr/quarters?view=people", count: inside.length },
            { key: "history", label: "In / Out History", href: "/hr/quarters?view=history", count: stays.length },
          ]} />
          {view === "rooms" ? <RoomsTable occupancy={occupancy} />
            : view === "people" ? <StaysTable directory={directory} storageKey="hr-quarters-inside" stays={inside} title="People Inside" />
              : <StaysTable directory={directory} history storageKey="hr-quarters-history" stays={stays} title="In / Out History" />}
        </>}
  </main>
}

function RoomsTable({ occupancy }: { occupancy: Occupancy[] }) {
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey="hr-quarters-rooms" fitViewport toolbarStart={tableTitle("Rooms")}>
    <TableHeader><TableRow>
      <TableHead>Room</TableHead><TableHead>Floor</TableHead><TableHead>Category</TableHead>
      <TableHead className="text-right">Capacity</TableHead><TableHead className="text-right">Inside</TableHead>
      <TableHead>Status</TableHead><TableHead>People</TableHead>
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
      <TableCell><StatusBadge tone={statusTone[entry.status]}>{statusLabel(entry)}</StatusBadge></TableCell>
      <TableCell className="min-w-64 whitespace-normal text-muted-foreground">{entry.people.map((stay) => stay.personName).join(", ")}</TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

const familyOf = (stay: QuartersStay, directory: Directory) =>
  stay.familyOfCode ? `${stay.familyOfCode} ${directory.get(stay.familyOfCode)?.name ?? ""}`.trim() : ""

function SlipLink({ direction, roomNo, date }: { direction: "in" | "out"; roomNo: string; date: string }) {
  return <AttachmentViewerLink className={buttonVariants({ size: "xs", variant: "outline" })} fileName={`${quartersSlipNumber(direction, roomNo, date)}.pdf`}
    href={`/hr/quarters/slip?${new URLSearchParams({ direction, room: roomNo, date })}`} mediaType="application/pdf">
    <Printer data-icon="inline-start" /> {direction === "in" ? "In Slip" : "Out Slip"}
  </AttachmentViewerLink>
}

function StaysTable({ stays, directory, title, storageKey, history = false, showRoom = true }: {
  stays: QuartersStay[]; directory: Directory; title: string; storageKey: string; history?: boolean; showRoom?: boolean
}) {
  // OperationalTable keeps the first row order it saw; remount when entries change so new ones land in place.
  const version = `${stays.length}-${stays.reduce((latest, stay) => stay.updatedAt > latest ? stay.updatedAt : latest, "")}`
  return <OperationalTable containerClassName="rounded-md border" filterStorageKey={storageKey} fitViewport key={version} toolbarStart={tableTitle(title)}>
    <TableHeader><TableRow>
      {showRoom ? <TableHead>Room</TableHead> : null}
      <TableHead>Name</TableHead><TableHead>In Date</TableHead>{history ? <><TableHead>Out Date</TableHead><TableHead>Reason</TableHead></> : null}
      <TableHead>Slips</TableHead><TableHead>Emp Code</TableHead><TableHead>Family Of</TableHead><TableHead>Works At</TableHead>
      <TableHead>Gender</TableHead><TableHead>Age</TableHead><TableHead>Mobile</TableHead>
    </TableRow></TableHeader>
    <TableBody>{stays.map((stay) => <TableRow key={stay.id}>
      {showRoom ? <TableCell>
        <Link className="font-medium text-primary underline underline-offset-4" href={roomHref(stay.roomNo)}>{stay.roomNo}</Link>
      </TableCell> : null}
      <TableCell className="font-medium">{stay.personName}</TableCell>
      <TableCell>{formatCalendarDate(stay.inDate)}{stay.inRemark ? <div className="text-xs text-muted-foreground">{stay.inRemark}</div> : null}</TableCell>
      {history ? <>
        <TableCell>{stay.outDate ? formatCalendarDate(stay.outDate) : <StatusBadge tone="positive">Inside</StatusBadge>}</TableCell>
        <TableCell>{stay.outRemark}</TableCell>
      </> : null}
      <TableCell>
        <span className="flex gap-2">
          <SlipLink date={stay.inDate} direction="in" roomNo={stay.roomNo} />
          {stay.outDate ? <SlipLink date={stay.outDate} direction="out" roomNo={stay.roomNo} /> : null}
        </span>
      </TableCell>
      <TableCell>{stay.employeeCode ?? "—"}</TableCell>
      <TableCell>{familyOf(stay, directory)}</TableCell>
      <TableCell>{stay.workLocation}</TableCell>
      <TableCell>{stay.gender}</TableCell>
      <TableCell>{stay.age}</TableCell>
      <TableCell className="tabular-nums">{stay.mobile}</TableCell>
    </TableRow>)}</TableBody>
  </OperationalTable>
}

function PersonFields({ stay, withOut = false, idPrefix }: { stay?: Partial<QuartersStay>; withOut?: boolean; idPrefix: string }) {
  const id = (name: string) => `${idPrefix}-${name}`
  return <FormGrid>
    <Field>
      <FieldLabel htmlFor={id("employeeCode")}>Emp Code</FieldLabel>
      <Input defaultValue={stay?.employeeCode ?? ""} id={id("employeeCode")} maxLength={40} name="employeeCode" placeholder="Employees only" />
    </Field>
    <Field>
      <FieldLabel htmlFor={id("familyOfCode")}>Family Of (Emp Code)</FieldLabel>
      <Input defaultValue={stay?.familyOfCode ?? ""} id={id("familyOfCode")} maxLength={40} name="familyOfCode" placeholder="Family members only" />
    </Field>
    <Field><FieldLabel htmlFor={id("personName")}>Name</FieldLabel><Input defaultValue={stay?.personName ?? ""} id={id("personName")} maxLength={200} name="personName" placeholder="Fills in for employees" /></Field>
    <Field>
      <FieldLabel htmlFor={id("gender")}>Gender</FieldLabel>
      <NativeSelect className="w-full" defaultValue={stay?.gender ?? ""} id={id("gender")} name="gender">
        <NativeSelectOption value="">Choose</NativeSelectOption>
        <NativeSelectOption value="Male">Male</NativeSelectOption>
        <NativeSelectOption value="Female">Female</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field><FieldLabel htmlFor={id("age")}>Age</FieldLabel><Input defaultValue={stay?.age ?? ""} id={id("age")} maxLength={20} name="age" placeholder="e.g. 34 or 8 months" /></Field>
    <Field><FieldLabel htmlFor={id("mobile")}>Mobile No.</FieldLabel><Input defaultValue={stay?.mobile ?? ""} id={id("mobile")} maxLength={20} name="mobile" /></Field>
    <Field><FieldLabel htmlFor={id("workLocation")}>Works At</FieldLabel><Input defaultValue={stay?.workLocation ?? ""} id={id("workLocation")} maxLength={200} name="workLocation" placeholder="Department, or Not Working" /></Field>
    <Field><FieldLabel htmlFor={id("aadhaar")}>Aadhaar Card No</FieldLabel><Input defaultValue={stay?.aadhaar ?? ""} id={id("aadhaar")} maxLength={20} name="aadhaar" /></Field>
    <Field><FieldLabel htmlFor={id("inDate")}>In Date</FieldLabel><Input defaultValue={stay?.inDate ?? istDateValue()} id={id("inDate")} name="inDate" required type="date" /></Field>
    <Field><FieldLabel htmlFor={id("inRemark")}>In Remark</FieldLabel><Input defaultValue={stay?.inRemark ?? ""} id={id("inRemark")} maxLength={500} name="inRemark" /></Field>
    {withOut ? <>
      <Field><FieldLabel htmlFor={id("outDate")}>Out Date</FieldLabel><Input defaultValue={stay?.outDate ?? ""} id={id("outDate")} name="outDate" type="date" /></Field>
      <Field><FieldLabel htmlFor={id("outRemark")}>Out Reason</FieldLabel><Input defaultValue={stay?.outRemark ?? ""} id={id("outRemark")} maxLength={500} name="outRemark" /></Field>
    </> : null}
  </FormGrid>
}

function PersonRow({ stay, directory, roomNo }: { stay: QuartersStay; directory: Directory; roomNo: string }) {
  const kind = stay.employeeCode ? { tone: "information" as const, label: `Emp Code ${stay.employeeCode}` }
    : stay.familyOfCode ? { tone: "accent" as const, label: `Family of ${familyOf(stay, directory)}` }
      : { tone: "neutral" as const, label: "Not an employee" }
  return <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-[var(--color-brand-tint)]">
    <Checkbox aria-label={`Select ${stay.personName}`} id={`stay-${stay.id}`} name="stayId" value={stay.id} />
    <label className="grid min-w-48 flex-1 cursor-pointer gap-0.5" htmlFor={`stay-${stay.id}`}>
      <span className="font-medium">{stay.personName}</span>
      <span className="text-xs text-muted-foreground">
        {[stay.workLocation, stay.gender, stay.age ? `Age ${stay.age}` : "", `In ${formatCalendarDate(stay.inDate)}`].filter(Boolean).join(" · ")}
      </span>
    </label>
    <StatusBadge tone={kind.tone}>{kind.label}</StatusBadge>
    <Button asChild size="xs" variant="ghost">
      <Link href={roomHref(roomNo, `&edit=${stay.id}`)} scroll={false}><Pencil data-icon="inline-start" /> Correct</Link>
    </Button>
  </div>
}

function RoomView({ entry, occupancy, stays, directory, edit, date, tab }: {
  entry: Occupancy
  occupancy: Occupancy[]
  stays: QuartersStay[]
  directory: Directory
  edit: string | undefined
  date: string | undefined
  tab: string | undefined
}) {
  const { room, people, space, status } = entry
  const roomStays = stays.filter((stay) => stay.roomNo === room.roomNo)
  const editing = roomStays.find((stay) => stay.id === edit)
  const showHistory = tab === "history"
  return <>
    <Button asChild className="w-fit" size="sm" variant="ghost">
      <Link href="/hr/quarters"><ArrowLeft data-icon="inline-start" /> All Rooms</Link>
    </Button>
    <MetricSummary scope={[`Room ${room.roomNo}`, room.category, room.floor ? `Floor ${room.floor}` : ""].filter(Boolean).join(" · ")} items={[
      { label: "Staying Now", value: people.length, tone: "brand", description: <StatusBadge tone={statusTone[status]}>{statusLabel(entry)}</StatusBadge> },
      { label: "Capacity", value: room.capacity, tone: "information" },
      status === "Over"
        ? { label: "Over Capacity By", value: -space, tone: "warning" }
        : { label: "Free Beds", value: space, tone: space > 0 ? "positive" : "information" },
    ]} />
    <ViewTabs active={showHistory ? "history" : "room"} label={`Room ${room.roomNo} view`} views={[
      { key: "room", label: `Room ${room.roomNo}`, href: roomHref(room.roomNo), count: people.length },
      { key: "history", label: "History", href: roomHref(room.roomNo, "&tab=history"), count: roomStays.length },
    ]} />
    {showHistory ? <StaysTable directory={directory} history showRoom={false} stays={roomStays} storageKey="hr-quarters-room-history" title={`Room ${room.roomNo} History`} />
      : <>
        <SectionCard width="wide">
          <CardHeader>
            <CardTitle>Staying Now</CardTitle>
            <CardDescription>Tick the people who are leaving or shifting, then fill in the date below.</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            {people.length ? <form action={markOutAction} className="grid gap-4">
              <input name="roomNo" type="hidden" value={room.roomNo} />
              <div className="grid gap-2">{people.map((stay) => <PersonRow directory={directory} key={stay.id} roomNo={room.roomNo} stay={stay} />)}</div>
              <div className="grid gap-4 border-t pt-4">
                <p className="font-medium">Mark Out or Move</p>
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
                      <NativeSelectOption value="">Leaving the quarters</NativeSelectOption>
                      {occupancy.filter((other) => other.room.roomNo !== room.roomNo).map((other) => <NativeSelectOption key={other.room.roomNo} value={other.room.roomNo}>
                        Room {other.room.roomNo} ({other.people.length} of {other.room.capacity})
                      </NativeSelectOption>)}
                    </NativeSelect>
                    <FieldDescription>Only when they shift to another room.</FieldDescription>
                  </Field>
                </FormGrid>
                <Button className="w-fit" type="submit"><LogOut data-icon="inline-start" /> Mark Out / Move Ticked People</Button>
              </div>
            </form> : <StandardState title="Room Is Empty" description="Add people with the form below." />}
          </CardContent>
        </SectionCard>
        {editing ? <FormSection title={`Correct ${editing.personName}`} description="Fix details or dates for this entry. To record someone leaving, use Mark Out above so the Out Slip is right.">
          <form action={updateStayAction} className="grid gap-4" key={editing.id}>
            <input name="roomNo" type="hidden" value={room.roomNo} />
            <input name="stayId" type="hidden" value={editing.id} />
            <PersonFields idPrefix="correct" stay={editing} withOut />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">Save Correction</Button>
              <Button asChild variant="outline"><Link href={roomHref(room.roomNo)} scroll={false}>Cancel</Link></Button>
            </div>
          </form>
        </FormSection> : null}
        <FormSection title={`Add Person In to Room ${room.roomNo}`}
          description="Employee: enter the Emp Code and the name fills in. Family member: leave Emp Code blank and enter the employee's code under Family Of. Add each member with the same In Date so one In Slip lists them all.">
          <form action={addPersonInAction} className="grid gap-4" key={`${room.roomNo}-${date ?? ""}`}>
            <input name="roomNo" type="hidden" value={room.roomNo} />
            <PersonFields idPrefix="add" stay={date ? { inDate: date } : undefined} />
            <Button className="w-fit" type="submit"><UserPlus data-icon="inline-start" /> Add In</Button>
          </form>
        </FormSection>
      </>}
  </>
}
