import type { AgentEvent } from '@orbit/voice-call'
import type { ChatEvent, MessagePart } from '@shared/chat'

/** What the translator concluded from one chat event. */
export interface TranslatorStep {
  readonly events: AgentEvent[]
  /** Set when the turn is over: `error` is present when it failed. */
  readonly end?: { readonly error?: string }
}

const NOTHING: TranslatorStep = { events: [] }

/**
 * Turns the chat engine's event stream of ONE session into the `AgentEvent`s of ONE turn.
 *
 * Pure and synchronous: feed it events in order, read what to emit. It only follows the assistant
 * message created after the request (`startedAt`), speaks only prose that belongs to the answer
 * (not attachment/vision/nudge text, not reasoning), and reports each tool once.
 *
 * The engine re-emits whole parts and messages besides the deltas, and mutates them in place, so
 * text is always diffed against what was already reported instead of trusted blindly.
 */
export class TurnTranslator {
  private readonly ownMessages = new Set<string>()
  private readonly textSeen = new Map<string, string>()
  private readonly ignoredParts = new Set<string>()
  private readonly toolsStarted = new Set<string>()
  private readonly toolsFinished = new Set<string>()
  private answer = ''
  private active = false
  private finished = false
  private lastMessageId: string | null = null

  constructor(
    private readonly sessionId: string,
    private readonly startedAt: number,
  ) {}

  /** Id of the assistant message that carries the answer, once it exists. */
  get assistantMessageId(): string | null {
    return this.lastMessageId
  }

  get isFinished(): boolean {
    return this.finished
  }

  handle(event: ChatEvent): TranslatorStep {
    if (this.finished || !('sessionId' in event) || event.sessionId !== this.sessionId) return NOTHING
    switch (event.type) {
      case 'message': {
        const { message } = event
        if (message.role !== 'assistant' || message.createdAt < this.startedAt) return NOTHING
        this.ownMessages.add(message.id)
        this.lastMessageId = message.id
        return { events: message.parts.flatMap((part) => this.onPart(part)) }
      }
      case 'part':
        return this.ownMessages.has(event.messageId) ? { events: this.onPart(event.part) } : NOTHING
      case 'part-delta': {
        if (!this.ownMessages.has(event.messageId) || event.kind !== 'text') return NOTHING
        if (this.ignoredParts.has(event.partId)) return NOTHING
        const before = this.textSeen.get(event.partId) ?? ''
        this.textSeen.set(event.partId, before + event.delta)
        return { events: this.speak(before, event.delta) }
      }
      case 'status':
        return this.onStatus(event.status, event.error)
      default:
        return NOTHING
    }
  }

  private onPart(part: MessagePart): AgentEvent[] {
    if (part.type === 'text') {
      // Text with a source is not the answer: extracted attachments, vision notes, nudges.
      if (part.source !== undefined) {
        this.ignoredParts.add(part.id)
        return []
      }
      const before = this.textSeen.get(part.id) ?? ''
      // A rewrite that does not extend what was said cannot be taken back: keep what was said.
      if (!part.text.startsWith(before)) return []
      this.textSeen.set(part.id, part.text)
      return this.speak(before, part.text.slice(before.length))
    }
    if (part.type === 'tool') return this.onTool(part.id, part.tool, part.state)
    return []
  }

  private onTool(id: string, name: string, state: 'running' | 'done' | 'error'): AgentEvent[] {
    const out: AgentEvent[] = []
    if (!this.toolsStarted.has(id)) {
      this.toolsStarted.add(id)
      out.push({ type: 'tool-started', name })
    }
    if (state !== 'running' && !this.toolsFinished.has(id)) {
      this.toolsFinished.add(id)
      out.push({ type: 'tool-finished', name })
    }
    return out
  }

  /** Emits `delta` for a part; separates it from earlier prose so sentences do not run together. */
  private speak(before: string, delta: string): AgentEvent[] {
    if (!delta) return []
    const out: AgentEvent[] = []
    const startsPart = before === ''
    if (startsPart && this.answer !== '' && !/\s$/.test(this.answer) && !/^\s/.test(delta)) {
      this.answer += '\n'
      out.push({ type: 'text-delta', text: '\n' })
    }
    this.answer += delta
    out.push({ type: 'text-delta', text: delta })
    return out
  }

  private onStatus(status: string, error?: string): TranslatorStep {
    if (status === 'submitted' || status === 'streaming') {
      this.active = true
      return NOTHING
    }
    if (status === 'error') {
      this.finished = true
      return { events: [], end: { error: error || 'the chat engine reported an error' } }
    }
    // An idle that arrives before the turn started is the previous turn's tail, not ours.
    if (status === 'idle' && (this.active || this.ownMessages.size > 0)) {
      this.finished = true
      return { events: [{ type: 'done', text: this.answer }], end: {} }
    }
    return NOTHING
  }
}
