import { describe, expect, it, vi } from "vitest"

import { can, DEFAULT_ROLE_PERMISSIONS } from "@/lib/auth/permissions"
import { createDemoSalesRepository, type DemoSalesStore } from "@/lib/data/sales-repository-demo"
import type { MessageTemplate } from "@/lib/domain/messaging"
import {
  applyLeadStatus,
  computePipelineStats,
  emptyLead,
  filterLeads,
  isFollowUpDue,
  type Lead,
} from "@/lib/domain/sales"
import {
  createdSummary,
  dedupeIncomingLeads,
  importLeads,
  mapMetaLeadToLead,
  metaTimeToIso,
  parseLeadsCsv,
} from "@/lib/sales/intake"
import { extractLeadgenEvents, syncMetaLeads } from "@/lib/sales/meta-sync"
import { leadAsContact, sendTemplateToLeads } from "@/lib/sales/template-send"

const NOW = "2026-12-16T10:00:00.000Z"

/** In-memory sales repository (the demo implementation over a plain object, no seed data). */
function memoryRepository() {
  const store: DemoSalesStore = { sales: { leads: [], notes: [], activities: [], templateSends: [] } }
  const repository = createDemoSalesRepository({
    load: async () => store,
    mutate: async (fn) => fn(store),
  })
  return { store, repository }
}

function lead(partial: Partial<Lead> & { id: string }): Lead {
  return { ...emptyLead(partial.id, NOW), name: partial.id, ...partial }
}

describe("Meta lead mapping", () => {
  const raw = {
    id: "1234567890",
    created_time: "2026-12-15T09:30:12+0000",
    field_data: [
      { name: "full_name", values: ["Asha Rao"] },
      { name: "phone_number", values: ["098765 43210"] },
      { name: "email", values: ["Asha@Example.com"] },
      { name: "company_name", values: ["Rao Foods"] },
      { name: "what_is_your_budget?", values: ["₹25k–50k"] },
    ],
    ad_id: "ad1",
    ad_name: "Audit carousel",
    campaign_id: "c1",
    campaign_name: "Diwali leads",
    form_id: "f1",
    platform: "ig",
  }

  it("maps contact fields, normalises the phone and keeps other answers", () => {
    const mapped = mapMetaLeadToLead(raw, { pageId: "p1", formName: "Free audit", now: NOW, id: "lead-1" })
    expect(mapped).toMatchObject({
      id: "lead-1",
      name: "Asha Rao",
      phoneE164: "+919876543210",
      email: "asha@example.com",
      company: "Rao Foods",
      source: "meta_lead_ad",
      status: "new",
      metaLeadId: "1234567890",
      metaPageId: "p1",
      metaFormId: "f1",
      metaFormName: "Free audit",
      metaAdName: "Audit carousel",
      campaignName: "Diwali leads",
      createdAt: "2026-12-15T09:30:12.000Z",
    })
    expect(mapped.formAnswers).toEqual({ "what_is_your_budget?": "₹25k–50k", platform: "ig" })
  })

  it("joins first/last name and keeps an unparseable phone as an answer", () => {
    const mapped = mapMetaLeadToLead(
      {
        id: "9",
        field_data: [
          { name: "first_name", values: ["Ravi"] },
          { name: "last_name", values: ["K"] },
          { name: "phone_number", values: ["12"] },
        ],
      },
      { pageId: null, now: NOW }
    )
    expect(mapped.name).toBe("Ravi K")
    expect(mapped.phoneE164).toBeNull()
    expect(mapped.formAnswers.phone_number).toBe("12")
    expect(mapped.createdAt).toBe(NOW)
  })

  it("converts Meta timestamps", () => {
    expect(metaTimeToIso("2026-01-02T03:04:05+0530", NOW)).toBe("2026-01-01T21:34:05.000Z")
    expect(metaTimeToIso("garbage", NOW)).toBe(NOW)
  })
})

describe("lead de-duplication", () => {
  it("skips known Meta lead ids and duplicates inside the batch", () => {
    const incoming = [
      lead({ id: "a", metaLeadId: "m1" }),
      lead({ id: "b", metaLeadId: "m2" }),
      lead({ id: "c", metaLeadId: "m2" }),
    ]
    const { fresh, duplicates } = dedupeIncomingLeads(
      incoming,
      { metaLeadIds: new Set(["m1"]), phones: new Set() },
      { byPhone: false }
    )
    expect(fresh.map((l) => l.id)).toEqual(["b"])
    expect(duplicates.map((l) => l.id)).toEqual(["a", "c"])
  })

  it("dedupes by phone only when asked (CSV / manual)", () => {
    const incoming = [lead({ id: "a", phoneE164: "+919800000001" }), lead({ id: "b", phoneE164: "+919800000002" })]
    const existing = { metaLeadIds: new Set<string>(), phones: new Set(["+919800000001"]) }
    expect(dedupeIncomingLeads(incoming, existing, { byPhone: true }).fresh.map((l) => l.id)).toEqual(["b"])
    expect(dedupeIncomingLeads(incoming, existing, { byPhone: false }).fresh).toHaveLength(2)
  })

  it("importLeads stores only new leads and logs a created entry for each", async () => {
    const { repository, store } = memoryRepository()
    await repository.insertLeads([lead({ id: "old", metaLeadId: "m1" })])
    const result = await importLeads(
      repository,
      [lead({ id: "x", metaLeadId: "m1" }), lead({ id: "y", metaLeadId: "m2", source: "meta_lead_ad", metaFormName: "Audit" })],
      { byPhone: false, actorName: "Sync", summary: createdSummary }
    )
    expect(result.created.map((l) => l.id)).toEqual(["y"])
    expect(result.skipped).toBe(1)
    expect(store.sales!.activities).toHaveLength(1)
    expect(store.sales!.activities[0]).toMatchObject({ leadId: "y", kind: "created", actorName: "Sync" })
    expect(store.sales!.activities[0]!.summary).toContain("Audit")
  })

  it("a deleted Meta lead is not re-imported", async () => {
    const { repository } = memoryRepository()
    await repository.insertLeads([lead({ id: "old", metaLeadId: "m1" })])
    await repository.deleteLead("old")
    const result = await importLeads(repository, [lead({ id: "new", metaLeadId: "m1" })], {
      byPhone: false,
      actorName: "Sync",
      summary: createdSummary,
    })
    expect(result.created).toHaveLength(0)
  })
})

describe("CSV import parsing", () => {
  it("maps columns, aliases sources/statuses and reports bad rows", () => {
    const csv = [
      "name,phone,email,company,source,status,campaign,city",
      'Asha Rao,9876543210,asha@example.com,"Rao Foods, Pvt",meta,converted,Diwali,Pune',
      "No Contact,,,,,,,",
      "Bad Phone,12,,,,,,",
      "Email Only,,e@x.io,,call,demo,,",
    ].join("\n")
    const { leads, errors } = parseLeadsCsv(csv, NOW)
    expect(leads).toHaveLength(2)
    expect(leads[0]).toMatchObject({
      name: "Asha Rao",
      phoneE164: "+919876543210",
      company: "Rao Foods, Pvt",
      source: "meta_lead_ad",
      status: "won",
      campaignName: "Diwali",
      formAnswers: { city: "Pune" },
    })
    expect(leads[1]).toMatchObject({ email: "e@x.io", source: "inbound_call", status: "demo_scheduled" })
    expect(errors.map((e) => e.row)).toEqual([3, 4])
  })
})

describe("pipeline logic", () => {
  const leads = [
    lead({ id: "1", status: "new", createdAt: NOW }),
    lead({ id: "2", status: "follow_up", nextFollowUpAt: "2026-12-15T09:00:00.000Z", lastContactedAt: NOW }),
    lead({ id: "3", status: "interested", nextFollowUpAt: "2026-12-16T15:00:00.000Z", assignedTo: "u1" }),
    lead({ id: "4", status: "won", nextFollowUpAt: "2026-12-10T09:00:00.000Z", source: "inbound_call" }),
    lead({ id: "5", status: "lost", createdAt: "2026-12-01T00:00:00.000Z" }),
  ]

  it("counts statuses, conversions and follow-ups due", () => {
    const stats = computePipelineStats(leads, NOW)
    expect(stats.total).toBe(5)
    expect(stats.won).toBe(1)
    expect(stats.lost).toBe(1)
    expect(stats.open).toBe(3)
    expect(stats.conversionRate).toBeCloseTo(0.2)
    expect(stats.byStatus.follow_up).toBe(1)
    expect(stats.bySource.inbound_call).toBe(1)
    // Lead 4 is won, so its stale follow-up does not count.
    expect(stats.followUpsDueToday + stats.overdueFollowUps).toBe(2)
    expect(isFollowUpDue(leads[3]!, NOW)).toBe(false)
  })

  it("filters by status, assignee, follow-up and search", () => {
    expect(filterLeads(leads, { statuses: ["new", "lost"] }, NOW).map((l) => l.id)).toEqual(["1", "5"])
    expect(filterLeads(leads, { assignee: "u1" }, NOW).map((l) => l.id)).toEqual(["3"])
    expect(filterLeads(leads, { assignee: "unassigned" }, NOW)).toHaveLength(4)
    expect(filterLeads(leads, { followUpDue: true }, NOW).map((l) => l.id)).toEqual(["2", "3"])
    const named = [lead({ id: "a", name: "Priya Sharma", phoneE164: "+919876500001" }), lead({ id: "b", name: "Arjun" })]
    expect(filterLeads(named, { search: "priya" }, NOW).map((l) => l.id)).toEqual(["a"])
    expect(filterLeads(named, { search: "98765 000" }, NOW).map((l) => l.id)).toEqual(["a"])
  })

  it("sets converted/lost fields on status changes", () => {
    const won = applyLeadStatus(lead({ id: "x", nextFollowUpAt: NOW }), "won", NOW)
    expect(won.convertedAt).toBe(NOW)
    expect(won.nextFollowUpAt).toBeNull()
    const lost = applyLeadStatus(won, "lost", NOW, "  Too expensive ")
    expect(lost.convertedAt).toBeNull()
    expect(lost.lostReason).toBe("Too expensive")
    expect(applyLeadStatus(lost, "follow_up", NOW).lostReason).toBeNull()
  })
})

describe("bulk WhatsApp template sends", () => {
  const template: MessageTemplate = {
    id: "t1",
    channel: "whatsapp",
    productId: null,
    connectedAccountId: null,
    name: "intro_offer",
    language: "en",
    category: "marketing",
    bodyComponents: { bodyText: "Hi {{1}}, thanks for your interest in {{2}}!", variableExamples: [] },
    status: "approved",
    metaTemplateId: null,
    metaNamespace: null,
    rejectionReason: null,
    updatedAt: NOW,
  }

  it("sends to each lead with a phone, records sends and timeline entries", async () => {
    const { repository, store } = memoryRepository()
    const leads = [
      lead({ id: "a", name: "Asha Rao", phoneE164: "+919800000001", company: "Rao Foods" }),
      lead({ id: "b", name: "Ravi", phoneE164: "+919800000002" }),
      lead({ id: "c", name: "No Phone", email: "np@example.com" }),
    ]
    const sendOne = vi.fn(async ({ lead: l, bodyParameters }: { lead: Lead; bodyParameters: string[] }) => {
      if (l.id === "b") throw new Error("(#131026) Message undeliverable")
      return { messageId: `wamid.${l.id}:${bodyParameters.join("|")}` }
    })

    const result = await sendTemplateToLeads({
      repository,
      leads,
      template,
      connectedAccountId: "acc1",
      variableMapping: { "1": "attr:first_name", "2": "attr:company" },
      actorName: "Kabir",
      sendOne,
    })

    expect(sendOne).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ sent: 1, failed: 1, skipped: 1 })
    expect(result.outcomes.map((o) => o.status)).toEqual(["sent", "failed", "skipped"])
    expect(result.outcomes[0]!.providerMessageId).toBe("wamid.a:Asha|Rao Foods")

    const sends = store.sales!.templateSends
    expect(sends).toHaveLength(2)
    expect(sends.find((s) => s.leadId === "a")).toMatchObject({ status: "sent", templateName: "intro_offer", bodyParameters: ["Asha", "Rao Foods"] })
    expect(sends.find((s) => s.leadId === "b")).toMatchObject({ status: "failed", errorMessage: "(#131026) Message undeliverable" })
    expect(store.sales!.activities.filter((a) => a.kind === "whatsapp_template")).toHaveLength(2)
  })

  it("exposes lead fields as template attributes", () => {
    const contact = leadAsContact(lead({ id: "a", name: "Asha Rao", campaignName: "Diwali", formAnswers: { city: "Pune" } }))
    expect(contact.attributes).toMatchObject({ first_name: "Asha", campaign: "Diwali", city: "Pune" })
    expect(contact.consentWhatsapp).toBe("opted_in")
  })
})

describe("Meta Lead Ads sync", () => {
  function graph(routes: Record<string, unknown>) {
    return vi.fn(async (url: string) => {
      const { pathname, searchParams } = new URL(url)
      const key = `${pathname.replace(/^\/v[\d.]+/, "")}${searchParams.get("after") ? `?after=${searchParams.get("after")}` : ""}`
      const body = routes[key]
      return new Response(JSON.stringify(body ?? { error: { message: `no route ${key}` } }), { status: body ? 200 : 404 })
    })
  }

  const routes = {
    "/p1/leadgen_forms": { data: [{ id: "f1", name: "Free audit" }] },
    "/f1/leads": {
      data: [{ id: "L1", form_id: "f1", field_data: [{ name: "full_name", values: ["One"] }, { name: "phone_number", values: ["9800000001"] }] }],
      paging: { next: "https://graph.facebook.com/v21.0/f1/leads?after=c2&access_token=tok" },
    },
    "/f1/leads?after=c2": {
      data: [{ id: "L2", form_id: "f1", field_data: [{ name: "email", values: ["two@example.com"] }] }],
    },
  }

  it("pulls every lead across pages of results and dedupes on the next sync", async () => {
    const { repository } = memoryRepository()
    const fetchImpl = graph(routes)
    const page = { pageId: "p1", pageToken: "tok" }

    const first = await syncMetaLeads({ repository, pages: [page], actorName: "Sync", now: NOW, fetchImpl })
    expect(first).toMatchObject({ pages: 1, forms: 1, fetched: 2, created: 2, skipped: 0, errors: [] })
    const stored = await repository.listLeads()
    expect(stored.map((l) => l.metaLeadId).sort()).toEqual(["L1", "L2"])
    expect(stored.find((l) => l.metaLeadId === "L1")).toMatchObject({ metaFormName: "Free audit", metaPageId: "p1", phoneE164: "+919800000001" })

    const second = await syncMetaLeads({ repository, pages: [page], actorName: "Sync", now: NOW, fetchImpl })
    expect(second).toMatchObject({ fetched: 2, created: 0, skipped: 2 })
    expect(await repository.listLeads()).toHaveLength(2)
  })

  it("reports permission problems with a leads_retrieval hint", async () => {
    const { repository } = memoryRepository()
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "(#200) Requires leads_retrieval permission" } }), { status: 403 })
    )
    const result = await syncMetaLeads({ repository, pages: [{ pageId: "p1", pageToken: "tok" }], actorName: "Sync", now: NOW, fetchImpl })
    expect(result.created).toBe(0)
    expect(result.errors[0]).toMatch(/leads_retrieval/)
  })

  it("extracts leadgen webhook events", () => {
    expect(
      extractLeadgenEvents({
        object: "page",
        entry: [
          { id: "p1", changes: [{ field: "leadgen", value: { leadgen_id: "L9", page_id: "p1", form_id: "f1" } }, { field: "feed", value: {} }] },
        ],
      })
    ).toEqual([{ leadgenId: "L9", pageId: "p1", formId: "f1" }])
    expect(extractLeadgenEvents({ object: "instagram", entry: [] })).toEqual([])
  })
})

describe("sales permissions", () => {
  it("sales executives work leads but cannot import, assign others or delete", () => {
    expect(can("sales", "sales.work")).toBe(true)
    expect(can("sales", "sales.manage")).toBe(false)
    expect(can("sales", "campaigns.manage")).toBe(false)
    expect(DEFAULT_ROLE_PERMISSIONS.owner).toContain("sales.manage")
    expect(can("marketer", "sales.manage")).toBe(true)
    expect(can("viewer", "sales.work")).toBe(false)
  })
})

describe("sales WhatsApp templates", async () => {
  const { salesTemplateProblems, defaultVariableMapping, previewForLead, resolveSalesTemplateAccount } = await import(
    "@/lib/sales/sales-templates"
  )
  const { shouldAdvanceStatus } = await import("@/lib/domain/sales")
  const template = {
    id: "tpl-1",
    channel: "whatsapp",
    productId: null,
    connectedAccountId: null,
    name: "intro_after_call",
    language: "en",
    category: "utility",
    bodyComponents: { bodyText: "Hi {{1}}, this is {{2}} from Krackbot. {{3}}", variableExamples: [] },
    status: "approved",
    metaTemplateId: null,
    metaNamespace: null,
    rejectionReason: null,
    updatedAt: NOW,
  } as MessageTemplate
  const accounts = [{ id: "wa-1", displayName: "+91 80000 00000" }]
  const config = {
    templateId: "tpl-1",
    connectedAccountId: null,
    variableMapping: { "1": "attr:first_name", "2": "attr:agent_first_name", "3": "literal:Can we talk today?" },
    headerMediaUrl: null,
  }

  it("fills the lead's and the sales exec's details", () => {
    const yasir = lead({ id: "l1", name: "Yasir Khan", phoneE164: "+919622119644" })
    expect(previewForLead(template, config.variableMapping, yasir, "Sanjeev Nihal")).toBe(
      "Hi Yasir, this is Sanjeev from Krackbot. Can we talk today?"
    )
    expect(defaultVariableMapping(["1", "2"])).toEqual({ "1": "attr:first_name", "2": "literal:" })
  })

  it("reports why a message can't be sent", () => {
    expect(salesTemplateProblems(config, [template], accounts)).toEqual([])
    expect(salesTemplateProblems(config, [{ ...template, status: "pending_meta" } as MessageTemplate], accounts)).toEqual([
      "template_not_approved",
    ])
    expect(salesTemplateProblems({ ...config, connectedAccountId: "gone" }, [template], accounts)).toEqual([
      "number_disconnected",
    ])
    expect(salesTemplateProblems(config, [], [])).toEqual(["template_missing", "no_whatsapp_number"])
    expect(
      salesTemplateProblems({ ...config, variableMapping: { ...config.variableMapping, "3": "literal:" } }, [template], accounts)
    ).toEqual(["empty_fixed_text"])
    expect(resolveSalesTemplateAccount(config, accounts)?.id).toBe("wa-1")
  })

  it("guesses named variables and flags empty ones in previews", async () => {
    const { assetIdFromRef, EMPTY_VARIABLE_MARKER } = await import("@/lib/sales/sales-templates")
    expect(defaultVariableMapping(["account", "custom_message", "first_name", "agent"])).toEqual({
      account: "attr:company",
      custom_message: "literal:",
      first_name: "attr:first_name",
      agent: "attr:agent_first_name",
    })
    const named = {
      ...template,
      bodyComponents: { bodyText: "Hello {{account}} team! {{custom_message}}", variableExamples: [] },
    } as MessageTemplate
    const noCompany = lead({ id: "l9", name: "Yasir Khan" })
    expect(previewForLead(named, { account: "attr:company", custom_message: "literal:Hi" }, noCompany, "A", { markEmpty: true })).toBe(
      `Hello ${EMPTY_VARIABLE_MARKER} team! Hi`
    )
    expect(assetIdFromRef("asset:abc")).toBe("abc")
    expect(assetIdFromRef("https://x.io/a.png")).toBeNull()
  })

  it("only moves leads forward", () => {
    expect(shouldAdvanceStatus("new", "contacted")).toBe(true)
    expect(shouldAdvanceStatus("interested", "contacted")).toBe(false)
    expect(shouldAdvanceStatus("won", "contacted")).toBe(false)
    expect(shouldAdvanceStatus("lost", "contacted")).toBe(false)
  })

  it("names the configured message on the timeline", async () => {
    const { repository } = memoryRepository()
    const yasir = await repository.saveLead(lead({ id: "l2", name: "Yasir Khan", phoneE164: "+919622119644" }))
    const sendOne = vi.fn(async (_input: { bodyParameters: string[] }) => ({ messageId: "wamid.1" }))
    const result = await sendTemplateToLeads({
      repository,
      leads: [yasir],
      template,
      connectedAccountId: "wa-1",
      variableMapping: config.variableMapping,
      actorName: "Sanjeev Nihal",
      label: "Intro after call",
      sendOne,
    })
    expect(result.sent).toBe(1)
    expect(sendOne.mock.calls[0]![0].bodyParameters).toEqual(["Yasir", "Sanjeev", "Can we talk today?"])
    const activities = await repository.listLeadActivities("l2")
    expect(activities[0]!.summary).toBe("WhatsApp “Intro after call” sent")
  })

  it("stores configured messages in the demo repository", async () => {
    const { repository } = memoryRepository()
    await repository.saveSalesTemplate({ ...config, id: "b", label: "B", description: null, moveToStatus: null, sortOrder: 1, active: true, updatedAt: NOW })
    await repository.saveSalesTemplate({ ...config, id: "a", label: "A", description: null, moveToStatus: "contacted", sortOrder: 0, active: true, updatedAt: NOW })
    expect((await repository.listSalesTemplates()).map((t) => t.id)).toEqual(["a", "b"])
    await repository.deleteSalesTemplate("a")
    expect((await repository.listSalesTemplates()).map((t) => t.id)).toEqual(["b"])
  })
})
