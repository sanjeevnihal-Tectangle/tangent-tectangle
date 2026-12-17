"use client"

import { ArrowLeft, Loader2, MessageCircle, Send, Settings2 } from "lucide-react"
import Link from "next/link"
import { useMemo, useState, useTransition } from "react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useCan, useWorkspace } from "@/components/workspace/workspace-provider"
import { sendTemplateToLeadsAction } from "@/features/sales/actions"
import { HeaderMediaField, TemplateVariablesEditor, WhatsappPreview } from "@/features/sales/template-variables"
import type { MessageTemplate } from "@/lib/domain/messaging"
import type { Lead, SalesTemplate } from "@/lib/domain/sales"
import { cn } from "@/lib/utils"
import {
  assetIdFromRef,
  defaultVariableMapping,
  previewForLead,
  resolveSalesTemplateAccount,
  salesTemplateProblems,
  templateNeedsMedia,
  templatePlaceholders,
  type WhatsappAccountOption,
} from "@/lib/sales/sales-templates"
import type { LeadSendOutcome } from "@/lib/sales/template-send"

export type { WhatsappAccountOption }

export function SendTemplateDialog({
  open,
  onOpenChange,
  orgSlug,
  leads,
  templates,
  whatsappAccounts,
  salesTemplates = [],
  mediaPreviewUrls = {},
  onSent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  orgSlug: string
  leads: Lead[]
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  /** Messages configured under Sales → WhatsApp templates. */
  salesTemplates?: SalesTemplate[]
  /** `asset:<id>` → URL, for header images of configured messages. */
  mediaPreviewUrls?: Record<string, string>
  onSent?: (outcomes: LeadSendOutcome[]) => void
}) {
  const { user } = useWorkspace()
  const canManage = useCan("sales.manage")
  const approved = useMemo(
    () => templates.filter((t) => t.channel === "whatsapp" && t.status === "approved"),
    [templates]
  )
  const active = useMemo(() => salesTemplates.filter((t) => t.active), [salesTemplates])
  const ready = useMemo(
    () => active.filter((t) => salesTemplateProblems(t, templates, whatsappAccounts).length === 0),
    [active, templates, whatsappAccounts]
  )
  // Executives send what their manager set up; managers may also pick any approved template.
  const [custom, setCustom] = useState(false)
  const useQuick = ready.length > 0 && !custom
  const [quickId, setQuickId] = useState<string>("")
  const [templateId, setTemplateId] = useState<string>("")
  const [accountId, setAccountId] = useState<string>(whatsappAccounts[0]?.id ?? "")
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [headerMediaUrl, setHeaderMediaUrl] = useState("")
  const [outcomes, setOutcomes] = useState<LeadSendOutcome[] | null>(null)
  const [pending, startTransition] = useTransition()

  const quick = useQuick ? (ready.find((t) => t.id === quickId) ?? ready[0] ?? null) : null
  const template = quick
    ? (templates.find((t) => t.id === quick.templateId) ?? null)
    : (approved.find((t) => t.id === templateId) ?? null)
  const placeholders = templatePlaceholders(template)
  const needsMedia = !quick && templateNeedsMedia(template)
  const [manualPreview, setManualPreview] = useState<string | null>(null)
  const sampleImage = (t: MessageTemplate | null) =>
    t && templateNeedsMedia(t) && t.bodyComponents.headerMediaUrl?.startsWith("http") ? t.bodyComponents.headerMediaUrl : null
  const previewImage = quick
    ? quick.headerMediaUrl
      ? assetIdFromRef(quick.headerMediaUrl)
        ? (mediaPreviewUrls[quick.headerMediaUrl] ?? null)
        : quick.headerMediaUrl
      : sampleImage(template)
    : headerMediaUrl
      ? manualPreview
      : sampleImage(template)
  const withPhone = leads.filter((l) => l.phoneE164)
  const sample = withPhone[0] ?? null
  const quickAccount = quick ? resolveSalesTemplateAccount(quick, whatsappAccounts) : null
  const preview =
    template && sample ? previewForLead(template, quick?.variableMapping ?? mapping, sample, user.name, { markEmpty: true }) : null

  function pickTemplate(id: string) {
    setTemplateId(id)
    const next = approved.find((t) => t.id === id)
    setMapping(defaultVariableMapping(templatePlaceholders(next)))
    setHeaderMediaUrl("")
    setManualPreview(null)
    setOutcomes(null)
  }

  function send() {
    if (!template) return
    startTransition(async () => {
      const result = await sendTemplateToLeadsAction(
        orgSlug,
        quick
          ? { leadIds: leads.map((l) => l.id), salesTemplateId: quick.id }
          : {
              leadIds: leads.map((l) => l.id),
              templateId: template.id,
              connectedAccountId: accountId,
              variableMapping: mapping,
              headerMediaUrl: headerMediaUrl || undefined,
            }
      )
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setOutcomes(result.data.outcomes)
      onSent?.(result.data.outcomes)
      const { sent, failed, skipped } = result.data
      const name = quick?.label ?? template.name
      if (failed === 0) toast.success(`Sent “${name}” to ${sent === 1 && leads.length === 1 ? leads[0]!.name : `${sent} leads`}${skipped ? ` (${skipped} without a phone skipped)` : ""}`)
      else toast.warning(`${sent} sent, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}`)
    })
  }

  const noSetup = whatsappAccounts.length === 0 || (ready.length === 0 && (approved.length === 0 || (!canManage && active.length > 0)))
  const settingsHref = `/w/${orgSlug}/sales/templates`
  const recipient =
    leads.length === 1
      ? `${leads[0]!.name}${leads[0]!.phoneE164 ? ` · ${leads[0]!.phoneE164}` : " (no phone number)"}`
      : `${leads.length} selected leads (${withPhone.length} with a phone number)`

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setOutcomes(null)
          setCustom(false)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90svh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageCircle className="size-4 text-success" />
            Send WhatsApp message
          </DialogTitle>
          <DialogDescription>To {recipient}</DialogDescription>
        </DialogHeader>

        {noSetup ? (
          <div className="space-y-2 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            {whatsappAccounts.length === 0 ? <p>No WhatsApp Business number is connected yet.</p> : null}
            {whatsappAccounts.length > 0 && active.length > 0 && ready.length === 0 ? (
              <p>The team&apos;s WhatsApp messages need attention before they can be sent.</p>
            ) : null}
            {approved.length === 0 ? <p>There are no Meta-approved WhatsApp templates yet.</p> : null}
            <p>
              {canManage ? "Set it up under " : "Ask a manager to set it up under "}
              <Link className="text-brand underline-offset-4 hover:underline" href={settingsHref} prefetch={false}>
                Sales → WhatsApp templates
              </Link>
              .
            </p>
          </div>
        ) : outcomes ? (
          <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
            {outcomes.map((o) => (
              <li key={o.leadId} className="flex items-start justify-between gap-3 border-b py-1.5 last:border-0">
                <span className="truncate">{o.leadName}</span>
                <span className="shrink-0 text-right">
                  <Badge variant={o.status === "sent" ? "success" : o.status === "failed" ? "danger" : "muted"}>
                    {o.status}
                  </Badge>
                  {o.error ? <span className="mt-0.5 block max-w-64 text-xs text-muted-foreground">{o.error}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : useQuick ? (
          <div className="space-y-4">
            <div className="space-y-2" role="radiogroup" aria-label="Message">
              {ready.map((t) => {
                const selected = quick?.id === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setQuickId(t.id)}
                    className={cn(
                      "w-full rounded-lg border p-3 text-left transition-colors hover:bg-muted/50",
                      selected && "border-success bg-success-subtle/30"
                    )}
                  >
                    <span className="block text-sm font-medium">{t.label}</span>
                    {t.description ? <span className="block text-xs text-muted-foreground">{t.description}</span> : null}
                  </button>
                )
              })}
            </div>
            {preview ? (
              <div className="space-y-1.5">
                <Label>
                  {sample?.name} will get{quickAccount ? <span className="font-normal text-muted-foreground"> · from {quickAccount.displayName}</span> : null}
                </Label>
                <WhatsappPreview text={preview} footer={template?.bodyComponents.footerText} imageUrl={previewImage} />
              </div>
            ) : null}
            {canManage ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {approved.length ? (
                  <button type="button" className="text-muted-foreground underline-offset-4 hover:underline" onClick={() => setCustom(true)}>
                    Use a different approved template
                  </button>
                ) : null}
                <Link className="inline-flex items-center gap-1 text-muted-foreground underline-offset-4 hover:underline" href={settingsHref} prefetch={false}>
                  <Settings2 className="size-3" />
                  Manage the team&apos;s messages
                </Link>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4">
            {ready.length > 0 ? (
              <button type="button" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline" onClick={() => setCustom(false)}>
                <ArrowLeft className="size-3" />
                Back to the team&apos;s messages
              </button>
            ) : (
              <p className="text-xs text-muted-foreground">
                Tip: set up ready-to-send messages under{" "}
                <Link className="text-brand underline-offset-4 hover:underline" href={settingsHref} prefetch={false}>
                  Sales → WhatsApp templates
                </Link>{" "}
                so the team can send them in one click.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Template</Label>
                <Select value={templateId} onValueChange={pickTemplate}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Pick an approved template" />
                  </SelectTrigger>
                  <SelectContent>
                    {approved.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name} · {t.language}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>From number</Label>
                <Select value={accountId} onValueChange={setAccountId}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="WhatsApp number" />
                  </SelectTrigger>
                  <SelectContent>
                    {whatsappAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {template ? <TemplateVariablesEditor placeholders={placeholders} mapping={mapping} onChange={setMapping} /> : null}

            {template && (needsMedia || !template.bodyComponents.headerFormat) ? (
              <HeaderMediaField
                format={template.bodyComponents.headerFormat ?? "UNKNOWN"}
                value={headerMediaUrl}
                previewUrl={manualPreview}
                canUpload={canManage}
                required={needsMedia && !template.bodyComponents.headerMediaUrl}
                onChange={(value, url) => {
                  setHeaderMediaUrl(value)
                  setManualPreview(url)
                }}
              />
            ) : null}

            {preview ? (
              <div className="space-y-1.5">
                <Label>Preview for {sample?.name}</Label>
                <WhatsappPreview text={preview} footer={template?.bodyComponents.footerText} imageUrl={previewImage} />
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter>
          {outcomes ? (
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                onClick={send}
                disabled={pending || noSetup || !template || (!quick && !accountId) || withPhone.length === 0}
              >
                {pending ? <Loader2 className="animate-spin" /> : <Send />}
                {leads.length === 1 ? "Send on WhatsApp" : `Send to ${withPhone.length} lead${withPhone.length === 1 ? "" : "s"}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
