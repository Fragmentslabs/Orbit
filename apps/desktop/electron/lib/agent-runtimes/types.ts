import type {
  NativeToolsLevel,
  RuntimeAuthState,
  RuntimeErrorKind,
  RuntimeId,
  RuntimeModelInfo,
  RuntimeSignInPrompt,
  RuntimeUsageReading,
} from '@shared/agent-runtimes'

/**
 * The contract between the runtime core and one agent CLI.
 *
 * The core never imports a driver: `registry.ts` is the only place that knows
 * the list. A driver only imports from here and from the core modules, so a new
 * CLI is a new folder under `drivers/` and nothing else.
 */

export interface CliInfo {
  /** Absolute path of the executable that runs. */
  path: string
  version: string
}

/** How the driver gets Orbit's instructions to the model. */
export type SystemPromptStyle =
  /** Added after the CLI's own system prompt (Claude Code `--append-system-prompt`). */
  | 'append'
  /** Sent with the first prompt of the session, and again when they change (ACP). */
  | 'per-turn'

export interface RuntimeCapabilities {
  /** A native session can be resumed after the process ends. */
  resume: boolean
  systemPrompt: SystemPromptStyle
  /** Accepts image parts in a prompt. */
  images: boolean
  /** Can answer a call that has no tools at all (title, suggestion, summary). */
  oneShot: boolean
  /**
   * What the driver does with the CLI's own tools (shell, files, web): Orbit has its own, with its permission
   * cards and revert journal, so the model must use those. The person cannot turn this off.
   */
  nativeTools: NativeToolsLevel
  /**
   * The CLI shows a tool that the bridge adds in the middle of a turn (`tools/list_changed`). One that does not
   * (Codex, Antigravity) never sees a family that `tools_load` loads, so the bridge gives it `tools_call`.
   */
  refreshesToolList: boolean
}

/** Where a tool call that the CLI reports was executed. */
export type ToolOrigin =
  /** A tool of the CLI itself (shell, edit, read...). */
  | 'native'
  /** An Orbit tool that the CLI called through the MCP bridge. */
  | 'orbit'

/**
 * One thing that happened in a runtime turn, in the CLI-neutral form that
 * `model/stream-parts.ts` turns into AI SDK stream parts. A driver translates its
 * own wire events into these and nothing else.
 */
export type RuntimeEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'tool-start'; callId: string; name: string; origin: ToolOrigin }
  | { type: 'tool-input-delta'; callId: string; delta: string }
  | { type: 'tool-call'; callId: string; name: string; input: unknown; origin: ToolOrigin }
  | { type: 'tool-result'; callId: string; output: unknown; isError?: boolean }
  /** A file that a native tool wrote, for the revert journal. */
  | { type: 'file-write'; callId: string; path: string }
  | { type: 'usage'; input: number; output: number; cacheRead?: number; cacheWrite?: number }
  | { type: 'rate-limit'; window: string; usedPercent?: number; resetsAt?: number; rejected?: boolean }
  /** The context window of the model that ran the turn, when the CLI says it. */
  | { type: 'context-window'; tokens: number }
  | { type: 'finish'; reason: 'stop' | 'length' | 'aborted' }
  | { type: 'error'; kind: RuntimeErrorKind; message: string }

export class RuntimeError extends Error {
  constructor(
    readonly kind: RuntimeErrorKind,
    message: string,
  ) {
    super(message)
    this.name = 'RuntimeError'
  }
}

export interface PromptImage {
  mediaType: string
  /** base64, no data: prefix */
  data: string
}

/** A native tool call that waits for the person's permission. Names are already Orbit's (`bash`, `edit`). */
export interface NativeApprovalRequest {
  callId: string
  toolName: string
  input: Record<string, unknown>
}

export type NativeVerdict = { allow: true } | { allow: false; reason: string }

/** What one turn sends to the native session. */
export interface TurnInput {
  text: string
  images: PromptImage[]
  /**
   * Orbit's instructions, for a driver with the `per-turn` style: present on the
   * first prompt of a session and when they changed. Absent otherwise.
   */
  instructions?: string
  /**
   * Asks Orbit's permission flow about a native tool call (shell, file edit). A driver
   * that gets a permission request from its CLI calls this and answers the CLI with
   * the verdict. Absent outside a chat turn: a one-shot call has no tools to approve.
   */
  approveNative?: (request: NativeApprovalRequest) => Promise<NativeVerdict>
}

/** An MCP server that the CLI must load for the session (the Orbit bridge). */
export interface RuntimeMcpServer {
  name: string
  url: string
  headers: Record<string, string>
}

export interface SessionOpenOptions {
  /** Orbit's session id: the key of the binding. */
  orbitSessionId: string
  cwd: string
  extraDirectories: string[]
  modelId: string
  effort?: string
  /** Orbit's instructions; an `append` driver gives them at open. */
  instructions: string
  mcpServers: RuntimeMcpServer[]
  /** Resume this native session instead of starting one. */
  resumeNativeSessionId?: string
  /** No tools at all: one question, one answer (title, suggestion, summary). */
  oneShot?: boolean
}

export interface AgentSession {
  readonly nativeSessionId: string
  /** Runs one turn. The iterable ends after a `finish` or an `error` event. */
  prompt(turn: TurnInput, signal: AbortSignal): AsyncIterable<RuntimeEvent>
  /** Changes the model (and effort) for the next turn without a new session. */
  setModel?(modelId: string, effort?: string): Promise<void>
  close(): Promise<void>
}

/** A sign-in that the CLI runs itself, usually by opening the provider's page in the browser. */
export interface SignInHandle {
  /** Ends when the CLI exits: resolved on success, rejected with a message the person can read. */
  done: Promise<void>
  cancel(): void
  /** Gives the CLI the code that the provider's page showed. Only a sign-in that asks for one has it. */
  submitCode?(code: string): void
}

export interface AgentRuntimeDriver {
  id: RuntimeId
  label: string
  minVersion?: string
  capabilities: RuntimeCapabilities
  /** Absent for a CLI that needs no sign-in of its own. */
  signIn?(cli: CliInfo, onPrompt?: (prompt: RuntimeSignInPrompt) => void): SignInHandle
  /** The sign-in ends with a code that the person pastes back (`SignInHandle.submitCode`). */
  signInWithCode?: boolean
  /** The command that installs this CLI on this computer, for the person to run: Orbit never runs it. */
  installCommand?(): string | undefined
  /** The installed CLI, or null when there is none. */
  detect(): Promise<CliInfo | null>
  authStatus(cli: CliInfo): Promise<RuntimeAuthState>
  listModels(cli: CliInfo, auth: RuntimeAuthState): Promise<RuntimeModelInfo[]>
  /**
   * The plan limits and the context windows, when the CLI can say them without a turn (it must not spend
   * the person's usage). Absent for a CLI that cannot: the screen then shows no limits for it.
   */
  readUsage?(cli: CliInfo, models: string[]): Promise<RuntimeUsageReading | null>
  open(cli: CliInfo, options: SessionOpenOptions): Promise<AgentSession>
}
