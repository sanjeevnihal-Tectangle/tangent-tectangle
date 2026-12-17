import type { Metadata } from "next"
import { Suspense } from "react"

import { PageContainer } from "@/components/page/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { LeadsWorkspace } from "@/features/sales/leads-workspace"
import { loadMessagingForSales, loadSalesWorkspace } from "@/features/sales/loaders"
import { SalesUnavailable } from "@/features/sales/sales-overview"
import { LEAD_STATUSES, type LeadStatus } from "@/lib/domain/sales"

export const metadata: Metadata = { title: "Leads" }

type Props = PageProps<"/w/[orgSlug]/sales/leads">

async function LeadsLoader({ params, searchParams }: Props) {
  const { orgSlug } = await params
  const query = await searchParams
  const { repository, allowed, schemaReady, nowIso } = await loadSalesWorkspace(orgSlug)
  if (!allowed) return <SalesUnavailable reason="permission" />
  if (!schemaReady) return <SalesUnavailable reason="schema" />

  const [leads, assignees, messaging] = await Promise.all([
    repository.listLeads(),
    repository.listSalesAssignees(),
    loadMessagingForSales(repository),
  ])
  const status = typeof query.status === "string" && (LEAD_STATUSES as readonly string[]).includes(query.status)
    ? (query.status as LeadStatus)
    : undefined
  const assignee = typeof query.assignee === "string" ? query.assignee : undefined

  return (
    <LeadsWorkspace
      initialLeads={leads}
      assignees={assignees}
      templates={messaging.templates}
      whatsappAccounts={messaging.whatsappAccounts}
      salesTemplates={messaging.salesTemplates}
      mediaPreviewUrls={messaging.mediaPreviewUrls}
      metaConnected={messaging.metaConnected}
      nowIso={nowIso}
      initialFilter={{ status, assignee, followUpDue: query.followUp === "due" }}
    />
  )
}

export default function LeadsPage(props: Props) {
  return (
    <PageContainer>
      <Suspense
        fallback={
          <div className="space-y-5">
            <Skeleton className="h-12 w-96" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-96 w-full" />
          </div>
        }
      >
        <LeadsLoader {...props} />
      </Suspense>
    </PageContainer>
  )
}
