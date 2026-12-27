"use client"

import { BriefcaseBusiness, MonitorSmartphone, UsersRound } from "lucide-react"
import { useRouter } from "next/navigation"
import type { ReactNode } from "react"

import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs"

export function AccessWorkspaceTabs({
  activeSection,
  canManageDevices,
  children,
}: {
  activeSection: "devices" | "roles" | "staff"
  canManageDevices: boolean
  children: ReactNode
}) {
  const router = useRouter()

  return (
    <Tabs
      activationMode="manual"
      className="min-w-0 gap-4"
      onValueChange={(section) =>
        router.push(`/administration/access?section=${section}`, {
          scroll: false,
        })
      }
      value={activeSection}
    >
      <div className="overflow-x-auto border-b pb-1">
        <TabsList aria-label="Access administration sections" variant="line">
          <TabsTrigger value="roles">
            <BriefcaseBusiness data-icon="inline-start" /> Roles
          </TabsTrigger>
          <TabsTrigger value="staff">
            <UsersRound data-icon="inline-start" /> Staff
          </TabsTrigger>
          {canManageDevices ? (
            <TabsTrigger value="devices">
              <MonitorSmartphone data-icon="inline-start" /> Devices
            </TabsTrigger>
          ) : null}
        </TabsList>
      </div>
      <TabsContent className="grid min-w-0 gap-4" value={activeSection}>
        {children}
      </TabsContent>
    </Tabs>
  )
}
