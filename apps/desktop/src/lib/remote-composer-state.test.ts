import { describe, expect, it } from "vitest"
import type { CatalogModel } from "@shared/chat"
import { EMPTY_SYNC, type RemoteSync } from "@/src/lib/remote-sync"
import {
  attachmentsFit,
  buildRemoteOptions,
  buildRemoteSend,
  composerModeActive,
  remoteModeActive,
  recentRemoteModel,
  remoteModel,
  remotePermission,
  remoteThinking,
  remoteTools,
  type RemoteComposerState,
} from "./remote-composer-state"

const defaults = { simple: false, brain: true, thinking: false, search: false, browser: false, plan: false, subagents: false, orchestra: false, vision: false }
const sync = (patch: Partial<RemoteSync> = {}): RemoteSync => ({ ...EMPTY_SYNC, ...patch })
const model = { providerId: "anthropic", modelId: "opus" }

describe("remote composer resolution", () => {
  it("prefers the chat's own model over the machine default", () => {
    expect(remoteModel(sync({ models: { a: { providerId: "x", modelId: "y" } } }), "a", model)).toEqual({ providerId: "x", modelId: "y" })
    expect(remoteModel(sync(), "a", model)).toEqual(model)
    expect(remoteModel(sync(), undefined, null)).toBeNull()
  })

  it("reads a mode from the chat, falling back to the app default of that kind", () => {
    const s = sync({ modes: { search: { a: true } }, appPrefs: { chatModes: defaults, codeModes: { ...defaults, brain: false, plan: true }, permissionMode: "full", autoCreateFolders: false } })
    expect(remoteModeActive(s, "chat", "search", "a")).toBe(true)
    expect(remoteModeActive(s, "chat", "search", "b")).toBe(false)
    expect(remoteModeActive(s, "chat", "brain", "b")).toBe(true)
    expect(remoteModeActive(s, "code", "brain", undefined)).toBe(false)
    expect(remoteModeActive(s, "code", "plan", undefined)).toBe(true)
  })

  it("resolves the permission: chat, then the machine's preference, then ask", () => {
    expect(remotePermission(sync({ prefs: { reasoning: {}, permission: { a: "approve" } } }), "a")).toBe("approve")
    expect(remotePermission(sync({ appPrefs: { chatModes: defaults, codeModes: defaults, permissionMode: "full", autoCreateFolders: false } }), "a")).toBe("full")
    expect(remotePermission(sync(), "a")).toBe("ask")
  })

  it("clamps the thinking level to what the model offers and honours always-on reasoning", () => {
    const info = { variants: [{ id: "low" }, { id: "high" }] } as unknown as CatalogModel
    const s = sync({ prefs: { reasoning: { a: { enabled: true, variantId: "medium" } }, permission: {} } })
    const r = remoteThinking(s, "a", model, info, "chat")
    expect(r.enabled).toBe(true)
    expect(["low", "high"]).toContain(r.variantId)
    const always = remoteThinking(sync(), "a", model, { reasoningAlwaysOn: true } as CatalogModel, "chat")
    expect(always).toMatchObject({ enabled: true, canDisable: false })
  })

  it("uses the per-model thinking when the chat has none", () => {
    const s = sync({ reasoning: { "anthropic/opus": { enabled: true, variantId: "high" } } })
    expect(remoteThinking(s, "a", model, undefined, "code")).toMatchObject({ enabled: true, variantId: "high" })
  })
})

describe("remote send payload", () => {
  const state = (patch: Partial<RemoteComposerState> = {}): RemoteComposerState => ({
    kind: "code",
    model,
    modes: { search: true, plan: false, simple: false, brain: true, subagents: true, vision: true },
    permission: "approve",
    thinking: { enabled: true, variantId: "high" },
    ...patch,
  })

  it("builds the phone's options, with code-only fields only in code", () => {
    expect(buildRemoteOptions(state())).toMatchObject({ research: true, browser: true, brain: true, plan: false, subagents: true, permissionMode: "approve", reasoning: { enabled: true, variantId: "high" } })
    const chat = buildRemoteOptions(state({ kind: "chat" }))
    expect(chat).not.toHaveProperty("permissionMode")
    expect(chat).not.toHaveProperty("plan")
  })

  it("carries the model, the delegated models only when their mode is on, files and folder", () => {
    const s = sync({ workerConfig: { workerModel: { providerId: "w", modelId: "m" }, workerReasoning: null, visionModel: { providerId: "v", modelId: "m" } } })
    const file = { id: "1", type: "file" as const, mime: "image/png", url: "data:image/png;base64,AAA" }
    const send = buildRemoteSend(state(), s, { files: [file], directory: "/work" })
    expect(send).toMatchObject({ providerId: "anthropic", modelId: "opus", workerModel: { providerId: "w" }, visionModel: { providerId: "v" }, directory: "/work", files: [file] })
    const off = buildRemoteSend(state({ modes: { subagents: false, vision: false } }), s, {})
    expect(off).not.toHaveProperty("workerModel")
    expect(off).not.toHaveProperty("visionModel")
    expect(off).not.toHaveProperty("files")
  })

  it("refuses attachments past the wire limit", () => {
    const big = { id: "1", type: "file" as const, mime: "x", url: "d".repeat(2_000_000) }
    expect(attachmentsFit([big])).toBe(false)
    expect(attachmentsFit(undefined)).toBe(true)
  })
})

describe("remote tools scope", () => {
  it("reads the chat's own server subset; none means every server of that machine", () => {
    expect(remoteTools(sync({ tools: { a: ["github"], b: [] } }), "a")).toEqual(["github"])
    expect(remoteTools(sync({ tools: { b: null } }), "b")).toBeNull()
    expect(remoteTools(sync(), undefined)).toBeNull()
  })

  it("sends the subset with the turn, and nothing when every server is on", () => {
    const base: RemoteComposerState = { kind: "chat", model, modes: {}, permission: "ask", thinking: { enabled: false, variantId: undefined } }
    expect(buildRemoteOptions({ ...base, tools: ["github"] })).toMatchObject({ toolsServers: ["github"] })
    expect(buildRemoteOptions({ ...base, tools: [] })).toMatchObject({ toolsServers: [] })
    expect(buildRemoteOptions({ ...base, tools: null })).not.toHaveProperty("toolsServers")
    expect(buildRemoteOptions(base)).not.toHaveProperty("toolsServers")
  })
})

describe("model of a new remote chat", () => {
  const sessions = [
    { id: "peer:p:old", mode: "code", updatedAt: 1 },
    { id: "peer:p:new", mode: "code", updatedAt: 9 },
    { id: "peer:p:chat", mode: "chat", updatedAt: 20 },
  ]
  const models = { old: { providerId: "a", modelId: "1" }, new: { providerId: "b", modelId: "2" }, chat: { providerId: "c", modelId: "3" } }

  it("follows the most recent chat of the same kind", () => {
    expect(recentRemoteModel(sync({ models }), sessions, "code", model)).toEqual({ providerId: "b", modelId: "2" })
    expect(recentRemoteModel(sync({ models }), sessions, "chat", model)).toEqual({ providerId: "c", modelId: "3" })
  })

  it("skips chats without a model and falls back to the machine default", () => {
    expect(recentRemoteModel(sync({ models: { old: models.old } }), sessions, "code", model)).toEqual(models.old)
    expect(recentRemoteModel(sync(), sessions, "code", model)).toEqual(model)
  })
})

describe("mode toggles of the remote composer", () => {
  it("an open chat shows the machine's own value, on or off", () => {
    const s = sync({ modes: { search: { s1: true }, plan: { s1: false } } })
    expect(composerModeActive(s, "code", "search", "s1", {})).toBe(true)
    expect(composerModeActive(s, "code", "plan", "s1", {})).toBe(false)
    // A leftover draft never overrides an open chat.
    expect(composerModeActive(s, "code", "search", "s1", { search: false })).toBe(true)
  })

  it("the new-chat screen shows the draft first, then the machine's default", () => {
    const s = sync({ appPrefs: { codeModes: { ...defaults, plan: true } } as RemoteSync["appPrefs"] })
    expect(composerModeActive(s, "code", "search", undefined, { search: true })).toBe(true)
    expect(composerModeActive(s, "code", "plan", undefined, {})).toBe(true)
    expect(composerModeActive(s, "code", "plan", undefined, { plan: false })).toBe(false)
  })
})
