import type { NewLeadTemplateSendInput, SalesRepository } from "@/lib/data/sales-types"
import { DEMO_MEMBERS, DEMO_USER } from "@/lib/demo/workspace"
import {
  emptyLead,
  type Lead,
  type LeadActivity,
  type LeadNote,
  type LeadTemplateSend,
  type SalesAssignee,
  type SalesTemplate,
} from "@/lib/domain/sales"

export interface DemoSalesData {
  leads: (Lead & { deletedAt?: string | null })[]
  notes: LeadNote[]
  activities: LeadActivity[]
  templateSends: LeadTemplateSend[]
  salesTemplates?: SalesTemplate[]
}

export interface DemoSalesStore {
  sales?: DemoSalesData
}

const DEMO_ASSIGNEES: SalesAssignee[] = [
  { userId: DEMO_USER.id, name: DEMO_USER.name },
  ...DEMO_MEMBERS.filter((m) => m.status === "active" && m.name !== DEMO_USER.name).map((m) => ({
    userId: m.id,
    name: m.name,
  })),
]

function daysFrom(now: Date, days: number, hour = 11): string {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  date.setHours(hour, 0, 0, 0)
  return date.toISOString()
}

/** Sample pipeline so the Sales pages have something to show in demo mode. */
export function seedDemoSales(now: Date = new Date()): DemoSalesData {
  const me = DEMO_USER.id
  const kabir = DEMO_ASSIGNEES[1]?.userId ?? me
  const make = (partial: Partial<Lead> & { id: string; name: string }): Lead => ({
    ...emptyLead(partial.id, partial.createdAt ?? daysFrom(now, -1)),
    ...partial,
  })

  const leads: Lead[] = [
    make({
      id: "demo-lead-1",
      name: "Priya Sharma",
      phoneE164: "+919876500001",
      email: "priya@greenleafcafe.example",
      company: "Greenleaf Café",
      source: "meta_lead_ad",
      status: "new",
      campaignName: "Diwali lead form — Bengaluru",
      metaLeadId: "demo-meta-1001",
      metaFormName: "Free marketing audit",
      metaAdName: "Audit carousel v2",
      formAnswers: { business_type: "Café / restaurant", monthly_budget: "₹25k–50k" },
      assignedTo: me,
      createdAt: daysFrom(now, 0, 9),
    }),
    make({
      id: "demo-lead-2",
      name: "Arjun Patel",
      phoneE164: "+919876500002",
      company: "Patel Fitness Studio",
      source: "meta_lead_ad",
      status: "contacted",
      campaignName: "Gym owners — lead gen",
      metaLeadId: "demo-meta-1002",
      metaFormName: "Book a demo",
      formAnswers: { business_type: "Gym", city: "Ahmedabad" },
      assignedTo: me,
      lastContactedAt: daysFrom(now, -1, 15),
      nextFollowUpAt: daysFrom(now, 0, 16),
      createdAt: daysFrom(now, -2),
    }),
    make({
      id: "demo-lead-3",
      name: "Meera Iyer",
      phoneE164: "+919876500003",
      email: "meera@iyerboutique.example",
      company: "Iyer Boutique",
      source: "inbound_call",
      status: "interested",
      productInterest: "Social media + WhatsApp automation",
      assignedTo: kabir,
      lastContactedAt: daysFrom(now, -1, 12),
      nextFollowUpAt: daysFrom(now, 1, 11),
      createdAt: daysFrom(now, -4),
    }),
    make({
      id: "demo-lead-4",
      name: "Rahul Verma",
      phoneE164: "+919876500004",
      company: "Verma Realty",
      source: "campaign",
      status: "follow_up",
      campaignName: "Google search — real estate",
      assignedTo: kabir,
      lastContactedAt: daysFrom(now, -3, 10),
      nextFollowUpAt: daysFrom(now, -1, 10),
      createdAt: daysFrom(now, -6),
    }),
    make({
      id: "demo-lead-5",
      name: "Sneha Kulkarni",
      phoneE164: "+919876500005",
      email: "sneha@kulkarnidental.example",
      company: "Kulkarni Dental",
      source: "manual",
      status: "demo_scheduled",
      assignedTo: me,
      lastContactedAt: daysFrom(now, -2, 17),
      nextFollowUpAt: daysFrom(now, 2, 15),
      createdAt: daysFrom(now, -8),
    }),
    make({
      id: "demo-lead-6",
      name: "Vikram Singh",
      phoneE164: "+919876500006",
      company: "Singh Logistics",
      source: "meta_lead_ad",
      status: "won",
      campaignName: "Diwali lead form — Bengaluru",
      metaLeadId: "demo-meta-1006",
      assignedTo: me,
      lastContactedAt: daysFrom(now, -5),
      convertedAt: daysFrom(now, -5),
      createdAt: daysFrom(now, -12),
    }),
    make({
      id: "demo-lead-7",
      name: "Fatima Khan",
      phoneE164: "+919876500007",
      source: "csv_import",
      status: "lost",
      lostReason: "Went with an agency",
      assignedTo: kabir,
      lastContactedAt: daysFrom(now, -7),
      createdAt: daysFrom(now, -15),
    }),
    make({
      id: "demo-lead-8",
      name: "Karthik Reddy",
      phoneE164: "+919876500008",
      source: "meta_lead_ad",
      status: "new",
      campaignName: "Gym owners — lead gen",
      metaLeadId: "demo-meta-1008",
      formAnswers: { business_type: "Yoga studio" },
      createdAt: daysFrom(now, 0, 8),
    }),
  ]

  const activities: LeadActivity[] = leads.map((lead) => ({
    id: `demo-act-created-${lead.id}`,
    leadId: lead.id,
    kind: "created",
    callOutcome: null,
    callDirection: null,
    durationSeconds: null,
    summary:
      lead.source === "meta_lead_ad"
        ? `Lead captured from Meta form “${lead.metaFormName ?? "Lead form"}”`
        : "Lead added",
    metadata: {},
    actorId: null,
    actorName: "System",
    occurredAt: lead.createdAt,
  }))
  activities.push({
    id: "demo-act-call-2",
    leadId: "demo-lead-2",
    kind: "call",
    callOutcome: "call_back_later",
    callDirection: "outbound",
    durationSeconds: 94,
    summary: "Asked to call back after 4pm — evaluating options this week.",
    metadata: {},
    actorId: me,
    actorName: DEMO_USER.name,
    occurredAt: daysFrom(now, -1, 15),
  })

  const notes: LeadNote[] = [
    {
      id: "demo-note-3",
      leadId: "demo-lead-3",
      body: "Runs 2 boutiques. Wants WhatsApp broadcasts for new arrivals. Budget ~₹15k/month. Send pricing deck.",
      authorId: kabir,
      authorName: DEMO_ASSIGNEES[1]?.name ?? "Teammate",
      createdAt: daysFrom(now, -1, 12),
      updatedAt: daysFrom(now, -1, 12),
    },
  ]

  return { leads, notes, activities, templateSends: [] }
}

/**
 * Demo-store implementation. `load`/`mutate` are the demo repository's own
 * (serialised read-modify-write on .tangent-demo/store.json).
 */
export function createDemoSalesRepository(store: {
  load: () => Promise<DemoSalesStore>
  mutate: <T>(fn: (data: DemoSalesStore) => T | Promise<T>) => Promise<T>
}): SalesRepository {
  async function read(): Promise<DemoSalesData> {
    const data = await store.load()
    if (data.sales) return data.sales
    return store.mutate((d) => (d.sales ??= seedDemoSales()))
  }
  function write<T>(fn: (sales: DemoSalesData) => T): Promise<T> {
    return store.mutate((d) => fn((d.sales ??= seedDemoSales())))
  }
  const live = (sales: DemoSalesData) => sales.leads.filter((l) => !l.deletedAt)
  const strip = ({ deletedAt: _deleted, ...lead }: Lead & { deletedAt?: string | null }): Lead => lead

  return {
    async salesSchemaReady() {
      return true
    },

    async listLeads(options) {
      const sales = await read()
      return live(sales)
        .map(strip)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, options?.limit ?? 1000)
    },

    async getLead(id) {
      const lead = live(await read()).find((l) => l.id === id)
      return lead ? strip(lead) : null
    },

    async saveLead(lead) {
      return write((sales) => {
        const saved: Lead = { ...lead, updatedAt: new Date().toISOString() }
        const index = sales.leads.findIndex((l) => l.id === lead.id)
        if (index >= 0) sales.leads[index] = saved
        else sales.leads.unshift(saved)
        return saved
      })
    },

    async deleteLead(id) {
      await write((sales) => {
        const lead = sales.leads.find((l) => l.id === id)
        if (lead) lead.deletedAt = new Date().toISOString()
      })
    },

    async findExistingLeadKeys({ metaLeadIds, phones }) {
      const sales = await read()
      const metaWanted = new Set(metaLeadIds)
      const phoneWanted = new Set(phones)
      const found = { metaLeadIds: new Set<string>(), phones: new Set<string>() }
      for (const lead of sales.leads) {
        if (lead.metaLeadId && metaWanted.has(lead.metaLeadId)) found.metaLeadIds.add(lead.metaLeadId)
        if (!lead.deletedAt && lead.phoneE164 && phoneWanted.has(lead.phoneE164)) {
          found.phones.add(lead.phoneE164)
        }
      }
      return found
    },

    async insertLeads(leads) {
      return write((sales) => {
        const existingMeta = new Set(sales.leads.map((l) => l.metaLeadId).filter(Boolean))
        const created: Lead[] = []
        for (const lead of leads) {
          if (lead.metaLeadId && existingMeta.has(lead.metaLeadId)) continue
          if (lead.metaLeadId) existingMeta.add(lead.metaLeadId)
          created.push(lead)
        }
        sales.leads.unshift(...created)
        return created
      })
    },

    async listLeadNotes(leadId) {
      return (await read()).notes
        .filter((n) => n.leadId === leadId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    },

    async saveLeadNote({ id, leadId, body, authorName }) {
      return write((sales) => {
        const now = new Date().toISOString()
        const existing = sales.notes.find((n) => n.id === id)
        if (existing) {
          existing.body = body
          existing.updatedAt = now
          return { ...existing }
        }
        const note: LeadNote = {
          id,
          leadId,
          body,
          authorId: DEMO_USER.id,
          authorName,
          createdAt: now,
          updatedAt: now,
        }
        sales.notes.unshift(note)
        return note
      })
    },

    async deleteLeadNote(id) {
      await write((sales) => {
        sales.notes = sales.notes.filter((n) => n.id !== id)
      })
    },

    async listLeadActivities(leadId) {
      return (await read()).activities
        .filter((a) => a.leadId === leadId)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    },

    async addLeadActivities(inputs) {
      return write((sales) => {
        const now = new Date().toISOString()
        const created = inputs.map(
          (input): LeadActivity => ({
            id: crypto.randomUUID(),
            leadId: input.leadId,
            kind: input.kind,
            callOutcome: input.callOutcome ?? null,
            callDirection: input.callDirection ?? null,
            durationSeconds: input.durationSeconds ?? null,
            summary: input.summary,
            metadata: input.metadata ?? {},
            actorId: DEMO_USER.id,
            actorName: input.actorName,
            occurredAt: input.occurredAt ?? now,
          })
        )
        sales.activities.unshift(...created)
        return created
      })
    },

    async listLeadTemplateSends(leadId) {
      return (await read()).templateSends
        .filter((s) => s.leadId === leadId)
        .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
    },

    async recordLeadTemplateSends(inputs: NewLeadTemplateSendInput[]) {
      return write((sales) => {
        const now = new Date().toISOString()
        const created = inputs.map(
          (input): LeadTemplateSend => ({
            id: crypto.randomUUID(),
            ...input,
            sentBy: DEMO_USER.id,
            sentAt: now,
          })
        )
        sales.templateSends.unshift(...created)
        return created
      })
    },

    async salesTemplatesReady() {
      return true
    },

    async listSalesTemplates() {
      return [...((await read()).salesTemplates ?? [])].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label)
      )
    },

    async saveSalesTemplate(template) {
      return write((sales) => {
        const list = (sales.salesTemplates ??= [])
        const saved = { ...template, updatedAt: new Date().toISOString() }
        const index = list.findIndex((t) => t.id === template.id)
        if (index >= 0) list[index] = saved
        else list.push(saved)
        return saved
      })
    },

    async deleteSalesTemplate(id) {
      await write((sales) => {
        sales.salesTemplates = (sales.salesTemplates ?? []).filter((t) => t.id !== id)
      })
    },

    async listSalesAssignees() {
      return DEMO_ASSIGNEES
    },
  }
}
