import { randomUUID } from "node:crypto"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { after } from "next/server"
import { cache } from "react"

import {
  getOrCreateAuthorizationRequestTelemetry,
  type AuthorizationTelemetryHandle,
} from "./authorization-request-telemetry"
import { safeReturnPath } from "./navigation"
import { createAuthorizationRepository } from "@workspace/db"
import { getWebPostgresPool } from "../postgres-runtime"
import {
  readRequestAuthenticatedSession,
  readRequestGrantedCapabilitySet,
} from "./request-authorization"

const readAuthorizationRequestTelemetry = cache(() => {
  return getOrCreateAuthorizationRequestTelemetry(
    { requestId: randomUUID() },
    after
  )
})

const readAuthenticatedSession = cache(async () => {
  const { telemetry } = readAuthorizationRequestTelemetry()
  return readRequestAuthenticatedSession(await headers(), telemetry)
})

const readGrantedCapabilitySet = cache(async (userId: string) => {
  return readRequestGrantedCapabilitySet(
    userId,
    readAuthorizationRequestTelemetry().telemetry
  )
})

export async function requireCapability(
  capability: string,
  returnPath: string
) {
  const authorizationTelemetry = readAuthorizationRequestTelemetry()
  const { telemetry } = authorizationTelemetry
  try {
    const session = await authenticatedSession(returnPath, telemetry)
    const granted = await readGrantedCapabilitySet(session.user.id)
    if (!granted.has(capability)) {
      telemetry.setOutcome("unauthorized")
      redirect("/unauthorized")
    }

    telemetry.setOutcome("allowed")
    return session
  } finally {
    authorizationTelemetry.finish()
  }
}

async function authenticatedSession(
  returnPath: string,
  telemetry: AuthorizationTelemetryHandle["telemetry"]
) {
  const session = await readAuthenticatedSession()

  if (!session) {
    telemetry.setOutcome("unauthenticated")
    const next = encodeURIComponent(safeReturnPath(returnPath))
    redirect(`/sign-in?next=${next}`)
  }

  telemetry.setOutcome("allowed")
  return session
}

export async function requireAuthenticatedSession(returnPath: string) {
  const authorizationTelemetry = readAuthorizationRequestTelemetry()
  try {
    return await authenticatedSession(
      returnPath,
      authorizationTelemetry.telemetry
    )
  } finally {
    authorizationTelemetry.finish()
  }
}

/** Salary stays closed until the person replaces the first password they were given. */
export async function requireSalarySession() {
  const session = await requireAuthenticatedSession("/account/salary")
  const authorization = createAuthorizationRepository({
    pool: getWebPostgresPool(),
  })
  if (await authorization.hasFirstPassword(session.user.id)) {
    redirect("/account/password?first=1")
  }
  return session
}

export async function listGrantedCapabilities(
  userId: string,
  capabilities: readonly string[]
) {
  const authorizationTelemetry = readAuthorizationRequestTelemetry()
  const { telemetry } = authorizationTelemetry
  try {
    const granted = await readGrantedCapabilitySet(userId)
    telemetry.setOutcome("allowed")
    return capabilities.filter((capability) => granted.has(capability))
  } finally {
    authorizationTelemetry.finish()
  }
}

/** Signed-in capabilities without redirecting; null when nobody is signed in. */
export async function readSignedInCapabilities(
  capabilities: readonly string[]
) {
  const authorizationTelemetry = readAuthorizationRequestTelemetry()
  const { telemetry } = authorizationTelemetry
  try {
    const session = await readAuthenticatedSession()
    if (!session) {
      telemetry.setOutcome("unauthenticated")
      return null
    }
    const granted = await readGrantedCapabilitySet(session.user.id)
    telemetry.setOutcome("allowed")
    return {
      granted: new Set(capabilities.filter((key) => granted.has(key))),
      session,
    }
  } finally {
    authorizationTelemetry.finish()
  }
}
