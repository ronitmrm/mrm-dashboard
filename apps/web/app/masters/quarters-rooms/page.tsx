import Link from "next/link"
import { Pencil, Plus, Trash2 } from "lucide-react"

import { createRecruitmentRepository, createStaffQuartersRepository, quartersRoomCategories, type QuartersRoom, type QuartersStay } from "@workspace/db"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldDescription, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import { OperationalTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"

import { MasterDataCsvDownloadButton, MasterDataCsvImportButton } from "@/components/master-data-csv-import-button"
import { MasterDataViewTabs } from "@/components/master-data-view-tabs"
import { FormGrid, FormSection, StandardState } from "@/components/ui/golden-patterns"
import { readAuthEnvironment } from "@/lib/auth/auth"
import { masterCapability } from "@/lib/auth/master-capabilities"
import { listGrantedCapabilities, requireCapability } from "@/lib/auth/require-capability"
import { quartersRoomsCsvColumns, quartersRoomsMasterHref, roomOccupancy } from "@/lib/hr/quarters"

import { deleteQuartersRoomAction, importQuartersRoomsCsvAction, saveQuartersRoomAction } from "./actions"

export default async function QuartersRoomsMasterPage({ searchParams }: {
  searchParams: Promise<{ masterView?: string; edit?: string; success?: string; error?: string }>
}) {
  const params = await searchParams
  const view = params.masterView === "masterTables" ? "masterTables" : "dataEntry"
  const session = await requireCapability(masterCapability("quarters_rooms", "read"), quartersRoomsMasterHref(view))
  const granted = await listGrantedCapabilities(session.user.id, [masterCapability("quarters_rooms", "save"), masterCapability("quarters_rooms", "delete")])
  const canSave = granted.includes(masterCapability("quarters_rooms", "save"))
  const canDelete = granted.includes(masterCapability("quarters_rooms", "delete"))
  const connectionString = readAuthEnvironment().connectionString
  const recruitment = createRecruitmentRepository({ connectionString })
  const quarters = createStaffQuartersRepository({ connectionString })
  let rooms: QuartersRoom[] = []
  let used = new Set<string>()
  let inside: QuartersStay[] = []
  try {
    const organizationId = await recruitment.organizationIdForCode("MRMPL")
    ;[rooms, used, inside] = await Promise.all([
      quarters.listRooms(organizationId), quarters.usedRoomNumbers(organizationId), quarters.listStays(organizationId, { insideOnly: true, withWaiting: true }),
    ])
  } finally {
    await Promise.all([recruitment.close(), quarters.close()])
  }
  const statuses = new Map(roomOccupancy(rooms, inside).map(({ room, status }) => [room.roomNo, status]))
  const editing = canSave && view === "masterTables" ? rooms.find((room) => room.roomNo === params.edit) : undefined

  return <section className="grid gap-4">
    <MasterDataViewTabs activeView={view} dataEntryHref={quartersRoomsMasterHref("dataEntry")} masterTablesHref={quartersRoomsMasterHref("masterTables")}
      csvDownloadAction={canSave ? <MasterDataCsvDownloadButton columns={quartersRoomsCsvColumns} fileName="quarters-rooms-template.csv" label="Download Template" /> : null}
      csvImportAction={canSave ? <MasterDataCsvImportButton action={importQuartersRoomsCsvAction} /> : null} />
    {params.error ? <Alert variant="destructive"><AlertDescription>{params.error}</AlertDescription></Alert> : null}
    {params.success ? <Alert><AlertDescription>{params.success}</AlertDescription></Alert> : null}
    {view === "dataEntry"
      ? canSave ? <RoomForm /> : <StandardState title="View Only" description="You can see the rooms in Master Tables but cannot add them." />
      : <>
        {editing ? <RoomForm room={editing} /> : null}
        {rooms.length ? <OperationalTable containerClassName="rounded-md border" filterStorageKey="masters-quarters-rooms" fitViewport key={rooms.length}
          toolbarStart={<span className="font-medium">Quarters Rooms</span>}>
          <TableHeader><TableRow>
            <TableHead>Room No.</TableHead><TableHead>Floor No.</TableHead><TableHead>Category</TableHead>
            <TableHead className="text-right">People / Room</TableHead><TableHead>Status</TableHead>{canSave || canDelete ? <TableHead className="text-right">Actions</TableHead> : null}
          </TableRow></TableHeader>
          <TableBody>{rooms.map((room) => <TableRow key={room.roomNo}>
            <TableCell className="font-medium">{room.roomNo}</TableCell>
            <TableCell>{room.floor}</TableCell>
            <TableCell>{room.category}</TableCell>
            <TableCell className="text-right tabular-nums">{room.capacity}</TableCell>
            <TableCell><StatusBadge tone={statuses.get(room.roomNo) === "Occupied" ? "information" : "positive"}>{statuses.get(room.roomNo)}</StatusBadge></TableCell>
            {canSave || canDelete ? <TableCell className="text-right">
              <span className="inline-flex gap-1">
                {canSave ? <Button asChild size="sm" variant="outline">
                  <Link href={`${quartersRoomsMasterHref("masterTables")}&edit=${encodeURIComponent(room.roomNo)}`}><Pencil data-icon="inline-start" /> Edit</Link>
                </Button> : null}
                {canDelete && !used.has(room.roomNo) ? <form action={deleteQuartersRoomAction}>
                  <input name="roomNo" type="hidden" value={room.roomNo} />
                  <Button aria-label={`Delete Room ${room.roomNo}`} size="sm" type="submit" variant="outline"><Trash2 data-icon="inline-start" /> Delete</Button>
                </form> : null}
              </span>
            </TableCell> : null}
          </TableRow>)}</TableBody>
        </OperationalTable> : <StandardState title="No Rooms Yet" description="Add rooms in Data Entry." />}
      </>}
  </section>
}

/** Add a new room, or (with room) change an existing room's details. The room number stays fixed. */
function RoomForm({ room }: { room?: QuartersRoom }) {
  const id = (name: string) => `quarters-room-${name}`
  return <FormSection title={room ? `Edit Room ${room.roomNo}` : "Add Room"}
    description={room ? "The room number stays fixed. To fix a wrong number, delete the room (only possible before anyone stays in it) and add it again." : `Add each staff quarters room once, or upload many at once with the CSV template (Category: ${quartersRoomCategories.join(", ")}). Uploading a room that already exists updates it. HR then puts people in rooms on the Staff Quarters page.`}>
    <form action={saveQuartersRoomAction} className="grid gap-4" key={room?.roomNo ?? "new"}>
      <input name="isNew" type="hidden" value={room ? "0" : "1"} />
      <FormGrid>
        <Field>
          <FieldLabel htmlFor={id("roomNo")}>Room No.</FieldLabel>
          {room ? <><input name="roomNo" type="hidden" value={room.roomNo} /><Input disabled id={id("roomNo")} value={room.roomNo} /></>
            : <Input id={id("roomNo")} maxLength={20} name="roomNo" required />}
        </Field>
        <Field><FieldLabel htmlFor={id("floor")}>Floor No.</FieldLabel><Input defaultValue={room?.floor ?? ""} id={id("floor")} maxLength={40} name="floor" placeholder="e.g. G, 1, 2" /></Field>
        <Field>
          <FieldLabel htmlFor={id("category")}>Category</FieldLabel>
          <NativeSelect className="w-full" defaultValue={room?.category ?? ""} id={id("category")} name="category" required>
            <NativeSelectOption value="">Choose</NativeSelectOption>
            {quartersRoomCategories.map((category) => <NativeSelectOption key={category} value={category}>{category}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor={id("capacity")}>People / Room</FieldLabel>
          <Input defaultValue={room?.capacity ?? ""} id={id("capacity")} min={1} name="capacity" required step={1} type="number" />
          <FieldDescription>How many people the room is meant for.</FieldDescription>
        </Field>
      </FormGrid>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{room ? "Save Room" : <><Plus data-icon="inline-start" /> Add Room</>}</Button>
        {room ? <Button asChild variant="outline"><Link href={quartersRoomsMasterHref("masterTables")}>Cancel</Link></Button> : null}
      </div>
    </form>
  </FormSection>
}
