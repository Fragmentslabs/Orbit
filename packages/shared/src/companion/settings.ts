/** Per-chat and app settings the phone drives: model, rotation, modes, tools, reasoning, permission, worker config, preferences, queue, catalog and providers. */

import type { ModelRotation, OrchestrationSettings, PermissionMode, QueuedMessage, ReasoningConfig, RotationConfig, WorkerModelConfig } from '../chat'

export interface GetModelsRequest {
  type: 'models:list'
}

export interface SelectModelRequest {
  type: 'models:select'
  providerId: string
  modelId: string
  /** Target session of the choice — absent/null = new chat (draft + global default). */
  sessionId?: string | null
}

/** Modes switchable per chat that the desktop and the companions share. The
 *  first six live in the mode-overrides; 'simple' and 'brain' have their own
 *  store in each app, but travel in the same map. */
export type ChatModeKey =
  | 'search'
  | 'browser'
  | 'plan'
  | 'subagents'
  | 'orchestra'
  | 'vision'
  | 'simple'
  | 'brain'

/** mode → (sessionId → active). The 'draft' key is the chat still without a session. */
export type SessionModeOverrides = Partial<Record<ChatModeKey, Record<string, boolean>>>

export interface SelectSessionModeRequest {
  type: 'modes:select'
  mode: ChatModeKey
  value: boolean
  /** Target session — absent/null = new chat (draft). */
  sessionId?: string | null
}

/** MCP servers of each chat (the "tools" selection of the conversation):
 *  `null` = every server enabled in the app, `[...]` = only those (empty = none).
 *  Same design as SessionModeOverrides — the desktop renderer is the source of truth
 *  and the 'draft' key is a different new chat on each device. */
export type SessionToolsOverrides = Record<string, string[] | null>

/** Tool selection of ONE chat changed in a companion: the desktop renderer applies it
 *  in its store and sends the whole map back through 'session:tools-change'. */
export interface SelectSessionToolsRequest {
  type: 'tools:select'
  /** Target session — absent/null = new chat (draft). */
  sessionId?: string | null
  servers: string[] | null
}

/** Complete map of tools per chat pushed by the desktop to the companions. */
export interface SessionToolsChangeEvent {
  type: 'session:tools-change'
  overrides: SessionToolsOverrides
}

/** Model per chat pushed by the desktop to the companions. It was being emitted
 *  and consumed without a type on both sides (`as any`), so a change in the format
 *  would go unnoticed. */
export interface SessionModelChangeEvent {
  type: 'session:model-change'
  overrides: Record<string, { providerId: string; modelId: string }>
}

/** Rotation chosen for a chat, made in a companion. Mirror of
 *  `models:select`: the rotations live in the desktop renderer (localStorage),
 *  so the phone's choice is applied there and comes back to everyone through the broadcast.
 *  A null `rotationId` undoes it (the chat goes back to the model). */
export interface SelectRotationRequest {
  type: 'rotation:select'
  rotationId: string | null
  /** Target session — absent/null = new chat (draft). */
  sessionId?: string | null
}

/** CRUD of rotations made in a companion: it sends the whole list, like
 *  `prefs:set`. The desktop renderer persists it and answers through the broadcast —
 *  it avoids one verb per operation and keeps a single source of truth. */
export interface SetRotationsRequest {
  type: 'rotation:set'
  rotations: ModelRotation[]
}

/** Complete state of the rotation (list + choice per chat) pushed by the
 *  desktop to the companions, in the same format the main receives from the renderer. */
export interface RotationChangeEvent {
  type: 'rotation:change'
  config: RotationConfig
}

/** Complete map of modes per chat pushed by the desktop to the companions. */
export interface SessionModeChangeEvent {
  type: 'session:mode-change'
  overrides: SessionModeOverrides
}

/** Reasoning preference of a model (toggle + chosen variant). */
export interface ModelReasoningPref {
  enabled: boolean
  variantId?: string
}

/** Thinking per model (key `providerId/modelId`) — the same map the two
 *  apps keep in localStorage/AsyncStorage as `orbit-reasoning-prefs`. */
export type ReasoningPrefsMap = Record<string, ModelReasoningPref>

/** Thinking toggle made in a companion — the desktop renderer is the source of
 *  truth (it persists and sends the whole map back to everyone through the broadcast). */
export interface SelectReasoningRequest {
  type: 'reasoning:select'
  providerId: string
  modelId: string
  pref: ModelReasoningPref
}

/** Complete map of thinking per model pushed by the desktop to the companions. */
export interface ReasoningPrefsChangeEvent {
  type: 'reasoning:change'
  prefs: ReasoningPrefsMap
}

// ─── Preferences PER CHAT (thinking and permission) ──────────────────────────
// Same design as the model and the modes per chat: the 'draft' key is the chat still
// without a session (and it does not travel between devices). The desktop renderer is the
// source of truth — the maps live in its localStorage —, pushes the snapshot on every
// change and applies what arrives from the companions.

/** sessionId → thinking preference of that chat. */
export type SessionReasoningMap = Record<string, ModelReasoningPref>

/** sessionId → autonomy level (ask/approve/full) of that chat. */
export type SessionPermissionMap = Record<string, PermissionMode>

export interface SessionPrefsSnapshot {
  reasoning: SessionReasoningMap
  permission: SessionPermissionMap
}

/** Preference of ONE chat changed in a companion. The renderer applies it in the right
 *  store and sends the whole snapshot back through 'session:prefs-change'. */
export interface SelectSessionPrefsRequest {
  type: 'session:prefs-select'
  /** Target session — absent/null = new chat (draft). */
  sessionId?: string | null
  reasoning?: ModelReasoningPref
  permission?: PermissionMode
}

/** Snapshot of the preferences per chat pushed by the desktop. */
export interface SessionPrefsChangeEvent {
  type: 'session:prefs-change'
  prefs: SessionPrefsSnapshot
}

// ─── Shared message queue ────────────────────────────────────────────────────
// The queue lives in the desktop renderer — it is what sends the next item when
// the session becomes free, so there is only ONE queue per chat, seen and edited
// the same way by the desktop and by the phone. The phone only stores locally what
// it wrote without connection, and delivers it here when it reconnects.

/** sessionId → items of the queue, in the order of sending. */
export type MessageQueueSnapshot = Record<string, QueuedMessage[]>

/** Queue operation made by a companion; the desktop applies it and sends the whole
 *  queue back to everyone through 'queue:change'. */
export type MessageQueueOp =
  | { op: 'enqueue'; sessionId: string; msg: QueuedMessage; front?: boolean }
  | { op: 'remove'; sessionId: string; msgId: string }
  | { op: 'move-to-front'; sessionId: string; msgId: string }
  | { op: 'update'; sessionId: string; msgId: string; text: string }
  | { op: 'send-now'; sessionId: string; msgId: string }

export interface GetMessageQueueRequest {
  type: 'queue:get'
}

export interface MessageQueueOpRequest {
  type: 'queue:op'
  op: MessageQueueOp
}

/** Whole queue pushed by the desktop on every change. Attachments travel without the
 *  content (empty `url`): a photo in data URL went along on every keystroke. */
export interface MessageQueueChangeEvent {
  type: 'queue:change'
  queues: MessageQueueSnapshot
}

/** Global configuration of the delegated modes: the model (and the thinking)
 *  of the subagent/orchestration workers and the Vision mode model. Unlike the
 *  modes, this is not per chat — it applies to the whole app. */
export interface WorkerConfigSnapshot {
  workerModel: WorkerModelConfig | null
  workerReasoning: ReasoningConfig | null
  visionModel: WorkerModelConfig | null
  /**
   * Conductor of the orchestra (planning and synthesis). Optional: an app that
   * does not know the field yet does not send it, and absent = keep what is there.
   */
  orchestratorModel?: WorkerModelConfig | null
  orchestratorReasoning?: ReasoningConfig | null
  /** Orchestrator behavior. Absent = keep what is there. */
  orchestration?: OrchestrationSettings
}

export interface SetWorkerConfigRequest {
  type: 'worker-config:set'
  config: WorkerConfigSnapshot
}

export interface WorkerConfigChangeEvent {
  type: 'worker-config:change'
  config: WorkerConfigSnapshot
}

/** Modes on by default in a new chat, per app mode. Same shape in both
 *  apps (ActiveModeDefaults of each model-mode-prefs). */
export interface ChatModeDefaults {
  simple: boolean
  brain: boolean
  thinking: boolean
  search: boolean
  browser: boolean
  plan: boolean
  subagents: boolean
  orchestra: boolean
  vision: boolean
}

/**
 * App preferences that are worth on both sides: mode defaults per type of
 * chat, permission mode and automatic folder creation. Before, each app
 * kept its own (the companion's /api/preferences was a parallel store that
 * nobody in the desktop read), so changing it on the phone changed nothing on the desktop.
 * The desktop is the source of truth: they live in the renderer, and the phone mirrors.
 */
export interface AppPreferences {
  chatModes: ChatModeDefaults
  codeModes: ChatModeDefaults
  permissionMode: PermissionMode
  autoCreateFolders: boolean
}

export interface GetAppPreferencesRequest {
  type: 'prefs:get'
}

export interface SetAppPreferencesRequest {
  type: 'prefs:set'
  prefs: AppPreferences
}

export interface AppPreferencesChangeEvent {
  type: 'prefs:change'
  prefs: AppPreferences
}

/**
 * Everything the phone reads over several HTTP endpoints when it connects (model, modes,
 * tools, thinking and permission per chat, rotation, worker config, preferences, queue) in
 * one request — a desktop has no HTTP side, and these mirrors only arrive as changes.
 */
export interface GetSyncSnapshotRequest {
  type: 'sync:get'
}

export interface SyncSnapshotResponse {
  models: Record<string, { providerId: string; modelId: string }>
  modes: SessionModeOverrides
  tools: SessionToolsOverrides
  prefs: SessionPrefsSnapshot
  reasoning: ReasoningPrefsMap
  workerConfig: WorkerConfigSnapshot
  appPrefs: AppPreferences | null
  queues: MessageQueueSnapshot
  /** The rotations and the one chosen per chat (desktop peers; the phone reads them from /api/rotations). */
  rotation?: RotationConfig
}

export interface GetCatalogRequest {
  type: 'catalog:get'
}

/**
 * The models usable on THIS machine — the full catalog with its custom providers merged in, which of
 * them have credentials, and the model it picks by default. A desktop paired with full control reads it
 * to create a routine or a pipeline with models that exist here, not the ones it has itself.
 */
export interface ProvidersSnapshotRequest {
  type: 'providers:snapshot'
}

export interface ProvidersSnapshotResponse {
  catalog: Record<string, unknown>
  connectedProviders: string[]
  selectedModel?: { providerId: string; modelId: string }
}
