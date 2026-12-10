/**
 * Agent runtimes: an official agent CLI (Claude Code, OpenCode, any ACP agent)
 * that runs a chat turn with the person's own sign-in or subscription, instead of
 * an API key. Orbit keeps the conversation, the UI and its tools; the CLI owns
 * the model loop.
 *
 * A runtime shows up in the catalog as a provider whose id starts with
 * `RUNTIME_PROVIDER_PREFIX` — `cli:claude-code`, `cli:opencode` — so the model
 * picker, the session and the message badges need no second kind of id.
 */

import type { CatalogModel, CatalogProvider } from './chat'

export const RUNTIME_PROVIDER_PREFIX = 'cli:'

/** Built-in runtimes. A custom ACP agent uses `acp:<slug>`. */
export type BuiltInRuntimeId = 'claude-code' | 'opencode' | 'codex' | 'gemini' | 'grok' | 'muse'
export type RuntimeId = BuiltInRuntimeId | `acp:${string}`

export function runtimeProviderId(runtimeId: RuntimeId): string {
  return `${RUNTIME_PROVIDER_PREFIX}${runtimeId}`
}

/** The runtime of a provider id, or null for an ordinary API provider. */
export function runtimeIdOf(providerId: string | undefined): RuntimeId | null {
  if (!providerId?.startsWith(RUNTIME_PROVIDER_PREFIX)) return null
  const id = providerId.slice(RUNTIME_PROVIDER_PREFIX.length)
  return id.length > 0 ? (id as RuntimeId) : null
}

/**
 * The logo of an agent CLI is the one of the company behind the plan (Claude Code is Anthropic's, Codex is
 * OpenAI's), because that is what a person recognizes. The ids are the catalog's own (models.dev).
 */
const RUNTIME_LOGO: Record<string, string> = {
  'claude-code': 'anthropic',
  codex: 'openai',
  gemini: 'google',
  grok: 'xai',
  muse: 'llama',
  opencode: 'opencode',
}

/** The catalog logo id of a runtime provider (`cli:codex` gives `openai`), or null when it has none. */
export function runtimeLogoId(providerId: string | undefined): string | null {
  const runtime = runtimeIdOf(providerId)
  return runtime ? (RUNTIME_LOGO[runtime] ?? null) : null
}

export function isRuntimeProviderId(providerId: string | undefined): boolean {
  return runtimeIdOf(providerId) !== null
}

/** What the runtime's own sign-in says. Orbit never reads or stores the credential. */
export type RuntimeAuthState =
  | { kind: 'signed-in'; account?: string; method?: string }
  | { kind: 'signed-out' }
  /** The CLI answers without a sign-in (e.g. OpenCode's free models). */
  | { kind: 'not-required' }
  | { kind: 'unknown'; reason?: string }

export interface RuntimeModelInfo {
  id: string
  name: string
  /** Effort levels the CLI accepts for this model, when it has any. */
  efforts?: string[]
  /** The model costs nothing (e.g. OpenCode's free tier). */
  free?: boolean
  /** Context window in tokens, when the CLI says it. */
  contextWindow?: number
  vision?: boolean
}

/** One usage window of the person's plan, as the CLI reports it (five hours, a week, ...). */
export interface RuntimeUsageWindow {
  /** The CLI's own name for the window, e.g. `five_hour`, `seven_day`. */
  id: string
  /** 0-100. */
  usedPercent?: number
  /** Epoch ms. */
  resetsAt?: number
  rejected?: boolean
}

/** What a CLI answered when Orbit asked about the plan, without running a turn. */
export interface RuntimeUsageReading {
  windows: RuntimeUsageWindow[]
  contextWindows: Record<string, number>
  /** The plan's own name (`pro`, `max`), when the CLI says it. */
  plan?: string
}

/** What a runtime last told Orbit about the plan and the models. Nothing here is a credential. */
export interface RuntimeUsage {
  /** The plan's own name (`pro`, `max`), when the CLI says it. */
  plan?: string
  windows: RuntimeUsageWindow[]
  /** Context window in tokens, by model id, learned from the CLI's own turn reports. */
  contextWindows: Record<string, number>
  updatedAt: number
}

/** What a sign-in in progress asks the person to do: open a page, and confirm a code that the page asks for. */
export interface RuntimeSignInPrompt {
  /** The page to open. Only an https address. */
  url?: string
  /** The code to confirm on that page. */
  code?: string
  /** Orbit opens the page itself: the CLI does not, when it has no terminal. */
  openUrl?: boolean
}

/** `removed`: the model does not see the CLI's own tools. `gated`: it sees them, and Orbit refuses what changes anything. */
export type NativeToolsLevel = 'removed' | 'gated'

export interface RuntimeStatus {
  id: RuntimeId
  label: string
  installed: boolean
  path?: string
  version?: string
  minVersion?: string
  /** Installed, but older than `minVersion`. */
  outdated?: boolean
  auth: RuntimeAuthState
  models: RuntimeModelInfo[]
  /** Orbit can start the CLI's own sign-in (`claude auth login`). */
  canSignIn?: boolean
  /** The sign-in shows a code on the provider's page that the person pastes back into Orbit. */
  signInWithCode?: boolean
  /** Plan limits and context windows the CLI reported, when it has reported any. */
  usage?: RuntimeUsage
  /** A command that installs the CLI, for the person to run in a terminal. Orbit never runs it. */
  installCommand?: string
  /** What Orbit does with the CLI's own tools. The person cannot change it. */
  nativeTools?: NativeToolsLevel
  /** Why the CLI, installed and signed in, could not list its models: its own words, shown to the person. */
  error?: string
}

/**
 * Why a runtime turn failed. It maps to `MessageErrorKind`, so the chat can say
 * the cause and offer the right action (sign in, update the CLI, change model).
 */
export type RuntimeErrorKind =
  | 'not-installed'
  | 'version-too-old'
  | 'signed-out'
  | 'usage-limit'
  | 'model-unavailable'
  | 'stalled'
  | 'crashed'
  | 'refused'
  | 'protocol'

/**
 * A runtime can run a turn: the CLI is installed and new enough, it did not say the person
 * is signed out, and it has at least one model. Only then it is a connected provider.
 */
export function isRuntimeUsable(status: RuntimeStatus): boolean {
  return status.installed && !status.outdated && status.auth.kind !== 'signed-out' && status.models.length > 0
}

function runtimeCatalogModel(model: RuntimeModelInfo, usage?: RuntimeUsage): CatalogModel {
  const contextWindow = usage?.contextWindows[model.id] ?? model.contextWindow
  return {
    id: model.id,
    name: model.name,
    reasoning: (model.efforts?.length ?? 0) > 0,
    // The levels the CLI accepts, so the chat's reasoning picker offers them.
    ...((model.efforts?.length ?? 0) > 0
      ? { variants: model.efforts?.map((id) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1) })) }
      : {}),
    tool_call: true,
    attachment: model.vision === true,
    modalities: { input: model.vision ? ['text', 'image'] : ['text'], output: ['text'] },
    ...(contextWindow ? { limit: { context: contextWindow, output: 32_000 } } : {}),
    // The person's plan pays for it, not a per-token price.
    cost: { input: 0, output: 0 },
  }
}

/** The runtime as a catalog provider, so the model picker and the chat treat it like any other. */
export function runtimeStatusToCatalogProvider(status: RuntimeStatus): CatalogProvider {
  return {
    id: runtimeProviderId(status.id),
    name: status.label,
    env: [],
    models: Object.fromEntries(status.models.map((m) => [m.id, runtimeCatalogModel(m, status.usage)])),
  }
}

/** A plan provider that was connected and could not be reconnected on its own: the app tells the person. */
export interface RuntimeConnectionLost {
  id: RuntimeId
  label: string
  /** `signed-out`: the plan's sign-in is gone; `unavailable`: the CLI is missing, outdated or lists no models. */
  reason: 'signed-out' | 'unavailable'
  /** The CLI's own words, when it gave any. */
  detail?: string
  /** Orbit can start the CLI's own sign-in from the toast. */
  canSignIn?: boolean
  /** That sign-in asks for a code, so it is finished in the settings. */
  signInWithCode?: boolean
}
