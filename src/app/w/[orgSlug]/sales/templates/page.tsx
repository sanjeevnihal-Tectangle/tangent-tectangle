import type { Metadata } from "next"
import { Suspense } from "react"

import { PageContainer } from "@/components/page/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { loadMessagingForSales, loadSalesWorkspace } from "@/features/sales/loaders"
import { SalesUnavailable } from "@/features/sales/sales-overview"
import { SalesTemplatesWorkspace } from "@/features/sales/sales-templates-workspace"

export const metadata: Metadata = { title: "WhatsApp templates · Sales" }

type Props = PageProps<"/w/[orgSlug]/sales/templates">

async function TemplatesLoader({ params }: Props) {
  const { orgSlug } = await params
  const { repository, allowed, schemaReady } = await loadSalesWorkspace(orgSlug)
  if (!allowed) return <SalesUnavailable reason="permission" />
  if (!schemaReady) return <SalesUnavailable reason="schema" />

  const [messaging, leads] = await Promise.all([loadMessagingForSales(repository), repository.listLeads({ limit: 50 })])
  return (
    <SalesTemplatesWorkspace
      salesTemplates={messaging.salesTemplates}
      salesTemplatesReady={messaging.salesTemplatesReady}
      templates={messaging.templates}
      whatsappAccounts={messaging.whatsappAccounts}
      mediaPreviewUrls={messaging.mediaPreviewUrls}
      sampleLead={leads.find((l) => l.phoneE164) ?? leads[0] ?? null}
    />
  )
}

export default function SalesTemplatesPage(props: Props) {
  return (
    <PageContainer>
      <Suspense
        fallback={
          <div className="space-y-5">
            <Skeleton className="h-12 w-96" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        }
      >
        <TemplatesLoader {...props} />
      </Suspense>
    </PageContainer>
  )
}
