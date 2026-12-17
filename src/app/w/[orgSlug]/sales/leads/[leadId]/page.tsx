import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Suspense } from "react"

import { PageContainer } from "@/components/page/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { LeadCallWorkspace } from "@/features/sales/lead-call-workspace"
import { loadMessagingForSales, loadSalesWorkspace } from "@/features/sales/loaders"
import { SalesUnavailable } from "@/features/sales/sales-overview"

export const metadata: Metadata = { title: "Lead" }

type Props = PageProps<"/w/[orgSlug]/sales/leads/[leadId]">

async function LeadLoader({ params }: Props) {
  const { orgSlug, leadId } = await params
  const { repository, allowed, schemaReady } = await loadSalesWorkspace(orgSlug)
  if (!allowed) return <SalesUnavailable reason="permission" />
  if (!schemaReady) return <SalesUnavailable reason="schema" />

  const lead = await repository.getLead(leadId)
  if (!lead) notFound()
  const [notes, activities, templateSends, assignees, messaging] = await Promise.all([
    repository.listLeadNotes(leadId),
    repository.listLeadActivities(leadId),
    repository.listLeadTemplateSends(leadId),
    repository.listSalesAssignees(),
    loadMessagingForSales(repository),
  ])

  return (
    <LeadCallWorkspace
      key={lead.id}
      initialLead={lead}
      initialNotes={notes}
      activities={activities}
      templateSends={templateSends}
      assignees={assignees}
      templates={messaging.templates}
      whatsappAccounts={messaging.whatsappAccounts}
      salesTemplates={messaging.salesTemplates}
      mediaPreviewUrls={messaging.mediaPreviewUrls}
    />
  )
}

export default function LeadPage(props: Props) {
  return (
    <PageContainer>
      <Suspense
        fallback={
          <div className="space-y-5">
            <Skeleton className="h-16 w-96" />
            <div className="grid gap-4 xl:grid-cols-[18rem_1fr_22rem]">
              <Skeleton className="h-80" />
              <Skeleton className="h-96" />
              <Skeleton className="h-80" />
            </div>
          </div>
        }
      >
        <LeadLoader {...props} />
      </Suspense>
    </PageContainer>
  )
}
