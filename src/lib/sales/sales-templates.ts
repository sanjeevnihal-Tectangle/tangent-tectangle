import type { MessageTemplate } from "@/lib/domain/messaging"
import type { Lead, SalesTemplate } from "@/lib/domain/sales"
import { applyTemplateVariables, listTemplatePlaceholders, resolveTemplateParameters } from "@/lib/messaging/variables"
import { leadAsContact } from "@/lib/sales/template-send"

/** What a template {{variable}} can be filled with, per lead. */
export const SALES_VARIABLE_OPTIONS = [
  { value: "name", label: "Lead name" },
  { value: "attr:first_name", label: "Lead first name" },
  { value: "attr:company", label: "Company" },
  { value: "attr:campaign", label: "Campaign" },
  { value: "attr:form_name", label: "Lead form name" },
  { value: "attr:product", label: "Interested in" },
  { value: "phone", label: "Lead phone" },
  { value: "attr:agent_name", label: "Sales exec's name" },
  { value: "attr:agent_first_name", label: "Sales exec's first name" },
  { value: "__literal", label: "Fixed text…" },
] as const

export interface WhatsappAccountOption {
  id: string
  displayName: string
}

export function templateNeedsMedia(template: MessageTemplate | null | undefined): boolean {
  const format = template?.bodyComponents.headerFormat
  return format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT"
}

/**
 * Header media stored on a configured message: either a public https URL or
 * `asset:<id>`, an image uploaded to the Asset Library. Asset Library files are
 * private, so a fresh signed URL is made at send time for Meta to download.
 */
export const ASSET_REF_PREFIX = "asset:"

export function assetIdFromRef(value: string | null | undefined): string | null {
  return value?.startsWith(ASSET_REF_PREFIX) ? value.slice(ASSET_REF_PREFIX.length) || null : null
}

/** Image types WhatsApp accepts for template image headers (max 5 MB). */
export const WHATSAPP_HEADER_IMAGE_TYPES = ["image/jpeg", "image/png"] as const
export const WHATSAPP_HEADER_IMAGE_MAX_BYTES = 5 * 1024 * 1024

export function templatePlaceholders(template: MessageTemplate | null | undefined): string[] {
  return template ? listTemplatePlaceholders(template.bodyComponents.bodyText) : []
}

const KNOWN_VALUES: Set<string> = new Set(SALES_VARIABLE_OPTIONS.map((o) => o.value))

/**
 * Sensible starting mapping: first numbered variable = first name; named ones by
 * meaning ({{first_name}}, {{company}}, {{agent}}…); anything else = fixed text to fill in.
 */
export function defaultVariableMapping(placeholders: string[]): Record<string, string> {
  const mapping: Record<string, string> = {}
  placeholders.forEach((p, i) => {
    const key = p.toLowerCase()
    if (/^\d+$/.test(key)) mapping[p] = i === 0 ? "attr:first_name" : "literal:"
    else if (key === "name" || key === "full_name" || key === "customer_name") mapping[p] = "name"
    else if (key === "phone") mapping[p] = "phone"
    else if (/first_?name/.test(key)) mapping[p] = "attr:first_name"
    else if (/agent|executive|sales_?rep|sender/.test(key)) mapping[p] = "attr:agent_first_name"
    else if (/company|business|brand|account|organi[sz]ation/.test(key)) mapping[p] = "attr:company"
    else if (/campaign/.test(key)) mapping[p] = "attr:campaign"
    else if (/product|service|interest/.test(key)) mapping[p] = "attr:product"
    else if (KNOWN_VALUES.has(`attr:${key}`)) mapping[p] = `attr:${key}`
    else mapping[p] = "literal:"
  })
  return mapping
}

/** Marker shown in previews where a variable comes out empty for that lead. */
export const EMPTY_VARIABLE_MARKER = "⟨empty⟩"

/** Rendered body text for one lead (what the lead will read). */
export function previewForLead(
  template: MessageTemplate,
  mapping: Record<string, string>,
  lead: Lead,
  agentName?: string,
  options: { markEmpty?: boolean } = {}
): string {
  const placeholders = templatePlaceholders(template)
  const values = resolveTemplateParameters(leadAsContact(lead, { agentName }), mapping, placeholders)
  return applyTemplateVariables(
    template.bodyComponents.bodyText,
    options.markEmpty ? values.map((v) => (v.trim() ? v : EMPTY_VARIABLE_MARKER)) : values
  )
}

export type SalesTemplateProblem =
  | "template_missing"
  | "template_not_approved"
  | "no_whatsapp_number"
  | "number_disconnected"
  | "missing_media"
  | "empty_fixed_text"

export const SALES_TEMPLATE_PROBLEM_LABELS: Record<SalesTemplateProblem, string> = {
  template_missing: "Its WhatsApp template was deleted in Messaging",
  template_not_approved: "Its WhatsApp template is no longer approved by Meta",
  no_whatsapp_number: "No WhatsApp Business number is connected",
  number_disconnected: "Its WhatsApp number was disconnected",
  missing_media: "The template has a media header but no media URL is set",
  empty_fixed_text: "A variable is set to fixed text but the text is empty",
}

/** Why a configured message can't be sent right now (empty = ready). */
export function salesTemplateProblems(
  config: Pick<SalesTemplate, "templateId" | "connectedAccountId" | "variableMapping" | "headerMediaUrl">,
  templates: MessageTemplate[],
  accounts: WhatsappAccountOption[]
): SalesTemplateProblem[] {
  const problems: SalesTemplateProblem[] = []
  const template = templates.find((t) => t.id === config.templateId)
  if (!template) problems.push("template_missing")
  else if (template.channel !== "whatsapp" || template.status !== "approved") problems.push("template_not_approved")
  if (accounts.length === 0) problems.push("no_whatsapp_number")
  else if (config.connectedAccountId && !accounts.some((a) => a.id === config.connectedAccountId)) {
    problems.push("number_disconnected")
  }
  if (template && templateNeedsMedia(template) && !(config.headerMediaUrl || template.bodyComponents.headerMediaUrl)) {
    problems.push("missing_media")
  }
  const placeholders = templatePlaceholders(template)
  if (placeholders.some((p) => config.variableMapping[p] === "literal:")) problems.push("empty_fixed_text")
  return problems
}

/** The number a configured message sends from: its own, else the first connected one. */
export function resolveSalesTemplateAccount(
  config: Pick<SalesTemplate, "connectedAccountId">,
  accounts: WhatsappAccountOption[]
): WhatsappAccountOption | null {
  if (config.connectedAccountId) return accounts.find((a) => a.id === config.connectedAccountId) ?? null
  return accounts[0] ?? null
}
