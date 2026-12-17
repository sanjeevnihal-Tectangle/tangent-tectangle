import { z } from "zod"

export const LEAD_SOURCES = [
  "meta_lead_ad",
  "manual",
  "inbound_call",
  "csv_import",
  "campaign",
  "other",
] as const
export type LeadSource = (typeof LEAD_SOURCES)[number]

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  meta_lead_ad: "Meta lead ad",
  manual: "Added manually",
  inbound_call: "Inbound call",
  csv_import: "CSV import",
  campaign: "Other campaign",
  other: "Other",
}

/** Pipeline order: new → contacted → follow-up → interested → demo → won | lost. */
export const LEAD_STATUSES = [
  "new",
  "contacted",
  "follow_up",
  "interested",
  "demo_scheduled",
  "won",
  "lost",
] as const
export type LeadStatus = (typeof LEAD_STATUSES)[number]

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  follow_up: "Follow-up",
  interested: "Interested",
  demo_scheduled: "Demo scheduled",
  won: "Converted",
  lost: "Lost",
}

/** Statuses that are still being worked (not closed). */
export const OPEN_LEAD_STATUSES: readonly LeadStatus[] = [
  "new",
  "contacted",
  "follow_up",
  "interested",
  "demo_scheduled",
]

export const LEAD_ACTIVITY_KINDS = [
  "created",
  "call",
  "status_change",
  "note",
  "whatsapp_template",
  "assignment",
  "follow_up",
] as const
export type LeadActivityKind = (typeof LEAD_ACTIVITY_KINDS)[number]

export const CALL_OUTCOMES = [
  "connected",
  "no_answer",
  "busy",
  "call_back_later",
  "not_interested",
  "wrong_number",
  "voicemail",
] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  connected: "Connected",
  no_answer: "No answer",
  busy: "Busy",
  call_back_later: "Call back later",
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  voicemail: "Voicemail",
}

export const CALL_DIRECTIONS = ["outbound", "inbound"] as const
export type CallDirection = (typeof CALL_DIRECTIONS)[number]

export const leadSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().max(160),
  phoneE164: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/, "Use E.164, e.g. +919876543210")
    .nullable(),
  email: z.email("Enter a valid email").nullable(),
  company: z.string().trim().max(160).nullable(),
  source: z.enum(LEAD_SOURCES),
  status: z.enum(LEAD_STATUSES),
  campaignName: z.string().trim().max(200).nullable(),
  metaLeadId: z.string().nullable(),
  metaPageId: z.string().nullable(),
  metaFormId: z.string().nullable(),
  metaFormName: z.string().nullable(),
  metaAdId: z.string().nullable(),
  metaAdName: z.string().nullable(),
  metaCampaignId: z.string().nullable(),
  formAnswers: z.record(z.string(), z.string()),
  productInterest: z.string().trim().max(200).nullable(),
  assignedTo: z.string().nullable(),
  nextFollowUpAt: z.string().nullable(),
  lastContactedAt: z.string().nullable(),
  convertedAt: z.string().nullable(),
  lostReason: z.string().trim().max(500).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Lead = z.infer<typeof leadSchema>

export interface LeadNote {
  id: string
  leadId: string
  body: string
  authorId: string | null
  authorName: string
  createdAt: string
  updatedAt: string
}

export interface LeadActivity {
  id: string
  leadId: string
  kind: LeadActivityKind
  callOutcome: CallOutcome | null
  callDirection: CallDirection | null
  durationSeconds: number | null
  summary: string
  metadata: Record<string, unknown>
  actorId: string | null
  actorName: string
  occurredAt: string
}

export interface LeadTemplateSend {
  id: string
  leadId: string
  templateId: string | null
  templateName: string
  templateLanguage: string
  connectedAccountId: string | null
  status: "sent" | "failed"
  providerMessageId: string | null
  errorMessage: string | null
  bodyParameters: string[]
  sentBy: string | null
  sentAt: string
}

/**
 * A ready-to-send WhatsApp message for the sales team: an approved template from
 * Messaging plus the number it goes out from and how its variables fill from a lead.
 * Managers set these up once; executives just pick one on a lead.
 */
export const salesTemplateSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1, "Give it a name the team will recognise").max(80),
  description: z.string().trim().max(280).nullable(),
  /** message_templates.id (WhatsApp, approved by Meta). */
  templateId: z.string().min(1, "Pick a WhatsApp template"),
  /** connected_accounts.id of the WhatsApp number; null = first connected number. */
  connectedAccountId: z.string().nullable(),
  /** Placeholder → "name" | "phone" | "attr:<key>" | "literal:<text>". */
  variableMapping: z.record(z.string(), z.string().max(500)),
  headerMediaUrl: z.string().trim().max(2000).nullable(),
  /** Move the lead to this status after a successful send (e.g. contacted). */
  moveToStatus: z.enum(LEAD_STATUSES).nullable(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  updatedAt: z.string(),
})
export type SalesTemplate = z.infer<typeof salesTemplateSchema>

/** A workspace member a lead can be assigned to (user id, not membership id). */
export interface SalesAssignee {
  userId: string
  name: string
}

export function assigneeName(assignees: SalesAssignee[], userId: string | null): string {
  if (!userId) return "Unassigned"
  return assignees.find((a) => a.userId === userId)?.name ?? "Former member"
}

export function emptyLead(id: string, now: string = new Date().toISOString()): Lead {
  return {
    id,
    name: "",
    phoneE164: null,
    email: null,
    company: null,
    source: "manual",
    status: "new",
    campaignName: null,
    metaLeadId: null,
    metaPageId: null,
    metaFormId: null,
    metaFormName: null,
    metaAdId: null,
    metaAdName: null,
    metaCampaignId: null,
    formAnswers: {},
    productInterest: null,
    assignedTo: null,
    nextFollowUpAt: null,
    lastContactedAt: null,
    convertedAt: null,
    lostReason: null,
    createdAt: now,
    updatedAt: now,
  }
}

/** Status patch with the side fields a transition implies (converted/lost timestamps). */
export function applyLeadStatus(
  lead: Lead,
  status: LeadStatus,
  now: string,
  lostReason?: string | null
): Lead {
  const next: Lead = { ...lead, status }
  next.convertedAt = status === "won" ? lead.convertedAt ?? now : null
  next.lostReason = status === "lost" ? lostReason?.trim() || lead.lostReason : null
  if (status === "won" || status === "lost") next.nextFollowUpAt = null
  return next
}

/** Pipeline order used for automatic moves; never moves a lead backwards or out of won/lost. */
const STATUS_PROGRESS: LeadStatus[] = ["new", "contacted", "follow_up", "interested", "demo_scheduled", "won"]

export function shouldAdvanceStatus(current: LeadStatus, target: LeadStatus): boolean {
  if (current === target || current === "won" || current === "lost") return false
  if (target === "lost") return false
  return STATUS_PROGRESS.indexOf(target) > STATUS_PROGRESS.indexOf(current)
}

// ---------------------------------------------------------------------------
// Filtering + pipeline stats (pure, shared by the list page and tests)
// ---------------------------------------------------------------------------

export interface LeadFilter {
  search?: string
  statuses?: LeadStatus[]
  sources?: LeadSource[]
  /** A user id, "me" is resolved by the caller, "unassigned" matches null. */
  assignee?: string | "unassigned" | null
  /** Only leads with a follow-up due on or before the end of `today`. */
  followUpDue?: boolean
}

export function endOfDayIso(nowIso: string): string {
  const end = new Date(nowIso)
  end.setHours(23, 59, 59, 999)
  return end.toISOString()
}

export function isFollowUpDue(lead: Lead, nowIso: string): boolean {
  if (!lead.nextFollowUpAt) return false
  if (!(OPEN_LEAD_STATUSES as readonly string[]).includes(lead.status)) return false
  return lead.nextFollowUpAt <= endOfDayIso(nowIso)
}

export function filterLeads(leads: Lead[], filter: LeadFilter, nowIso: string): Lead[] {
  const term = filter.search?.trim().toLowerCase() ?? ""
  const digits = term.replace(/\D/g, "")
  return leads.filter((lead) => {
    if (filter.statuses?.length && !filter.statuses.includes(lead.status)) return false
    if (filter.sources?.length && !filter.sources.includes(lead.source)) return false
    if (filter.assignee === "unassigned" && lead.assignedTo) return false
    if (filter.assignee && filter.assignee !== "unassigned" && lead.assignedTo !== filter.assignee) {
      return false
    }
    if (filter.followUpDue && !isFollowUpDue(lead, nowIso)) return false
    if (term) {
      const haystack = [lead.name, lead.email, lead.company, lead.campaignName, lead.metaFormName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
      const phoneHit = digits.length >= 3 && (lead.phoneE164 ?? "").replace(/\D/g, "").includes(digits)
      if (!haystack.includes(term) && !phoneHit) return false
    }
    return true
  })
}

export interface PipelineStats {
  total: number
  byStatus: Record<LeadStatus, number>
  bySource: Record<LeadSource, number>
  open: number
  won: number
  lost: number
  /** won / total leads, 0–1. */
  conversionRate: number
  followUpsDueToday: number
  overdueFollowUps: number
  newToday: number
  untouched: number
}

export function computePipelineStats(leads: Lead[], nowIso: string): PipelineStats {
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>
  const bySource = Object.fromEntries(LEAD_SOURCES.map((s) => [s, 0])) as Record<LeadSource, number>
  const startOfDay = new Date(nowIso)
  startOfDay.setHours(0, 0, 0, 0)
  const startIso = startOfDay.toISOString()
  let followUpsDueToday = 0
  let overdueFollowUps = 0
  let newToday = 0
  let untouched = 0

  for (const lead of leads) {
    byStatus[lead.status] += 1
    bySource[lead.source] += 1
    if (lead.createdAt >= startIso) newToday += 1
    if (lead.status === "new" && !lead.lastContactedAt) untouched += 1
    if (isFollowUpDue(lead, nowIso)) {
      if (lead.nextFollowUpAt! < startIso) overdueFollowUps += 1
      else followUpsDueToday += 1
    }
  }

  const won = byStatus.won
  const lost = byStatus.lost
  const total = leads.length
  return {
    total,
    byStatus,
    bySource,
    open: total - won - lost,
    won,
    lost,
    conversionRate: total === 0 ? 0 : won / total,
    followUpsDueToday,
    overdueFollowUps,
    newToday,
    untouched,
  }
}

export function formatCallDuration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "—"
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`
}
