import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { saveRenewalPointsAction } from "@/app/store/renewals/actions"

type Point = { id: string; name: string; unit: string; lowerLimit: string; upperLimit: string }

const blankRows = 3

/** The fixed points Design & Engineering measures on every renewal sample check. */
export function RenewalPointsForm({
  canEdit,
  itemTypeId,
  points,
  typeCode,
}: {
  canEdit: boolean
  itemTypeId: string
  points: Point[]
  typeCode: string
}) {
  const rows = canEdit
    ? [...points, ...Array.from({ length: blankRows }, (_, index) => ({
        id: `new-${index}`, lowerLimit: "", name: "", unit: "", upperLimit: "",
      }))]
    : points

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Renewal Measurement Points</CardTitle>
        <CardDescription>
          Measured on the samples at the first and final renewal check of every {typeCode} unit.
          {canEdit ? " Clear a row to remove it. Save to get more empty rows." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {/* Remount after a save so the inputs show the saved list. */}
        <form
          action={saveRenewalPointsAction}
          className="grid gap-4"
          key={points.map((point) => `${point.id}:${point.lowerLimit}:${point.upperLimit}`).join("|")}
        >
          <input name="item_type_id" type="hidden" value={itemTypeId} />
          <input name="type_code" type="hidden" value={typeCode} />
          <OperationalTable>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Point</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>Minimum</TableHead>
                <TableHead>Maximum</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((point, index) => (
                <TableRow key={point.id}>
                  <TableCell>{index + 1}</TableCell>
                  {canEdit ? (
                    <>
                      <TableCell><Input aria-label={`Point ${index + 1} name`} defaultValue={point.name} name="point_name" placeholder="e.g. Bore diameter" /></TableCell>
                      <TableCell><Input aria-label={`Point ${index + 1} unit`} className="w-24" defaultValue={point.unit} name="point_unit" placeholder="mm" /></TableCell>
                      <TableCell><Input aria-label={`Point ${index + 1} minimum`} className="w-32" defaultValue={point.lowerLimit} name="point_min" step="any" type="number" /></TableCell>
                      <TableCell><Input aria-label={`Point ${index + 1} maximum`} className="w-32" defaultValue={point.upperLimit} name="point_max" step="any" type="number" /></TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell>{point.name}</TableCell>
                      <TableCell>{point.unit || "—"}</TableCell>
                      <TableCell>{point.lowerLimit}</TableCell>
                      <TableCell>{point.upperLimit}</TableCell>
                    </>
                  )}
                </TableRow>
              ))}
              {!rows.length ? (
                <TableRow>
                  <TableCell className="h-24 text-center text-muted-foreground" colSpan={5}>
                    No measurement points set. Design & Engineering can add them.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </OperationalTable>
          {canEdit ? <Button className="w-fit" type="submit">Save Points</Button> : null}
        </form>
      </CardContent>
    </SectionCard>
  )
}
