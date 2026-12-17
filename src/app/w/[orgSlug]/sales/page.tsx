import type { Metadata } from "next"
import { Suspense } from "react"

import { PageContainer } from "@/components/page/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { loadSalesWorkspace } from "@/features/sales/loaders"
import { SalesOverview, SalesUnavailable } from "@/features/sales/sales-overview"

export const metadata: Metadata = { title: "Sales" }

async function SalesOverviewLoader({ params }: { params: PageProps<"/w/[orgSlug]/sales">["params"] }) {
  const { orgSlug } = await params
  const { context, repository, allowed, schemaReady, nowIso } = await loadSalesWorkspace(orgSlug)
  if (!allowed) return <SalesUnavailable reason="permission" />
  if (!schemaReady) return <SalesUnavailable reason="schema" />
  const [leads, assignees] = await Promise.all([repository.listLeads(), repository.listSalesAssignees()])
  return (
    <SalesOverview
      orgSlug={orgSlug}
      leads={leads}
      assignees={assignees}
      currentUserId={context.user.id}
      nowIso={nowIso}
      demo={context.mode === "demo"}
    />
  )
}

export default function SalesPage({ params }: PageProps<"/w/[orgSlug]/sales">) {
  return (
    <PageContainer>
      <Suspense
        fallback={
          <div className="space-y-6">
            <Skeleton className="h-12 w-80" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Skeleton className="h-64" />
              <Skeleton className="h-64" />
            </div>
          </div>
        }
      >
        <SalesOverviewLoader params={params} />
      </Suspense>
    </PageContainer>
  )
}
