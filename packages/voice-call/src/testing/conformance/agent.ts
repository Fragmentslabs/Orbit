import { describe, expect, it } from 'vitest'
import type { AgentEvent, AgentPort } from '../../ports/agent'

/**
 * `reply` answers with some text and a tool call, then finishes; `slow` keeps working until aborted;
 * `failing` makes the run fail.
 */
export type AgentScenario = 'reply' | 'slow' | 'failing'

const PROMPT_MS = 1000

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} did not finish in ${ms} ms`)), ms)),
  ])
}

async function collect(source: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = []
  for await (const event of source) out.push(event)
  return out
}

/** Behavioural contract of `AgentPort`, from the port's documentation. */
export function describeAgentConformance(
  name: string,
  factory: (scenario: AgentScenario) => AgentPort | Promise<AgentPort>,
): void {
  describe(`AgentPort conformance: ${name}`, () => {
    it('streams text and ends with exactly one done carrying the whole answer', async () => {
      const agent = await factory('reply')
      const events = await collect(agent.ask({ text: 'hi', signal: new AbortController().signal }))
      const done = events.filter((e) => e.type === 'done')
      expect(done).toHaveLength(1)
      expect(events[events.length - 1].type).toBe('done')
      const deltas = events.flatMap((e) => (e.type === 'text-delta' ? [e.text] : []))
      expect(deltas.length).toBeGreaterThan(0)
      const final = done[0]
      if (final.type === 'done') expect(final.text.trim()).toBe(deltas.join('').trim())
    })

    it('reports every finished tool after it started, in order', async () => {
      const agent = await factory('reply')
      const events = await collect(agent.ask({ text: 'hi', signal: new AbortController().signal }))
      const open: string[] = []
      for (const event of events) {
        if (event.type === 'tool-started') open.push(event.name)
        if (event.type === 'tool-finished') {
          expect(open).toContain(event.name)
          open.splice(open.indexOf(event.name), 1)
        }
      }
      expect(open).toEqual([])
    })

    it('ends without throwing when already aborted', async () => {
      const agent = await factory('slow')
      const controller = new AbortController()
      controller.abort()
      const events = await within(collect(agent.ask({ text: 'hi', signal: controller.signal })), PROMPT_MS, 'aborted ask')
      expect(events.some((e) => e.type === 'done')).toBe(false)
    })

    it('ends promptly and silently when aborted mid-answer', async () => {
      const agent = await factory('slow')
      const controller = new AbortController()
      const run = (async () => {
        let seen = 0
        for await (const _event of agent.ask({ text: 'hi', signal: controller.signal })) {
          seen++
          if (seen === 1) controller.abort()
        }
        return seen
      })()
      expect(await within(run, PROMPT_MS, 'abort of a running ask')).toBeGreaterThanOrEqual(1)
    })

    it('can be abandoned early with break', async () => {
      const agent = await factory('slow')
      const controller = new AbortController()
      const run = (async () => {
        for await (const _event of agent.ask({ text: 'hi', signal: controller.signal })) break
      })()
      await within(run, PROMPT_MS, 'early break')
      controller.abort()
    })

    it('surfaces a failure as a rejection of the iteration', async () => {
      const agent = await factory('failing')
      await expect(collect(agent.ask({ text: 'hi', signal: new AbortController().signal }))).rejects.toThrow()
    })

    it('commitSpoken resolves, also with nothing spoken and with no previous answer', async () => {
      const agent = await factory('reply')
      await expect(agent.commitSpoken('')).resolves.toBeUndefined()
      await collect(agent.ask({ text: 'hi', signal: new AbortController().signal }))
      await expect(agent.commitSpoken('Hello')).resolves.toBeUndefined()
      await expect(agent.commitSpoken('Hello')).resolves.toBeUndefined()
    })
  })
}
