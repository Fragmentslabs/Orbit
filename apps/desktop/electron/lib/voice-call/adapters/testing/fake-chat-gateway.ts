import type { ChatEvent, ChatMessage, MessagePart, SendMessageInput } from '@shared/chat'
import type { ChatGateway } from '../agent/gateway'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What a fake turn does after `send`. */
export type FakeTurn = (bus: FakeChatGateway, input: SendMessageInput) => Promise<void>

/**
 * An in-memory chat engine for tests: it records what the adapter sends and replays a scripted
 * turn onto the same event stream the real engine uses.
 */
export class FakeChatGateway implements ChatGateway {
  readonly listeners = new Set<(event: ChatEvent) => void>()
  readonly sent: SendMessageInput[] = []
  readonly aborted: string[] = []
  readonly emitted: ChatEvent[] = []
  readonly stored = new Map<string, ChatMessage[]>()
  private messageSeq = 0

  constructor(private readonly turn: FakeTurn) {}

  subscribe(listener: (event: ChatEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async send(input: SendMessageInput): Promise<void> {
    this.sent.push(input)
    // dispatchSend does not wait for the turn: it starts it and returns.
    setTimeout(() => void this.turn(this, input), 0)
  }

  abort(sessionId: string): void {
    this.aborted.push(sessionId)
  }

  get wasAborted(): boolean {
    return this.aborted.length > 0
  }

  async loadMessages(sessionId: string): Promise<ChatMessage[]> {
    return structuredClone(this.stored.get(sessionId) ?? [])
  }

  async saveMessages(sessionId: string, messages: ChatMessage[]): Promise<void> {
    this.stored.set(sessionId, structuredClone(messages))
  }

  emit(event: ChatEvent): void {
    this.emitted.push(event)
  }

  // ---- helpers for scripts -------------------------------------------------

  publish(event: ChatEvent): void {
    for (const listener of [...this.listeners]) listener(event)
  }

  status(sessionId: string, status: 'submitted' | 'streaming' | 'idle' | 'error', error?: string): void {
    this.publish({ type: 'status', sessionId, status, ...(error ? { error } : {}) })
  }

  assistant(sessionId: string, parts: MessagePart[] = []): ChatMessage {
    const message: ChatMessage = { id: `msg_${++this.messageSeq}`, role: 'assistant', parts, createdAt: Date.now() }
    this.publish({ type: 'message', sessionId, message })
    return message
  }

  textPart(sessionId: string, messageId: string, partId: string): void {
    this.publish({ type: 'part', sessionId, messageId, part: { id: partId, type: 'text', text: '', state: 'streaming' } })
  }

  delta(sessionId: string, messageId: string, partId: string, delta: string): void {
    this.publish({ type: 'part-delta', sessionId, messageId, partId, kind: 'text', delta })
  }

  tool(sessionId: string, messageId: string, id: string, state: 'running' | 'done' | 'error'): void {
    this.publish({ type: 'part', sessionId, messageId, part: { id, type: 'tool', tool: 'search', state } })
  }

  /** Persists a finished assistant answer the way the engine does at the end of a turn. */
  persist(sessionId: string, message: ChatMessage): void {
    this.stored.set(sessionId, [...(this.stored.get(sessionId) ?? []), message])
  }
}

/** A short answer with a tool call in the middle; ends on idle. */
export const replyTurn: FakeTurn = async (bus, input) => {
  const id = input.sessionId
  bus.status(id, 'submitted')
  const message = bus.assistant(id)
  bus.status(id, 'streaming')
  bus.textPart(id, message.id, 'p1')
  bus.delta(id, message.id, 'p1', 'Let me check. ')
  bus.tool(id, message.id, 't1', 'running')
  bus.tool(id, message.id, 't1', 'done')
  bus.textPart(id, message.id, 'p2')
  bus.delta(id, message.id, 'p2', 'It is sunny.')
  bus.persist(id, {
    ...message,
    parts: [
      { id: 'p1', type: 'text', text: 'Let me check. ', state: 'done' },
      { id: 't1', type: 'tool', tool: 'search', state: 'done' },
      { id: 'p2', type: 'text', text: 'It is sunny.', state: 'done' },
    ],
  })
  bus.status(id, 'idle')
}

/** Streams text forever; stops (with an idle) once the adapter aborted the session. */
export const slowTurn: FakeTurn = async (bus, input) => {
  const id = input.sessionId
  bus.status(id, 'submitted')
  const message = bus.assistant(id)
  bus.textPart(id, message.id, 'p1')
  while (!bus.wasAborted) {
    bus.delta(id, message.id, 'p1', 'word ')
    await sleep(3)
  }
  bus.status(id, 'idle')
}

export const failingTurn: FakeTurn = async (bus, input) => {
  bus.status(input.sessionId, 'submitted')
  bus.status(input.sessionId, 'error', 'provider exploded')
}
