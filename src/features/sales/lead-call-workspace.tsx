"use client"

import {
  ArrowLeft,
  CalendarClock,
  Check,
  CircleDot,
  Clock,
  Loader2,
  MessageCircle,
  NotebookPen,
  Pencil,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { DemoBadge } from "@/components/data/demo-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCan, useWorkspace } from "@/components/workspace/workspace-provider"
import {
  assignLeadsAction,
  deleteLeadNoteAction,
  logCallAction,
  saveLeadNoteAction,
  setFollowUpAction,
  setLeadStatusAction,
  updateLeadDetailsAction,
} from "@/features/sales/actions"
import {
  fromLocalInputValue,
  LeadSourceBadge,
  LeadStatusBadge,
  LocalTime,
  toLocalInputValue,
} from "@/features/sales/sales-ui"
import { SendTemplateDialog, type WhatsappAccountOption } from "@/features/sales/send-template-dialog"
import type { MessageTemplate } from "@/lib/domain/messaging"
import {
  CALL_OUTCOME_LABELS,
  CALL_OUTCOMES,
  formatCallDuration,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type CallDirection,
  type CallOutcome,
  type Lead,
  type LeadActivity,
  type LeadNote,
  type LeadStatus,
  type LeadTemplateSend,
  type SalesAssignee,
  assigneeName,
  type SalesTemplate,
} from "@/lib/domain/sales"
import { cn } from "@/lib/utils"

const AUTOSAVE_MS = 900

export function LeadCallWorkspace({
  initialLead,
  initialNotes,
  activities,
  templateSends,
  assignees,
  templates,
  whatsappAccounts,
  salesTemplates = [],
  mediaPreviewUrls = {},
}: {
  initialLead: Lead
  initialNotes: LeadNote[]
  activities: LeadActivity[]
  templateSends: LeadTemplateSend[]
  assignees: SalesAssignee[]
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  salesTemplates?: SalesTemplate[]
  mediaPreviewUrls?: Record<string, string>
}) {
  const { workspace, user, mode } = useWorkspace()
  const canManage = useCan("sales.manage")
  const router = useRouter()
  const [lead, setLead] = useState(initialLead)
  const [sendOpen, setSendOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  function run<T>(action: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, onOk: (data: T) => void, message?: string) {
    startTransition(async () => {
      const result = await action()
      if (!result.ok) return void toast.error(result.error)
      onOk(result.data)
      if (message) toast.success(message)
      router.refresh()
    })
  }

  function changeStatus(status: LeadStatus) {
    let lostReason: string | undefined
    if (status === "lost") {
      lostReason = window.prompt("Why was this lead lost? (optional)") ?? undefined
    }
    run(
      () => setLeadStatusAction(workspace.slug, [lead.id], status, lostReason),
      (leads) => leads[0] && setLead(leads[0]),
      `Status → ${LEAD_STATUS_LABELS[status]}`
    )
  }

  function changeAssignee(userId: string) {
    run(
      () => assignLeadsAction(workspace.slug, [lead.id], userId === "unassigned" ? null : userId),
      (leads) => leads[0] && setLead(leads[0]),
      "Assignment updated"
    )
  }

  const waDigits = lead.phoneE164?.replace(/\D/g, "")

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-2">
          <Link
            href={`/w/${workspace.slug}/sales/leads`}
            prefetch={false}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            All leads
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold md:text-2xl">{lead.name || "Unnamed lead"}</h1>
            <LeadStatusBadge status={lead.status} />
            <LeadSourceBadge source={lead.source} />
            {mode === "demo" ? <DemoBadge /> : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {[lead.company, lead.campaignName ?? lead.metaFormName].filter(Boolean).join(" · ") || "No company or campaign"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lead.phoneE164 ? (
            <Button asChild size="lg" className="bg-success text-white hover:bg-success/90">
              <a href={`tel:${lead.phoneE164}`}>
                <Phone />
                Call {lead.phoneE164}
              </a>
            </Button>
          ) : null}
          <Button variant="outline" size="lg" onClick={() => setSendOpen(true)} disabled={!lead.phoneE164}>
            <MessageCircle />
            Send WhatsApp template
          </Button>
          {waDigits ? (
            <Button asChild variant="ghost" size="lg" title="Open a WhatsApp chat (works inside the 24h window)">
              <a href={`https://wa.me/${waDigits}`} target="_blank" rel="noreferrer">
                Open chat
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_22rem]">
        {/* Left: who they are */}
        <div className="space-y-4">
          <LeadDetailsCard lead={lead} onSaved={setLead} />
          {Object.keys(lead.formAnswers).length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{lead.source === "meta_lead_ad" ? "Lead form answers" : "More details"}</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="space-y-2 text-sm">
                  {Object.entries(lead.formAnswers).map(([key, value]) => (
                    <div key={key}>
                      <dt className="text-xs text-muted-foreground capitalize">{key.replace(/_/g, " ")}</dt>
                      <dd className="break-words">{value}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          ) : null}
          {lead.metaLeadId ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Meta lead ad</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-muted-foreground">
                {lead.metaFormName ? <p>Form: {lead.metaFormName}</p> : null}
                {lead.metaAdName ? <p>Ad: {lead.metaAdName}</p> : null}
                {lead.campaignName ? <p>Campaign: {lead.campaignName}</p> : null}
                <p className="font-mono">Lead id {lead.metaLeadId}</p>
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* Centre: the call itself */}
        <div className="space-y-4">
          <CallLogger
            lead={lead}
            onLogged={(next) => {
              setLead(next)
              router.refresh()
            }}
          />
          <LiveNotes leadId={lead.id} initialNotes={initialNotes} currentUserId={user.id} />
        </div>

        {/* Right: pipeline + history */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Pipeline</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={lead.status} onValueChange={(v) => changeStatus(v as LeadStatus)} disabled={pending}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LEAD_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {LEAD_STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {lead.status === "lost" && lead.lostReason ? (
                  <p className="text-xs text-muted-foreground">Reason: {lead.lostReason}</p>
                ) : null}
                {lead.status === "won" && lead.convertedAt ? (
                  <p className="text-xs text-success">
                    Converted <LocalTime iso={lead.convertedAt} dateOnly />
                  </p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label>Sales executive</Label>
                {canManage ? (
                  <Select value={lead.assignedTo ?? "unassigned"} onValueChange={changeAssignee} disabled={pending}>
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
                ) : (
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-1.5">
                      <UserRound className="size-4 text-muted-foreground" />
                      {lead.assignedTo === user.id ? "You" : assigneeName(assignees, lead.assignedTo)}
                    </span>
                    {lead.assignedTo !== user.id ? (
                      <Button size="sm" variant="outline" onClick={() => changeAssignee(user.id)} disabled={pending}>
                        Assign to me
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
              <FollowUpEditor lead={lead} onSaved={setLead} />
              <p className="text-xs text-muted-foreground">
                Last contacted: <LocalTime iso={lead.lastContactedAt} />
              </p>
            </CardContent>
          </Card>

          <Timeline activities={activities} templateSends={templateSends} />
        </div>
      </div>

      <SendTemplateDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        orgSlug={workspace.slug}
        leads={[lead]}
        templates={templates}
        whatsappAccounts={whatsappAccounts}
        salesTemplates={salesTemplates}
        mediaPreviewUrls={mediaPreviewUrls}
        onSent={() => router.refresh()}
      />
    </div>
  )
}

function LeadDetailsCard({ lead, onSaved }: { lead: Lead; onSaved: (lead: Lead) => void }) {
  const { workspace } = useWorkspace()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(() => toForm(lead))
  const [pending, startTransition] = useTransition()

  function toForm(l: Lead) {
    return {
      name: l.name,
      phone: l.phoneE164 ?? "",
      email: l.email ?? "",
      company: l.company ?? "",
      campaignName: l.campaignName ?? "",
      productInterest: l.productInterest ?? "",
    }
  }

  function save() {
    startTransition(async () => {
      const result = await updateLeadDetailsAction(workspace.slug, lead.id, form)
      if (!result.ok) return void toast.error(result.error)
      onSaved(result.data)
      setEditing(false)
      toast.success("Lead updated")
    })
  }

  const rows: [string, string | null][] = [
    ["Phone", lead.phoneE164],
    ["Email", lead.email],
    ["Company", lead.company],
    ["Interested in", lead.productInterest],
    ["Campaign", lead.campaignName],
  ]

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-sm">Contact</CardTitle>
        {!editing ? (
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => {
              setForm(toForm(lead))
              setEditing(true)
            }}
            aria-label="Edit contact details"
          >
            <Pencil />
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {editing ? (
          <div className="space-y-2">
            {(
              [
                ["name", "Name"],
                ["phone", "Phone"],
                ["email", "Email"],
                ["company", "Company"],
                ["productInterest", "Interested in"],
                ["campaignName", "Campaign"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1">
                <Label htmlFor={`edit-${key}`} className="text-xs">
                  {label}
                </Label>
                <Input id={`edit-${key}`} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <Button size="sm" onClick={save} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <Check />}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <dl className="space-y-2 text-sm">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={cn("break-words", !value && "text-muted-foreground")}>
                  {label === "Phone" && value ? (
                    <a href={`tel:${value}`} className="hover:text-brand">
                      {value}
                    </a>
                  ) : label === "Email" && value ? (
                    <a href={`mailto:${value}`} className="hover:text-brand">
                      {value}
                    </a>
                  ) : (
                    value ?? "—"
                  )}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-xs text-muted-foreground">Added</dt>
              <dd>
                <LocalTime iso={lead.createdAt} />
              </dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  )
}

function FollowUpEditor({ lead, onSaved }: { lead: Lead; onSaved: (lead: Lead) => void }) {
  const { workspace } = useWorkspace()
  const [value, setValue] = useState(() => toLocalInputValue(lead.nextFollowUpAt))
  const [pending, startTransition] = useTransition()
  const router = useRouter()
  const dirty = fromLocalInputValue(value) !== lead.nextFollowUpAt

  function save(next: string | null) {
    startTransition(async () => {
      const result = await setFollowUpAction(workspace.slug, lead.id, next)
      if (!result.ok) return void toast.error(result.error)
      onSaved(result.data)
      setValue(toLocalInputValue(result.data.nextFollowUpAt))
      toast.success(next ? "Follow-up scheduled" : "Follow-up cleared")
      router.refresh()
    })
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor="follow-up">Next follow-up</Label>
      <div className="flex gap-2">
        <Input id="follow-up" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
        {dirty ? (
          <Button size="icon" onClick={() => save(fromLocalInputValue(value))} disabled={pending} aria-label="Save follow-up">
            {pending ? <Loader2 className="animate-spin" /> : <Check />}
          </Button>
        ) : lead.nextFollowUpAt ? (
          <Button size="icon" variant="ghost" onClick={() => save(null)} disabled={pending} aria-label="Clear follow-up">
            <Trash2 />
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-1">
        {[
          ["In 2h", 2],
          ["Tomorrow 11am", "tomorrow"],
          ["In 3 days", 72],
        ].map(([label, when]) => (
          <Button
            key={label}
            size="xs"
            variant="outline"
            onClick={() => {
              const date = new Date()
              if (when === "tomorrow") {
                date.setDate(date.getDate() + 1)
                date.setHours(11, 0, 0, 0)
              } else {
                date.setHours(date.getHours() + Number(when), 0, 0, 0)
              }
              setValue(toLocalInputValue(date.toISOString()))
            }}
          >
            {label}
          </Button>
        ))}
      </div>
    </div>
  )
}

function CallLogger({ lead, onLogged }: { lead: Lead; onLogged: (lead: Lead) => void }) {
  const { workspace } = useWorkspace()
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [direction, setDirection] = useState<CallDirection>("outbound")
  const [outcome, setOutcome] = useState<CallOutcome>("connected")
  const [minutes, setMinutes] = useState("")
  const [summary, setSummary] = useState("")
  const [nextStatus, setNextStatus] = useState<string>("keep")
  const [followUp, setFollowUp] = useState("")
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (startedAt === null) return
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  function startCall() {
    setStartedAt(Date.now())
    setElapsed(0)
    setDirection("outbound")
    if (lead.phoneE164) window.location.href = `tel:${lead.phoneE164}`
  }

  function endCall() {
    if (startedAt !== null) {
      const seconds = Math.floor((Date.now() - startedAt) / 1000)
      setMinutes((seconds / 60).toFixed(1))
    }
    setStartedAt(null)
  }

  function submit() {
    const parsedMinutes = Number.parseFloat(minutes)
    const durationSeconds =
      startedAt !== null ? Math.floor((Date.now() - startedAt) / 1000) : Number.isFinite(parsedMinutes) ? Math.round(parsedMinutes * 60) : null
    startTransition(async () => {
      const result = await logCallAction(workspace.slug, lead.id, {
        outcome,
        direction,
        durationSeconds,
        summary,
        nextStatus: nextStatus === "keep" ? null : (nextStatus as LeadStatus),
        nextFollowUpAt: fromLocalInputValue(followUp),
      })
      if (!result.ok) return void toast.error(result.error)
      toast.success("Call logged")
      setStartedAt(null)
      setMinutes("")
      setSummary("")
      setNextStatus("keep")
      setFollowUp("")
      onLogged(result.data.lead)
    })
  }

  const live = startedAt !== null
  return (
    <Card className={cn(live && "border-success ring-1 ring-success/40")}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <PhoneCall className="size-4" />
          {live ? "On a call" : "Log a call"}
          {live ? (
            <Badge variant="success" className="gap-1 tabular-nums">
              <CircleDot className="animate-pulse" />
              {formatCallDuration(elapsed) === "—" ? "0s" : formatCallDuration(elapsed)}
            </Badge>
          ) : null}
        </CardTitle>
        {lead.phoneE164 ? (
          live ? (
            <Button size="sm" variant="destructive" onClick={endCall}>
              <PhoneOff />
              End call
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={startCall}>
              <Phone />
              Start call
            </Button>
          )
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Direction</Label>
            <Select value={direction} onValueChange={(v) => setDirection(v as CallDirection)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="outbound">Outbound</SelectItem>
                <SelectItem value="inbound">Inbound</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Outcome</Label>
            <Select value={outcome} onValueChange={(v) => setOutcome(v as CallOutcome)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CALL_OUTCOMES.map((o) => (
                  <SelectItem key={o} value={o}>
                    {CALL_OUTCOME_LABELS[o]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="call-minutes">Minutes</Label>
            <Input
              id="call-minutes"
              inputMode="decimal"
              value={live ? (elapsed / 60).toFixed(1) : minutes}
              onChange={(e) => setMinutes(e.target.value)}
              disabled={live}
              placeholder="e.g. 4.5"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="call-summary">Call summary</Label>
          <Input
            id="call-summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="One line for the timeline — detailed notes go below"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Move to status</Label>
            <Select value={nextStatus} onValueChange={setNextStatus}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Keep {LEAD_STATUS_LABELS[lead.status]}</SelectItem>
                {LEAD_STATUSES.filter((s) => s !== lead.status).map((s) => (
                  <SelectItem key={s} value={s}>
                    {LEAD_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="call-follow-up">Follow up at</Label>
            <Input id="call-follow-up" type="datetime-local" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
          </div>
        </div>
        <Button onClick={submit} disabled={pending} className="w-full sm:w-auto">
          {pending ? <Loader2 className="animate-spin" /> : <Check />}
          {live ? "End & log call" : "Log call"}
        </Button>
      </CardContent>
    </Card>
  )
}

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error"

/** Notes editor that autosaves while the executive types during the call. */
function LiveNotes({
  leadId,
  initialNotes,
  currentUserId,
}: {
  leadId: string
  initialNotes: LeadNote[]
  currentUserId: string
}) {
  const { workspace } = useWorkspace()
  const [notes, setNotes] = useState(initialNotes)
  const [draftId, setDraftId] = useState(() => crypto.randomUUID())
  const [body, setBody] = useState("")
  const [state, setState] = useState<SaveState>("idle")
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const timer = useRef<number | null>(null)
  const latest = useRef({ draftId, body })
  useEffect(() => {
    latest.current = { draftId, body }
  }, [draftId, body])

  async function persist(id: string, text: string) {
    if (!text.trim()) return
    setState("saving")
    const result = await saveLeadNoteAction(workspace.slug, { id, leadId, body: text })
    if (!result.ok) {
      setState("error")
      toast.error(result.error)
      return
    }
    setNotes((current) => [result.data, ...current.filter((n) => n.id !== result.data.id)])
    setSavedAt(result.data.updatedAt)
    // Only mark clean if nothing changed while saving.
    setState(latest.current.draftId === id && latest.current.body === text ? "saved" : "dirty")
  }

  function onChange(text: string) {
    setBody(text)
    setState("dirty")
    if (timer.current) window.clearTimeout(timer.current)
    const id = draftId
    timer.current = window.setTimeout(() => void persist(id, text), AUTOSAVE_MS)
  }

  // Flush pending text when leaving the page.
  useEffect(() => {
    return () => {
      if (timer.current) {
        window.clearTimeout(timer.current)
        const { draftId: id, body: text } = latest.current
        if (text.trim()) void saveLeadNoteAction(workspace.slug, { id, leadId, body: text })
      }
    }
  }, [leadId, workspace.slug])

  async function flush() {
    if (timer.current) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (state === "dirty" || state === "error") await persist(draftId, body)
  }

  async function startNewNote() {
    await flush()
    setDraftId(crypto.randomUUID())
    setBody("")
    setState("idle")
    setSavedAt(null)
  }

  async function editNote(note: LeadNote) {
    await flush()
    setDraftId(note.id)
    setBody(note.body)
    setState("saved")
    setSavedAt(note.updatedAt)
  }

  async function removeNote(note: LeadNote) {
    if (!window.confirm("Delete this note?")) return
    const result = await deleteLeadNoteAction(workspace.slug, note.id)
    if (!result.ok) return void toast.error(result.error)
    setNotes((current) => current.filter((n) => n.id !== note.id))
    if (note.id === draftId) {
      setDraftId(crypto.randomUUID())
      setBody("")
      setState("idle")
    }
  }

  const others = notes.filter((n) => n.id !== draftId)

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <NotebookPen className="size-4" />
          Call notes
        </CardTitle>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {state === "saving" ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="size-3 animate-spin" />
                Saving…
              </span>
            ) : state === "dirty" ? (
              "Unsaved"
            ) : state === "error" ? (
              <span className="text-destructive">Not saved</span>
            ) : state === "saved" && savedAt ? (
              <span className="inline-flex items-center gap-1">
                <Check className="size-3 text-success" />
                Saved <LocalTime iso={savedAt} />
              </span>
            ) : null}
          </span>
          <Button size="sm" variant="outline" onClick={() => void startNewNote()}>
            <Plus />
            New note
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <Textarea
          value={body}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => void flush()}
          rows={8}
          placeholder="Type while you talk — needs, budget, objections, decision maker, next step… Notes save automatically."
          aria-label="Call notes"
          className="min-h-40"
        />
        {others.length > 0 ? (
          <ul className="space-y-3">
            {others.map((note) => (
              <li key={note.id} className="group rounded-md border bg-muted/30 p-3">
                <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {note.authorId === currentUserId ? "You" : note.authorName || "Teammate"} · <LocalTime iso={note.updatedAt} />
                  </span>
                  <span className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <Button size="icon-xs" variant="ghost" onClick={() => void editNote(note)} aria-label="Edit note">
                      <Pencil />
                    </Button>
                    <Button size="icon-xs" variant="ghost" onClick={() => void removeNote(note)} aria-label="Delete note">
                      <Trash2 />
                    </Button>
                  </span>
                </div>
                <p className="text-sm whitespace-pre-wrap">{note.body}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  )
}

const ACTIVITY_ICON = {
  created: Plus,
  call: PhoneOutgoing,
  status_change: CircleDot,
  note: NotebookPen,
  whatsapp_template: MessageCircle,
  assignment: UserRound,
  follow_up: CalendarClock,
} as const

function Timeline({ activities, templateSends }: { activities: LeadActivity[]; templateSends: LeadTemplateSend[] }) {
  const sentCount = templateSends.filter((s) => s.status === "sent").length
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-sm">Activity</CardTitle>
        {templateSends.length > 0 ? (
          <Badge variant="muted" className="gap-1">
            <MessageCircle />
            {sentCount} template{sentCount === 1 ? "" : "s"} sent
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent>
        {activities.length === 0 ? (
          <p className="text-sm text-muted-foreground">No activity yet.</p>
        ) : (
          <ol className="relative space-y-4 border-l pl-4">
            {activities.map((activity) => {
              const Icon =
                activity.kind === "call" && activity.callDirection === "inbound" ? PhoneIncoming : ACTIVITY_ICON[activity.kind]
              const failed = activity.kind === "whatsapp_template" && activity.metadata.status === "failed"
              return (
                <li key={activity.id} className="relative">
                  <span className="absolute top-0.5 -left-[1.55rem] flex size-5 items-center justify-center rounded-full border bg-background">
                    <Icon className={cn("size-3", failed ? "text-destructive" : "text-muted-foreground")} />
                  </span>
                  <p className={cn("text-sm", failed && "text-destructive")}>
                    {activity.kind === "call" && activity.callOutcome ? (
                      <span className="font-medium">{CALL_OUTCOME_LABELS[activity.callOutcome]}</span>
                    ) : null}
                    {activity.kind === "call" && activity.callOutcome ? " — " : null}
                    {activity.kind === "follow_up" && typeof activity.metadata.nextFollowUpAt === "string" ? (
                      <>
                        Follow-up scheduled for <LocalTime iso={activity.metadata.nextFollowUpAt} />
                      </>
                    ) : (
                      activity.summary
                    )}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <LocalTime iso={activity.occurredAt} />
                    {activity.actorName ? <span>· {activity.actorName}</span> : null}
                    {activity.durationSeconds ? (
                      <span className="inline-flex items-center gap-0.5">
                        · <Clock className="size-3" /> {formatCallDuration(activity.durationSeconds)}
                      </span>
                    ) : null}
                  </p>
                </li>
              )
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
