"use client"

import { useState } from "react"
import { StatusBadge } from "@workspace/ui/components/badge"
import { Input } from "@workspace/ui/components/input"
import { NativeSelect, NativeSelectOption } from "@workspace/ui/components/native-select"
import {
  OperationalTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

type Point = {
  id: string
  name: string
  specification: string
  instrument: string
  tolerancePlus: string
  toleranceMinus: string
  inputType: "number" | "text" | "pass_fail"
  remark: string
  lowerLimit: string | null
  upperLimit: string | null
}

function limitsLabel({ lowerLimit, upperLimit }: Point) {
  const [lower, upper] = [lowerLimit, upperLimit].map((limit) => (limit === null ? null : Number(limit)))
  if (lower === null && upper === null) return "—"
  if (lower === null) return `≤ ${upper}`
  if (upper === null) return `≥ ${lower}`
  return `${lower} – ${upper}`
}

function readingStatus(point: Point, value: string) {
  if (!value.trim() || point.inputType === "text") return null
  if (point.inputType === "pass_fail") return value === "OK"
  const reading = Number(value)
  if (!Number.isFinite(reading)) return null
  return (point.lowerLimit === null || reading >= Number(point.lowerLimit)) &&
    (point.upperLimit === null || reading <= Number(point.upperLimit))
}

/** Sample measurement entry: the saved parameter details beside each reading, with a live limits check. */
export function RenewalReadingsTable({ points, saved }: { points: Point[]; saved: Record<string, string> }) {
  const [values, setValues] = useState(saved)
  const update = (id: string, value: string) => setValues((current) => ({ ...current, [id]: value }))

  return (
    <div className="min-w-0 rounded-lg border">
      <OperationalTable excelFilters={false}>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-12">Seq</TableHead>
            <TableHead className="min-w-44">Parameter</TableHead>
            <TableHead className="min-w-20">Spec</TableHead>
            <TableHead className="min-w-16">Tol +</TableHead>
            <TableHead className="min-w-16">Tol -</TableHead>
            <TableHead className="min-w-28">Limits</TableHead>
            <TableHead className="min-w-36">Instrument</TableHead>
            <TableHead className="min-w-36">Remark</TableHead>
            <TableHead className="min-w-36">Reading</TableHead>
            <TableHead className="min-w-28">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {points.map((point, index) => {
            const status = readingStatus(point, values[point.id] ?? "")
            return (
              <TableRow key={point.id}>
                <TableCell>{index + 1}</TableCell>
                <TableCell className="font-medium">{point.name}</TableCell>
                <TableCell>{point.specification || "—"}</TableCell>
                <TableCell>{point.tolerancePlus || "—"}</TableCell>
                <TableCell>{point.toleranceMinus || "—"}</TableCell>
                <TableCell>{limitsLabel(point)}</TableCell>
                <TableCell>{point.instrument || "—"}</TableCell>
                <TableCell>{point.remark || "—"}</TableCell>
                <TableCell>
                  {point.inputType === "pass_fail" ? (
                    <NativeSelect
                      aria-label={`${point.name} reading`}
                      className="h-8 min-w-32"
                      defaultValue={saved[point.id] ?? ""}
                      name={`reading_${point.id}`}
                      onChange={(event) => update(point.id, event.target.value)}
                      required
                    >
                      <NativeSelectOption value="">Select</NativeSelectOption>
                      <NativeSelectOption value="OK">OK</NativeSelectOption>
                      <NativeSelectOption value="NOT_OK">Not OK</NativeSelectOption>
                    </NativeSelect>
                  ) : (
                    <Input
                      aria-label={`${point.name} reading`}
                      className="h-8 min-w-32"
                      defaultValue={saved[point.id] ?? ""}
                      name={`reading_${point.id}`}
                      onChange={(event) => update(point.id, event.target.value)}
                      required
                      {...(point.inputType === "number" ? { inputMode: "decimal" as const, step: "any", type: "number" } : {})}
                    />
                  )}
                </TableCell>
                <TableCell>
                  {status === null ? "—" : (
                    <StatusBadge
                      tone={status ? "positive" : "warning"}
                      value={status ? "Within limits" : point.inputType === "pass_fail" ? "Not OK" : "Out of limits"}
                    />
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </OperationalTable>
    </div>
  )
}
