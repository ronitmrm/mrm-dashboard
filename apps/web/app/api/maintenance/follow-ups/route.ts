import { NextResponse } from "next/server"

import { createMaintenanceFollowUpRepository } from "@workspace/db"

import { readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { signedInPerformer } from "@/lib/auth/signed-in-machinist"

const returnPath = "/?tab=maintenanceTab"

export async function GET() {
  await requireCapability("maintenance.workspace.read", returnPath)
  const repository = createMaintenanceFollowUpRepository({
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    return NextResponse.json({ rows: await repository.listOpen(organizationId) })
  } finally {
    await repository.close()
  }
}

export async function POST(request: Request) {
  const session = await requireCapability("maintenance.tasks.write", returnPath)
  const body = (await request.json()) as Record<string, unknown>
  const key = typeof body.targetKey === "string" ? body.targetKey.trim() : ""
  if ((body.kind !== "machine" && body.kind !== "asset") || !key) {
    return NextResponse.json({ error: "Choose a breakdown or running issue." }, { status: 400 })
  }
  const connectionString = readAuthEnvironment().connectionString
  const repository = createMaintenanceFollowUpRepository({ connectionString })
  try {
    const organizationId = await repository.organizationIdForCode("MRMPL")
    const performer = await signedInPerformer({
      connectionString,
      organizationId,
      userId: session.user.id,
      userName: session.user.name,
    })
    if (!performer) {
      return NextResponse.json(
        { error: "Your signed-in account needs a name to add a follow-up." },
        { status: 403 }
      )
    }
    try {
      await repository.add({
        actorUserId: session.user.id,
        createdBy: performer.name,
        note: typeof body.note === "string" ? body.note : "",
        organizationId,
        target: body.kind === "machine"
          ? { kind: "machine", taskKey: key }
          : { kind: "asset", breakdownId: key },
      })
      return NextResponse.json({ ok: true })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Follow-up could not be saved." },
        { status: 400 }
      )
    }
  } finally {
    await repository.close()
  }
}
