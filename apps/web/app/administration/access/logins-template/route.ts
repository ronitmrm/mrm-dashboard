import { createAccessAdministrationService } from "@/lib/auth/access-administration"
import { getAuth, readAuthEnvironment } from "@/lib/auth/auth"
import { requireCapability } from "@/lib/auth/require-capability"
import { staffLoginsTemplate } from "@/lib/auth/staff-logins-sheet"
import { administrationTaskCapabilities } from "@/lib/auth/task-capabilities"
import { xlsxResponse } from "@/lib/xlsx-response"

export const dynamic = "force-dynamic"

export async function GET() {
  const session = await requireCapability(
    administrationTaskCapabilities.provisionStaff,
    "/administration/access"
  )
  const access = createAccessAdministrationService({
    auth: getAuth(),
    connectionString: readAuthEnvironment().connectionString,
  })
  try {
    const { employees, roles } = await access.getSnapshot({
      actorUserId: session.user.id,
    })
    return xlsxResponse(
      staffLoginsTemplate(
        employees,
        roles.filter(({ isSystem }) => !isSystem)
      ),
      "employee-logins.xlsx"
    )
  } finally {
    await access.close()
  }
}
