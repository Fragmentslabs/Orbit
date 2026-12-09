import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatMessage } from "@shared/chat"

const api = vi.hoisted(() => {
  const state = { handler: null as null | ((event: unknown) => void), pages: [] as ChatMessage[][] }
  return {
    state,
    peersApi: {
      onEvent: (h: (event: unknown) => void) => {
        state.handler = h
      },
      snapshot: async () => null,
      resend: async () => {},
      request: vi.fn(async () => undefined),
      messages: vi.fn(async () => state.pages.shift() ?? []),
      sessionState: async () => ({
        planReview: { status: "proposed", messageId: "m1" },
        plan: { id: "p1", tasks: [], status: "proposed" },
        pendingAsks: [],
      }),
    },
  }
})
vi.mock("@/src/lib/ipc", () => ({ peersApi: api.peersApi }))
vi.stubGlobal("window", { ipcRenderer: {} })

const { usePeersStore, startPeersMirror } = await import("./peers-store")

const SID = "peer:a:s1"
const msg = (id: string): ChatMessage => ({ id, role: "user", parts: [], createdAt: 1 }) as unknown as ChatMessage
const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => msg(`m${from + i}`))
const emit = (event: Record<string, unknown>) => api.state.handler?.({ type: "chat", event: { sessionId: SID, ...event } })

describe("peers-store remote chat state", () => {
  beforeEach(() => {
    usePeersStore.setState({ messages: {}, historyExhausted: {}, olderLoading: {}, loading: {} })
    startPeersMirror()
  })

  it("reads the plan cards together with the first page", async () => {
    api.state.pages = [page(0, 3)]
    await usePeersStore.getState().loadMessages(SID, true)
    const s = usePeersStore.getState()
    expect(s.planReviews[SID]?.status).toBe("proposed")
    expect(s.orchestration[SID]?.id).toBe("p1")
    expect(s.historyExhausted[SID]).toBe(true)
  })

  it("pages older history beyond the first 100 and stops on a short page", async () => {
    api.state.pages = [page(100, 100), page(0, 40)]
    await usePeersStore.getState().loadMessages(SID, true)
    expect(usePeersStore.getState().historyExhausted[SID]).toBe(false)
    await usePeersStore.getState().loadOlder(SID)
    expect(api.peersApi.messages).toHaveBeenLastCalledWith(SID, { limit: 100, offset: 100 })
    const s = usePeersStore.getState()
    expect(s.messages[SID]).toHaveLength(140)
    expect(s.messages[SID][0].id).toBe("m0")
    expect(s.historyExhausted[SID]).toBe(true)
  })

  it("keeps the live events the composer and cards read", () => {
    emit({ type: "context", messageId: "m1", input: 10, output: 2, estimated: true })
    emit({ type: "suggestion", text: "and then?" })
    emit({ type: "compaction:suggest", summaries: 2 })
    emit({ type: "plan:review", review: { status: "implementing", messageId: "m1" } })
    emit({ type: "orchestration:plan", plan: { id: "p2", tasks: [], status: "running" } })
    emit({ type: "status", status: "fallback", fallback: { current: 1, total: 3 } })
    const s = usePeersStore.getState()
    expect(s.liveContext[SID]).toMatchObject({ input: 10, output: 2, estimated: true })
    expect(s.suggestions[SID]).toBe("and then?")
    expect(s.compactionSuggestion[SID]).toEqual({ summaries: 2, dismissed: false })
    expect(s.planReviews[SID]?.status).toBe("implementing")
    expect(s.orchestration[SID]?.id).toBe("p2")
    expect(s.fallback[SID]).toMatchObject({ current: 1, total: 3 })
    emit({ type: "status", status: "idle" })
    expect(usePeersStore.getState().fallback[SID]).toBeUndefined()
  })
})

const PEEK = "peer:p_0123456789abcdef:s1"

describe("looking at a chat of another desktop", () => {
  beforeEach(() => {
    usePeersStore.setState({ env: "local", peek: null, messages: {}, loading: {} })
    api.state.pages = []
  })

  it("keeps this computer as the environment and loads the history", async () => {
    usePeersStore.getState().peekSession(PEEK)
    expect(usePeersStore.getState().peek).toBe(PEEK)
    expect(usePeersStore.getState().env).toBe("local")
    await vi.waitFor(() => expect(usePeersStore.getState().messages[PEEK]).toBeDefined())
  })

  it("ends when an environment is picked or the chat is cleared", () => {
    usePeersStore.getState().peekSession(PEEK)
    usePeersStore.getState().clearPeek()
    expect(usePeersStore.getState().peek).toBeNull()
    usePeersStore.getState().peekSession(PEEK)
    usePeersStore.getState().goHome("p_0123456789abcdef")
    expect(usePeersStore.getState().peek).toBeNull()
  })

  it("ignores an id that is not a remote chat", () => {
    usePeersStore.getState().peekSession("local-id")
    expect(usePeersStore.getState().peek).toBeNull()
  })
})

describe("unread chats of another desktop", () => {
  const ID = "peer:p_0123456789abcdef:s1"
  beforeEach(() => {
    usePeersStore.setState({ unreadByPeer: { p_0123456789abcdef: [ID] }, peek: null, env: "local" })
  })

  it("looking at the chat clears the mark here at once", () => {
    usePeersStore.getState().peekSession(ID)
    expect(usePeersStore.getState().unreadByPeer.p_0123456789abcdef).toEqual([])
  })

  it("leaves other chats' marks alone", () => {
    const other = "peer:p_0123456789abcdef:s2"
    usePeersStore.setState({ unreadByPeer: { p_0123456789abcdef: [ID, other] } })
    usePeersStore.getState().markRead(ID)
    expect(usePeersStore.getState().unreadByPeer.p_0123456789abcdef).toEqual([other])
  })
})
