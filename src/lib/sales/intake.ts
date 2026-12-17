import type { SalesRepository } from "@/lib/data/sales-types"
import {
  emptyLead,
  LEAD_SOURCE_LABELS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  type Lead,
  type LeadSource,
  type LeadStatus,
} from "@/lib/domain/sales"
import { normalizePhoneE164 } from "@/lib/messaging/phone"
import { parseSheetText } from "@/lib/sales/sheet-import"

// ---------------------------------------------------------------------------
// Meta Lead Ads → Lead
// ---------------------------------------------------------------------------

/** A lead as returned by the Graph API (`/{form-id}/leads` or `/{leadgen-id}`). */
export interface MetaLeadgenLead {
  id: string
  created_time?: string
  field_data?: { name: string; values?: string[] }[]
  ad_id?: string
  ad_name?: string
  adset_id?: string
  adset_name?: string
  campaign_id?: string
  campaign_name?: string
  form_id?: string
  platform?: string
  is_organic?: boolean
}

const NAME_FIELDS = ["full_name", "name", "full name", "your_name"]
const FIRST_NAME_FIELDS = ["first_name", "first name"]
const LAST_NAME_FIELDS = ["last_name", "last name"]
const PHONE_FIELDS = ["phone_number", "phone", "mobile_number", "mobile", "whatsapp_number", "contact_number"]
const EMAIL_FIELDS = ["email", "email_address", "work_email"]
const COMPANY_FIELDS = ["company_name", "company", "business_name", "work_company"]

function normaliseKey(name: string): string {
  return name.trim().toLowerCase()
}

/** Meta's created_time is like 2026-12-15T09:30:12+0000; make it ISO. */
export function metaTimeToIso(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const fixed = value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")
  const date = new Date(fixed)
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

export function mapMetaLeadToLead(
  raw: MetaLeadgenLead,
  context: { pageId: string | null; formName?: string | null; now: string; id?: string }
): Lead {
  const fields = new Map<string, string>()
  for (const field of raw.field_data ?? []) {
    const value = (field.values ?? []).map((v) => String(v).trim()).filter(Boolean).join(", ")
    if (value) fields.set(normaliseKey(field.name), value)
  }
  const pick = (keys: string[]) => {
    for (const key of keys) {
      const value = fields.get(key)
      if (value) return value
    }
    return null
  }

  const first = pick(FIRST_NAME_FIELDS)
  const last = pick(LAST_NAME_FIELDS)
  const name = pick(NAME_FIELDS) ?? [first, last].filter(Boolean).join(" ")
  const phoneRaw = pick(PHONE_FIELDS)
  const phone = phoneRaw ? normalizePhoneE164(phoneRaw) : null
  const emailRaw = pick(EMAIL_FIELDS)
  const email = emailRaw && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailRaw) ? emailRaw.toLowerCase() : null

  const used = new Set([
    ...NAME_FIELDS,
    ...FIRST_NAME_FIELDS,
    ...LAST_NAME_FIELDS,
    ...(phone?.ok ? PHONE_FIELDS : []),
    ...(email ? EMAIL_FIELDS : []),
    ...COMPANY_FIELDS,
  ])
  const formAnswers: Record<string, string> = {}
  for (const [key, value] of fields) {
    if (!used.has(key)) formAnswers[key] = value
  }
  if (raw.platform) formAnswers.platform = raw.platform
  if (raw.is_organic) formAnswers.organic = "yes"

  const createdAt = metaTimeToIso(raw.created_time, context.now)
  return {
    ...emptyLead(context.id ?? crypto.randomUUID(), createdAt),
    name: name || (email ?? (phone?.ok ? phone.e164 : "Meta lead")),
    phoneE164: phone?.ok ? phone.e164 : null,
    email,
    company: pick(COMPANY_FIELDS),
    source: "meta_lead_ad",
    status: "new",
    campaignName: raw.campaign_name ?? null,
    metaLeadId: raw.id,
    metaPageId: context.pageId,
    metaFormId: raw.form_id ?? null,
    metaFormName: context.formName ?? null,
    metaAdId: raw.ad_id ?? null,
    metaAdName: raw.ad_name ?? null,
    metaCampaignId: raw.campaign_id ?? null,
    formAnswers,
    updatedAt: context.now,
  }
}

// ---------------------------------------------------------------------------
// De-duplication + import
// ---------------------------------------------------------------------------

export interface DedupeResult {
  fresh: Lead[]
  duplicates: Lead[]
}

/**
 * Drops leads already stored (by Meta lead id, and by phone when `byPhone`)
 * and duplicates within the incoming batch itself.
 */
export function dedupeIncomingLeads(
  incoming: Lead[],
  existing: { metaLeadIds: Set<string>; phones: Set<string> },
  options: { byPhone: boolean }
): DedupeResult {
  const seenMeta = new Set(existing.metaLeadIds)
  const seenPhones = new Set(options.byPhone ? existing.phones : [])
  const fresh: Lead[] = []
  const duplicates: Lead[] = []
  for (const lead of incoming) {
    const metaDup = lead.metaLeadId ? seenMeta.has(lead.metaLeadId) : false
    const phoneDup = options.byPhone && lead.phoneE164 ? seenPhones.has(lead.phoneE164) : false
    if (metaDup || phoneDup) {
      duplicates.push(lead)
      continue
    }
    if (lead.metaLeadId) seenMeta.add(lead.metaLeadId)
    if (options.byPhone && lead.phoneE164) seenPhones.add(lead.phoneE164)
    fresh.push(lead)
  }
  return { fresh, duplicates }
}

export interface ImportLeadsResult {
  created: Lead[]
  skipped: number
}

/**
 * Store new leads, skipping known ones, and log a "created" timeline entry for each.
 * Meta leads dedupe by Meta lead id only (one person can submit two forms);
 * manual / CSV leads also dedupe by phone.
 */
export async function importLeads(
  repository: SalesRepository,
  leads: Lead[],
  options: { byPhone: boolean; actorName: string; summary: (lead: Lead) => string }
): Promise<ImportLeadsResult> {
  if (leads.length === 0) return { created: [], skipped: 0 }
  const existing = await repository.findExistingLeadKeys({
    metaLeadIds: leads.map((l) => l.metaLeadId).filter((id): id is string => Boolean(id)),
    phones: options.byPhone
      ? leads.map((l) => l.phoneE164).filter((p): p is string => Boolean(p))
      : [],
  })
  const { fresh } = dedupeIncomingLeads(leads, existing, { byPhone: options.byPhone })
  const created = await repository.insertLeads(fresh)
  await repository.addLeadActivities(
    created.map((lead) => ({
      leadId: lead.id,
      kind: "created" as const,
      summary: options.summary(lead),
      actorName: options.actorName,
      occurredAt: lead.createdAt,
      metadata: { source: lead.source },
    }))
  )
  return { created, skipped: leads.length - created.length }
}

export function createdSummary(lead: Lead): string {
  if (lead.source === "meta_lead_ad") {
    return `Lead captured from Meta form${lead.metaFormName ? ` “${lead.metaFormName}”` : ""}${
      lead.campaignName ? ` (${lead.campaignName})` : ""
    }`
  }
  if (lead.source === "inbound_call") return "Inbound call — lead created by the sales team"
  return `Lead added (${LEAD_SOURCE_LABELS[lead.source]})`
}

// ---------------------------------------------------------------------------
// Sheet import (CSV / Excel / Meta Leads Center exports)
// ---------------------------------------------------------------------------

export interface CsvLeadRowError {
  row: number
  message: string
}

/** What a sheet column feeds. `extra` keeps the value as a form answer; `ignore` drops it. */
export const LEAD_IMPORT_FIELDS = [
  "name",
  "first_name",
  "last_name",
  "phone",
  "email",
  "company",
  "source",
  "status",
  "campaign",
  "product",
  "form_name",
  "ad_name",
  "created_at",
  "meta_lead_id",
  "meta_form_id",
  "meta_ad_id",
  "meta_campaign_id",
  "extra",
  "ignore",
] as const
export type LeadImportField = (typeof LEAD_IMPORT_FIELDS)[number]

export const LEAD_IMPORT_FIELD_LABELS: Record<LeadImportField, string> = {
  name: "Name",
  first_name: "First name",
  last_name: "Last name",
  phone: "Phone",
  email: "Email",
  company: "Company",
  source: "Source",
  status: "Status",
  campaign: "Campaign",
  product: "Interested in",
  form_name: "Lead form name",
  ad_name: "Ad name",
  created_at: "Date submitted",
  meta_lead_id: "Meta lead ID",
  meta_form_id: "Meta form ID",
  meta_ad_id: "Meta ad ID",
  meta_campaign_id: "Meta campaign ID",
  extra: "Keep as extra detail",
  ignore: "Don't import",
}

const HEADER_ALIASES: [LeadImportField, string[]][] = [
  ["meta_lead_id", ["lead_id", "leadgen_id", "meta_lead_id"]],
  ["created_at", ["created_time", "created_at", "created", "date", "date_created", "submitted_at", "submission_date", "timestamp", "time"]],
  ["meta_ad_id", ["ad_id"]],
  ["ad_name", ["ad_name", "ad"]],
  ["meta_campaign_id", ["campaign_id"]],
  ["campaign", ["campaign", "campaign_name", "utm_campaign"]],
  ["meta_form_id", ["form_id"]],
  ["form_name", ["form_name", "form", "lead_form"]],
  ["name", ["full_name", "name", "fullname", "customer_name", "contact_name", "lead_name", "your_name", "client_name", "customer"]],
  ["first_name", ["first_name", "firstname", "first", "given_name"]],
  ["last_name", ["last_name", "lastname", "surname", "family_name", "last"]],
  ["phone", ["phone_number", "phone", "mobile", "mobile_number", "mobile_no", "phone_no", "whatsapp", "whatsapp_number", "contact_number", "contact_no", "contact", "msisdn", "tel", "telephone", "cell", "cell_phone", "number"]],
  ["email", ["email", "email_address", "e_mail", "mail", "work_email", "email_id"]],
  ["company", ["company", "company_name", "business", "business_name", "organisation", "organization", "brand", "shop_name", "store_name"]],
  ["source", ["source", "lead_source", "channel"]],
  ["status", ["status", "lead_status", "stage"]],
  ["product", ["product", "interest", "product_interest", "service", "services", "interested_in", "requirement"]],
]

/** Columns Meta exports that carry no value for sales. */
const IGNORED_HEADERS = new Set(["adset_id", "adset_name", "is_organic", "inbox_url"])

export function normaliseHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

/** Lead-form questions ("what_is_your_business_type?") are answers, not contact fields. */
const QUESTION_HEADER = /^(what|which|how|when|where|why|who|do|does|are|is|will|would|can|please)_|_type$/

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function cleanPhone(raw: string): string {
  let value = raw.trim().replace(/^p:\s*/i, "")
  // Spreadsheet numbers: 9.19113625908E+11 or 9876543210.0
  if (/^\d+(\.\d+)?e\+\d+$/i.test(value)) value = BigInt(Math.round(Number(value))).toString()
  value = value.replace(/\.0+$/, "")
  return value
}

function looksLikePhone(value: string): boolean {
  const cleaned = cleanPhone(value)
  return /^[+\d][\d\s()-]{6,}$/.test(cleaned) && normalizePhoneE164(cleaned).ok
}

/**
 * Best guess at what each column is: header names first (Meta, Google Forms,
 * CRMs, hand-made sheets), then the values (emails, phone numbers) for columns
 * whose header said nothing useful. Each field is used once.
 */
export function detectColumnMapping(headers: string[], sampleRows: string[][]): LeadImportField[] {
  const normalised = headers.map(normaliseHeader)
  const mapping: LeadImportField[] = normalised.map(() => "extra")
  const used = new Set<LeadImportField>()
  const metaExport = normalised.includes("form_id") || normalised.includes("ad_id") || normalised.includes("created_time")

  normalised.forEach((h, i) => {
    if (IGNORED_HEADERS.has(h)) mapping[i] = "ignore"
    if (h === "id" && metaExport && !used.has("meta_lead_id")) {
      mapping[i] = "meta_lead_id"
      used.add("meta_lead_id")
    }
  })
  for (const [field, aliases] of HEADER_ALIASES) {
    if (used.has(field)) continue
    for (const alias of aliases) {
      const index = normalised.findIndex((h, i) => h === alias && mapping[i] === "extra")
      if (index >= 0) {
        mapping[index] = field
        used.add(field)
        break
      }
    }
  }
  // Fuzzy header match ("Your phone number", "Email ID (official)", "WhatsApp No.").
  const fuzzy: [LeadImportField, RegExp][] = [
    ["phone", /phone|mobile|whats_?app|contact_n/],
    ["email", /e_?mail/],
    ["name", /(^|_)name($|_)/],
    ["company", /company|business_name|brand_name|organi[sz]ation/],
    ["campaign", /campaign/],
  ]
  for (const [field, re] of fuzzy) {
    if (used.has(field)) continue
    const index = normalised.findIndex(
      (h, i) => mapping[i] === "extra" && re.test(h) && !/(_id$|^id_)/.test(h) && !QUESTION_HEADER.test(h)
    )
    if (index >= 0) {
      mapping[index] = field
      used.add(field)
    }
  }
  // Value-based fallback for unlabelled columns.
  const samples = sampleRows.slice(0, 25)
  const share = (i: number, test: (v: string) => boolean) => {
    const values = samples.map((r) => r[i] ?? "").filter((v) => v.trim())
    return values.length === 0 ? 0 : values.filter(test).length / values.length
  }
  if (!used.has("email")) {
    const index = mapping.findIndex((m, i) => m === "extra" && share(i, (v) => EMAIL_RE.test(v.trim())) >= 0.6)
    if (index >= 0) {
      mapping[index] = "email"
      used.add("email")
    }
  }
  if (!used.has("phone")) {
    const index = mapping.findIndex((m, i) => m === "extra" && share(i, looksLikePhone) >= 0.6)
    if (index >= 0) {
      mapping[index] = "phone"
      used.add("phone")
    }
  }
  return mapping
}

const SOURCE_ALIASES: Record<string, LeadSource> = {
  meta: "meta_lead_ad",
  facebook: "meta_lead_ad",
  fb: "meta_lead_ad",
  instagram: "meta_lead_ad",
  ig: "meta_lead_ad",
  meta_lead_ad: "meta_lead_ad",
  call: "inbound_call",
  inbound_call: "inbound_call",
  phone: "inbound_call",
  manual: "manual",
  campaign: "campaign",
  google: "campaign",
  website: "other",
}

function parseSource(value: string | undefined): LeadSource | null {
  if (!value) return null
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_")
  if ((LEAD_SOURCES as readonly string[]).includes(key)) return key as LeadSource
  return SOURCE_ALIASES[key] ?? null
}

function parseStatus(value: string | undefined): LeadStatus {
  if (!value) return "new"
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_")
  if ((LEAD_STATUSES as readonly string[]).includes(key)) return key as LeadStatus
  if (key === "converted" || key === "closed_won") return "won"
  if (key === "demo") return "demo_scheduled"
  if (key === "followup") return "follow_up"
  if (key === "closed_lost") return "lost"
  return "new"
}

/** Spreadsheet date (ISO, "dd/mm/yyyy hh:mm", Excel serial) → ISO, or null. */
export function parseSheetDate(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (/^\d{4,5}(\.\d+)?$/.test(v)) {
    const serial = Number(v)
    if (serial > 20_000 && serial < 80_000) return new Date(Math.round((serial - 25_569) * 86_400_000)).toISOString()
  }
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v)
  if (dmy) {
    const [, d, m, y, hh = "0", mm = "0", ss = "0"] = dmy
    const date = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  const date = new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * Turn a mapped sheet into leads. Rows need a usable phone or email; a phone that
 * can't be parsed is kept as an extra detail when the row has an email.
 */
export function buildLeadsFromTable(input: {
  headers: string[]
  rows: string[][]
  mapping: LeadImportField[]
  /** Used when the sheet has no source column (or a value we don't recognise). */
  defaultSource?: LeadSource
  now: string
}): { leads: Lead[]; errors: CsvLeadRowError[] } {
  const { headers, rows, mapping, now } = input
  const hasMetaIds = mapping.includes("meta_lead_id") || mapping.includes("meta_form_id")
  const fallbackSource = input.defaultSource ?? (hasMetaIds ? "meta_lead_ad" : "csv_import")
  const leads: Lead[] = []
  const errors: CsvLeadRowError[] = []

  rows.forEach((row, index) => {
    if (row.every((c) => !c?.trim())) return
    const values: Partial<Record<LeadImportField, string>> = {}
    const extras: Record<string, string> = {}
    mapping.forEach((field, i) => {
      const value = (row[i] ?? "").trim()
      if (!value || field === "ignore") return
      if (field === "extra") extras[normaliseHeader(headers[i] ?? `column_${i + 1}`) || `column_${i + 1}`] = value
      else values[field] ??= value
    })

    const phoneRaw = values.phone ? cleanPhone(values.phone) : ""
    const phone = phoneRaw ? normalizePhoneE164(phoneRaw) : null
    const emailRaw = values.email?.trim().toLowerCase() ?? ""
    const email = EMAIL_RE.test(emailRaw) ? emailRaw : null
    if (emailRaw && !email) extras.email_raw = values.email!
    if (phone && !phone.ok) {
      if (!email) {
        errors.push({ row: index + 2, message: `“${values.phone}” isn't a phone number we can dial, and there's no email` })
        return
      }
      extras.phone_raw = values.phone!
    }
    const phoneE164 = phone?.ok ? phone.e164 : null
    if (!phoneE164 && !email) {
      errors.push({ row: index + 2, message: "No phone number or email" })
      return
    }

    const name =
      values.name ?? ([values.first_name, values.last_name].filter(Boolean).join(" ") || null)
    const createdAt = (values.created_at && parseSheetDate(values.created_at)) || now
    leads.push({
      ...emptyLead(crypto.randomUUID(), createdAt),
      name: (name || email || phoneE164 || "Lead").slice(0, 160),
      phoneE164,
      email,
      company: values.company ?? null,
      source: parseSource(values.source) ?? fallbackSource,
      status: parseStatus(values.status),
      campaignName: values.campaign?.slice(0, 200) ?? null,
      productInterest: values.product?.slice(0, 200) ?? null,
      metaLeadId: values.meta_lead_id?.replace(/^l:/i, "") ?? null,
      metaFormId: values.meta_form_id?.replace(/^f:/i, "") ?? null,
      metaFormName: values.form_name ?? null,
      metaAdId: values.meta_ad_id?.replace(/^ag:|^a:/i, "") ?? null,
      metaAdName: values.ad_name ?? null,
      metaCampaignId: values.meta_campaign_id?.replace(/^c:/i, "") ?? null,
      formAnswers: extras,
      updatedAt: now,
    })
  })
  return { leads, errors }
}

/** Parse delimited text with auto-detected columns (kept for simple callers and tests). */
export function parseLeadsCsv(csvText: string, now: string): { leads: Lead[]; errors: CsvLeadRowError[] } {
  const table = parseSheetText(csvText)
  return buildLeadsFromTable({
    headers: table.headers,
    rows: table.rows,
    mapping: detectColumnMapping(table.headers, table.rows),
    now,
  })
}
