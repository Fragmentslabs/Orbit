import type { AgentEvent, AgentPort, AgentRequest } from '../ports/agent'
import type { Clock } from '../ports/clock'
import { sleep } from './fake-clock'

export type AgentStep =
  | { readonly delta: string }
  | { readonly tool: string }
  | { readonly toolEnd: string }
  /** Pause for this long (aborts early when the run is aborted). */
  | { readonly wait: number }
  /** Throw this message. */
  | { readonly fail: string }
  /** Never produce anything else until aborted. */
  | { readonly hang: true }

export interface AgentRecord {
  readonly text: string
  readonly language?: string
  readonly origin?: 'person' | 'system'
  aborted: boolean
}

/** Agent that plays scripted steps (one script per `ask`) and honours the abort signal. */
export class FakeAgent implements AgentPort {
  readonly requests: AgentRecord[] = []
  /** Arguments of every `commitSpoken` call. */
  readonly spoken: string[] = []
  private readonly scripts: AgentStep[][] = []

  constructor(private readonly clock: Clock) {}

  /** Adds the script for the next `ask`. */
  enqueue(...steps: AgentStep[]): this {
    this.scripts.push(steps)
    return this
  }

  ask(request: AgentRequest): AsyncIterable<AgentEvent> {
    const record: AgentRecord = { text: request.text, language: request.language, origin: request.origin, aborted: false }
    this.requests.push(record)
    request.signal.addEventListener('abort', () => (record.aborted = true), { once: true })
    return this.play(this.scripts.shift() ?? [{ delta: 'Ok.' }], request.signal)
  }

  async commitSpoken(spokenText: string): Promise<void> {
    this.spoken.push(spokenText)
  }

  private async *play(steps: readonly AgentStep[], signal: AbortSignal): AsyncGenerator<AgentEvent> {
    let text = ''
    for (const step of steps) {
      if (signal.aborted) return
      if ('delta' in step) {
        text += step.delta
        yield { type: 'text-delta', text: step.delta }
      } else if ('tool' in step) {
        yield { type: 'tool-started', name: step.tool }
      } else if ('toolEnd' in step) {
        yield { type: 'tool-finished', name: step.toolEnd }
      } else if ('wait' in step) {
        await sleep(this.clock, step.wait, signal)
      } else if ('fail' in step) {
        throw new Error(step.fail)
      } else {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
      }
    }
    if (signal.aborted) return
    yield { type: 'done', text }
  }
}
