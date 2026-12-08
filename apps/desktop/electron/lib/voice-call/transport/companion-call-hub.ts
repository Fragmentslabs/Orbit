import { randomUUID } from 'node:crypto'
import {
  CALL_UPLINK_SAMPLE_RATE,
  type CallStartResult,
  type CompanionEvent,
  type CompanionRequest,
} from '@orbit/shared'
import { CompanionCallTransport } from './companion-call-transport'
import type { CallSessionFactory } from './call-session-factory'

/** How the hub talks back to one socket. */
export interface CallPeerIo {
  send(event: CompanionEvent): void
  respond(requestId: string, ok: boolean, data?: unknown, error?: string): void
  bufferedAmount?(): number
}

export type CallRequest = Extract<CompanionRequest, { type: `call:${string}` }>

export function isCallRequest(req: { type: string }): req is CallRequest {
  return req.type.startsWith('call:')
}

export interface CallHubOptions {
  readonly getFactory: () => CallSessionFactory | null
  /** The desktop lets a phone keep its microphone open during playback only if this says so. */
  readonly allowFullDuplex?: boolean
  readonly now?: () => number
}

/**
 * The calls of the companion server, one per connected socket (`key`). The server forwards every
 * `call:*` request here and tells the hub when a socket closes, which hangs the call up.
 */
export class CompanionCallHub {
  private readonly calls = new Map<object, CompanionCallTransport>()

  constructor(private readonly deps: CallHubOptions) {}

  /** Calls in progress (a leak check for tests). */
  get activeCount(): number {
    return this.calls.size
  }

  async handle(key: object, io: CallPeerIo, requestId: string, req: CallRequest): Promise<void> {
    if (req.type === 'call:start') {
      await this.startCall(key, io, requestId, req)
      return
    }
    const call = this.calls.get(key)
    if (!call || call.callId !== req.callId) return
    switch (req.type) {
      case 'call:audio':
        call.pushUplink(req)
        break
      case 'call:playback':
        call.applyPlayback(req)
        break
      case 'call:interrupt':
        call.interrupt()
        break
      case 'call:ping':
        if (typeof req.t === 'number') io.send({ type: 'call:pong', callId: call.callId, t: req.t })
        break
      case 'call:hangup':
        await call.close('hangup')
        break
    }
  }

  /** The socket is gone: end its call (nobody is left to tell). */
  async closePeer(key: object): Promise<void> {
    const call = this.calls.get(key)
    if (call) await call.close('closed')
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.calls.values()].map((call) => call.close('closed')))
  }

  private async startCall(
    key: object,
    io: CallPeerIo,
    requestId: string,
    req: Extract<CallRequest, { type: 'call:start' }>,
  ): Promise<void> {
    const factory = this.deps.getFactory()
    if (!factory) return io.respond(requestId, false, undefined, 'call_unavailable')
    if (typeof req.sessionId !== 'string' || !req.sessionId) return io.respond(requestId, false, undefined, 'invalid')

    // One call per phone: a new one replaces the old.
    const previous = this.calls.get(key)
    if (previous) await previous.close('replaced')

    const call = new CompanionCallTransport({
      callId: randomUUID(),
      options: { sessionId: req.sessionId, language: typeof req.language === 'string' ? req.language : undefined },
      createSession: factory,
      send: (event) => io.send(event),
      bufferedAmount: io.bufferedAmount?.bind(io),
      fullDuplex: req.fullDuplex === true && this.deps.allowFullDuplex === true,
      now: this.deps.now,
      onEnded: () => {
        if (this.calls.get(key) === call) this.calls.delete(key)
      },
    })
    this.calls.set(key, call)
    try {
      if (!(await call.start())) return io.respond(requestId, false, undefined, 'aborted')
    } catch (err) {
      await call.close('closed')
      return io.respond(requestId, false, undefined, (err as Error).message || 'call_failed')
    }
    const result: CallStartResult = {
      callId: call.callId,
      fullDuplex: call.fullDuplex,
      uplinkSampleRate: CALL_UPLINK_SAMPLE_RATE,
    }
    io.respond(requestId, true, result)
  }
}
