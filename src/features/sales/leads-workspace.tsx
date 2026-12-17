"use client"

import {
  CalendarClock,
  Download,
  Loader2,
  MessageCircle,
  Phone,
  PhoneIncoming,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMemo, useState, useTransition } from "react"
import { toast } from "sonner"

import { DemoBadge } from "@/components/data/demo-badge"
import { PageHeader } from "@/components/page/page-header"
import { EmptyState } from "@/components/states/states"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { useCan, useWorkspace } from "@/components/workspace/workspace-provider"
import {
  assignLeadsAction,
  createLeadAction,
  deleteLeadsAction,
  setLeadStatusAction,
  syncMetaLeadsAction,
} from "@/features/sales/actions"
import {
  LeadSourceBadge,
  LeadStatusBadge,
  LocalTime,
  SalesTabs,
} from "@/features/sales/sales-ui"
import { ImportLeadsDialog } from "@/features/sales/import-leads-dialog"
import { SendTemplateDialog, type WhatsappAccountOption } from "@/features/sales/send-template-dialog"
import type { MessageTemplate } from "@/lib/domain/messaging"
import {
  filterLeads,
  isFollowUpDue,
  LEAD_SOURCE_LABELS,
  LEAD_SOURCES,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type Lead,
  type LeadSource,
  type LeadStatus,
  type SalesAssignee,
  assigneeName,
  type SalesTemplate,
} from "@/lib/domain/sales"
import { cn } from "@/lib/utils"

const ALL = "__all"

export function LeadsWorkspace({
  initialLeads,
  assignees,
  templates,
  whatsappAccounts,
  salesTemplates = [],
  mediaPreviewUrls = {},
  metaConnected,
  nowIso,
  initialFilter,
}: {
  initialLeads: Lead[]
  assignees: SalesAssignee[]
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  salesTemplates?: SalesTemplate[]
  mediaPreviewUrls?: Record<string, string>
  metaConnected: boolean
  nowIso: string
  initialFilter?: { status?: LeadStatus; followUpDue?: boolean; assignee?: string }
}) {
  const { workspace, user, mode } = useWorkspace()
  const canManage = useCan("sales.manage")
  const router = useRouter()
  const [leads, setLeads] = useState(initialLeads)
  // After router.refresh() (import, Meta sync, sends) the server sends a new list: adopt it.
  const [serverLeads, setServerLeads] = useState(initialLeads)
  if (serverLeads !== initialLeads) {
    setServerLeads(initialLeads)
    setLeads(initialLeads)
  }
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<string>(initialFilter?.status ?? ALL)
  const [source, setSource] = useState<string>(ALL)
  const [assignee, setAssignee] = useState<string>(initialFilter?.assignee ?? ALL)
  const [followUpDue, setFollowUpDue] = useState(Boolean(initialFilter?.followUpDue))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [addOpen, setAddOpen] = useState<null | "lead" | "call">(null)
  const [csvOpen, setCsvOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  const filtered = useMemo(
    () =>
      filterLeads(
        leads,
        {
          search,
          statuses: status === ALL ? undefined : [status as LeadStatus],
          sources: source === ALL ? undefined : [source as LeadSource],
          assignee: assignee === ALL ? null : assignee === "me" ? user.id : assignee,
          followUpDue,
        },
        nowIso
      ),
    [leads, search, status, source, assignee, followUpDue, user.id, nowIso]
  )
  const statusCounts = useMemo(() => {
    const counts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>
    for (const lead of leads) counts[lead.status] += 1
    return counts
  }, [leads])

  const selectedLeads = leads.filter((l) => selected.has(l.id))
  const allVisibleSelected = filtered.length > 0 && filtered.every((l) => selected.has(l.id))

  function replaceLeads(updated: Lead[]) {
    const byId = new Map(updated.map((l) => [l.id, l]))
    setLeads((current) => current.map((l) => byId.get(l.id) ?? l))
  }

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) filtered.forEach((l) => next.delete(l.id))
      else filtered.forEach((l) => next.add(l.id))
      return next
    })
  }

  function bulkStatus(next: LeadStatus) {
    const ids = [...selected]
    startTransition(async () => {
      const result = await setLeadStatusAction(workspace.slug, ids, next)
      if (!result.ok) return void toast.error(result.error)
      replaceLeads(result.data)
      toast.success(`${ids.length} lead${ids.length === 1 ? "" : "s"} → ${LEAD_STATUS_LABELS[next]}`)
    })
  }

  function bulkAssign(userId: string) {
    const ids = [...selected]
    startTransition(async () => {
      const result = await assignLeadsAction(workspace.slug, ids, userId === "unassigned" ? null : userId)
      if (!result.ok) return void toast.error(result.error)
      replaceLeads(result.data)
      toast.success(`Assigned ${ids.length} lead${ids.length === 1 ? "" : "s"}`)
    })
  }

  function bulkDelete() {
    const ids = [...selected]
    if (!window.confirm(`Delete ${ids.length} lead${ids.length === 1 ? "" : "s"}? Their notes and call history go too.`)) return
    startTransition(async () => {
      const result = await deleteLeadsAction(workspace.slug, ids)
      if (!result.ok) return void toast.error(result.error)
      setLeads((current) => current.filter((l) => !selected.has(l.id)))
      setSelected(new Set())
      toast.success(`Deleted ${result.data} lead${result.data === 1 ? "" : "s"}`)
    })
  }

  function syncMeta() {
    startTransition(async () => {
      const result = await syncMetaLeadsAction(workspace.slug)
      if (!result.ok) return void toast.error(result.error, { duration: 12_000 })
      const { created, skipped, forms, pages, errors } = result.data
      const message = `Meta: ${created} new lead${created === 1 ? "" : "s"} (${skipped} already in Tangent) from ${forms} form${forms === 1 ? "" : "s"} on ${pages} page${pages === 1 ? "" : "s"}`
      if (errors.length > 0) toast.warning(message, { description: errors.slice(0, 3).join("\n"), duration: 15_000 })
      else toast.success(message)
      router.refresh()
    })
  }

  function exportCsv() {
    const rows = (selected.size > 0 ? selectedLeads : filtered).map((l) => [
      l.name,
      l.phoneE164 ?? "",
      l.email ?? "",
      l.company ?? "",
      LEAD_SOURCE_LABELS[l.source],
      LEAD_STATUS_LABELS[l.status],
      l.campaignName ?? "",
      assigneeName(assignees, l.assignedTo),
      l.nextFollowUpAt ?? "",
      l.createdAt,
    ])
    const header = ["name", "phone", "email", "company", "source", "status", "campaign", "assigned_to", "next_follow_up", "created_at"]
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
      .join("\n")
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    const a = document.createElement("a")
    a.href = url
    a.download = "leads.csv"
    a.click()
    URL.revokeObjectURL(url)
  }

  const leadHref = (id: string) => `/w/${workspace.slug}/sales/leads/${id}`

  return (
    <div className="space-y-5">
      <PageHeader
        title="Leads"
        meta={mode === "demo" ? <DemoBadge /> : null}
        description="Every lead from Meta lead ads, campaigns, inbound calls and imports. Call, take notes, send WhatsApp templates and move them through the pipeline."
        actions={
          <>
            {canManage ? (
              <>
                <Button
                  variant="outline"
                  onClick={syncMeta}
                  disabled={pending}
                  title={metaConnected ? "Pull new leads from your Meta lead forms" : "Connect a Facebook Page or Instagram account first"}
                >
                  {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  Sync leads from Meta
                </Button>
                <Button variant="outline" onClick={() => setCsvOpen(true)}>
                  <Upload />
                  Import leads
                </Button>
              </>
            ) : null}
            <Button variant="outline" onClick={() => setAddOpen("call")}>
              <PhoneIncoming />
              Log inbound call
            </Button>
            <Button onClick={() => setAddOpen("lead")}>
              <Plus />
              Add lead
            </Button>
          </>
        }
      />
      <SalesTabs orgSlug={workspace.slug} />

      {/* Status quick filters */}
      <div className="flex flex-wrap gap-1.5">
        <StatusChip label="All" count={leads.length} active={status === ALL} onClick={() => setStatus(ALL)} />
        {LEAD_STATUSES.map((s) => (
          <StatusChip
            key={s}
            label={LEAD_STATUS_LABELS[s]}
            count={statusCounts[s]}
            active={status === s}
            onClick={() => setStatus(status === s ? ALL : s)}
          />
        ))}
      </div>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative lg:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, email, company…"
            className="pl-8"
            aria-label="Search leads"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger className="w-44" aria-label="Source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All sources</SelectItem>
              {LEAD_SOURCES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_SOURCE_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={assignee} onValueChange={setAssignee}>
            <SelectTrigger className="w-44" aria-label="Assignee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Everyone&apos;s leads</SelectItem>
              <SelectItem value="me">My leads</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {assignees
                .filter((a) => a.userId !== user.id)
                .map((a) => (
                  <SelectItem key={a.userId} value={a.userId}>
                    {a.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Button
            variant={followUpDue ? "default" : "outline"}
            onClick={() => setFollowUpDue((v) => !v)}
            aria-pressed={followUpDue}
          >
            <CalendarClock />
            Follow-up due
          </Button>
          <Button variant="ghost" onClick={exportCsv} title="Download the visible (or selected) leads as CSV">
            <Download />
            Export
          </Button>
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="sticky top-14 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-sm">
          <span className="px-2 text-sm font-medium">{selected.size} selected</span>
          <Button size="sm" onClick={() => setSendOpen(true)} disabled={pending}>
            <MessageCircle />
            Send WhatsApp template
          </Button>
          <Select onValueChange={(v) => bulkStatus(v as LeadStatus)} value="">
            <SelectTrigger size="sm" className="w-40" aria-label="Set status">
              <SelectValue placeholder="Set status…" />
            </SelectTrigger>
            <SelectContent>
              {LEAD_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEAD_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canManage ? (
            <Select onValueChange={bulkAssign} value="">
              <SelectTrigger size="sm" className="w-40" aria-label="Assign to">
                <SelectValue placeholder="Assign to…" />
              </SelectTrigger>
              <SelectContent>
                {assignees.map((a) => (
                  <SelectItem key={a.userId} value={a.userId}>
                    {a.name}
                  </SelectItem>
                ))}
                <SelectItem value="unassigned">Unassigned</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Button size="sm" variant="outline" onClick={() => bulkAssign(user.id)} disabled={pending}>
              <UserPlus />
              Assign to me
            </Button>
          )}
          {canManage ? (
            <Button size="sm" variant="ghost" className="text-destructive" onClick={bulkDelete} disabled={pending}>
              <Trash2 />
              Delete
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} className="ml-auto">
            <X />
            Clear
          </Button>
        </div>
      ) : null}

      {leads.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No leads yet"
          description="Sync your Meta lead forms, import a CSV, or add leads as customers call in."
          action={
            <Button onClick={() => setAddOpen("lead")}>
              <Plus />
              Add your first lead
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox checked={allVisibleSelected} onCheckedChange={toggleAll} aria-label="Select all visible leads" />
                </TableHead>
                <TableHead>Lead</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden lg:table-cell">Source</TableHead>
                <TableHead className="hidden xl:table-cell">Campaign / form</TableHead>
                <TableHead className="hidden md:table-cell">Assigned</TableHead>
                <TableHead>Next follow-up</TableHead>
                <TableHead className="hidden lg:table-cell">Added</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                    No leads match these filters.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((lead) => {
                  const due = isFollowUpDue(lead, nowIso)
                  const overdue = due && lead.nextFollowUpAt! < nowIso
                  return (
                    <TableRow key={lead.id} data-state={selected.has(lead.id) ? "selected" : undefined}>
                      <TableCell>
                        <Checkbox
                          checked={selected.has(lead.id)}
                          onCheckedChange={(checked) =>
                            setSelected((current) => {
                              const next = new Set(current)
                              if (checked) next.add(lead.id)
                              else next.delete(lead.id)
                              return next
                            })
                          }
                          aria-label={`Select ${lead.name}`}
                        />
                      </TableCell>
                      <TableCell className="max-w-56">
                        <Link href={leadHref(lead.id)} prefetch={false} className="block truncate font-medium hover:underline">
                          {lead.name || "Unnamed lead"}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">
                          {lead.company ?? lead.email ?? ""}
                        </span>
                      </TableCell>
                      <TableCell>
                        {lead.phoneE164 ? (
                          <a href={`tel:${lead.phoneE164}`} className="inline-flex items-center gap-1 text-sm tabular-nums hover:text-brand">
                            <Phone className="size-3.5" />
                            {lead.phoneE164}
                          </a>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <LeadStatusBadge status={lead.status} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <LeadSourceBadge source={lead.source} />
                      </TableCell>
                      <TableCell className="hidden max-w-52 truncate text-sm text-muted-foreground xl:table-cell">
                        {lead.campaignName ?? lead.metaFormName ?? "—"}
                      </TableCell>
                      <TableCell className="hidden text-sm md:table-cell">
                        <span className={cn(!lead.assignedTo && "text-muted-foreground")}>
                          {lead.assignedTo === user.id ? "You" : assigneeName(assignees, lead.assignedTo)}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">
                        <LocalTime
                          iso={lead.nextFollowUpAt}
                          className={cn(overdue ? "font-medium text-destructive" : due ? "font-medium text-warning" : "text-muted-foreground")}
                        />
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                        <LocalTime iso={lead.createdAt} dateOnly />
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      <AddLeadDialog
        mode={addOpen}
        onClose={() => setAddOpen(null)}
        assignees={assignees}
        onCreated={(lead, isCall) => {
          setLeads((current) => [lead, ...current])
          if (isCall) router.push(leadHref(lead.id))
        }}
      />
      <ImportLeadsDialog open={csvOpen} onOpenChange={setCsvOpen} onImported={() => router.refresh()} />
      <SendTemplateDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        orgSlug={workspace.slug}
        leads={selectedLeads}
        templates={templates}
        whatsappAccounts={whatsappAccounts}
        salesTemplates={salesTemplates}
        mediaPreviewUrls={mediaPreviewUrls}
        onSent={() => router.refresh()}
      />
    </div>
  )
}

function StatusChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string
  count: number
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active ? "border-brand bg-brand-subtle text-brand-emphasis" : "text-muted-foreground hover:bg-muted"
      )}
    >
      {label}
      <span className="tabular-nums opacity-70">{count}</span>
    </button>
  )
}

function AddLeadDialog({
  mode,
  onClose,
  assignees,
  onCreated,
}: {
  mode: null | "lead" | "call"
  onClose: () => void
  assignees: SalesAssignee[]
  onCreated: (lead: Lead, isCall: boolean) => void
}) {
  const { workspace, user } = useWorkspace()
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    company: "",
    source: "manual" as LeadSource,
    campaignName: "",
    productInterest: "",
    assignedTo: "",
    durationMinutes: "",
    notes: "",
  })
  const [pending, startTransition] = useTransition()
  const isCall = mode === "call"
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const minutes = Number.parseFloat(form.durationMinutes)
      const result = await createLeadAction(workspace.slug, {
        name: form.name,
        phone: form.phone,
        email: form.email,
        company: form.company,
        source: isCall ? "inbound_call" : form.source,
        campaignName: form.campaignName,
        productInterest: form.productInterest,
        assignedTo: form.assignedTo || (isCall ? user.id : null),
        inboundCall: isCall
          ? { durationSeconds: Number.isFinite(minutes) ? Math.round(minutes * 60) : null, notes: form.notes }
          : null,
      })
      if (!result.ok) return void toast.error(result.error)
      toast.success(isCall ? "Inbound call logged as a new lead" : "Lead added")
      onCreated(result.data, isCall)
      setForm((f) => ({ ...f, name: "", phone: "", email: "", company: "", campaignName: "", productInterest: "", durationMinutes: "", notes: "" }))
      onClose()
    })
  }

  return (
    <Dialog open={mode !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{isCall ? "Log an inbound call" : "Add a lead"}</DialogTitle>
            <DialogDescription>
              {isCall
                ? "A customer called asking about your service? Capture them as a lead while you talk."
                : "Add a lead from a campaign, referral or anywhere else."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="lead-name">Name</Label>
              <Input id="lead-name" value={form.name} onChange={set("name")} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-phone">Phone</Label>
              <Input id="lead-phone" value={form.phone} onChange={set("phone")} placeholder="+91 98765 43210" inputMode="tel" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-email">Email</Label>
              <Input id="lead-email" type="email" value={form.email} onChange={set("email")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-company">Company</Label>
              <Input id="lead-company" value={form.company} onChange={set("company")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-interest">Interested in</Label>
              <Input id="lead-interest" value={form.productInterest} onChange={set("productInterest")} />
            </div>
            {!isCall ? (
              <>
                <div className="space-y-1.5">
                  <Label>Source</Label>
                  <Select value={form.source} onValueChange={(v) => setForm((f) => ({ ...f, source: v as LeadSource }))}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LEAD_SOURCES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {LEAD_SOURCE_LABELS[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lead-campaign">Campaign</Label>
                  <Input id="lead-campaign" value={form.campaignName} onChange={set("campaignName")} />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="lead-duration">Call length (minutes)</Label>
                  <Input id="lead-duration" inputMode="decimal" value={form.durationMinutes} onChange={set("durationMinutes")} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="lead-notes">Call notes</Label>
                  <Textarea id="lead-notes" rows={4} value={form.notes} onChange={set("notes")} placeholder="What do they need? Budget, timeline, next step…" />
                </div>
              </>
            )}
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Assign to</Label>
              <Select value={form.assignedTo || (isCall ? user.id : "unassigned")} onValueChange={(v) => setForm((f) => ({ ...f, assignedTo: v === "unassigned" ? "" : v }))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">Unassigned</SelectItem>
                  {assignees.map((a) => (
                    <SelectItem key={a.userId} value={a.userId}>
                      {a.userId === user.id ? `${a.name} (you)` : a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : isCall ? <PhoneIncoming /> : <Plus />}
              {isCall ? "Save call & open lead" : "Add lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
