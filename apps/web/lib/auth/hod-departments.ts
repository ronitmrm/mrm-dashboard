import "server-only"
import { createDocumentRequestRepository } from "@workspace/db"

import { getWebPostgresPool } from "../postgres-runtime"

/** Departments where this person currently holds an HOD post. */
export function hodDepartments(userId: string) {
  return createDocumentRequestRepository({
    pool: getWebPostgresPool(),
  }).hodDepartments(userId)
}
