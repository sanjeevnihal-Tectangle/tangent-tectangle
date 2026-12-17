import type {
  CallDirection,
  CallOutcome,
  Lead,
  LeadActivity,
  LeadActivityKind,
  LeadNote,
  LeadTemplateSend,
  SalesAssignee,
  SalesTemplate,
} from "@/lib/domain/sales"

export interface NewLeadActivityInput {
  leadId: string
  kind: LeadActivityKind
  summary: string
  callOutcome?: CallOutcome | null
  callDirection?: CallDirection | null
  durationSeconds?: number | null
  metadata?: Record<string, unknown>
  /** Display name of the actor (the repository fills in the user id). */
  actorName: string
  occurredAt?: string
}

export interface NewLeadTemplateSendInput {
  leadId: string
  templateId: string | null
  templateName: string
  templateLanguage: string
  connectedAccountId: string | null
  status: "sent" | "failed"
  providerMessageId: string | null
  errorMessage: string | null
  bodyParameters: string[]
}

/**
 * Sales CRM persistence (leads, notes, call log, template sends). Part of
 * `WorkspaceRepository`; implemented in sales-repository-supabase.ts and
 * sales-repository-demo.ts.
 */
export interface SalesRepository {
  /** False when the sales migrations have not been applied yet. */
  salesSchemaReady(): Promise<boolean>

  listLeads(options?: { limit?: number }): Promise<Lead[]>
  getLead(id: string): Promise<Lead | null>
  /** Insert or update one lead by id. */
  saveLead(lead: Lead): Promise<Lead>
  /** Soft delete. */
  deleteLead(id: string): Promise<void>
  /** Which of these Meta lead ids / E.164 phones already exist (live leads only). */
  findExistingLeadKeys(input: {
    metaLeadIds: string[]
    phones: string[]
  }): Promise<{ metaLeadIds: Set<string>; phones: Set<string> }>
  /**
   * Insert new leads. Rows whose Meta lead id already exists are skipped
   * (the database enforces this too, so concurrent syncs never duplicate).
   */
  insertLeads(leads: Lead[]): Promise<Lead[]>

  listLeadNotes(leadId: string): Promise<LeadNote[]>
  /** Insert or update a note by id (the call workspace autosaves the same note). */
  saveLeadNote(input: { id: string; leadId: string; body: string; authorName: string }): Promise<LeadNote>
  deleteLeadNote(id: string): Promise<void>

  listLeadActivities(leadId: string): Promise<LeadActivity[]>
  addLeadActivities(inputs: NewLeadActivityInput[]): Promise<LeadActivity[]>

  listLeadTemplateSends(leadId: string): Promise<LeadTemplateSend[]>
  recordLeadTemplateSends(inputs: NewLeadTemplateSendInput[]): Promise<LeadTemplateSend[]>

  /** False when the sales templates migration has not been applied yet. */
  salesTemplatesReady(): Promise<boolean>
  /** Quick WhatsApp messages configured for the sales team, in display order. */
  listSalesTemplates(): Promise<SalesTemplate[]>
  saveSalesTemplate(template: SalesTemplate): Promise<SalesTemplate>
  deleteSalesTemplate(id: string): Promise<void>

  /** Members a lead can be assigned to. */
  listSalesAssignees(): Promise<SalesAssignee[]>
}
