import { afterEach, describe, expect, it, vi } from "vitest"

import type { WorkspaceRepository } from "@/lib/data/types"
import { syncInstagramInbox } from "@/lib/messaging/instagram-sync"

const IG_USER = "ig-us"
const PAGE = { id: "page-1", access_token: "page-token", instagram_business_account: { id: IG_USER, username: "us" } }

function conversation(id: string, messageIds: string[]) {
  return {
    id,
    updated_time: "2026-12-01T10:00:00+0000",
    participants: { data: [{ id: IG_USER, username: "us" }, { id: `cust-${id}`, username: `cust_${id}` }] },
    messages: {
      data: messageIds.map((mid, i) => ({
        id: mid,
        message: `hello ${mid}`,
        created_time: `2026-12-01T10:0${i}:00+0000`,
        from: { id: `cust-${id}` },
      })),
    },
  }
}

/** Fake Graph API. Returns the list of request paths it served (minus page resolution). */
function mockGraph(conversations: ReturnType<typeof conversation>[]) {
  const requested: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL) => {
      const path = url.pathname.replace(/^\/v[\d.]+/, "")
      if (path !== "/me/accounts") requested.push(path)
      const byId = conversations.find((c) => path === `/${c.id}`)
      const body =
        path === "/me/accounts"
          ? { data: [PAGE] }
          : path.endsWith("/conversations")
            ? url.searchParams.get("fields") === "id,updated_time"
              ? { data: conversations.map(({ id, updated_time }) => ({ id, updated_time })) }
              : { data: conversations }
            : (byId ?? { data: [] })
      return new Response(JSON.stringify(body), { status: 200 })
    })
  )
  return requested
}

/** In-memory repository with just the calls the sync makes, counting writes. */
function fakeRepository(stored: string[]) {
  const ids = new Set(stored)
  const calls = { threadUpserts: 0, messageUpserts: 0, lookups: 0 }
  const repository = {
    async findExistingProviderMessageIds(providerMessageIds: string[]) {
      calls.lookups += 1
      return new Set(providerMessageIds.filter((id) => ids.has(id)))
    },
    async upsertConversationThread(input: { externalThreadKey: string; participantName: string }) {
      calls.threadUpserts += 1
      return { id: `thread-${input.externalThreadKey}`, participantName: input.participantName, participantHandle: "" }
    },
    async upsertConversationMessage(input: { providerMessageId: string | null; threadId: string; body: string }) {
      calls.messageUpserts += 1
      const created = !ids.has(input.providerMessageId ?? "")
      if (input.providerMessageId) ids.add(input.providerMessageId)
      return { message: { id: `msg-${input.providerMessageId}`, body: input.body }, created }
    },
  }
  return { repository: repository as unknown as WorkspaceRepository, calls }
}

const baseInput = {
  organizationId: "org-1",
  connectedAccountId: "acct-1",
  igUserId: IG_USER,
  ourIgUsername: "us",
}

describe("syncInstagramInbox light polling", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("does no writes when nothing new arrived", async () => {
    mockGraph([conversation("c1", ["m1", "m2"]), conversation("c2", ["m3"])])
    const { repository, calls } = fakeRepository(["m1", "m2", "m3"])
    const result = await syncInstagramInbox({
      ...baseInput,
      connectedAccountId: "acct-idle",
      repository,
      accessToken: "token-idle",
      light: true,
    })
    expect(calls).toEqual({ threadUpserts: 0, messageUpserts: 0, lookups: 1 })
    expect(result.newInbound).toEqual([])
    expect(result.messages).toBe(0)
  })

  it("writes only the conversation and message that are new", async () => {
    mockGraph([conversation("c1", ["m1", "m2"]), conversation("c2", ["m3", "m4"])])
    const { repository, calls } = fakeRepository(["m1", "m2", "m3"])
    const result = await syncInstagramInbox({
      ...baseInput,
      connectedAccountId: "acct-new",
      repository,
      accessToken: "token-new",
      light: true,
    })
    expect(calls).toEqual({ threadUpserts: 1, messageUpserts: 1, lookups: 1 })
    expect(result.newInbound.map((m) => m.id)).toEqual(["msg-m4"])
    expect(result.messages).toBe(1)
  })

  it("only fetches messages for conversations whose updated_time changed", async () => {
    const convos = [conversation("c1", ["m1"]), conversation("c2", ["m2"])]
    const { repository } = fakeRepository([])
    const input = { ...baseInput, connectedAccountId: "acct-seen", repository, accessToken: "token-seen", light: true }

    const first = mockGraph(convos)
    await syncInstagramInbox(input)
    expect(first.filter((p) => p === "/c1" || p === "/c2").sort()).toEqual(["/c1", "/c2"])

    const idle = mockGraph(convos)
    await syncInstagramInbox(input)
    expect(idle).toEqual(["/page-1/conversations"])

    convos[1]!.updated_time = "2026-12-01T11:00:00+0000"
    convos[1]!.messages.data.push({ id: "m9", message: "new", created_time: "2026-12-01T11:00:00+0000", from: { id: "cust-c2" } })
    const changed = mockGraph(convos)
    const result = await syncInstagramInbox(input)
    expect(changed).toEqual(["/page-1/conversations", "/c2"])
    expect(result.newInbound.map((m) => m.id)).toEqual(["msg-m9"])
  })

  it("still refreshes every conversation on a full sync", async () => {
    mockGraph([conversation("c1", ["m1"]), conversation("c2", ["m2"])])
    const { repository, calls } = fakeRepository(["m1", "m2"])
    await syncInstagramInbox({
      ...baseInput,
      connectedAccountId: "acct-full",
      repository,
      accessToken: "token-full",
      light: false,
    })
    expect(calls.threadUpserts).toBe(2)
    expect(calls.messageUpserts).toBe(0)
  })
})
