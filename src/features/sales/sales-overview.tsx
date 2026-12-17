import { ArrowRight, CalendarClock, Database, Lock, PhoneCall, Sparkles } from "lucide-react"
import Link from "next/link"

import { DemoBadge } from "@/components/data/demo-badge"
import { StatCard } from "@/components/data/stat-card"
import { PageHeader } from "@/components/page/page-header"
import { EmptyState } from "@/components/states/states"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { LeadStatusBadge, LocalTime, SalesTabs } from "@/features/sales/sales-ui"
import {
  computePipelineStats,
  isFollowUpDue,
  LEAD_SOURCE_LABELS,
  LEAD_SOURCES,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type Lead,
  type SalesAssignee,
  assigneeName,
} from "@/lib/domain/sales"

export function SalesUnavailable({ reason }: { reason: "permission" | "schema" }) {
  return reason === "permission" ? (
    <EmptyState
      icon={Lock}
      title="Sales is not part of your role"
      description="Ask a workspace Owner or Admin to give you the Sales executive (or Marketer) role."
    />
  ) : (
    <EmptyState
      icon={Database}
      title="Sales tables are not set up yet"
      description={
        <>
          Run <code className="font-mono text-xs">supabase/migrations/20261216000100_sales_role.sql</code> and then{" "}
          <code className="font-mono text-xs">20261216000200_sales_leads.sql</code> in the Supabase SQL Editor, then reload.
        </>
      }
    />
  )
}

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 })

export function SalesOverview({
  orgSlug,
  leads,
  assignees,
  currentUserId,
  nowIso,
  demo,
}: {
  orgSlug: string
  leads: Lead[]
  assignees: SalesAssignee[]
  currentUserId: string
  nowIso: string
  demo: boolean
}) {
  const stats = computePipelineStats(leads, nowIso)
  const leadsHref = `/w/${orgSlug}/sales/leads`
  const due = leads
    .filter((l) => isFollowUpDue(l, nowIso))
    .sort((a, b) => Number(b.assignedTo === currentUserId) - Number(a.assignedTo === currentUserId) || a.nextFollowUpAt!.localeCompare(b.nextFollowUpAt!))
  const untouched = leads
    .filter((l) => l.status === "new" && !l.lastContactedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 8)
  const maxStatus = Math.max(1, ...LEAD_STATUSES.map((s) => stats.byStatus[s]))
  const byExec = assignees
    .map((a) => {
      const mine = leads.filter((l) => l.assignedTo === a.userId)
      return {
        ...a,
        total: mine.length,
        open: mine.filter((l) => l.status !== "won" && l.status !== "lost").length,
        won: mine.filter((l) => l.status === "won").length,
      }
    })
    .filter((a) => a.total > 0)
    .sort((a, b) => b.won - a.won || b.open - a.open)

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales"
        meta={demo ? <DemoBadge /> : null}
        description="Your lead pipeline: who to call today, where every lead stands, and how many become customers."
        actions={
          <Button asChild>
            <Link href={leadsHref} prefetch={false}>
              <PhoneCall />
              Start calling
            </Link>
          </Button>
        }
      />
      <SalesTabs orgSlug={orgSlug} />

      {leads.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No leads yet"
          description="Sync your Meta lead forms, import a CSV, or log inbound calls from the Leads page."
          action={
            <Button asChild>
              <Link href={leadsHref} prefetch={false}>
                Go to leads
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard label="Total leads" value={String(stats.total)} change={null} hint={`${stats.newToday} new today`} />
            <StatCard label="Open pipeline" value={String(stats.open)} change={null} hint={`${stats.untouched} not called yet`} />
            <StatCard label="Follow-ups due today" value={String(stats.followUpsDueToday)} change={null} hint={stats.overdueFollowUps ? `${stats.overdueFollowUps} overdue` : "None overdue"} />
            <StatCard label="Converted" value={String(stats.won)} change={null} hint={`${stats.lost} lost`} />
            <StatCard label="Conversion rate" value={percent.format(stats.conversionRate)} change={null} hint="Converted ÷ all leads" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Pipeline by status</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {LEAD_STATUSES.map((status) => (
                  <Link
                    key={status}
                    href={`${leadsHref}?status=${status}`}
                    prefetch={false}
                    className="grid grid-cols-[8.5rem_1fr_2.5rem] items-center gap-3 rounded-sm text-sm hover:bg-muted/50"
                  >
                    <span className="truncate">{LEAD_STATUS_LABELS[status]}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                      <span
                        className={status === "won" ? "block h-full bg-success" : status === "lost" ? "block h-full bg-muted-foreground/40" : "block h-full bg-brand"}
                        style={{ width: `${(stats.byStatus[status] / maxStatus) * 100}%` }}
                      />
                    </span>
                    <span className="text-right tabular-nums">{stats.byStatus[status]}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Where leads come from</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {LEAD_SOURCES.filter((s) => stats.bySource[s] > 0).map((source) => {
                  const ofSource = leads.filter((l) => l.source === source)
                  const won = ofSource.filter((l) => l.status === "won").length
                  return (
                    <div key={source} className="flex items-center justify-between gap-3 text-sm">
                      <span>{LEAD_SOURCE_LABELS[source]}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {ofSource.length} leads · {won} converted ({percent.format(ofSource.length ? won / ofSource.length : 0)})
                      </span>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <CalendarClock className="size-4" />
                  Follow-ups due today
                </CardTitle>
                <Button asChild variant="ghost" size="sm">
                  <Link href={`${leadsHref}?followUp=due`} prefetch={false}>
                    All <ArrowRight />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                {due.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing due. Nice.</p>
                ) : (
                  <LeadMiniList leads={due.slice(0, 8)} orgSlug={orgSlug} assignees={assignees} currentUserId={currentUserId} nowIso={nowIso} when="followUp" />
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <PhoneCall className="size-4" />
                  New leads waiting for a first call
                </CardTitle>
                <Button asChild variant="ghost" size="sm">
                  <Link href={`${leadsHref}?status=new`} prefetch={false}>
                    All <ArrowRight />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                {untouched.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Every new lead has been contacted.</p>
                ) : (
                  <LeadMiniList leads={untouched} orgSlug={orgSlug} assignees={assignees} currentUserId={currentUserId} nowIso={nowIso} when="created" />
                )}
              </CardContent>
            </Card>
          </div>

          {byExec.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Sales executives</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-6 gap-y-2 text-sm">
                  <span className="text-xs text-muted-foreground">Name</span>
                  <span className="text-right text-xs text-muted-foreground">Assigned</span>
                  <span className="text-right text-xs text-muted-foreground">Open</span>
                  <span className="text-right text-xs text-muted-foreground">Converted</span>
                  {byExec.map((exec) => (
                    <div key={exec.userId} className="contents">
                      <Link href={`${leadsHref}?assignee=${exec.userId}`} prefetch={false} className="hover:underline">
                        {exec.userId === currentUserId ? `${exec.name} (you)` : exec.name}
                      </Link>
                      <span className="text-right tabular-nums">{exec.total}</span>
                      <span className="text-right tabular-nums">{exec.open}</span>
                      <span className="text-right tabular-nums">{exec.won}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  )
}

function LeadMiniList({
  leads,
  orgSlug,
  assignees,
  currentUserId,
  nowIso,
  when,
}: {
  leads: Lead[]
  orgSlug: string
  assignees: SalesAssignee[]
  currentUserId: string
  nowIso: string
  when: "followUp" | "created"
}) {
  return (
    <ul className="divide-y">
      {leads.map((lead) => {
        const overdue = when === "followUp" && lead.nextFollowUpAt! < nowIso
        return (
          <li key={lead.id}>
            <Link
              href={`/w/${orgSlug}/sales/leads/${lead.id}`}
              prefetch={false}
              className="flex items-center justify-between gap-3 py-2 hover:bg-muted/40"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{lead.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {lead.phoneE164 ?? lead.email} · {lead.assignedTo === currentUserId ? "You" : assigneeName(assignees, lead.assignedTo)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <LeadStatusBadge status={lead.status} />
                <LocalTime
                  iso={when === "followUp" ? lead.nextFollowUpAt : lead.createdAt}
                  className={overdue ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}
                />
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
