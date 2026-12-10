import type { Catalog, CatalogModel, FilePart, PermissionMode, SendMessageOptions } from "@shared/chat"
import { closestVariant } from "@shared/chat"
import type { ChatModeKey } from "@shared/companion"
import type { RemoteSendExtras } from "@shared/peers"
import type { SelectedModel } from "@/src/stores/provider-store"
import type { RemoteSync } from "@/src/lib/remote-sync"

/**
 * What the composer of another desktop shows and sends, derived from that machine's mirrors
 * (`RemoteSync`) — the same resolution rules the phone and the local composer use, written
 * once here so the component stays a layout. All lookups use the OTHER machine's chat id
 * (`undefined` = a new chat, which has no per-chat entry yet and follows the defaults).
 */

export type ComposerKind = "chat" | "code"

/** The per-chat mode toggles of the composer, in the order they are offered. */
export const REMOTE_MODES: Record<ComposerKind, ChatModeKey[]> = {
  chat: ["search", "simple", "brain", "vision"],
  code: ["search", "plan", "simple", "brain", "subagents", "vision"],
}

export function remoteModel(sync: RemoteSync, sessionId: string | undefined, fallback: SelectedModel | null): SelectedModel | null {
  return (sessionId && sync.models[sessionId]) || fallback
}

/**
 * The model a new chat starts with: the one of the most recent chat of that kind on that machine
 * (the way a new chat at home follows the last one), else the machine's default. Session ids
 * may be namespaced (`peer:<id>:<id>`); `sync.models` is keyed by the machine's own ids.
 */
export function recentRemoteModel(
  sync: RemoteSync,
  sessions: readonly { id: string; mode: string; updatedAt: number; parentId?: string }[],
  kind: ComposerKind,
  fallback: SelectedModel | null,
): SelectedModel | null {
  const newest = [...sessions]
    .filter((s) => s.mode === kind && !s.parentId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .find((s) => sync.models[s.id.split(":").pop() ?? s.id])
  return (newest && sync.models[newest.id.split(":").pop() ?? newest.id]) || fallback
}

export function remoteModelInfo(catalog: Catalog, model: SelectedModel | null): CatalogModel | undefined {
  return model ? catalog[model.providerId]?.models[model.modelId] : undefined
}

export function remoteModeActive(sync: RemoteSync, kind: ComposerKind, mode: ChatModeKey, sessionId: string | undefined): boolean {
  const own = sessionId ? sync.modes[mode]?.[sessionId] : undefined
  if (own !== undefined) return own
  const defaults = kind === "code" ? sync.appPrefs?.codeModes : sync.appPrefs?.chatModes
  return defaults ? Boolean(defaults[mode as keyof typeof defaults]) : false
}

/**
 * What a mode toggle shows: on the new-chat screen the choice made in the draft wins, in an open
 * chat the machine's own value does. (A `draft && value ?? fallback` shortcut reads `false` in an
 * open chat and never falls through — every mode looked off and could not be toggled.)
 */
export function composerModeActive(
  sync: RemoteSync,
  kind: ComposerKind,
  mode: ChatModeKey,
  sessionId: string | undefined,
  draft: Partial<Record<ChatModeKey, boolean>>,
): boolean {
  const chosen = sessionId ? undefined : draft[mode]
  return chosen ?? remoteModeActive(sync, kind, mode, sessionId)
}

/** The servers this chat is narrowed to; null = every server on in the app (the default). */
export function remoteTools(sync: RemoteSync, sessionId: string | undefined): string[] | null {
  return (sessionId && sync.tools[sessionId]) || null
}

export function remotePermission(sync: RemoteSync, sessionId: string | undefined): PermissionMode {
  return (sessionId && sync.prefs.permission[sessionId]) || sync.appPrefs?.permissionMode || "ask"
}

/** Thinking: the chat's own choice, else the model's saved one; the level is clamped to what the model offers. */
export function remoteThinking(
  sync: RemoteSync,
  sessionId: string | undefined,
  model: SelectedModel | null,
  info: CatalogModel | undefined,
  kind: ComposerKind,
): { enabled: boolean; variantId: string | undefined; canDisable: boolean } {
  const own = sessionId ? sync.prefs.reasoning[sessionId] : undefined
  const perModel = model ? sync.reasoning[`${model.providerId}/${model.modelId}`] : undefined
  const pref = own ?? perModel
  const defaults = kind === "code" ? sync.appPrefs?.codeModes : sync.appPrefs?.chatModes
  const variantId = closestVariant(info?.variants?.map((v) => v.id) ?? [], pref?.variantId) ?? pref?.variantId
  return {
    enabled: Boolean(defaults?.thinking || pref?.enabled || info?.reasoningAlwaysOn),
    variantId,
    canDisable: !info?.reasoningAlwaysOn,
  }
}

export interface RemoteComposerState {
  kind: ComposerKind
  model: SelectedModel | null
  modes: Record<string, boolean>
  permission: PermissionMode
  thinking: { enabled: boolean; variantId: string | undefined }
  /** MCP servers of the chat; null/absent = all of that machine's. */
  tools?: string[] | null
  /** Per-turn switches the composer holds itself (the local one keeps them in component state too). */
  orchestra?: boolean
  loop?: boolean
}

/** The options of a turn, the same fields the phone's `messages:send` carries. */
export function buildRemoteOptions(state: RemoteComposerState): SendMessageOptions {
  const { kind, modes, permission, thinking, tools } = state
  // In the orchestra the reviewer is the conductor: the loop does not apply, and the workers are its own.
  const orchestra = kind === "code" && state.orchestra === true
  return {
    research: modes.search,
    browser: modes.search,
    simple: modes.simple,
    brain: modes.brain,
    reasoning: { enabled: thinking.enabled, variantId: thinking.variantId },
    ...(tools ? { toolsServers: tools } : {}),
    ...(kind === "code" ? { plan: modes.plan, subagents: modes.subagents && !orchestra, permissionMode: permission } : {}),
    ...(orchestra ? { orchestrate: {} } : kind === "code" && state.loop ? { loop: true } : {}),
  }
}

/** The whole `peers:send` payload: model, options, delegated models and attachments. */
export function buildRemoteSend(
  state: RemoteComposerState,
  sync: RemoteSync,
  extras: { files?: FilePart[]; directory?: string; loopMaxIterations?: number },
): RemoteSendExtras {
  const usesWorkers = state.kind === "code" && (state.modes.subagents || state.orchestra === true)
  const { workerModel, workerReasoning, visionModel } = sync.workerConfig
  return {
    ...(state.model ? { providerId: state.model.providerId, modelId: state.model.modelId } : {}),
    options: buildRemoteOptions(state),
    ...(extras.files?.length ? { files: extras.files } : {}),
    ...(usesWorkers && workerModel ? { workerModel: { ...workerModel, reasoning: workerReasoning ?? undefined } } : {}),
    ...(state.modes.vision && visionModel ? { visionModel: { ...visionModel } } : {}),
    ...(extras.directory ? { directory: extras.directory } : {}),
    ...(state.kind === "code" && state.loop && !state.orchestra && extras.loopMaxIterations ? { loopConfig: { maxIterations: extras.loopMaxIterations } } : {}),
  }
}

/** The wire limit of one message (2 MB) leaves this much for attachments. */
export const MAX_REMOTE_ATTACHMENT_CHARS = 1_800_000

export function attachmentsFit(files: FilePart[] | undefined): boolean {
  return (files ?? []).reduce((sum, f) => sum + f.url.length, 0) <= MAX_REMOTE_ATTACHMENT_CHARS
}
