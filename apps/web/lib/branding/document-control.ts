import "server-only"

import { createBrandingRepository } from "@workspace/db"
import { getWebPostgresPool } from "@/lib/postgres-runtime"
import {
  listGrantedCapabilities,
  requireAuthenticatedSession,
  requireCapability,
} from "@/lib/auth/require-capability"
import {
  documentControlCapabilities,
  type DocumentControlAction,
} from "@/lib/auth/document-control-capabilities"
import { brandingCapability } from "@/lib/auth/branding-capabilities"
import type { BrandingType } from "@workspace/db/branding-domain"
import { notFound } from "next/navigation"

export async function withDocumentControl<T>(
  action: DocumentControlAction,
  operation: (context: {
    repository: ReturnType<typeof createBrandingRepository>
    organizationId: string
    userId: string
    userName: string
  }) => Promise<T>
) {
  const session = await requireCapability(
    documentControlCapabilities[action],
    "/branding"
  )
  const repository = createBrandingRepository({ pool: getWebPostgresPool() })
  try {
    return await operation({
      repository,
      organizationId: await repository.organizationId(),
      userId: session.user.id,
      userName: session.user.name,
    })
  } finally {
    await repository.close()
  }
}

export async function withDocumentContentAccess<T>(
  input: {
    documentId: string
    type: BrandingType
    draft: boolean
    returnPath: string
  },
  operation: (context: {
    repository: ReturnType<typeof createBrandingRepository>
    organizationId: string
  }) => Promise<T>
) {
  const session = await requireAuthenticatedSession(input.returnPath)
  const repository = createBrandingRepository({ pool: getWebPostgresPool() })
  try {
    const organizationId = await repository.organizationId()
    const dossier = await repository.get(
      organizationId,
      input.type,
      input.documentId
    )
    if (!dossier || dossier.type !== input.type) notFound()
    const granted = new Set(
      await listGrantedCapabilities(session.user.id, [
        brandingCapability(input.type, "read"),
        ...Object.values(documentControlCapabilities),
      ])
    )
    const allowed =
      granted.size > 0 ||
      (!input.draft && dossier.contentAccess === "all-signed-in")
    if (!allowed) notFound()
    return await operation({ repository, organizationId })
  } finally {
    await repository.close()
  }
}
