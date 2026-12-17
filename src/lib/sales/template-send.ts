import type { SalesRepository } from "@/lib/data/sales-types"
import { emptyContact, type Contact, type MessageTemplate } from "@/lib/domain/messaging"
import type { Lead } from "@/lib/domain/sales"
import { listTemplatePlaceholders, resolveTemplateParameters } from "@/lib/messaging/variables"

/**
 * A lead viewed as a messaging contact, so the existing template variable
 * resolver and WhatsApp sender can be reused. Lead-form answers become
 * attributes ({{company}}, {{city}}, …). Leads that gave their number on a
 * lead form or call are treated as opted in for WhatsApp follow-up.
 */
export function leadAsContact(lead: Lead, extra: { agentName?: string } = {}): Contact {
  return {
    ...emptyContact(lead.id),
    name: lead.name,
    phoneE164: lead.phoneE164,
    email: lead.email ?? "",
    source: "api",
    consentWhatsapp: "opted_in",
    consentWhatsappEvidence: `Sales lead (${lead.source})`,
    attributes: {
      ...lead.formAnswers,
      ...(lead.company ? { company: lead.company } : {}),
      ...(lead.campaignName ? { campaign: lead.campaignName } : {}),
      ...(lead.productInterest ? { product: lead.productInterest } : {}),
      first_name: lead.name.split(/\s+/)[0] ?? "",
      ...(lead.metaFormName ? { form_name: lead.metaFormName } : {}),
      ...(extra.agentName ? { agent_name: extra.agentName, agent_first_name: extra.agentName.split(/\s+/)[0] ?? "" } : {}),
    },
    updatedAt: lead.updatedAt,
  }
}

export interface LeadSendOutcome {
  leadId: string
  leadName: string
  status: "sent" | "failed" | "skipped"
  providerMessageId: string | null
  error: string | null
}

export type SendOneTemplate = (input: {
  lead: Lead
  contact: Contact
  bodyParameters: string[]
  bodyParameterNames: string[]
}) => Promise<{ messageId: string }>

/**
 * Send one approved WhatsApp template to each lead (sequentially, small
 * concurrency), then record every attempt on the leads' timelines.
 * Leads without a phone are skipped and not recorded as sends.
 */
export async function sendTemplateToLeads(input: {
  repository: SalesRepository
  leads: Lead[]
  template: MessageTemplate
  connectedAccountId: string
  variableMapping: Record<string, string>
  actorName: string
  /** Shown on the lead timeline instead of the raw template name (sales quick message label). */
  label?: string
  sendOne: SendOneTemplate
  concurrency?: number
}): Promise<{ outcomes: LeadSendOutcome[]; sent: number; failed: number; skipped: number }> {
  const placeholders = listTemplatePlaceholders(input.template.bodyComponents.bodyText)
  const outcomes: LeadSendOutcome[] = new Array(input.leads.length)
  const sends: { lead: Lead; bodyParameters: string[]; outcome: LeadSendOutcome }[] = []

  let cursor = 0
  const worker = async () => {
    while (cursor < input.leads.length) {
      const index = cursor++
      const lead = input.leads[index]!
      if (!lead.phoneE164) {
        outcomes[index] = {
          leadId: lead.id,
          leadName: lead.name,
          status: "skipped",
          providerMessageId: null,
          error: "No phone number",
        }
        continue
      }
      const contact = leadAsContact(lead, { agentName: input.actorName })
      const bodyParameters = resolveTemplateParameters(contact, input.variableMapping, placeholders)
      let outcome: LeadSendOutcome
      try {
        const result = await input.sendOne({
          lead,
          contact,
          bodyParameters,
          bodyParameterNames: placeholders,
        })
        outcome = {
          leadId: lead.id,
          leadName: lead.name,
          status: "sent",
          providerMessageId: result.messageId,
          error: null,
        }
      } catch (error) {
        outcome = {
          leadId: lead.id,
          leadName: lead.name,
          status: "failed",
          providerMessageId: null,
          error: error instanceof Error ? error.message : String(error),
        }
      }
      outcomes[index] = outcome
      sends.push({ lead, bodyParameters, outcome })
    }
  }
  const workers = Math.max(1, Math.min(input.concurrency ?? 4, input.leads.length))
  await Promise.all(Array.from({ length: workers }, worker))

  if (sends.length > 0) {
    await input.repository.recordLeadTemplateSends(
      sends.map(({ lead, bodyParameters, outcome }) => ({
        leadId: lead.id,
        templateId: input.template.id,
        templateName: input.template.name,
        templateLanguage: input.template.language,
        connectedAccountId: input.connectedAccountId,
        status: outcome.status === "sent" ? "sent" : "failed",
        providerMessageId: outcome.providerMessageId,
        errorMessage: outcome.error,
        bodyParameters,
      }))
    )
    await input.repository.addLeadActivities(
      sends.map(({ lead, outcome }) => ({
        leadId: lead.id,
        kind: "whatsapp_template" as const,
        summary:
          outcome.status === "sent"
            ? `WhatsApp “${input.label ?? input.template.name}” sent`
            : `WhatsApp “${input.label ?? input.template.name}” failed: ${outcome.error ?? "unknown error"}`,
        metadata: {
          templateId: input.template.id,
          templateName: input.template.name,
          status: outcome.status,
          providerMessageId: outcome.providerMessageId,
        },
        actorName: input.actorName,
      }))
    )
  }

  return {
    outcomes,
    sent: outcomes.filter((o) => o.status === "sent").length,
    failed: outcomes.filter((o) => o.status === "failed").length,
    skipped: outcomes.filter((o) => o.status === "skipped").length,
  }
}
