import type { CallSession } from '@orbit/voice-call'
import type { ChatEvent } from '@shared/chat'
import type { VoiceSettings } from '@shared/voice'
import type { ComposeInput } from './composition'
import { IpcSink } from './ipc-sink'
import { formatLatencyLine, toEventMessage } from './event-messages'
import {
  CALL_CHANNELS,
  type CallStartRequest,
  type CallTurnConfig,
  type CallStartResult,
  type NeedsAttentionMessage,
  type PlaybackAck,
} from './protocol'

/** The renderer that owns the call: where messages go and when it goes away. */
export interface CallHost {
  readonly id: number
  send(channel: string, payload: unknown): void
  /** Calls back when the window closes, reloads or crashes. Returns the unsubscribe function. */
  onGone(listener: () => void): () => void
}

export interface CallServiceDeps {
  compose(input: Omit<ComposeInput, 'deps'>): Promise<CallSession>
  voiceSettings(): VoiceSettings
  /** True while the chat engine (chat, loop, orchestra) is running this session. */
  isSessionRunning(sessionId: string): boolean | Promise<boolean>
  subscribeChat(listener: (event: ChatEvent) => void): () => void
  now(): number
  log(message: string): void
  /**
   * Brings the speech engine up ahead of the first sentence. Called when the call starts thinking:
   * the speech-to-text model is idle then, so the engine does not fight it for memory.
   */
  warmSpeech?(): void
}

interface ActiveCall {
  readonly host: CallHost
  readonly sessionId: string
  readonly session: CallSession
  readonly sink: IpcSink
  readonly cleanup: Array<() => void>
  /** Modes of the turns, as the renderer last said — read by the agent on every utterance */
  readonly turn: { current: CallTurnConfig | undefined }
  samplesIn: number
}

const INPUT_RATE = 16000

/** Owns the one active call: starts it, routes audio and acks to it, forwards its events, ends it. */
export class CallService {
  private active: ActiveCall | null = null
  private starting = false
  /** A modes update that arrived before the call was up (the click starts the audio first) */
  private pendingTurn: { hostId: number; turn: CallTurnConfig } | null = null

  constructor(private readonly deps: CallServiceDeps) {}

  async start(host: CallHost, request: CallStartRequest): Promise<CallStartResult> {
    if (this.active || this.starting) return fail('call-active', 'A call is already in progress')
    this.starting = true
    try {
      if (await this.deps.isSessionRunning(request.sessionId)) {
        return fail('session-running', 'The chat is busy with another task; wait for it to finish')
      }
      const sink = new IpcSink(
        {
          sendAudio: (message) => host.send(CALL_CHANNELS.audioOut, message),
          sendFlush: (message) => host.send(CALL_CHANNELS.flush, message),
        },
        { now: this.deps.now },
      )
      const turn = { current: request.turn ?? (this.pendingTurn?.hostId === host.id ? this.pendingTurn.turn : undefined) }
      this.pendingTurn = null
      const session = await this.deps.compose({
        sessionId: request.sessionId,
        language: request.language,
        model: request.model,
        turn: () => turn.current,
        voice: this.deps.voiceSettings(),
        sink,
      })
      const call: ActiveCall = { host, sessionId: request.sessionId, session, sink, cleanup: [], turn, samplesIn: 0 }
      this.active = call
      call.cleanup.push(session.subscribe((event) => this.forward(call, event)))
      call.cleanup.push(host.onGone(() => void this.hangUp(host.id)))
      call.cleanup.push(this.deps.subscribeChat((event) => this.watchAsks(call, event)))
      await session.start()
      return { ok: true }
    } catch (err) {
      const call = this.active
      this.active = null
      if (call) await this.dispose(call)
      return fail('failed', err instanceof Error ? err.message : String(err))
    } finally {
      this.starting = false
    }
  }

  pushAudio(hostId: number, payload: unknown): void {
    const call = this.owned(hostId)
    const samples = toInt16(payload)
    if (!call || !samples) return
    const timestampMs = (call.samplesIn / INPUT_RATE) * 1000
    call.samplesIn += samples.length
    call.session.pushAudio({ samples, sampleRate: INPUT_RATE, timestampMs })
  }

  ack(hostId: number, ack: PlaybackAck): void {
    this.owned(hostId)?.sink.handleAck(ack)
  }

  /** The modes changed in the middle of the call: the next utterance carries the new ones. */
  updateTurn(hostId: number, turn: CallTurnConfig): void {
    const call = this.owned(hostId)
    if (call) call.turn.current = turn
    else this.pendingTurn = { hostId, turn }
  }

  interrupt(hostId: number): void {
    this.owned(hostId)?.session.interrupt()
  }

  /** Reads aloud written text (the rest of an answer the voice cut) in this host's call; no agent turn. */
  speak(hostId: number, text: string): boolean {
    return this.owned(hostId)?.session.speak(text) ?? false
  }

  async hangUp(hostId: number): Promise<void> {
    const call = this.owned(hostId)
    if (!call) return
    this.active = null
    this.pendingTurn = null
    await this.dispose(call)
  }

  activeSessionId(): string | null {
    return this.active?.sessionId ?? null
  }

  isActive(): boolean {
    return this.active !== null
  }

  /**
   * Has the agent of the call in `sessionId` speak a note (a computer task finished). False when no
   * call is running in that conversation, so the caller sends it as a normal turn instead.
   */
  announce(sessionId: string, note: string): boolean {
    const call = this.active
    return call !== null && call.sessionId === sessionId && call.session.announce(note)
  }

  private owned(hostId: number): ActiveCall | null {
    return this.active && this.active.host.id === hostId ? this.active : null
  }

  private async dispose(call: ActiveCall): Promise<void> {
    for (const undo of call.cleanup.splice(0)) undo()
    await call.session.hangUp().catch((err: unknown) => this.deps.log(`[voice-call] hang up failed: ${String(err)}`))
    call.sink.flush()
  }

  private forward(call: ActiveCall, event: Parameters<Parameters<CallSession['subscribe']>[0]>[0]): void {
    if (event.type === 'phase-changed' && event.phase === 'thinking') this.deps.warmSpeech?.()
    const message = toEventMessage(event)
    if (!message) return
    if (message.type === 'latency') this.deps.log(formatLatencyLine(message))
    if (event.type === 'error') {
      const cause = event.error.cause
      this.deps.log(`[voice-call] ${event.error.code}: ${event.error.message}${cause === undefined ? '' : ` (${cause instanceof Error ? cause.stack ?? cause.message : String(cause)})`}`)
    }
    // "The agent failed" alone says nothing: the reason (no key, model refused, …) goes along.
    const cause = event.type === 'error' ? event.error.cause : undefined
    const detail = cause instanceof Error ? cause.message : undefined
    call.host.send(
      CALL_CHANNELS.event,
      message.type === 'error' && detail ? { ...message, message: `${message.message}: ${detail}` } : message,
    )
    if (message.type === 'phase' && message.phase === 'ended' && this.active === call) {
      this.active = null
      void this.dispose(call)
    }
  }

  /**
   * The chat engine may stop on an approval card or a question: the call adapter ignores them, so
   * the turn would wait forever in silence. The UI is told, and the person answers in the chat.
   * (The core has no API to speak an arbitrary line, so there is no spoken notice.)
   */
  private watchAsks(call: ActiveCall, event: ChatEvent): void {
    if (event.type !== 'permission' && event.type !== 'question' && event.type !== 'ask:batch' && event.type !== 'subchat') return
    if (event.sessionId !== call.sessionId) return
    const kind: NeedsAttentionMessage['kind'] =
      event.type === 'permission' ? 'permission' : event.type === 'question' ? 'question' : 'other'
    call.host.send(CALL_CHANNELS.needsAttention, { kind } satisfies NeedsAttentionMessage)
  }
}

function fail(code: 'call-active' | 'session-running' | 'failed', message: string): CallStartResult {
  return { ok: false, code, message }
}

/** IPC delivers binary as ArrayBuffer, Buffer or a typed array depending on the path. */
export function toInt16(payload: unknown): Int16Array | null {
  if (payload instanceof Int16Array) return payload
  if (payload instanceof ArrayBuffer) return payload.byteLength >= 2 ? new Int16Array(payload.slice(0, payload.byteLength - (payload.byteLength % 2))) : null
  if (ArrayBuffer.isView(payload)) {
    const bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength - (payload.byteLength % 2))
    return new Int16Array(bytes.slice().buffer)
  }
  return null
}
