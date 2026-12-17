"use client"

import { Inbox, Loader2, RefreshCw, Send, Sparkles } from "lucide-react"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

import { EmptyState } from "@/components/states/states"
import { useCan, useWorkspace } from "@/components/workspace/workspace-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  draftInboxReplyAction,
  listInboxThreadsAction,
  openInboxThreadAction,
  sendInboxReplyAction,
  syncInstagramInboxAction,
} from "@/features/messaging/actions"
import type { ConnectedAccountView } from "@/lib/domain/social"
import {
  INBOX_CHANNEL_LABELS,
  type ConversationMessage,
  type ConversationThread,
} from "@/lib/domain/messaging"

const LIVE_POLL_MS = 3000

export function MessagingInboxPanel({
  whatsappAccounts,
  instagramAccounts = [],
}: {
  whatsappAccounts: ConnectedAccountView[]
  instagramAccounts?: ConnectedAccountView[]
}) {
  const { workspace } = useWorkspace()
  const canManage = useCan("campaigns.manage")
  const canPublish = useCan("content.publish")
  const [pending, startTransition] = useTransition()
  const [threads, setThreads] = useState<ConversationThread[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [selectedThread, setSelectedThread] = useState<ConversationThread | null>(null)
  const [reply, setReply] = useState("")
  const [loaded, setLoaded] = useState(false)
  const [opening, setOpening] = useState(false)
  const [sending, setSending] = useState(false)
  const [livePhase, setLivePhase] = useState<"idle" | "syncing" | "live" | "error">("idle")
  const [lastSyncLabel, setLastSyncLabel] = useState<string | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)

  const selectedIdRef = useRef<string | null>(null)
  const replyRef = useRef("")
  const syncingRef = useRef(false)
  const igAccountId = instagramAccounts[0]?.id

  selectedIdRef.current = selectedId
  replyRef.current = reply

  const replyAccountId =
    selectedThread?.connectedAccountId ||
    (selectedThread?.channel === "instagram"
      ? instagramAccounts[0]?.id
      : whatsappAccounts[0]?.id) ||
    null
  const canSendReply = Boolean(replyAccountId) && canPublish

  async function refreshThreads(silent = false) {
    const result = await listInboxThreadsAction(workspace.slug)
    if (result.ok) {
      setThreads(result.data)
      setLoaded(true)
      return
    }
    setLoaded(true)
    if (!silent && !/relation|does not exist|schema/i.test(result.error)) {
      toast.error(result.error)
    }
  }

  async function applySyncResult(
    result: Awaited<ReturnType<typeof syncInstagramInboxAction>>,
    opts: { silent: boolean; refreshOpen: boolean }
  ) {
    if (!result.ok) {
      setLivePhase("error")
      setLiveError(result.error)
      if (!opts.silent) toast.error(result.error)
      return
    }

    setLivePhase("live")
    setLiveError(null)
    setLastSyncLabel(new Date().toLocaleTimeString())

    const auto = result.data
    const shouldRefreshUi =
      !opts.silent || auto.messages > 0 || auto.autoSent > 0 || auto.autoDrafted > 0

    if (shouldRefreshUi) {
      await refreshThreads(true)
      if (opts.refreshOpen && selectedIdRef.current) {
        const opened = await openInboxThreadAction(workspace.slug, selectedIdRef.current)
        if (opened.ok) {
          setSelectedThread(opened.data.thread)
          setMessages(opened.data.messages)
          const latestDraft = [...opened.data.messages]
            .reverse()
            .find((m) => m.direction === "inbound" && m.aiDraftReply)?.aiDraftReply
          if (latestDraft && !replyRef.current.trim()) setReply(latestDraft)
        }
      }
    }

    if (auto.autoSent > 0) {
      toast.success(`Auto-sent ${auto.autoSent} reply${auto.autoSent === 1 ? "" : "ies"}`)
    } else if (!opts.silent) {
      if (auto.autoDrafted > 0) {
        toast.message(
          `${auto.autoDrafted} draft(s) ready (auto-send ${auto.intakeAutoSend ? "on" : "off"})`
        )
      } else {
        toast.success(`Synced ${auto.conversations} chats · ${auto.messages} msgs`)
      }
    }
    for (const err of auto.autoErrors.slice(0, 2)) toast.error(err)
  }

  async function pullFromInstagram(opts: {
    silent?: boolean
    light?: boolean
    force?: boolean
  } = {}) {
    const silent = Boolean(opts.silent)
    const light = Boolean(opts.light)
    if (!igAccountId) {
      if (!silent) toast.error("Connect an Instagram account under Integrations first.")
      return
    }
    if (syncingRef.current && !opts.force) return
    syncingRef.current = true
    setLivePhase("syncing")
    try {
      const result = await syncInstagramInboxAction(workspace.slug, igAccountId, { light })
      await applySyncResult(result, { silent, refreshOpen: true })
    } finally {
      syncingRef.current = false
    }
  }

  // Load thread list immediately, then keep Meta DMs + auto-replies flowing while Inbox is open.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      await refreshThreads(true)
      if (cancelled || !canManage || !igAccountId) return
      await pullFromInstagram({ silent: true, light: false, force: true })
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per workspace/account
  }, [workspace.slug, canManage, igAccountId])

  useEffect(() => {
    if (!canManage || !igAccountId) return

    let cancelled = false
    const tick = () => {
      if (cancelled) return
      if (document.visibilityState !== "visible") return
      void pullFromInstagram({ silent: true, light: true })
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") tick()
    }

    const id = window.setInterval(tick, LIVE_POLL_MS)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      window.clearInterval(id)
      document.removeEventListener("visibilitychange", onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable live loop via refs
  }, [workspace.slug, canManage, igAccountId])

  function openThread(threadId: string) {
    const existing = threads.find((t) => t.id === threadId) ?? null
    setSelectedId(threadId)
    setMessages([])
    setReply("")
    if (existing) {
      setSelectedThread(existing)
      setThreads((list) =>
        list.map((t) => (t.id === threadId ? { ...t, unreadCount: 0 } : t))
      )
    }
    setOpening(true)
    void (async () => {
      try {
        const result = await openInboxThreadAction(workspace.slug, threadId)
        if (!result.ok) {
          toast.error(result.error)
          return
        }
        setSelectedId(threadId)
        setSelectedThread(result.data.thread)
        setMessages(result.data.messages)
        setThreads((list) =>
          list.map((t) => (t.id === threadId ? { ...result.data.thread } : t))
        )
        const latestDraft = [...result.data.messages]
          .reverse()
          .find((m) => m.direction === "inbound" && m.aiDraftReply)?.aiDraftReply
        if (latestDraft) setReply(latestDraft)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not open this conversation.")
      } finally {
        setOpening(false)
      }
    })()
  }

  const liveBadge =
    livePhase === "syncing"
      ? "Checking Instagram…"
      : livePhase === "error"
        ? "Live sync paused"
        : livePhase === "live"
          ? `Live · last check ${lastSyncLabel ?? "just now"}`
          : "Starting live sync…"

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <p className="text-sm text-muted-foreground">
            All customer conversations land here. Intake auto-replies run while this Inbox tab stays
            open — no need to keep clicking Sync.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={livePhase === "error" ? "muted" : "brand"} className="font-normal">
              {livePhase === "syncing" ? (
                <Loader2 className="mr-1 size-3 animate-spin" />
              ) : null}
              {liveBadge}
            </Badge>
            <span className="text-[11px] text-muted-foreground">
              Auto-checks every {LIVE_POLL_MS / 1000}s while this tab is visible.
            </span>
          </div>
          {liveError ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400 break-all">{liveError}</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Localhost cannot receive Meta push webhooks — continuous polling covers that. Keep this
              Inbox tab open (or deploy with a public HTTPS webhook for true push).
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={pending || !canManage || livePhase === "syncing"}
            onClick={() =>
              startTransition(async () => {
                await pullFromInstagram({ silent: false, light: false, force: true })
              })
            }
          >
            {livePhase === "syncing" || pending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            Sync now
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                await refreshThreads(false)
              })
            }
          >
            {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Inbox className="size-3.5" />}
            Refresh list
          </Button>
        </div>
      </div>

      {!loaded ? (
        <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading inbox…
        </div>
      ) : threads.length === 0 ? (
        <div className="space-y-4">
          <EmptyState
            icon={Inbox}
            title="No conversations yet"
            description="Keep this Inbox open — live sync pulls Instagram DMs automatically. WhatsApp arrives via webhook."
          />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={pending || !canManage || livePhase === "syncing"}
              onClick={() =>
                startTransition(async () => {
                  await pullFromInstagram({ silent: false, light: false, force: true })
                })
              }
            >
              {livePhase === "syncing" || pending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Sync now
            </Button>
          </div>
          <div className="rounded-md border border-border/70 bg-muted/20 p-4 text-sm">
            <p className="font-medium">How to use Inbox + AI</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-muted-foreground">
              <li>
                Instagram: Integrations → Attach token with messaging permissions, then leave this
                Inbox tab open for live auto-replies.
              </li>
              <li>
                WhatsApp: keep webhook on Tangent, then message your business number from a phone.
              </li>
              <li>
                Configure welcome / qualification / auto-send under{" "}
                <span className="text-foreground">Settings</span>.
              </li>
            </ol>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="max-h-[560px] space-y-1 overflow-y-auto rounded-md border border-border/70 p-1">
            {threads.map((thread) => (
              <button
                key={thread.id}
                type="button"
                disabled={opening && selectedId === thread.id}
                onClick={() => openThread(thread.id)}
                className={`w-full rounded-md px-3 py-2.5 text-left transition-colors ${
                  selectedId === thread.id ? "bg-muted" : "hover:bg-muted/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium">
                    {thread.participantName || thread.participantHandle}
                  </p>
                  {thread.unreadCount > 0 ? (
                    <Badge variant="brand">{thread.unreadCount}</Badge>
                  ) : null}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <Badge variant="muted" className="font-normal">
                    {INBOX_CHANNEL_LABELS[thread.channel]}
                  </Badge>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {thread.lastMessagePreview || "—"}
                  </span>
                </div>
              </button>
            ))}
          </div>

          <div className="flex min-h-[420px] flex-col rounded-md border border-border/70">
            {!selectedThread ? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
                Select a conversation
              </div>
            ) : (
              <>
                <div className="border-b border-border/70 px-4 py-3">
                  <p className="font-medium">
                    {selectedThread.participantName || selectedThread.participantHandle}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {INBOX_CHANNEL_LABELS[selectedThread.channel]} · {selectedThread.participantHandle}
                    {selectedThread.aiSummary ? ` · ${selectedThread.aiSummary}` : ""}
                  </p>
                </div>
                <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
                  {opening && messages.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                      <Loader2 className="mr-2 size-4 animate-spin" /> Loading messages…
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                      No messages in this thread yet.
                    </div>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message.id}
                        className={`max-w-[85%] rounded-md px-3 py-2 text-sm ${
                          message.direction === "inbound"
                            ? "bg-muted text-foreground"
                            : "ml-auto bg-primary text-primary-foreground"
                        }`}
                      >
                        <p className="whitespace-pre-wrap">{message.body}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            message.direction === "inbound"
                              ? "text-muted-foreground"
                              : "text-primary-foreground/70"
                          }`}
                        >
                          {message.direction === "inbound" ? "Customer" : message.senderKind}
                          {message.aiIntent ? ` · ${message.aiIntent}` : ""}
                          {message.occurredAt
                            ? ` · ${new Date(message.occurredAt).toLocaleString()}`
                            : ""}
                        </p>
                      </div>
                    ))
                  )}
                </div>
                <div className="space-y-2 border-t border-border/70 p-3">
                  <Textarea
                    rows={3}
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Write a reply (or generate with AI)…"
                    disabled={!canManage || selectedThread.externalThreadKey.startsWith("ig_comments:")}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending || opening || !canManage}
                      onClick={() =>
                        startTransition(async () => {
                          const result = await draftInboxReplyAction(
                            workspace.slug,
                            selectedThread.id
                          )
                          if (result.ok) {
                            setReply(result.data.draftReply)
                            toast.success(
                              `Draft ready · ${result.data.intent} (${Math.round(result.data.confidence * 100)}%)`
                            )
                            openThread(selectedThread.id)
                          } else toast.error(result.error)
                        })
                      }
                    >
                      {pending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="size-3.5" />
                      )}
                      AI draft
                    </Button>
                    <Button
                      size="sm"
                      disabled={
                        sending ||
                        opening ||
                        !canSendReply ||
                        !reply.trim() ||
                        selectedThread.externalThreadKey.startsWith("ig_comments:")
                      }
                      onClick={() => {
                        if (!replyAccountId) {
                          toast.error(
                            selectedThread.channel === "instagram"
                              ? "Connect an Instagram account under Integrations first."
                              : "Connect a WhatsApp account under Integrations first."
                          )
                          return
                        }
                        setSending(true)
                        void (async () => {
                          try {
                            const result = await sendInboxReplyAction(workspace.slug, {
                              threadId: selectedThread.id,
                              body: reply,
                              connectedAccountId: replyAccountId,
                            })
                            if (result.ok) {
                              setMessages((list) => [...list, result.data.message])
                              setReply("")
                              toast.success("Reply sent")
                              const refreshed = await listInboxThreadsAction(workspace.slug)
                              if (refreshed.ok) setThreads(refreshed.data)
                            } else toast.error(result.error)
                          } catch (error) {
                            toast.error(
                              error instanceof Error ? error.message : "Could not send the reply."
                            )
                          } finally {
                            setSending(false)
                          }
                        })()
                      }}
                    >
                      {sending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                      Send reply
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {selectedThread.externalThreadKey.startsWith("ig_comments:")
                      ? "Comment threads are read-only here — open a DM thread to reply."
                      : selectedThread.channel === "instagram"
                        ? "Instagram DM replies use the connected Instagram account (24h messaging window)."
                        : "WhatsApp session replies work inside the 24h window. Marketing outside that window still needs approved templates."}{" "}
                    Auto-FAQ (Settings) only fires on high-confidence FAQ intents.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
