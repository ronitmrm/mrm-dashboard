"use client"

import { useActionState, useState } from "react"
import { CheckCircle2, Plus, Trash2 } from "lucide-react"
import { Button } from "@workspace/ui/components/button"
import {
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  SectionCard,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { SearchableSelect } from "@workspace/ui/components/searchable-select"
import { StandardState } from "@workspace/ui/components/standard-state"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import { saveRenewalPointsAction } from "@/app/store/renewals/actions"

type Point = {
  id: string
  name: string
  specification: string
  instrument: string
  tolerancePlus: string
  toleranceMinus: string
  inputType: "number" | "text" | "pass_fail"
  remark: string
}

const inputTypeLabels = { number: "Number", text: "Text", pass_fail: "Ok / Not Ok" } as const

const blankPoint = (): Point => ({
  id: crypto.randomUUID(),
  inputType: "number",
  instrument: "",
  name: "",
  remark: "",
  specification: "",
  toleranceMinus: "",
  tolerancePlus: "",
})

/** Options list that keeps a saved value even if it is no longer in the master. */
function masterOptions(names: string[], current: string) {
  return current && !names.includes(current) ? [current, ...names] : names
}

/** The parameters Design & Engineering checks on every renewal sample, laid out like Quality Parameter checks. */
export function RenewalPointsForm({
  canEdit,
  instruments,
  itemTypeId,
  parameters,
  points,
  typeCode,
}: {
  canEdit: boolean
  instruments: string[]
  itemTypeId: string
  parameters: string[]
  points: Point[]
  typeCode: string
}) {
  const [rows, setRows] = useState(() => (points.length || !canEdit ? points : [blankPoint()]))
  const [result, saveAction, saving] = useActionState(
    (_: Awaited<ReturnType<typeof saveRenewalPointsAction>> | null, data: FormData) =>
      saveRenewalPointsAction(data),
    null
  )
  const update = (id: string, field: keyof Point, value: string) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, [field]: value } : row)))

  return (
    <SectionCard>
      <CardHeader>
        <CardTitle>Renewal Parameter Checks</CardTitle>
        <CardDescription>
          Checked on the samples at the first and final renewal check of every {typeCode} unit.
        </CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <form action={saveAction} className="grid gap-4">
          <input name="item_type_id" type="hidden" value={itemTypeId} />
          <input name="type_code" type="hidden" value={typeCode} />
          <div className="min-w-0 rounded-lg border">
            <OperationalTable excelFilters={false}>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-16">Seq</TableHead>
                  <TableHead className="min-w-52">Parameter</TableHead>
                  <TableHead className="min-w-32">Spec</TableHead>
                  <TableHead className="min-w-40">Instrument</TableHead>
                  <TableHead className="min-w-28">Tol +</TableHead>
                  <TableHead className="min-w-28">Tol -</TableHead>
                  <TableHead className="min-w-32">Input</TableHead>
                  <TableHead className="min-w-44">Remark</TableHead>
                  {canEdit ? <TableHead className="w-12" /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => (
                  <TableRow key={row.id}>
                    <TableCell>{index + 1}</TableCell>
                    {canEdit ? (
                      <>
                        <TableCell>
                          <SearchableSelect
                            aria-label={`Parameter ${index + 1}`}
                            className="h-8 min-w-48"
                            name="point_name"
                            onChange={(event) => update(row.id, "name", event.target.value)}
                            value={row.name}
                          >
                            <option value="">Select Parameter</option>
                            {masterOptions(parameters, row.name).map((name) => (
                              <option key={name} value={name}>{name}</option>
                            ))}
                          </SearchableSelect>
                        </TableCell>
                        <TableCell>
                          <Input aria-label={`Spec ${index + 1}`} className="h-8 min-w-28" name="point_specification"
                            onChange={(event) => update(row.id, "specification", event.target.value)} value={row.specification} />
                        </TableCell>
                        <TableCell>
                          <SearchableSelect
                            aria-label={`Instrument ${index + 1}`}
                            className="h-8 min-w-36"
                            name="point_instrument"
                            onChange={(event) => update(row.id, "instrument", event.target.value)}
                            value={row.instrument}
                          >
                            <option value="">Select Measuring Instrument</option>
                            {masterOptions(instruments, row.instrument).map((name) => (
                              <option key={name} value={name}>{name}</option>
                            ))}
                          </SearchableSelect>
                        </TableCell>
                        <TableCell>
                          <Input aria-label={`Tol + ${index + 1}`} className="h-8 min-w-24" name="point_tolerance_plus"
                            onChange={(event) => update(row.id, "tolerancePlus", event.target.value)} value={row.tolerancePlus} />
                        </TableCell>
                        <TableCell>
                          <Input aria-label={`Tol - ${index + 1}`} className="h-8 min-w-24" name="point_tolerance_minus"
                            onChange={(event) => update(row.id, "toleranceMinus", event.target.value)} value={row.toleranceMinus} />
                        </TableCell>
                        <TableCell>
                          <SearchableSelect
                            aria-label={`Input ${index + 1}`}
                            className="h-8 min-w-28"
                            name="point_input_type"
                            onChange={(event) => update(row.id, "inputType", event.target.value)}
                            value={row.inputType}
                          >
                            {Object.entries(inputTypeLabels).map(([value, label]) => (
                              <option key={value} value={value}>{label}</option>
                            ))}
                          </SearchableSelect>
                        </TableCell>
                        <TableCell>
                          <Input aria-label={`Remark ${index + 1}`} className="h-8 min-w-40" name="point_remark"
                            onChange={(event) => update(row.id, "remark", event.target.value)} value={row.remark} />
                        </TableCell>
                        <TableCell>
                          <Button
                            aria-label="Remove Parameter"
                            className="size-8 p-0"
                            onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell>{row.name}</TableCell>
                        <TableCell>{row.specification || "—"}</TableCell>
                        <TableCell>{row.instrument || "—"}</TableCell>
                        <TableCell>{row.tolerancePlus || "—"}</TableCell>
                        <TableCell>{row.toleranceMinus || "—"}</TableCell>
                        <TableCell>{inputTypeLabels[row.inputType]}</TableCell>
                        <TableCell>{row.remark || "—"}</TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
                {!rows.length ? (
                  <TableRow>
                    <TableCell className="h-24 text-center text-muted-foreground" colSpan={canEdit ? 9 : 8}>
                      No parameters set. Design & Engineering can add them.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </OperationalTable>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button onClick={() => setRows((current) => [...current, blankPoint()])} type="button" variant="outline">
                <Plus className="size-4" />
                Add Parameter
              </Button>
              <Button disabled={saving} type="submit">
                <CheckCircle2 className="size-4" />
                {saving ? "Saving..." : "Save Parameter Set"}
              </Button>
            </div>
          ) : null}
          {result && "error" in result ? (
            <StandardState variant="error" title="Not saved" description={result.error} />
          ) : result ? (
            <p role="status" aria-live="polite" className="text-sm">{result.message}</p>
          ) : null}
        </form>
      </CardContent>
    </SectionCard>
  )
}
