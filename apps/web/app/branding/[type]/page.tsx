import Link from "next/link"
import { Palette } from "lucide-react"
import {
  brandingTypeLabels,
  isUploadedDocumentType,
  uploadedDocumentTypes,
} from "@workspace/db/branding-domain"
import { Button } from "@workspace/ui/components/button"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@workspace/ui/components/tabs"
import { BrandingDocumentTable } from "@/components/branding/document-table"
import { NoticeForm } from "@/components/branding/notice-form"
import { UploadedDocumentEditor } from "@/components/branding/uploaded-document-editor"
import {
  PageHeader,
  ActionToolbar,
  MetricSummary,
  ViewTabs,
} from "@/components/ui/golden-patterns"
import { brandingType, withBranding } from "@/lib/branding/server"
import { brandingCapability } from "@/lib/auth/branding-capabilities"
import { listGrantedCapabilities } from "@/lib/auth/require-capability"
import { documentControlCapabilities } from "@/lib/auth/document-control-capabilities"

export default async function BrandingRegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>
  searchParams: Promise<{ page?: string }>
}) {
  const type = brandingType((await params).type)
  const requestedPage = Number((await searchParams).page ?? 1)
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, 10000)
      : 1
  const uploaded = isUploadedDocumentType(type)
  const pageTypes = uploaded ? uploadedDocumentTypes : [type]
  const { register, departments, readableTypes, writableTypes } =
    await withBranding(
      type,
      "read",
      async ({ repository, organizationId, userId, permittedDepartments }) => {
        const controlKeys = Object.values(documentControlCapabilities)
        const granted = new Set(
          await listGrantedCapabilities(userId, [
            ...pageTypes.flatMap((value) => [
              brandingCapability(value, "read"),
              brandingCapability(value, "write"),
            ]),
            ...controlKeys,
          ])
        )
        // Same rule as withBranding: document control roles see every type.
        const seesAll = controlKeys.some((key) => granted.has(key))
        return {
          register: await repository.list(
            organizationId,
            type,
            page,
            permittedDepartments
          ),
          departments: await repository.departments(organizationId),
          readableTypes: pageTypes.filter(
            (value) => seesAll || granted.has(brandingCapability(value, "read"))
          ),
          writableTypes: pageTypes.filter(
            (value) =>
              granted.has(documentControlCapabilities.manage) &&
              granted.has(brandingCapability(value, "read")) &&
              granted.has(brandingCapability(value, "write"))
          ),
        }
      }
    )
  const canWrite = writableTypes.length > 0
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        title={brandingTypeLabels[uploaded ? "controlled-document" : type]}
        icon={Palette}
        description={
          uploaded
            ? "SOPs, policies, work instructions and other controlled documents. Upload the prepared PDF, release it and keep every revision."
            : `Create and issue branded ${brandingTypeLabels[type].toLowerCase()}.`
        }
      />
      {uploaded ? (
        <ViewTabs
          active={type}
          label="Document type"
          views={uploadedDocumentTypes
            .filter((value) => readableTypes.includes(value))
            .map((value) => ({
              href: `/branding/${value}`,
              key: value,
              label: brandingTypeLabels[value],
            }))}
        />
      ) : null}
      <MetricSummary
        scope={`All ${brandingTypeLabels[type].toLowerCase()} · across all pages, before table filters`}
        items={[
          {
            label: `Total ${brandingTypeLabels[type]}`,
            value: register.summary.total,
            tone: "information",
          },
          {
            label: "Issued",
            value: register.summary.issued,
            tone: "positive",
            description: "Documents issued at least once",
          },
          {
            label: "Drafts",
            value: register.summary.drafts,
            tone: "warning",
            description: "Awaiting first issue",
          },
          ...(type === "notice"
            ? []
            : [
                {
                  label: "Revisions in progress",
                  value: register.summary.revisionsInProgress,
                  tone: "information" as const,
                  description: "Issued documents with an open draft",
                },
              ]),
        ]}
      />
      <Tabs defaultValue="records" className="min-w-0">
        <TabsList>
          {canWrite ? (
            <TabsTrigger value="entry">Data Entry</TabsTrigger>
          ) : null}
          <TabsTrigger value="records">View Records</TabsTrigger>
        </TabsList>
        {canWrite ? (
          <TabsContent value="entry">
            {uploaded ? (
              <UploadedDocumentEditor
                types={writableTypes}
                departments={departments}
              />
            ) : (
              <NoticeForm departments={departments} />
            )}
          </TabsContent>
        ) : null}
        <TabsContent value="records" className="grid min-w-0 gap-4">
          <BrandingDocumentTable rows={register.rows} type={type} />
          <ActionToolbar>
            <span className="text-xs text-muted-foreground">
              Page {page} · filters apply to these {register.rows.length}{" "}
              records
            </span>
            {page > 1 ? (
              <Button variant="outline" asChild>
                <Link href={`/branding/${type}?page=${page - 1}`}>
                  Previous
                </Link>
              </Button>
            ) : null}
            {register.hasNext ? (
              <Button variant="outline" asChild>
                <Link href={`/branding/${type}?page=${page + 1}`}>Next</Link>
              </Button>
            ) : null}
          </ActionToolbar>
        </TabsContent>
      </Tabs>
    </div>
  )
}
