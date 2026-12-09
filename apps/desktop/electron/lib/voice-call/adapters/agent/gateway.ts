import type { ChatEvent, ChatMessage, SendMessageInput } from '@shared/chat'

/** What the chat engine needs to know to answer in this conversation. */
export interface AgentSessionContext {
  readonly providerId: string
  readonly modelId: string
  readonly mode: SendMessageInput['mode']
  readonly directory?: string
  readonly extraDirectories?: string[]
  /** App language name for the system prompt (e.g. "Portuguese"); the prompt falls back without it. */
  readonly language?: string
  /** Options of the panel that started the call (the overlay's modes), merged under `voiceCall`. */
  readonly options?: Partial<SendMessageInput['options']>
  readonly visionModel?: SendMessageInput['visionModel']
}

/**
 * The slice of the chat engine (same process) the agent adapter uses. Injected so the adapter is
 * tested with a fake bus, and so the engine can change without touching the adapter.
 */
export interface ChatGateway {
  /** Every chat event of the main process. Returns the unsubscribe function. */
  subscribe(listener: (event: ChatEvent) => void): () => void
  /** Starts a turn (same routing as a message typed in the app). Resolves when it was accepted. */
  send(input: SendMessageInput): Promise<void>
  /** Stops everything the session has in progress. */
  abort(sessionId: string): void
  loadMessages(sessionId: string): Promise<ChatMessage[]>
  saveMessages(sessionId: string, messages: ChatMessage[]): Promise<void>
  /** Tells every window (and the phones) that something changed. */
  emit(event: ChatEvent): void
}
