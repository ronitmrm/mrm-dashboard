import "server-only"
import {
  createBrandingRepository,
  createDocumentRequestRepository,
} from "@workspace/db"

import { documentControlCapabilities } from "@/lib/auth/document-control-capabilities"
import {
  listGrantedCapabilities,
  requireAuthenticatedSession,
} from "@/lib/auth/require-capability"
import { documentRequests } from "@/lib/iso-documents"
import { getWebPostgresPool } from "@/lib/postgres-runtime"

/** HODs request for their own departments; document makers and approvers see all. */
export async function withDocumentRequests<T>(
  operation: (context: {
    repository: ReturnType<typeof createDocumentRequestRepository>
    organizationId: string
    userId: string
    userName: string
    hodDepartments: string[]
    canMake: boolean
    seesAll: boolean
  }) => Promise<T>
) {
  const session = await requireAuthenticatedSession(documentRequests.href)
  const pool = getWebPostgresPool()
  const repository = createDocumentRequestRepository({ pool })
  const [hodDepartments, granted, organizationId] = await Promise.all([
    repository.hodDepartments(session.user.id),
    listGrantedCapabilities(
      session.user.id,
      Object.values(documentControlCapabilities)
    ),
    createBrandingRepository({ pool }).organizationId(),
  ])
  return operation({
    repository,
    organizationId,
    userId: session.user.id,
    userName: session.user.name,
    hodDepartments,
    canMake: granted.includes(documentControlCapabilities.manage),
    seesAll: granted.length > 0,
  })
}
