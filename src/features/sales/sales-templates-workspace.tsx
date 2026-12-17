"use client"

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { DemoBadge } from "@/components/data/demo-badge"
import { PageHeader } from "@/components/page/page-header"
import { EmptyState } from "@/components/states/states"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useCan, useWorkspace } from "@/components/workspace/workspace-provider"
import {
  deleteSalesTemplateAction,
  detectTemplateHeadersAction,
  moveSalesTemplateAction,
  saveSalesTemplateAction,
} from "@/features/sales/actions"
import { SalesTabs } from "@/features/sales/sales-ui"
import { HeaderMediaField, TemplateVariablesEditor, WhatsappPreview } from "@/features/sales/template-variables"
import type { MessageTemplate } from "@/lib/domain/messaging"
import {
  emptyLead,
  LEAD_STATUS_LABELS,
  type Lead,
  type LeadStatus,
  type SalesTemplate,
} from "@/lib/domain/sales"
import {
  assetIdFromRef,
  defaultVariableMapping,
  previewForLead,
  resolveSalesTemplateAccount,
  SALES_TEMPLATE_PROBLEM_LABELS,
  salesTemplateProblems,
  templateNeedsMedia,
  templatePlaceholders,
  type WhatsappAccountOption,
} from "@/lib/sales/sales-templates"

const NO_STATUS = "__none"
const FIRST_NUMBER = "__first"
const MOVE_TO_OPTIONS: LeadStatus[] = ["contacted", "follow_up", "interested", "demo_scheduled"]

type Draft = {
  id?: string
  label: string
  description: string
  templateId: string
  connectedAccountId: string
  variableMapping: Record<string, string>
  headerMediaUrl: string
  moveToStatus: string
  active: boolean
}

function draftFrom(config: SalesTemplate): Draft {
  return {
    id: config.id,
    label: config.label,
    description: config.description ?? "",
    templateId: config.templateId,
    connectedAccountId: config.connectedAccountId ?? FIRST_NUMBER,
    variableMapping: config.variableMapping,
    headerMediaUrl: config.headerMediaUrl ?? "",
    moveToStatus: config.moveToStatus ?? NO_STATUS,
    active: config.active,
  }
}

function newDraft(template?: MessageTemplate): Draft {
  return {
    label: template ? template.name.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "",
    description: "",
    templateId: template?.id ?? "",
    connectedAccountId: FIRST_NUMBER,
    variableMapping: defaultVariableMapping(templatePlaceholders(template)),
    headerMediaUrl: template?.bodyComponents.headerMediaUrl ?? "",
    moveToStatus: "contacted",
    active: true,
  }
}

export function SalesTemplatesWorkspace({
  salesTemplates,
  salesTemplatesReady,
  templates: initialTemplates,
  whatsappAccounts,
  mediaPreviewUrls,
  sampleLead,
}: {
  salesTemplates: SalesTemplate[]
  salesTemplatesReady: boolean
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  mediaPreviewUrls: Record<string, string>
  sampleLead: Lead | null
}) {
  const { workspace, user, mode } = useWorkspace()
  const canManage = useCan("sales.manage")
  const router = useRouter()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pending, startTransition] = useTransition()
  const [templates, setTemplates] = useState(initialTemplates)
  // Templates synced before Tangent stored header types: ask Meta once whether they have an image header.
  const [detecting, setDetecting] = useState(
    () =>
      canManage &&
      whatsappAccounts.length > 0 &&
      initialTemplates.some((t) => t.channel === "whatsapp" && !t.bodyComponents.headerFormat)
  )
  const detected = useRef(false)
  useEffect(() => {
    if (detected.current || !detecting) return
    detected.current = true
    void detectTemplateHeadersAction(workspace.slug)
      .then((result) => {
        if (result.ok) setTemplates(result.data)
      })
      .finally(() => setDetecting(false))
  }, [detecting, workspace.slug])

  const whatsappTemplates = useMemo(() => templates.filter((t) => t.channel === "whatsapp"), [templates])
  const approved = useMemo(() => whatsappTemplates.filter((t) => t.status === "approved"), [whatsappTemplates])
  const unused = approved.filter((t) => !salesTemplates.some((s) => s.templateId === t.id))
  const awaiting = whatsappTemplates.filter((t) => t.status !== "approved")
  const lead = useMemo(
    () => sampleLead ?? { ...emptyLead("sample", new Date(0).toISOString()), name: "Asha Rao", phoneE164: "+919876543210", company: "Rao Foods", campaignName: "Diwali leads" },
    [sampleLead]
  )
  const messagingHref = `/w/${workspace.slug}/messaging`
  const integrationsHref = `/w/${workspace.slug}/integrations`

  function run(task: () => Promise<{ ok: true } | { ok: false; error: string }>, success?: string) {
    startTransition(async () => {
      const result = await task()
      if (!result.ok) return void toast.error(result.error)
      if (success) toast.success(success)
      router.refresh()
    })
  }

  function toggleActive(config: SalesTemplate, active: boolean) {
    run(
      () => saveSalesTemplateAction(workspace.slug, { ...config, active }),
      active ? `“${config.label}” is available to the team` : `“${config.label}” is hidden from the team`
    )
  }

  function remove(config: SalesTemplate) {
    if (!window.confirm(`Remove “${config.label}”? The WhatsApp template itself stays in Messaging.`)) return
    run(() => deleteSalesTemplateAction(workspace.slug, config.id), "Removed")
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp templates"
        meta={mode === "demo" ? <DemoBadge /> : null}
        description="Ready-to-send WhatsApp messages for the sales team. Set them up once; on any lead, “Send WhatsApp template” sends them to the lead's number with their details filled in."
        actions={
          canManage && salesTemplatesReady && approved.length > 0 ? (
            <Button onClick={() => setDraft(newDraft(unused[0]))}>
              <Plus />
              New message
            </Button>
          ) : null
        }
      />
      <SalesTabs orgSlug={workspace.slug} />

      {!salesTemplatesReady ? (
        <SetupCard title="One database step left">
          Run <code className="font-mono text-xs">supabase/migrations/20261217000100_sales_message_templates.sql</code> in the
          Supabase SQL Editor, then reload this page.
        </SetupCard>
      ) : whatsappAccounts.length === 0 || approved.length === 0 ? (
        <SetupCard title="Before the team can send WhatsApp messages">
          <ol className="list-decimal space-y-1 pl-5">
            <li className={whatsappAccounts.length ? "text-muted-foreground line-through" : undefined}>
              Connect your WhatsApp Business number in{" "}
              <Link className="text-brand underline-offset-4 hover:underline" href={integrationsHref} prefetch={false}>
                Integrations
              </Link>
              .
            </li>
            <li className={approved.length ? "text-muted-foreground line-through" : undefined}>
              Create a WhatsApp template (or sync the ones you already have) in{" "}
              <Link className="text-brand underline-offset-4 hover:underline" href={messagingHref} prefetch={false}>
                Messaging → Templates
              </Link>{" "}
              and wait for Meta to approve it — usually a few minutes.
              {awaiting.length
                ? ` Not approved yet: ${awaiting.map((t) => `${t.name} (${t.status === "pending_meta" ? "waiting for Meta" : t.status})`).join(", ")}.`
                : ""}
            </li>
            <li>Come back here and turn it into a message for the sales team.</li>
          </ol>
        </SetupCard>
      ) : null}

      {salesTemplates.length === 0 ? (
        salesTemplatesReady && approved.length > 0 ? (
          <EmptyState
            icon={MessageCircle}
            title="No messages set up for sales yet"
            description={
              canManage
                ? "Pick an approved WhatsApp template, name it for the team (e.g. “Intro after missed call”), and choose how it fills in each lead's details."
                : "Ask a manager to set up the WhatsApp messages your team sends to leads."
            }
            action={
              canManage ? (
                <Button onClick={() => setDraft(newDraft(unused[0]))}>
                  <Plus />
                  Set up the first message
                </Button>
              ) : undefined
            }
          />
        ) : null
      ) : (
        <div className="space-y-3">
          {salesTemplates.map((config, index) => {
            const template = templates.find((t) => t.id === config.templateId)
            const problems = salesTemplateProblems(config, templates, whatsappAccounts)
            const account = resolveSalesTemplateAccount(config, whatsappAccounts)
            return (
              <Card key={config.id} className={config.active ? undefined : "opacity-70"}>
                <CardContent className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold">{config.label}</h3>
                      {config.active ? <Badge variant="success">Available to team</Badge> : <Badge variant="muted">Hidden</Badge>}
                    </div>
                    {config.description ? <p className="text-sm text-muted-foreground">{config.description}</p> : null}
                    <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt className="text-muted-foreground">Template</dt>
                      <dd className="truncate font-mono text-xs leading-5">
                        {template ? `${template.name} · ${template.language}` : "deleted"}
                      </dd>
                      <dt className="text-muted-foreground">Sends from</dt>
                      <dd>{account?.displayName ?? "—"}</dd>
                      <dt className="text-muted-foreground">After sending</dt>
                      <dd>{config.moveToStatus ? `Move new leads to ${LEAD_STATUS_LABELS[config.moveToStatus]}` : "Keep status"}</dd>
                    </dl>
                    {problems.length ? (
                      <ul className="space-y-1 text-sm text-warning">
                        {problems.map((p) => (
                          <li key={p} className="flex items-center gap-1.5">
                            <AlertTriangle className="size-3.5 shrink-0" />
                            {SALES_TEMPLATE_PROBLEM_LABELS[p]}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {canManage ? (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button size="sm" variant="outline" onClick={() => setDraft(draftFrom(config))} disabled={pending}>
                          <Pencil />
                          Edit
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={pending || index === 0}
                          onClick={() => run(() => moveSalesTemplateAction(workspace.slug, config.id, "up"))}>
                          <ArrowUp />
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={pending || index === salesTemplates.length - 1}
                          onClick={() => run(() => moveSalesTemplateAction(workspace.slug, config.id, "down"))}>
                          <ArrowDown />
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${config.label}`} disabled={pending} onClick={() => remove(config)}>
                          <Trash2 />
                        </Button>
                        <label className="ml-auto flex items-center gap-2 text-sm">
                          <Switch checked={config.active} disabled={pending} onCheckedChange={(v) => toggleActive(config, v)} />
                          Available to team
                        </label>
                      </div>
                    ) : null}
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-xs text-muted-foreground">Preview for {lead.name}</p>
                    {template ? (
                      <WhatsappPreview
                        text={previewForLead(template, config.variableMapping, lead, user.name, { markEmpty: true })}
                        footer={template.bodyComponents.footerText}
                        imageUrl={headerPreviewUrl(config.headerMediaUrl, template, mediaPreviewUrls)}
                        mediaHint={templateNeedsMedia(template) ? "Image approved with the template" : null}
                      />
                    ) : (
                      <p className="text-sm text-muted-foreground">Template not found.</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {canManage && salesTemplatesReady && unused.length > 0 && salesTemplates.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">Approved in Messaging, not set up for sales</h2>
          <div className="flex flex-wrap gap-2">
            {unused.map((t) => (
              <Button key={t.id} size="sm" variant="outline" onClick={() => setDraft(newDraft(t))}>
                <Plus />
                {t.name} · {t.language}
              </Button>
            ))}
          </div>
        </section>
      ) : null}

      {canManage && salesTemplatesReady ? (
        <p className="text-sm text-muted-foreground">
          Need a new message? Create the template in{" "}
          <Link className="inline-flex items-center gap-1 text-brand underline-offset-4 hover:underline" href={messagingHref} prefetch={false}>
            Messaging → Templates <ExternalLink className="size-3" />
          </Link>
          . Meta must approve it before WhatsApp lets you send it to leads who haven&apos;t messaged you in the last 24 hours.
        </p>
      ) : null}

      {draft ? (
        <SalesTemplateEditor
          draft={draft}
          onClose={() => setDraft(null)}
          approved={approved}
          templates={templates}
          whatsappAccounts={whatsappAccounts}
          mediaPreviewUrls={mediaPreviewUrls}
          detecting={detecting}
          canUpload={canManage}
          lead={lead}
          agentName={user.name}
          onSaved={() => {
            setDraft(null)
            router.refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function SetupCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="border-dashed">
      <CardContent className="space-y-2 text-sm">
        <p className="font-medium">{title}</p>
        <div>{children}</div>
      </CardContent>
    </Card>
  )
}

/** What to show as a message's header image: its own image/link, else the one approved with the template. */
function headerPreviewUrl(value: string | null, template: MessageTemplate, mediaPreviewUrls: Record<string, string>): string | null {
  if (value) return assetIdFromRef(value) ? (mediaPreviewUrls[value] ?? null) : value
  const sample = template.bodyComponents.headerMediaUrl
  return templateNeedsMedia(template) && sample?.startsWith("http") ? sample : null
}

function SalesTemplateEditor({
  draft: initial,
  onClose,
  approved,
  templates,
  whatsappAccounts,
  mediaPreviewUrls,
  detecting,
  canUpload,
  lead,
  agentName,
  onSaved,
}: {
  draft: Draft
  onClose: () => void
  approved: MessageTemplate[]
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  mediaPreviewUrls: Record<string, string>
  detecting: boolean
  canUpload: boolean
  lead: Lead
  agentName: string
  onSaved: () => void
}) {
  const { workspace } = useWorkspace()
  const [draft, setDraft] = useState(initial)
  const [pending, startTransition] = useTransition()
  const template = templates.find((t) => t.id === draft.templateId) ?? null
  const placeholders = templatePlaceholders(template)
  const needsMedia = templateNeedsMedia(template)
  const headerFormat = template?.bodyComponents.headerFormat
  const showMedia = Boolean(template) && (needsMedia || (!headerFormat && !detecting))
  const [mediaPreview, setMediaPreview] = useState<string | null>(() =>
    initial.headerMediaUrl ? (assetIdFromRef(initial.headerMediaUrl) ? (mediaPreviewUrls[initial.headerMediaUrl] ?? null) : initial.headerMediaUrl) : null
  )
  // Keep a template that lost approval selectable while editing, so the form still shows it.
  const choices = template && !approved.includes(template) ? [...approved, template] : approved

  function pickTemplate(id: string) {
    const next = templates.find((t) => t.id === id)
    setDraft((d) => ({
      ...d,
      templateId: id,
      label: d.label || newDraft(next).label,
      variableMapping: defaultVariableMapping(templatePlaceholders(next)),
      headerMediaUrl: "",
    }))
    setMediaPreview(null)
  }

  function save() {
    startTransition(async () => {
      const result = await saveSalesTemplateAction(workspace.slug, {
        id: draft.id,
        label: draft.label,
        description: draft.description || null,
        templateId: draft.templateId,
        connectedAccountId: draft.connectedAccountId === FIRST_NUMBER ? null : draft.connectedAccountId,
        variableMapping: draft.variableMapping,
        headerMediaUrl: draft.headerMediaUrl || null,
        moveToStatus: draft.moveToStatus === NO_STATUS ? null : (draft.moveToStatus as LeadStatus),
        active: draft.active,
      })
      if (!result.ok) return void toast.error(result.error)
      toast.success(`Saved “${result.data.label}”`)
      onSaved()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? "Edit message" : "New message for the sales team"}</DialogTitle>
          <DialogDescription>
            The team picks this by name on a lead. It sends the approved template to the lead&apos;s WhatsApp number with their details filled in.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="st-label">Name the team sees</Label>
              <Input
                id="st-label"
                value={draft.label}
                maxLength={80}
                placeholder="e.g. Intro after missed call"
                onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label>WhatsApp template</Label>
              <Select value={draft.templateId} onValueChange={pickTemplate}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pick an approved template" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} · {t.language}
                      {t.status !== "approved" ? ` (${t.status === "pending_meta" ? "waiting for Meta" : t.status})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="st-description">When to use it (optional)</Label>
            <Textarea
              id="st-description"
              rows={2}
              maxLength={280}
              value={draft.description}
              placeholder="e.g. Send right after a call that didn't connect."
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Send from</Label>
              <Select value={draft.connectedAccountId} onValueChange={(v) => setDraft((d) => ({ ...d, connectedAccountId: v }))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={FIRST_NUMBER}>
                    {whatsappAccounts[0] ? `Default number (${whatsappAccounts[0].displayName})` : "Default WhatsApp number"}
                  </SelectItem>
                  {whatsappAccounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>After it&apos;s sent</Label>
              <Select value={draft.moveToStatus} onValueChange={(v) => setDraft((d) => ({ ...d, moveToStatus: v }))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_STATUS}>Keep the lead&apos;s status</SelectItem>
                  {MOVE_TO_OPTIONS.map((s) => (
                    <SelectItem key={s} value={s}>
                      Move to {LEAD_STATUS_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Only moves leads forward, never back.</p>
            </div>
          </div>

          {template ? (
            <TemplateVariablesEditor
              placeholders={placeholders}
              mapping={draft.variableMapping}
              onChange={(variableMapping) => setDraft((d) => ({ ...d, variableMapping }))}
            />
          ) : null}

          {template && !headerFormat && detecting ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin" />
              Checking this template&apos;s header with Meta…
            </p>
          ) : null}

          {showMedia ? (
            <HeaderMediaField
              format={headerFormat ?? "UNKNOWN"}
              value={draft.headerMediaUrl}
              previewUrl={mediaPreview}
              canUpload={canUpload}
              required={needsMedia && !template?.bodyComponents.headerMediaUrl}
              onChange={(headerMediaUrl, url) => {
                setDraft((d) => ({ ...d, headerMediaUrl }))
                setMediaPreview(url)
              }}
            />
          ) : null}

          {template ? (
            <div className="space-y-1.5">
              <Label>Preview for {lead.name}</Label>
              <WhatsappPreview
                text={previewForLead(template, draft.variableMapping, lead, agentName, { markEmpty: true })}
                footer={template.bodyComponents.footerText}
                imageUrl={draft.headerMediaUrl ? mediaPreview : headerPreviewUrl(null, template, mediaPreviewUrls)}
                mediaHint={needsMedia ? "Image approved with the template" : null}
              />
            </div>
          ) : null}

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={draft.active} onCheckedChange={(active) => setDraft((d) => ({ ...d, active }))} />
            Available to the sales team
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !draft.templateId || !draft.label.trim()}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            Save message
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
