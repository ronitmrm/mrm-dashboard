import Link from "next/link"
import { Button } from "@workspace/ui/components/button"
import { CardContent, CardDescription, CardHeader, CardTitle, SectionCard } from "@workspace/ui/components/card"
import { Field, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"

import { PageHeader } from "@/components/ui/golden-patterns"
import { requireAuthenticatedSession } from "@/lib/auth/require-capability"
import { createRenewalRequestAction } from "../actions"

export default async function NewRenewalRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ unit?: string }>
}) {
  await requireAuthenticatedSession("/store/renewals/new")
  const { unit } = await searchParams

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="New Renewal Request"
        description="The die's own store team or Main Store can raise a request. Design & Engineering checks the samples next."
        actions={<Button asChild size="sm" variant="outline"><Link href="/store/renewals">Back to Renewals</Link></Button>}
      />
      <SectionCard width="standard">
        <CardHeader>
          <CardTitle>Request details</CardTitle>
          <CardDescription>While the request is open, the Unit ID cannot get a second request.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createRenewalRequestAction} className="grid max-w-xl gap-4">
            <Field>
              <FieldLabel htmlFor="renewal-unit">Unit ID</FieldLabel>
              <Input defaultValue={unit ?? ""} id="renewal-unit" name="unit_id" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="renewal-reason">Reason</FieldLabel>
              <Textarea id="renewal-reason" name="reason" placeholder="For example: parts going out of size, flash increasing" required />
            </Field>
            <Button className="w-fit" type="submit">Raise Request</Button>
          </form>
        </CardContent>
      </SectionCard>
    </div>
  )
}
