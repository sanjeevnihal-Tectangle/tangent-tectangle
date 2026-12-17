import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"

import { createSupabaseSalesRepository } from "@/lib/data/sales-repository-supabase"
import type { SalesRepository } from "@/lib/data/sales-types"
import type { ConnectedAccountView } from "@/lib/domain/social"
import { loadAccessToken } from "@/lib/integrations/credentials"
import { resolvePageForInstagram } from "@/lib/messaging/instagram-sync"
import type { Lead } from "@/lib/domain/sales"
import { createdSummary, importLeads, mapMetaLeadToLead } from "@/lib/sales/intake"
import {
  fetchPageLeads,
  getLeadFormName,
  getMetaLead,
  listPagesWithTokens,
  resolvePageToken,
  type GraphFetch,
  type MetaPageRef,
} from "@/lib/sales/meta-leads"

/** Connected-account providers whose tokens can reach Facebook Pages (and so lead forms). */
export const META_LEAD_PROVIDERS = ["facebook", "instagram", "meta_ads"] as const

export interface MetaLeadSyncResult {
  pages: number
  forms: number
  fetched: number
  created: number
  skipped: number
  errors: string[]
}

type TokenLoader = (connectedAccountId: string) => Promise<string | null>

export type MetaAccountRef = Pick<ConnectedAccountView, "id" | "provider" | "externalAccountId" | "displayName">

/** Facebook Pages reachable through the workspace's Meta connections, with page tokens. */
export async function resolveLeadPages(
  accounts: MetaAccountRef[],
  loadToken: TokenLoader,
  fetchImpl: GraphFetch = fetch
): Promise<{ pages: MetaPageRef[]; errors: string[] }> {
  const pages = new Map<string, MetaPageRef>()
  const errors: string[] = []
  for (const account of accounts) {
    if (!(META_LEAD_PROVIDERS as readonly string[]).includes(account.provider)) continue
    const token = await loadToken(account.id).catch(() => null)
    if (!token) {
      errors.push(`${account.displayName}: no stored access token — reconnect it in Integrations.`)
      continue
    }
    try {
      if (account.provider === "facebook") {
        if (!pages.has(account.externalAccountId)) {
          pages.set(account.externalAccountId, await resolvePageToken(token, account.externalAccountId, fetchImpl))
        }
      } else if (account.provider === "instagram") {
        const page = await resolvePageForInstagram({ accessToken: token, igUserId: account.externalAccountId })
        if (!pages.has(page.pageId)) {
          pages.set(page.pageId, { pageId: page.pageId, pageToken: page.pageToken })
        }
      } else {
        for (const page of await listPagesWithTokens(token, fetchImpl)) {
          if (!pages.has(page.pageId)) pages.set(page.pageId, page)
        }
      }
    } catch (error) {
      errors.push(`${account.displayName}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { pages: [...pages.values()], errors }
}

/** Pull every lead from every lead form on the workspace's Pages; new ones become leads. */
export async function syncMetaLeads(input: {
  repository: SalesRepository
  pages: MetaPageRef[]
  actorName: string
  sinceUnix?: number
  now?: string
  fetchImpl?: GraphFetch
}): Promise<MetaLeadSyncResult> {
  const now = input.now ?? new Date().toISOString()
  const result: MetaLeadSyncResult = { pages: input.pages.length, forms: 0, fetched: 0, created: 0, skipped: 0, errors: [] }
  const mapped: Lead[] = []
  for (const page of input.pages) {
    try {
      const pageLeads = await fetchPageLeads(page, { sinceUnix: input.sinceUnix }, input.fetchImpl)
      result.errors.push(...pageLeads.errors)
      for (const { form, leads } of pageLeads.forms) {
        result.forms += 1
        for (const raw of leads) {
          mapped.push(mapMetaLeadToLead(raw, { pageId: page.pageId, formName: form.name ?? null, now }))
        }
      }
    } catch (error) {
      result.errors.push(
        `Page ${page.pageName ?? page.pageId}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  result.fetched = mapped.length
  const imported = await importLeads(input.repository, mapped, {
    byPhone: false,
    actorName: input.actorName,
    summary: createdSummary,
  })
  result.created = imported.created.length
  result.skipped = imported.skipped
  return result
}

// ---------------------------------------------------------------------------
// Webhook (`object: "page"`, field `leadgen`)
// ---------------------------------------------------------------------------

export interface LeadgenWebhookBody {
  object?: string
  entry?: {
    id?: string
    changes?: {
      field?: string
      value?: {
        leadgen_id?: string
        page_id?: string
        form_id?: string
        ad_id?: string
        created_time?: number
      }
    }[]
  }[]
}

export function extractLeadgenEvents(body: LeadgenWebhookBody): { leadgenId: string; pageId: string; formId: string | null }[] {
  if (body.object !== "page") return []
  const events: { leadgenId: string; pageId: string; formId: string | null }[] = []
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "leadgen") continue
      const leadgenId = change.value?.leadgen_id
      const pageId = change.value?.page_id ?? entry.id
      if (leadgenId && pageId) events.push({ leadgenId, pageId, formId: change.value?.form_id ?? null })
    }
  }
  return events
}

/** Workspaces (and a Meta connection in each) that own this Page. */
async function workspacesForPage(
  admin: SupabaseClient,
  pageId: string
): Promise<{ organizationId: string; accounts: MetaAccountRef[] }[]> {
  const orgs = new Set<string>()
  const { data: pageAccounts } = await admin
    .from("connected_accounts")
    .select("organization_id")
    .eq("provider", "facebook")
    .eq("external_account_id", pageId)
  for (const row of (pageAccounts ?? []) as { organization_id: string }[]) orgs.add(row.organization_id)

  // Pages reached through an Instagram / Meta Ads connection: known from earlier syncs.
  const { data: knownLeads } = await admin
    .from("leads")
    .select("organization_id")
    .eq("meta_page_id", pageId)
    .limit(50)
  for (const row of (knownLeads ?? []) as { organization_id: string }[]) orgs.add(row.organization_id)

  const out: { organizationId: string; accounts: MetaAccountRef[] }[] = []
  for (const organizationId of orgs) {
    const { data } = await admin
      .from("connected_accounts")
      .select("id, provider, external_account_id, display_name")
      .eq("organization_id", organizationId)
      .in("provider", [...META_LEAD_PROVIDERS])
    const accounts = ((data ?? []) as { id: string; provider: string; external_account_id: string; display_name: string }[])
      .map((row): MetaAccountRef => ({
        id: row.id,
        provider: row.provider,
        externalAccountId: row.external_account_id,
        displayName: row.display_name,
      }))
      // Prefer the Page's own connection.
      .sort((a, b) => Number(b.provider === "facebook" && b.externalAccountId === pageId) - Number(a.provider === "facebook" && a.externalAccountId === pageId))
    out.push({ organizationId, accounts })
  }
  return out
}

/** Ingest `leadgen` webhook events with a service-role client. Never throws. */
export async function ingestLeadgenWebhook(
  admin: SupabaseClient,
  body: LeadgenWebhookBody,
  fetchImpl: GraphFetch = fetch
): Promise<{ created: number; errors: string[] }> {
  const events = extractLeadgenEvents(body)
  let created = 0
  const errors: string[] = []
  for (const event of events) {
    try {
      const workspaces = await workspacesForPage(admin, event.pageId)
      for (const { organizationId, accounts } of workspaces) {
        const { pages } = await resolveLeadPages(
          accounts,
          (id) => loadAccessToken({ organizationId, connectedAccountId: id }),
          fetchImpl
        )
        const page = pages.find((p) => p.pageId === event.pageId)
        if (!page) {
          errors.push(`No token for page ${event.pageId} in workspace ${organizationId}`)
          continue
        }
        const raw = await getMetaLead(event.leadgenId, page.pageToken, fetchImpl)
        const formId = raw.form_id ?? event.formId
        const formName = formId ? await getLeadFormName(formId, page.pageToken, fetchImpl) : null
        const now = new Date().toISOString()
        const lead = mapMetaLeadToLead({ ...raw, form_id: formId ?? undefined }, { pageId: event.pageId, formName, now })
        const repository = createSupabaseSalesRepository(admin, organizationId, null)
        const imported = await importLeads(repository, [lead], {
          byPhone: false,
          actorName: "Meta webhook",
          summary: createdSummary,
        })
        created += imported.created.length
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  return { created, errors }
}
