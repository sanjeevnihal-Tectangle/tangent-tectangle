import "server-only"

import { connection } from "next/server"

import type { MessageTemplate } from "@/lib/domain/messaging"
import type { SalesTemplate } from "@/lib/domain/sales"
import { ASSET_REF_PREFIX, assetIdFromRef, type WhatsappAccountOption } from "@/lib/sales/sales-templates"
import { resolveWorkspace } from "@/lib/workspace/server"

/**
 * Shared start of every Sales page: request-time rendering, workspace + permission,
 * schema readiness, and the WhatsApp templates / numbers used for sends.
 */
export async function loadSalesWorkspace(orgSlug: string) {
  // Leads are per-user, time-dependent data (follow-ups due "today").
  await connection()
  const { context, repository } = await resolveWorkspace(orgSlug)
  const allowed = context.permissions.includes("sales.work")
  const schemaReady = allowed ? await repository.salesSchemaReady() : false
  return { context, repository, allowed, schemaReady, nowIso: new Date().toISOString() }
}

export async function loadMessagingForSales(
  repository: Awaited<ReturnType<typeof loadSalesWorkspace>>["repository"]
): Promise<{
  templates: MessageTemplate[]
  whatsappAccounts: WhatsappAccountOption[]
  metaConnected: boolean
  /** Configured quick messages (all of them; the send dialog shows the active ones). */
  salesTemplates: SalesTemplate[]
  salesTemplatesReady: boolean
  /** `asset:<id>` header refs of configured messages → short-lived URLs for previews. */
  mediaPreviewUrls: Record<string, string>
}> {
  const [templates, accounts, salesTemplatesReady] = await Promise.all([
    repository
      .messagingSchemaReady()
      .then((ready) => (ready ? repository.listMessageTemplates() : []))
      .catch(() => []),
    repository.listConnectedAccounts().catch(() => []),
    repository.salesTemplatesReady().catch(() => false),
  ])
  const salesTemplates = salesTemplatesReady ? await repository.listSalesTemplates().catch(() => []) : []
  const assetIds = salesTemplates.flatMap((t) => {
    const id = assetIdFromRef(t.headerMediaUrl)
    return id ? [id] : []
  })
  const assetUrls = assetIds.length ? await repository.resolveAssetUrls(assetIds).catch((): Record<string, string> => ({})) : {}
  const mediaPreviewUrls = Object.fromEntries(
    Object.entries(assetUrls).map(([id, url]) => [`${ASSET_REF_PREFIX}${id}`, url])
  )
  return {
    mediaPreviewUrls,
    salesTemplates,
    salesTemplatesReady,
    templates: templates.filter((t) => t.channel === "whatsapp"),
    whatsappAccounts: accounts
      .filter((a) => a.provider === "whatsapp")
      .map((a) => ({ id: a.id, displayName: a.displayName })),
    metaConnected: accounts.some((a) => ["facebook", "instagram", "meta_ads"].includes(a.provider)),
  }
}
