"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"

import type { Permission } from "@/lib/auth/permissions"
import { CHANNEL_PROVIDER, type MessageTemplate } from "@/lib/domain/messaging"
import {
  applyLeadStatus,
  CALL_DIRECTIONS,
  CALL_OUTCOME_LABELS,
  CALL_OUTCOMES,
  emptyLead,
  LEAD_SOURCES,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type Lead,
  type LeadActivity,
  type LeadNote,
  type LeadSource,
  type LeadStatus,
  salesTemplateSchema,
  shouldAdvanceStatus,
  type SalesTemplate,
} from "@/lib/domain/sales"
import { loadAccessToken } from "@/lib/integrations/credentials"
// Keep this before broadcast-send: email.ts ↔ adapters.ts form an import cycle that crashes
// ("RESEND_SCOPES before initialization") when email.ts is evaluated before the gateway.
import { IntegrationError } from "@/lib/integrations/gateway"
import { listMetaMessageTemplates, resolveWhatsappAccountIds } from "@/lib/integrations/whatsapp"
import { sendTemplateToSingleContact } from "@/lib/messaging/broadcast-send"
import { normalizePhoneE164 } from "@/lib/messaging/phone"
import {
  buildLeadsFromTable,
  createdSummary,
  importLeads,
  LEAD_IMPORT_FIELDS,
  type LeadImportField,
} from "@/lib/sales/intake"
import {
  ASSET_REF_PREFIX,
  assetIdFromRef,
  resolveSalesTemplateAccount,
  WHATSAPP_HEADER_IMAGE_MAX_BYTES,
  WHATSAPP_HEADER_IMAGE_TYPES,
  SALES_TEMPLATE_PROBLEM_LABELS,
  salesTemplateProblems,
  templateNeedsMedia,
  templatePlaceholders,
} from "@/lib/sales/sales-templates"
import { resolveLeadPages, syncMetaLeads, type MetaLeadSyncResult } from "@/lib/sales/meta-sync"
import { sendTemplateToLeads, type LeadSendOutcome } from "@/lib/sales/template-send"
import { resolveWorkspace } from "@/lib/workspace/server"

export type SalesResult<T> = { ok: true; data: T } | { ok: false; error: string }

const MIGRATION_HINT =
  "Sales tables are missing. Run supabase/migrations/20261216000100_sales_role.sql and 20261216000200_sales_leads.sql in the Supabase SQL Editor."

async function gate(workspace: string, permission: Permission) {
  const resolved = await resolveWorkspace(workspace)
  if (!resolved.context.permissions.includes(permission)) {
    return {
      ok: false as const,
      error:
        permission === "sales.manage"
          ? "Only sales managers (Owner, Admin, Marketer) can do this."
          : "Your role cannot work sales leads.",
    }
  }
  return { ok: true as const, ...resolved }
}

function revalidateSales(slug: string, leadId?: string) {
  revalidatePath(`/w/${slug}/sales`)
  revalidatePath(`/w/${slug}/sales/leads`)
  if (leadId) revalidatePath(`/w/${slug}/sales/leads/${leadId}`)
}

function failure(error: unknown): { ok: false; error: string } {
  if (error instanceof IntegrationError) return { ok: false, error: error.message }
  const message = error instanceof Error ? error.message : String(error)
  if (/leads|lead_notes|lead_activities/.test(message) && /does not exist|schema cache|Could not find/.test(message)) {
    return { ok: false, error: MIGRATION_HINT }
  }
  return { ok: false, error: message }
}

// ---------------------------------------------------------------------------
// Create / edit
// ---------------------------------------------------------------------------

const leadInputSchema = z.object({
  name: z.string().trim().max(160),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().max(200).optional().default(""),
  company: z.string().trim().max(160).optional().default(""),
  source: z.enum(LEAD_SOURCES),
  campaignName: z.string().trim().max(200).optional().default(""),
  productInterest: z.string().trim().max(200).optional().default(""),
  assignedTo: z.string().nullable().optional(),
  /** Inbound call being logged as this lead is created. */
  inboundCall: z
    .object({
      durationSeconds: z.number().int().min(0).max(86_400).nullable(),
      notes: z.string().trim().max(20_000),
    })
    .nullable()
    .optional(),
})
export type LeadInput = z.input<typeof leadInputSchema>

function contactFields(input: { phone: string; email: string }):
  | { ok: true; phoneE164: string | null; email: string | null }
  | { ok: false; error: string } {
  let phoneE164: string | null = null
  if (input.phone) {
    const phone = normalizePhoneE164(input.phone)
    if (!phone.ok) return { ok: false, error: phone.error }
    phoneE164 = phone.e164
  }
  const email = input.email ? input.email.toLowerCase() : null
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "Enter a valid email." }
  if (!phoneE164 && !email) return { ok: false, error: "Add a phone number or an email." }
  return { ok: true, phoneE164, email }
}

export async function createLeadAction(workspace: string, raw: LeadInput): Promise<SalesResult<Lead>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  const parsed = leadInputSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid lead" }
  const input = parsed.data
  const fields = contactFields(input)
  if (!fields.ok) return fields

  try {
    const { context, repository } = g
    const now = new Date().toISOString()
    const isCall = Boolean(input.inboundCall)
    const lead: Lead = {
      ...emptyLead(crypto.randomUUID(), now),
      name: input.name || fields.email || fields.phoneE164 || "Lead",
      phoneE164: fields.phoneE164,
      email: fields.email,
      company: input.company || null,
      source: isCall ? "inbound_call" : input.source,
      status: isCall ? "contacted" : "new",
      campaignName: input.campaignName || null,
      productInterest: input.productInterest || null,
      assignedTo: input.assignedTo ?? (isCall ? context.user.id : null),
      lastContactedAt: isCall ? now : null,
    }

    // Repeat callers: point at the existing lead instead of creating a duplicate.
    if (lead.phoneE164) {
      const existing = await repository.findExistingLeadKeys({ metaLeadIds: [], phones: [lead.phoneE164] })
      if (existing.phones.has(lead.phoneE164)) {
        const match = (await repository.listLeads()).find((l) => l.phoneE164 === lead.phoneE164)
        if (match) {
          return { ok: false, error: `A lead with this phone already exists: ${match.name}. Open it from the leads list.` }
        }
      }
    }

    const saved = await repository.saveLead(lead)
    const activities: Parameters<typeof repository.addLeadActivities>[0] = [
      { leadId: saved.id, kind: "created", summary: createdSummary(saved), actorName: context.user.name },
    ]
    if (input.inboundCall) {
      activities.push({
        leadId: saved.id,
        kind: "call",
        callDirection: "inbound",
        callOutcome: "connected",
        durationSeconds: input.inboundCall.durationSeconds,
        summary: "Inbound call from a prospective customer",
        actorName: context.user.name,
      })
    }
    await repository.addLeadActivities(activities)
    if (input.inboundCall?.notes) {
      await repository.saveLeadNote({
        id: crypto.randomUUID(),
        leadId: saved.id,
        body: input.inboundCall.notes,
        authorName: context.user.name,
      })
    }
    revalidateSales(workspace)
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

export async function updateLeadDetailsAction(
  workspace: string,
  leadId: string,
  raw: { name: string; phone: string; email: string; company: string; campaignName: string; productInterest: string }
): Promise<SalesResult<Lead>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  const fields = contactFields({ phone: raw.phone.trim(), email: raw.email.trim() })
  if (!fields.ok) return fields
  try {
    const lead = await g.repository.getLead(leadId)
    if (!lead) return { ok: false, error: "Lead not found." }
    const saved = await g.repository.saveLead({
      ...lead,
      name: raw.name.trim().slice(0, 160) || lead.name,
      phoneE164: fields.phoneE164,
      email: fields.email,
      company: raw.company.trim() || null,
      campaignName: raw.campaignName.trim() || null,
      productInterest: raw.productInterest.trim() || null,
    })
    revalidateSales(workspace, leadId)
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

// ---------------------------------------------------------------------------
// Status, assignment, follow-ups (single or bulk)
// ---------------------------------------------------------------------------

export async function setLeadStatusAction(
  workspace: string,
  leadIds: string[],
  status: LeadStatus,
  lostReason?: string
): Promise<SalesResult<Lead[]>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  if (!(LEAD_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Unknown status." }
  try {
    const now = new Date().toISOString()
    const all = await g.repository.listLeads()
    const targets = all.filter((l) => leadIds.includes(l.id))
    const saved: Lead[] = []
    const activities: Parameters<typeof g.repository.addLeadActivities>[0] = []
    for (const lead of targets) {
      if (lead.status === status) {
        saved.push(lead)
        continue
      }
      saved.push(await g.repository.saveLead(applyLeadStatus(lead, status, now, lostReason)))
      activities.push({
        leadId: lead.id,
        kind: "status_change",
        summary: `Status: ${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[status]}${
          status === "lost" && lostReason?.trim() ? ` (${lostReason.trim()})` : ""
        }`,
        metadata: { from: lead.status, to: status },
        actorName: g.context.user.name,
      })
    }
    await g.repository.addLeadActivities(activities)
    revalidateSales(workspace, leadIds.length === 1 ? leadIds[0] : undefined)
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

export async function assignLeadsAction(
  workspace: string,
  leadIds: string[],
  assigneeUserId: string | null
): Promise<SalesResult<Lead[]>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) {
    // Executives may claim a lead for themselves.
    const self = await gate(workspace, "sales.work")
    if (!self.ok || assigneeUserId !== self.context.user.id) return g
    return assignWith(self, workspace, leadIds, assigneeUserId)
  }
  return assignWith(g, workspace, leadIds, assigneeUserId)
}

async function assignWith(
  g: Extract<Awaited<ReturnType<typeof gate>>, { ok: true }>,
  workspace: string,
  leadIds: string[],
  assigneeUserId: string | null
): Promise<SalesResult<Lead[]>> {
  try {
    const assignees = await g.repository.listSalesAssignees()
    const assignee = assigneeUserId ? assignees.find((a) => a.userId === assigneeUserId) : null
    if (assigneeUserId && !assignee) return { ok: false, error: "That person is not a member of this workspace." }
    const all = await g.repository.listLeads()
    const saved: Lead[] = []
    const activities: Parameters<typeof g.repository.addLeadActivities>[0] = []
    for (const lead of all.filter((l) => leadIds.includes(l.id))) {
      if (lead.assignedTo === assigneeUserId) {
        saved.push(lead)
        continue
      }
      saved.push(await g.repository.saveLead({ ...lead, assignedTo: assigneeUserId }))
      activities.push({
        leadId: lead.id,
        kind: "assignment",
        summary: assignee ? `Assigned to ${assignee.name}` : "Unassigned",
        metadata: { assignedTo: assigneeUserId },
        actorName: g.context.user.name,
      })
    }
    await g.repository.addLeadActivities(activities)
    revalidateSales(workspace, leadIds.length === 1 ? leadIds[0] : undefined)
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

export async function setFollowUpAction(
  workspace: string,
  leadId: string,
  nextFollowUpAt: string | null
): Promise<SalesResult<Lead>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  if (nextFollowUpAt && Number.isNaN(new Date(nextFollowUpAt).getTime())) {
    return { ok: false, error: "Pick a valid date and time." }
  }
  try {
    const lead = await g.repository.getLead(leadId)
    if (!lead) return { ok: false, error: "Lead not found." }
    const iso = nextFollowUpAt ? new Date(nextFollowUpAt).toISOString() : null
    const saved = await g.repository.saveLead({ ...lead, nextFollowUpAt: iso })
    await g.repository.addLeadActivities([
      {
        leadId,
        kind: "follow_up",
        summary: iso ? `Follow-up scheduled for ${iso}` : "Follow-up cleared",
        metadata: { nextFollowUpAt: iso },
        actorName: g.context.user.name,
      },
    ])
    revalidateSales(workspace, leadId)
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

export async function deleteLeadsAction(workspace: string, leadIds: string[]): Promise<SalesResult<number>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  try {
    for (const id of leadIds) await g.repository.deleteLead(id)
    revalidateSales(workspace)
    return { ok: true, data: leadIds.length }
  } catch (error) {
    return failure(error)
  }
}

// ---------------------------------------------------------------------------
// Call workspace: call log + live notes
// ---------------------------------------------------------------------------

const callLogSchema = z.object({
  outcome: z.enum(CALL_OUTCOMES),
  direction: z.enum(CALL_DIRECTIONS),
  durationSeconds: z.number().int().min(0).max(86_400).nullable(),
  summary: z.string().trim().max(2000),
  nextStatus: z.enum(LEAD_STATUSES).nullable(),
  nextFollowUpAt: z.string().nullable(),
})

export async function logCallAction(
  workspace: string,
  leadId: string,
  raw: z.input<typeof callLogSchema>
): Promise<SalesResult<{ lead: Lead; activities: LeadActivity[] }>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  const parsed = callLogSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid call log" }
  const input = parsed.data
  try {
    const lead = await g.repository.getLead(leadId)
    if (!lead) return { ok: false, error: "Lead not found." }
    const now = new Date().toISOString()
    let next: Lead = { ...lead, lastContactedAt: now }
    // A first conversation moves a new lead forward automatically.
    const targetStatus =
      input.nextStatus ?? (lead.status === "new" && input.outcome === "connected" ? "contacted" : null)
    if (targetStatus && targetStatus !== lead.status) next = applyLeadStatus(next, targetStatus, now)
    if (input.nextFollowUpAt !== null) {
      const date = new Date(input.nextFollowUpAt)
      if (Number.isNaN(date.getTime())) return { ok: false, error: "Pick a valid follow-up time." }
      next.nextFollowUpAt = date.toISOString()
    }
    if (!(targetStatus === "won" || targetStatus === "lost") && input.nextFollowUpAt === null && lead.nextFollowUpAt && lead.nextFollowUpAt <= now) {
      // The due follow-up was this call.
      next.nextFollowUpAt = null
    }
    const saved = await g.repository.saveLead(next)

    const entries: Parameters<typeof g.repository.addLeadActivities>[0] = [
      {
        leadId,
        kind: "call",
        callOutcome: input.outcome,
        callDirection: input.direction,
        durationSeconds: input.durationSeconds,
        summary: input.summary || CALL_OUTCOME_LABELS[input.outcome],
        actorName: g.context.user.name,
      },
    ]
    if (targetStatus && targetStatus !== lead.status) {
      entries.push({
        leadId,
        kind: "status_change",
        summary: `Status: ${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[targetStatus]}`,
        metadata: { from: lead.status, to: targetStatus },
        actorName: g.context.user.name,
      })
    }
    if (saved.nextFollowUpAt && saved.nextFollowUpAt !== lead.nextFollowUpAt) {
      entries.push({
        leadId,
        kind: "follow_up",
        summary: `Follow-up scheduled for ${saved.nextFollowUpAt}`,
        metadata: { nextFollowUpAt: saved.nextFollowUpAt },
        actorName: g.context.user.name,
      })
    }
    const activities = await g.repository.addLeadActivities(entries)
    revalidateSales(workspace, leadId)
    return { ok: true, data: { lead: saved, activities } }
  } catch (error) {
    return failure(error)
  }
}

/** Autosave target for the live notes editor (same note id while typing). */
export async function saveLeadNoteAction(
  workspace: string,
  input: { id: string; leadId: string; body: string }
): Promise<SalesResult<LeadNote>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  if (input.body.length > 20_000) return { ok: false, error: "Notes are limited to 20,000 characters." }
  try {
    const note = await g.repository.saveLeadNote({
      id: input.id,
      leadId: input.leadId,
      body: input.body,
      authorName: g.context.user.name,
    })
    return { ok: true, data: note }
  } catch (error) {
    return failure(error)
  }
}

export async function deleteLeadNoteAction(workspace: string, noteId: string): Promise<SalesResult<null>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  try {
    await g.repository.deleteLeadNote(noteId)
    return { ok: true, data: null }
  } catch (error) {
    return failure(error)
  }
}

// ---------------------------------------------------------------------------
// Intake: CSV + Meta Lead Ads
// ---------------------------------------------------------------------------

export interface ImportLeadsTableInput {
  headers: string[]
  rows: string[][]
  mapping: LeadImportField[]
  defaultSource?: LeadSource | null
}

const MAX_IMPORT_ROWS = 10_000

/** Import a sheet the browser already parsed and the user confirmed the columns for. */
export async function importLeadsTableAction(
  workspace: string,
  input: ImportLeadsTableInput
): Promise<SalesResult<{ created: number; skipped: number; errors: { row: number; message: string }[] }>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  const { headers, rows, mapping } = input
  if (!Array.isArray(headers) || !Array.isArray(rows) || !Array.isArray(mapping) || mapping.length !== headers.length) {
    return { ok: false, error: "The sheet couldn't be read. Choose the file again." }
  }
  if (mapping.some((field) => !(LEAD_IMPORT_FIELDS as readonly string[]).includes(field))) {
    return { ok: false, error: "Unknown column mapping." }
  }
  if (!mapping.includes("phone") && !mapping.includes("email")) {
    return { ok: false, error: "Pick which column has the phone number or email." }
  }
  if (rows.length === 0) return { ok: false, error: "The sheet has no rows under the header." }
  if (rows.length > MAX_IMPORT_ROWS) {
    return { ok: false, error: `That's ${rows.length.toLocaleString()} rows — import at most ${MAX_IMPORT_ROWS.toLocaleString()} at a time.` }
  }
  const defaultSource =
    input.defaultSource && (LEAD_SOURCES as readonly string[]).includes(input.defaultSource) ? input.defaultSource : undefined
  try {
    const { leads, errors } = buildLeadsFromTable({
      headers: headers.map(String),
      rows: rows.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").slice(0, 4000)) : [])),
      mapping,
      defaultSource,
      now: new Date().toISOString(),
    })
    const result = await importLeads(g.repository, leads, {
      byPhone: true,
      actorName: g.context.user.name,
      summary: createdSummary,
    })
    revalidateSales(workspace)
    return { ok: true, data: { created: result.created.length, skipped: result.skipped, errors: errors.slice(0, 50) } }
  } catch (error) {
    return failure(error)
  }
}

export async function syncMetaLeadsAction(workspace: string): Promise<SalesResult<MetaLeadSyncResult>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  try {
    const accounts = (await g.repository.listConnectedAccounts()).filter((a) =>
      ["facebook", "instagram", "meta_ads"].includes(a.provider)
    )
    if (accounts.length === 0) {
      return {
        ok: false,
        error:
          "No Meta connection found. Connect your Facebook Page (or the Instagram account linked to it) in Integrations, with the leads_retrieval permission.",
      }
    }
    const organizationId = g.context.workspace.id
    const { pages, errors } = await resolveLeadPages(accounts, (id) =>
      loadAccessToken({ organizationId, connectedAccountId: id })
    )
    if (pages.length === 0) {
      return { ok: false, error: errors[0] ?? "None of the Meta connections can reach a Facebook Page." }
    }
    const result = await syncMetaLeads({ repository: g.repository, pages, actorName: g.context.user.name })
    result.errors.unshift(...errors)
    revalidateSales(workspace)
    return { ok: true, data: result }
  } catch (error) {
    return failure(error)
  }
}

// ---------------------------------------------------------------------------
// WhatsApp templates (one lead or many)
// ---------------------------------------------------------------------------

const sendSchema = z.object({
  leadIds: z.array(z.string().min(1)).min(1, "Select at least one lead").max(500, "Send to at most 500 leads at once"),
  /** A message configured under Sales → WhatsApp templates (fills everything below). */
  salesTemplateId: z.string().min(1).optional(),
  templateId: z.string().min(1).optional(),
  connectedAccountId: z.string().min(1).optional(),
  variableMapping: z.record(z.string(), z.string()).default({}),
  headerMediaUrl: z.string().trim().max(2000).optional(),
})

export async function sendTemplateToLeadsAction(
  workspace: string,
  raw: z.input<typeof sendSchema>
): Promise<SalesResult<{ sent: number; failed: number; skipped: number; outcomes: LeadSendOutcome[] }>> {
  const g = await gate(workspace, "sales.work")
  if (!g.ok) return g
  const parsed = sendSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid send" }
  const input = parsed.data
  try {
    const { repository, context } = g
    const [templates, allAccounts] = await Promise.all([
      repository.listMessageTemplates(),
      repository.listConnectedAccounts(),
    ])
    const whatsappAccounts = allAccounts.filter((a) => a.provider === CHANNEL_PROVIDER.whatsapp)

    let quick: SalesTemplate | null = null
    let templateId = input.templateId
    let accountId = input.connectedAccountId
    let variableMapping = input.variableMapping
    let headerMediaUrl = input.headerMediaUrl
    if (input.salesTemplateId) {
      quick = (await repository.listSalesTemplates()).find((t) => t.id === input.salesTemplateId && t.active) ?? null
      if (!quick) return { ok: false, error: "That message is no longer available. Refresh and pick another." }
      const problems = salesTemplateProblems(
        quick,
        templates,
        whatsappAccounts.map((a) => ({ id: a.id, displayName: a.displayName }))
      )
      if (problems.length) return { ok: false, error: `${SALES_TEMPLATE_PROBLEM_LABELS[problems[0]!]}. Ask a manager to fix it under Sales → WhatsApp templates.` }
      templateId = quick.templateId
      accountId = resolveSalesTemplateAccount(quick, whatsappAccounts)?.id
      variableMapping = quick.variableMapping
      headerMediaUrl = quick.headerMediaUrl ?? undefined
    } else if (!context.permissions.includes("sales.manage") && (await repository.listSalesTemplates()).some((t) => t.active)) {
      // Executives send the messages their manager set up.
      return { ok: false, error: "Pick one of the team's WhatsApp messages." }
    }

    // Images uploaded to the Asset Library are private: sign a fresh URL for Meta to download.
    const assetId = assetIdFromRef(headerMediaUrl)
    if (assetId) {
      headerMediaUrl = (await repository.resolveAssetUrls([assetId]))[assetId]
      if (!headerMediaUrl) return { ok: false, error: "The header image was deleted from the Asset Library. Pick another image." }
    }

    const template = templates.find((t) => t.id === templateId)
    if (!template) return { ok: false, error: "Pick a template." }
    if (template.channel !== "whatsapp") return { ok: false, error: "Pick a WhatsApp template." }
    if (template.status !== "approved") {
      return { ok: false, error: "Only Meta-approved templates can be sent to leads (outside the 24h window)." }
    }
    const account = whatsappAccounts.find((a) => a.id === accountId)
    if (!account) return { ok: false, error: "Pick a connected WhatsApp Business number." }
    const wanted = new Set(input.leadIds)
    const leads = (await repository.listLeads()).filter((l) => wanted.has(l.id))
    if (leads.length === 0) return { ok: false, error: "Those leads no longer exist." }

    const result = await sendTemplateToLeads({
      repository,
      leads,
      template,
      connectedAccountId: account.id,
      variableMapping,
      actorName: context.user.name,
      label: quick?.label,
      sendOne: ({ contact, bodyParameters, bodyParameterNames }) =>
        sendTemplateToSingleContact({
          organizationId: context.workspace.id,
          channel: "whatsapp",
          connectedAccountId: account.id,
          accountProvider: account.provider,
          accountExternalId: account.externalAccountId,
          template,
          contact,
          bodyParameters,
          bodyParameterNames,
          headerMediaUrl:
            templateNeedsMedia(template) || !template.bodyComponents.headerFormat
              ? headerMediaUrl || template.bodyComponents.headerMediaUrl
              : undefined,
        }),
    })

    // Reaching out counts as contact; configured messages may also move the lead along.
    const now = new Date().toISOString()
    const sentIds = new Set(result.outcomes.filter((o) => o.status === "sent").map((o) => o.leadId))
    const statusEntries: Parameters<typeof repository.addLeadActivities>[0] = []
    for (const lead of leads) {
      if (!sentIds.has(lead.id)) continue
      let next: Lead = lead.lastContactedAt ? lead : { ...lead, lastContactedAt: now }
      const target = quick?.moveToStatus
      if (target && shouldAdvanceStatus(lead.status, target)) {
        next = applyLeadStatus(next, target, now)
        statusEntries.push({
          leadId: lead.id,
          kind: "status_change",
          summary: `Status: ${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[target]} (after “${quick!.label}”)`,
          metadata: { from: lead.status, to: target, salesTemplateId: quick!.id },
          actorName: context.user.name,
        })
      }
      if (next !== lead) await repository.saveLead(next)
    }
    if (statusEntries.length) await repository.addLeadActivities(statusEntries)
    await repository.recordUsage("messaging_sends_monthly", result.sent, { via: "sales", templateId: template.id }).catch(() => undefined)
    revalidateSales(workspace, leads.length === 1 ? leads[0]!.id : undefined)
    return { ok: true, data: result }
  } catch (error) {
    return failure(error)
  }
}

// ---------------------------------------------------------------------------
// Sales → WhatsApp templates (configured quick messages)
// ---------------------------------------------------------------------------

const salesTemplateInput = salesTemplateSchema.omit({ updatedAt: true, sortOrder: true }).extend({
  id: z.string().min(1).optional(),
})

export async function saveSalesTemplateAction(
  workspace: string,
  raw: z.input<typeof salesTemplateInput>
): Promise<SalesResult<SalesTemplate>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  const parsed = salesTemplateInput.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the message settings." }
  const input = parsed.data
  try {
    const { repository } = g
    if (!(await repository.salesTemplatesReady())) {
      return {
        ok: false,
        error: "Run supabase/migrations/20261217000100_sales_message_templates.sql in Supabase, then save again.",
      }
    }
    const [templates, accounts, existing] = await Promise.all([
      repository.listMessageTemplates(),
      repository.listConnectedAccounts(),
      repository.listSalesTemplates(),
    ])
    const template = templates.find((t) => t.id === input.templateId)
    if (!template || template.channel !== "whatsapp") return { ok: false, error: "Pick a WhatsApp template." }
    if (template.status !== "approved") return { ok: false, error: "That template isn't approved by Meta yet." }
    if (input.connectedAccountId) {
      const account = accounts.find((a) => a.id === input.connectedAccountId)
      if (!account || account.provider !== CHANNEL_PROVIDER.whatsapp) return { ok: false, error: "Pick a connected WhatsApp number." }
    }
    const placeholders = templatePlaceholders(template)
    const variableMapping = Object.fromEntries(placeholders.map((p) => [p, input.variableMapping[p] ?? ""]))
    if (placeholders.some((p) => !variableMapping[p])) return { ok: false, error: "Choose what fills every variable." }
    if (placeholders.some((p) => variableMapping[p] === "literal:")) return { ok: false, error: "Type the fixed text for every variable set to fixed text." }
    // Unknown header format (synced before Tangent stored it): keep whatever media was given.
    const mayHaveMedia = templateNeedsMedia(template) || !template.bodyComponents.headerFormat
    const headerMediaUrl = mayHaveMedia ? input.headerMediaUrl?.trim() || null : null
    const assetId = assetIdFromRef(headerMediaUrl)
    if (assetId && !(await repository.resolveAssetUrls([assetId]))[assetId]) {
      return { ok: false, error: "That image is no longer in the Asset Library. Upload it again." }
    }
    if (headerMediaUrl && !assetId && !/^https:\/\//i.test(headerMediaUrl)) {
      return { ok: false, error: "The header link must start with https:// so WhatsApp can download it." }
    }
    if (templateNeedsMedia(template) && !headerMediaUrl && !template.bodyComponents.headerMediaUrl) {
      return { ok: false, error: `This template has a ${template.bodyComponents.headerFormat?.toLowerCase()} header: add the ${template.bodyComponents.headerFormat === "IMAGE" ? "image" : "file link"}.` }
    }

    const current = input.id ? existing.find((t) => t.id === input.id) : undefined
    const saved = await repository.saveSalesTemplate({
      id: current?.id ?? crypto.randomUUID(),
      label: input.label,
      description: input.description?.trim() || null,
      templateId: template.id,
      connectedAccountId: input.connectedAccountId,
      variableMapping,
      headerMediaUrl,
      moveToStatus: input.moveToStatus,
      sortOrder: current?.sortOrder ?? existing.reduce((max, t) => Math.max(max, t.sortOrder + 1), 0),
      active: input.active,
      updatedAt: new Date().toISOString(),
    })
    revalidatePath(`/w/${workspace}/sales`, "layout")
    return { ok: true, data: saved }
  } catch (error) {
    return failure(error)
  }
}

export async function deleteSalesTemplateAction(workspace: string, id: string): Promise<SalesResult<null>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  try {
    await g.repository.deleteSalesTemplate(id)
    revalidatePath(`/w/${workspace}/sales`, "layout")
    return { ok: true, data: null }
  } catch (error) {
    return failure(error)
  }
}

/** Swap a configured message with its neighbour in the list. */
export async function moveSalesTemplateAction(
  workspace: string,
  id: string,
  direction: "up" | "down"
): Promise<SalesResult<null>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  try {
    const list = await g.repository.listSalesTemplates()
    const index = list.findIndex((t) => t.id === id)
    const other = list[direction === "up" ? index - 1 : index + 1]
    if (index < 0 || !other) return { ok: true, data: null }
    const current = list[index]!
    await g.repository.saveSalesTemplate({ ...current, sortOrder: other.sortOrder === current.sortOrder ? other.sortOrder + (direction === "up" ? -1 : 1) : other.sortOrder })
    await g.repository.saveSalesTemplate({ ...other, sortOrder: current.sortOrder })
    revalidatePath(`/w/${workspace}/sales`, "layout")
    return { ok: true, data: null }
  } catch (error) {
    return failure(error)
  }
}

/** Upload the image a configured message sends as its WhatsApp header (kept in the Asset Library). */
export async function uploadSalesTemplateImageAction(
  workspace: string,
  formData: FormData
): Promise<SalesResult<{ ref: string; url: string | null; name: string }>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  const file = formData.get("file")
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an image." }
  if (!(WHATSAPP_HEADER_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return { ok: false, error: "WhatsApp header images must be JPG or PNG." }
  }
  if (file.size > WHATSAPP_HEADER_IMAGE_MAX_BYTES) return { ok: false, error: "WhatsApp header images can be at most 5 MB." }
  try {
    const asset = await g.repository.uploadAsset({
      name: file.name.slice(0, 200) || "whatsapp-header",
      mimeType: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
      width: null,
      height: null,
      tags: ["whatsapp", "sales"],
      source: "upload",
      generation: null,
    })
    return { ok: true, data: { ref: `${ASSET_REF_PREFIX}${asset.id}`, url: asset.url, name: asset.name } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/row-level security|not authorized|permission/i.test(message)) {
      return { ok: false, error: "Your role can't upload to the Asset Library. Paste a public image link instead, or ask an owner." }
    }
    return failure(error)
  }
}

/**
 * Templates synced before Tangent stored header types don't say whether they have an
 * image header. Ask Meta (via each connected WhatsApp number) and save what it reports.
 */
export async function detectTemplateHeadersAction(workspace: string): Promise<SalesResult<MessageTemplate[]>> {
  const g = await gate(workspace, "sales.manage")
  if (!g.ok) return g
  try {
    const { repository, context } = g
    const [templates, accounts] = await Promise.all([repository.listMessageTemplates(), repository.listConnectedAccounts()])
    const unknown = templates.filter((t) => t.channel === "whatsapp" && !t.bodyComponents.headerFormat)
    if (unknown.length === 0) return { ok: true, data: templates }
    const formats = new Map<string, { format: NonNullable<MessageTemplate["bodyComponents"]["headerFormat"]>; example?: string }>()
    for (const account of accounts.filter((a) => a.provider === CHANNEL_PROVIDER.whatsapp)) {
      const token = await loadAccessToken({ organizationId: context.workspace.id, connectedAccountId: account.id }).catch(() => null)
      if (!token) continue
      const { wabaId } = await resolveWhatsappAccountIds(token, account.externalAccountId)
      for (const remote of await listMetaMessageTemplates(token, wabaId)) {
        const header = remote.components?.find((c) => c.type === "HEADER")
        const format = (header?.format?.toUpperCase() ?? "NONE") as string
        const known = ["TEXT", "IMAGE", "VIDEO", "DOCUMENT", "LOCATION"].includes(format)
        if (!known) continue
        const example = header?.example?.header_url?.[0] ?? header?.example?.header_handle?.[0]
        formats.set(`${remote.name}|${remote.language}`, {
          format: format as NonNullable<MessageTemplate["bodyComponents"]["headerFormat"]>,
          example: example?.startsWith("http") ? example : undefined,
        })
      }
    }
    const updated = new Map<string, MessageTemplate>()
    for (const template of unknown) {
      const found = formats.get(`${template.name}|${template.language}`)
      if (!found) continue
      updated.set(
        template.id,
        await repository.saveMessageTemplate({
          ...template,
          bodyComponents: {
            ...template.bodyComponents,
            headerFormat: found.format,
            headerMediaUrl: template.bodyComponents.headerMediaUrl ?? found.example,
          },
        })
      )
    }
    if (updated.size) revalidatePath(`/w/${workspace}/sales`, "layout")
    return { ok: true, data: templates.map((t) => updated.get(t.id) ?? t) }
  } catch (error) {
    return failure(error)
  }
}
