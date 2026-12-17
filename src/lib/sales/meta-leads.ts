import { IntegrationError } from "@/lib/integrations/gateway"
import type { MetaLeadgenLead } from "@/lib/sales/intake"

const META_GRAPH_VERSION = "v21.0"
const META_GRAPH = `https://graph.facebook.com/${META_GRAPH_VERSION}`

export type GraphFetch = (input: string, init?: RequestInit) => Promise<Response>

export const META_LEAD_FIELDS =
  "id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform,is_organic"

function graphUrl(path: string, accessToken: string, params?: Record<string, string>): string {
  const url = new URL(path.startsWith("http") ? path : `${META_GRAPH}${path}`)
  if (!url.searchParams.has("access_token")) url.searchParams.set("access_token", accessToken)
  for (const [k, v] of Object.entries(params ?? {})) url.searchParams.set(k, v)
  return url.toString()
}

function leadsPermissionHint(detail: string): string {
  if (/leads_retrieval|permission|\(#200\)|\(#10\)|\(#190\)/i.test(detail)) {
    return `${detail} — the Meta token needs the leads_retrieval, pages_show_list, pages_read_engagement, pages_manage_metadata and pages_manage_ads permissions, and the user/System User must have a task on the Page (Leads access in Page settings).`
  }
  return detail
}

async function graphGet<T>(
  fetchImpl: GraphFetch,
  path: string,
  accessToken: string,
  params?: Record<string, string>
): Promise<T> {
  const response = await fetchImpl(graphUrl(path, accessToken, params))
  const text = await response.text().catch(() => "")
  if (!response.ok) {
    let detail = text.slice(0, 280)
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string; error_user_msg?: string } }
      detail = parsed.error?.error_user_msg || parsed.error?.message || detail
    } catch {
      /* keep raw */
    }
    const path0 = path.startsWith("http") ? new URL(path).pathname : path
    throw new IntegrationError(
      `Meta Graph GET ${path0} failed (${response.status}): ${leadsPermissionHint(detail)}`,
      "provider_error"
    )
  }
  return JSON.parse(text) as T
}

interface Paged<T> {
  data?: T[]
  paging?: { next?: string }
}

async function getAllPages<T>(
  fetchImpl: GraphFetch,
  path: string,
  accessToken: string,
  params: Record<string, string>,
  maxItems: number
): Promise<T[]> {
  const out: T[] = []
  let page = await graphGet<Paged<T>>(fetchImpl, path, accessToken, params)
  out.push(...(page.data ?? []))
  while (page.paging?.next && out.length < maxItems) {
    page = await graphGet<Paged<T>>(fetchImpl, page.paging.next, accessToken)
    out.push(...(page.data ?? []))
  }
  return out.slice(0, maxItems)
}

export interface MetaLeadForm {
  id: string
  name?: string
  status?: string
}

export interface MetaPageRef {
  pageId: string
  pageName?: string
  pageToken: string
}

/** Pages (with page tokens) the token can see: /me/accounts, then Business-owned pages. */
export async function listPagesWithTokens(
  accessToken: string,
  fetchImpl: GraphFetch = fetch
): Promise<MetaPageRef[]> {
  const byId = new Map<string, MetaPageRef>()
  const add = (pages: { id: string; name?: string; access_token?: string }[]) => {
    for (const page of pages) {
      if (page.access_token && !byId.has(page.id)) {
        byId.set(page.id, { pageId: page.id, pageName: page.name, pageToken: page.access_token })
      }
    }
  }
  add(
    await getAllPages<{ id: string; name?: string; access_token?: string }>(
      fetchImpl,
      "/me/accounts",
      accessToken,
      { fields: "id,name,access_token", limit: "100" },
      500
    ).catch(() => [])
  )
  const businesses = await getAllPages<{ id: string }>(
    fetchImpl,
    "/me/businesses",
    accessToken,
    { fields: "id", limit: "50" },
    50
  ).catch(() => [])
  for (const business of businesses) {
    for (const edge of ["owned_pages", "client_pages"]) {
      add(
        await getAllPages<{ id: string; name?: string; access_token?: string }>(
          fetchImpl,
          `/${business.id}/${edge}`,
          accessToken,
          { fields: "id,name,access_token", limit: "100" },
          500
        ).catch(() => [])
      )
    }
  }
  return [...byId.values()]
}

/** Page token for one page id; falls back to the given token (it may already be a page token). */
export async function resolvePageToken(
  accessToken: string,
  pageId: string,
  fetchImpl: GraphFetch = fetch
): Promise<MetaPageRef> {
  const page = await graphGet<{ id?: string; name?: string; access_token?: string }>(
    fetchImpl,
    `/${pageId}`,
    accessToken,
    { fields: "id,name,access_token" }
  ).catch(() => null)
  return { pageId, pageName: page?.name, pageToken: page?.access_token ?? accessToken }
}

export async function listLeadForms(
  page: MetaPageRef,
  fetchImpl: GraphFetch = fetch
): Promise<MetaLeadForm[]> {
  return getAllPages<MetaLeadForm>(
    fetchImpl,
    `/${page.pageId}/leadgen_forms`,
    page.pageToken,
    { fields: "id,name,status", limit: "100" },
    500
  )
}

export async function listFormLeads(
  form: MetaLeadForm,
  page: MetaPageRef,
  options: { sinceUnix?: number; maxLeads?: number } = {},
  fetchImpl: GraphFetch = fetch
): Promise<MetaLeadgenLead[]> {
  const params: Record<string, string> = { fields: META_LEAD_FIELDS, limit: "100" }
  if (options.sinceUnix) {
    params.filtering = JSON.stringify([
      { field: "time_created", operator: "GREATER_THAN", value: options.sinceUnix },
    ])
  }
  return getAllPages<MetaLeadgenLead>(
    fetchImpl,
    `/${form.id}/leads`,
    page.pageToken,
    params,
    options.maxLeads ?? 5000
  )
}

/** One lead by id (webhook `leadgen` events carry only ids). */
export async function getMetaLead(
  leadgenId: string,
  pageToken: string,
  fetchImpl: GraphFetch = fetch
): Promise<MetaLeadgenLead> {
  return graphGet<MetaLeadgenLead>(fetchImpl, `/${leadgenId}`, pageToken, { fields: META_LEAD_FIELDS })
}

export async function getLeadFormName(
  formId: string,
  pageToken: string,
  fetchImpl: GraphFetch = fetch
): Promise<string | null> {
  const form = await graphGet<{ name?: string }>(fetchImpl, `/${formId}`, pageToken, {
    fields: "name",
  }).catch(() => null)
  return form?.name ?? null
}

export interface PageLeadsResult {
  pageId: string
  pageName?: string
  forms: { form: MetaLeadForm; leads: MetaLeadgenLead[] }[]
  errors: string[]
}

/** Every lead on every lead form of a page (Meta keeps leads for 90 days). */
export async function fetchPageLeads(
  page: MetaPageRef,
  options: { sinceUnix?: number } = {},
  fetchImpl: GraphFetch = fetch
): Promise<PageLeadsResult> {
  const result: PageLeadsResult = { pageId: page.pageId, pageName: page.pageName, forms: [], errors: [] }
  const forms = await listLeadForms(page, fetchImpl)
  for (const form of forms) {
    try {
      const leads = await listFormLeads(form, page, { sinceUnix: options.sinceUnix }, fetchImpl)
      result.forms.push({ form, leads })
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  return result
}
