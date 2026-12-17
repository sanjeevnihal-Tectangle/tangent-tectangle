import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { NewLeadActivityInput, SalesRepository } from "@/lib/data/sales-types"
import type {
  CallDirection,
  CallOutcome,
  Lead,
  LeadActivity,
  LeadActivityKind,
  LeadNote,
  LeadSource,
  LeadStatus,
  LeadTemplateSend,
  SalesTemplate,
} from "@/lib/domain/sales"

class SalesRepositoryError extends Error {
  constructor(operation: string, cause: { message: string }) {
    super(`${operation} failed: ${cause.message}`)
    this.name = "SalesRepositoryError"
  }
}

function isMissingRelation(error: { message?: string } | null | undefined): boolean {
  const message = error?.message ?? ""
  return (
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("Could not find the table")
  )
}

function check<T>(operation: string, result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new SalesRepositoryError(operation, result.error)
  return result.data
}

const SALES_TEMPLATE_COLUMNS =
  "id, label, description, template_id, connected_account_id, variable_mapping, header_media_url, move_to_status, sort_order, active, updated_at"

interface SalesTemplateRow {
  id: string
  label: string
  description: string | null
  template_id: string
  connected_account_id: string | null
  variable_mapping: Record<string, string> | null
  header_media_url: string | null
  move_to_status: LeadStatus | null
  sort_order: number
  active: boolean
  updated_at: string
}

function salesTemplateFromRow(row: SalesTemplateRow): SalesTemplate {
  return {
    id: row.id,
    label: row.label,
    description: row.description,
    templateId: row.template_id,
    connectedAccountId: row.connected_account_id,
    variableMapping: row.variable_mapping ?? {},
    headerMediaUrl: row.header_media_url,
    moveToStatus: row.move_to_status,
    sortOrder: row.sort_order,
    active: row.active,
    updatedAt: row.updated_at,
  }
}

const LEAD_COLUMNS =
  "id, name, phone_e164, email, company, source, status, campaign_name, meta_lead_id, meta_page_id, meta_form_id, meta_form_name, meta_ad_id, meta_ad_name, meta_campaign_id, form_answers, product_interest, assigned_to, next_follow_up_at, last_contacted_at, converted_at, lost_reason, created_at, updated_at"

interface LeadRow {
  id: string
  name: string
  phone_e164: string | null
  email: string | null
  company: string | null
  source: LeadSource
  status: LeadStatus
  campaign_name: string | null
  meta_lead_id: string | null
  meta_page_id: string | null
  meta_form_id: string | null
  meta_form_name: string | null
  meta_ad_id: string | null
  meta_ad_name: string | null
  meta_campaign_id: string | null
  form_answers: Record<string, string> | null
  product_interest: string | null
  assigned_to: string | null
  next_follow_up_at: string | null
  last_contacted_at: string | null
  converted_at: string | null
  lost_reason: string | null
  created_at: string
  updated_at: string
}

function leadFromRow(row: LeadRow): Lead {
  return {
    id: row.id,
    name: row.name,
    phoneE164: row.phone_e164,
    email: row.email,
    company: row.company,
    source: row.source,
    status: row.status,
    campaignName: row.campaign_name,
    metaLeadId: row.meta_lead_id,
    metaPageId: row.meta_page_id,
    metaFormId: row.meta_form_id,
    metaFormName: row.meta_form_name,
    metaAdId: row.meta_ad_id,
    metaAdName: row.meta_ad_name,
    metaCampaignId: row.meta_campaign_id,
    formAnswers: row.form_answers ?? {},
    productInterest: row.product_interest,
    assignedTo: row.assigned_to,
    nextFollowUpAt: row.next_follow_up_at,
    lastContactedAt: row.last_contacted_at,
    convertedAt: row.converted_at,
    lostReason: row.lost_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function leadToRow(lead: Lead) {
  return {
    name: lead.name,
    phone_e164: lead.phoneE164,
    email: lead.email || null,
    company: lead.company,
    source: lead.source,
    status: lead.status,
    campaign_name: lead.campaignName,
    meta_lead_id: lead.metaLeadId,
    meta_page_id: lead.metaPageId,
    meta_form_id: lead.metaFormId,
    meta_form_name: lead.metaFormName,
    meta_ad_id: lead.metaAdId,
    meta_ad_name: lead.metaAdName,
    meta_campaign_id: lead.metaCampaignId,
    form_answers: lead.formAnswers,
    product_interest: lead.productInterest,
    assigned_to: lead.assignedTo,
    next_follow_up_at: lead.nextFollowUpAt,
    last_contacted_at: lead.lastContactedAt,
    converted_at: lead.convertedAt,
    lost_reason: lead.lostReason,
  }
}

interface NoteRow {
  id: string
  lead_id: string
  body: string
  author_id: string | null
  author_name: string
  created_at: string
  updated_at: string
}

function noteFromRow(row: NoteRow): LeadNote {
  return {
    id: row.id,
    leadId: row.lead_id,
    body: row.body,
    authorId: row.author_id,
    authorName: row.author_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

interface ActivityRow {
  id: string
  lead_id: string
  kind: LeadActivityKind
  call_outcome: CallOutcome | null
  call_direction: CallDirection | null
  duration_seconds: number | null
  summary: string
  metadata: Record<string, unknown> | null
  actor_id: string | null
  actor_name: string
  occurred_at: string
}

function activityFromRow(row: ActivityRow): LeadActivity {
  return {
    id: row.id,
    leadId: row.lead_id,
    kind: row.kind,
    callOutcome: row.call_outcome,
    callDirection: row.call_direction,
    durationSeconds: row.duration_seconds,
    summary: row.summary,
    metadata: row.metadata ?? {},
    actorId: row.actor_id,
    actorName: row.actor_name,
    occurredAt: row.occurred_at,
  }
}

interface SendRow {
  id: string
  lead_id: string
  template_id: string | null
  template_name: string
  template_language: string
  connected_account_id: string | null
  status: "sent" | "failed"
  provider_message_id: string | null
  error_message: string | null
  body_parameters: string[] | null
  sent_by: string | null
  sent_at: string
}

function sendFromRow(row: SendRow): LeadTemplateSend {
  return {
    id: row.id,
    leadId: row.lead_id,
    templateId: row.template_id,
    templateName: row.template_name,
    templateLanguage: row.template_language,
    connectedAccountId: row.connected_account_id,
    status: row.status,
    providerMessageId: row.provider_message_id,
    errorMessage: row.error_message,
    bodyParameters: row.body_parameters ?? [],
    sentBy: row.sent_by,
    sentAt: row.sent_at,
  }
}

const IN_CHUNK = 200

function chunks<T>(items: T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Sales persistence on Supabase. With the user's session client RLS applies
 * (`sales.work`); the Meta webhook passes a service-role client and `userId: null`.
 */
export function createSupabaseSalesRepository(
  supabase: SupabaseClient,
  organizationId: string,
  userId: string | null
): SalesRepository {
  return {
    async salesSchemaReady() {
      const result = await supabase.from("leads").select("id").limit(1)
      if (result.error && isMissingRelation(result.error)) return false
      if (result.error) throw new SalesRepositoryError("Check sales schema", result.error)
      return true
    },

    async listLeads(options) {
      const result = await supabase
        .from("leads")
        .select(LEAD_COLUMNS)
        .eq("organization_id", organizationId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(options?.limit ?? 1000)
      if (result.error) {
        if (isMissingRelation(result.error)) return []
        throw new SalesRepositoryError("List leads", result.error)
      }
      return (result.data as LeadRow[]).map(leadFromRow)
    },

    async getLead(id) {
      const result = await supabase
        .from("leads")
        .select(LEAD_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("id", id)
        .is("deleted_at", null)
        .maybeSingle()
      if (result.error) {
        if (isMissingRelation(result.error)) return null
        throw new SalesRepositoryError("Load lead", result.error)
      }
      return result.data ? leadFromRow(result.data as LeadRow) : null
    },

    async saveLead(lead) {
      const values = leadToRow(lead)
      const updated = check(
        "Save lead",
        await supabase
          .from("leads")
          .update(values)
          .eq("organization_id", organizationId)
          .eq("id", lead.id)
          .select(LEAD_COLUMNS)
      ) as LeadRow[]
      if (updated[0]) return leadFromRow(updated[0])
      const inserted = check(
        "Create lead",
        await supabase
          .from("leads")
          .insert({ id: lead.id, organization_id: organizationId, created_by: userId, ...values })
          .select(LEAD_COLUMNS)
          .single()
      ) as LeadRow
      return leadFromRow(inserted)
    },

    async deleteLead(id) {
      check(
        "Delete lead",
        await supabase
          .from("leads")
          .update({ deleted_at: new Date().toISOString() })
          .eq("organization_id", organizationId)
          .eq("id", id)
      )
    },

    async findExistingLeadKeys({ metaLeadIds, phones }) {
      const found = { metaLeadIds: new Set<string>(), phones: new Set<string>() }
      for (const batch of chunks([...new Set(metaLeadIds)])) {
        // Includes soft-deleted rows: a deleted Meta lead must not be re-imported.
        const rows = check(
          "Find Meta leads",
          await supabase
            .from("leads")
            .select("meta_lead_id")
            .eq("organization_id", organizationId)
            .in("meta_lead_id", batch)
        ) as { meta_lead_id: string }[]
        for (const row of rows) found.metaLeadIds.add(row.meta_lead_id)
      }
      for (const batch of chunks([...new Set(phones)])) {
        const rows = check(
          "Find leads by phone",
          await supabase
            .from("leads")
            .select("phone_e164")
            .eq("organization_id", organizationId)
            .is("deleted_at", null)
            .in("phone_e164", batch)
        ) as { phone_e164: string }[]
        for (const row of rows) found.phones.add(row.phone_e164)
      }
      return found
    },

    async insertLeads(leads) {
      if (leads.length === 0) return []
      const created: Lead[] = []
      for (const batch of chunks(leads, 500)) {
        const rows = batch.map((lead) => ({
          id: lead.id,
          organization_id: organizationId,
          created_by: userId,
          created_at: lead.createdAt,
          ...leadToRow(lead),
        }))
        const inserted = check(
          "Import leads",
          await supabase
            .from("leads")
            .upsert(rows, { onConflict: "organization_id,meta_lead_id", ignoreDuplicates: true })
            .select(LEAD_COLUMNS)
        ) as LeadRow[]
        created.push(...inserted.map(leadFromRow))
      }
      return created
    },

    async listLeadNotes(leadId) {
      const rows = check(
        "List lead notes",
        await supabase
          .from("lead_notes")
          .select("id, lead_id, body, author_id, author_name, created_at, updated_at")
          .eq("organization_id", organizationId)
          .eq("lead_id", leadId)
          .order("created_at", { ascending: false })
          .limit(200)
      ) as NoteRow[]
      return rows.map(noteFromRow)
    },

    async saveLeadNote({ id, leadId, body, authorName }) {
      const columns = "id, lead_id, body, author_id, author_name, created_at, updated_at"
      const updated = check(
        "Save note",
        await supabase
          .from("lead_notes")
          .update({ body })
          .eq("organization_id", organizationId)
          .eq("id", id)
          .select(columns)
      ) as NoteRow[]
      if (updated[0]) return noteFromRow(updated[0])
      const inserted = check(
        "Create note",
        await supabase
          .from("lead_notes")
          .insert({
            id,
            organization_id: organizationId,
            lead_id: leadId,
            body,
            author_id: userId,
            author_name: authorName,
          })
          .select(columns)
          .single()
      ) as NoteRow
      return noteFromRow(inserted)
    },

    async deleteLeadNote(id) {
      check(
        "Delete note",
        await supabase.from("lead_notes").delete().eq("organization_id", organizationId).eq("id", id)
      )
    },

    async listLeadActivities(leadId) {
      const rows = check(
        "List lead activity",
        await supabase
          .from("lead_activities")
          .select(
            "id, lead_id, kind, call_outcome, call_direction, duration_seconds, summary, metadata, actor_id, actor_name, occurred_at"
          )
          .eq("organization_id", organizationId)
          .eq("lead_id", leadId)
          .order("occurred_at", { ascending: false })
          .limit(300)
      ) as ActivityRow[]
      return rows.map(activityFromRow)
    },

    async addLeadActivities(inputs) {
      if (inputs.length === 0) return []
      const rows = inputs.map((input: NewLeadActivityInput) => ({
        organization_id: organizationId,
        lead_id: input.leadId,
        kind: input.kind,
        call_outcome: input.callOutcome ?? null,
        call_direction: input.callDirection ?? null,
        duration_seconds: input.durationSeconds ?? null,
        summary: input.summary,
        metadata: input.metadata ?? {},
        actor_id: userId,
        actor_name: input.actorName,
        ...(input.occurredAt ? { occurred_at: input.occurredAt } : {}),
      }))
      const out: LeadActivity[] = []
      for (const batch of chunks(rows, 500)) {
        const inserted = check(
          "Log lead activity",
          await supabase
            .from("lead_activities")
            .insert(batch)
            .select(
              "id, lead_id, kind, call_outcome, call_direction, duration_seconds, summary, metadata, actor_id, actor_name, occurred_at"
            )
        ) as ActivityRow[]
        out.push(...inserted.map(activityFromRow))
      }
      return out
    },

    async listLeadTemplateSends(leadId) {
      const rows = check(
        "List template sends",
        await supabase
          .from("lead_template_sends")
          .select(
            "id, lead_id, template_id, template_name, template_language, connected_account_id, status, provider_message_id, error_message, body_parameters, sent_by, sent_at"
          )
          .eq("organization_id", organizationId)
          .eq("lead_id", leadId)
          .order("sent_at", { ascending: false })
          .limit(100)
      ) as SendRow[]
      return rows.map(sendFromRow)
    },

    async recordLeadTemplateSends(inputs) {
      if (inputs.length === 0) return []
      const inserted = check(
        "Record template sends",
        await supabase
          .from("lead_template_sends")
          .insert(
            inputs.map((input) => ({
              organization_id: organizationId,
              lead_id: input.leadId,
              template_id: input.templateId,
              template_name: input.templateName,
              template_language: input.templateLanguage,
              connected_account_id: input.connectedAccountId,
              status: input.status,
              provider_message_id: input.providerMessageId,
              error_message: input.errorMessage,
              body_parameters: input.bodyParameters,
              sent_by: userId,
            }))
          )
          .select(
            "id, lead_id, template_id, template_name, template_language, connected_account_id, status, provider_message_id, error_message, body_parameters, sent_by, sent_at"
          )
      ) as SendRow[]
      return inserted.map(sendFromRow)
    },

    async salesTemplatesReady() {
      const result = await supabase.from("sales_message_templates").select("id").limit(1)
      if (result.error && isMissingRelation(result.error)) return false
      if (result.error) throw new SalesRepositoryError("Check sales templates schema", result.error)
      return true
    },

    async listSalesTemplates() {
      const result = await supabase
        .from("sales_message_templates")
        .select(SALES_TEMPLATE_COLUMNS)
        .eq("organization_id", organizationId)
        .order("sort_order", { ascending: true })
        .order("label", { ascending: true })
      if (result.error) {
        if (isMissingRelation(result.error)) return []
        throw new SalesRepositoryError("List sales templates", result.error)
      }
      return (result.data as SalesTemplateRow[]).map(salesTemplateFromRow)
    },

    async saveSalesTemplate(template) {
      const row = check(
        "Save sales template",
        await supabase
          .from("sales_message_templates")
          .upsert(
            {
              id: template.id,
              organization_id: organizationId,
              label: template.label,
              description: template.description,
              template_id: template.templateId,
              connected_account_id: template.connectedAccountId,
              variable_mapping: template.variableMapping,
              header_media_url: template.headerMediaUrl,
              move_to_status: template.moveToStatus,
              sort_order: template.sortOrder,
              active: template.active,
              updated_by: userId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "id" }
          )
          .select(SALES_TEMPLATE_COLUMNS)
          .single()
      ) as SalesTemplateRow
      return salesTemplateFromRow(row)
    },

    async deleteSalesTemplate(id) {
      check(
        "Delete sales template",
        await supabase.from("sales_message_templates").delete().eq("organization_id", organizationId).eq("id", id)
      )
    },

    async listSalesAssignees() {
      const rows = check(
        "List sales assignees",
        await supabase
          .from("memberships")
          .select("user_id, role, users(full_name, email)")
          .eq("organization_id", organizationId)
          .order("created_at")
      ) as unknown as {
        user_id: string
        role: string
        users: { full_name: string | null; email: string } | null
      }[]
      return rows.map((row) => ({
        userId: row.user_id,
        name: row.users?.full_name || row.users?.email.split("@")[0] || "Member",
      }))
    },
  }
}
