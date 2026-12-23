import { Label } from "@workspace/ui/components/label"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"

export function DepartmentSelect({
  departments,
  value,
  onChange,
}: {
  departments: readonly string[]
  value: string
  onChange: (department: string) => void
}) {
  // A saved department that has since been closed stays selectable.
  const options =
    value && !departments.includes(value) ? [value, ...departments] : departments
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor="document-department">Department</Label>
      <NativeSelect
        className="w-full"
        id="document-department"
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <NativeSelectOption disabled value="">
          Select department
        </NativeSelectOption>
        {options.map((department) => (
          <NativeSelectOption key={department} value={department}>
            {department}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  )
}
