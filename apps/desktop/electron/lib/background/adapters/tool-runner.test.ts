import { tool, type ToolSet } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { describeRunnerContract } from '../contract/runner.contract'
import { describeToolResult, ToolRunner } from './tool-runner'

const tools: ToolSet = {
  fine: tool({ description: 'x', inputSchema: z.object({}), execute: async () => ({ message: 'made it', images: [{ mediaUrl: 'orbit-media://a.png', alt: 'a' }] }) }),
  broken: tool({ description: 'x', inputSchema: z.object({}), execute: async () => 'Error: nothing to do' }),
  throws: tool({ description: 'x', inputSchema: z.object({}), execute: async (): Promise<string> => { throw new Error('exploded') } }),
  slow: tool({
    description: 'x',
    inputSchema: z.object({}),
    execute: (_input: unknown, options: { abortSignal?: AbortSignal }) => new Promise<string>((resolve) => options.abortSignal?.addEventListener('abort', () => resolve('stopped'), { once: true })),
  }),
}
const runner = () => new ToolRunner(() => tools)
const spec = (name: string) => ({ kind: 'tool' as const, tool: name, input: {} })

describeRunnerContract('tool', () => ({ runner: runner(), succeeds: spec('fine'), fails: spec('broken'), hangs: spec('slow') }))

describe('ToolRunner', () => {
  const ctx = { sessionId: 's', signal: new AbortController().signal, report: () => {} }

  it('runs the tool through its own execute and describes pictures by their url', async () => {
    const outcome = await runner().run(spec('fine'), ctx)
    expect(outcome.ok).toBe(true)
    expect(outcome.text).toContain('made it')
    expect(outcome.text).toContain('orbit-media://a.png')
  })

  it('lets a thrown error reach the service, which records it as a failure', async () => {
    await expect(runner().run(spec('throws'), ctx)).rejects.toThrow('exploded')
  })

  it('says so for an unknown tool and for one that is tied to the turn', async () => {
    expect((await runner().run(spec('nope'), ctx)).text).toContain('Unknown tool')
    const refused = await runner().run(spec('question'), ctx)
    expect(refused.ok).toBe(false)
    expect(refused.text).toContain('tied to the turn')
  })

  it('serialises a result with no known shape', () => {
    expect(describeToolResult({ rows: 3 })).toBe('{"rows":3}')
  })

  it('reads a run_tools script cut by its own time limit as a failure', async () => {
    const cut: ToolSet = {
      run_tools: tool({
        description: 'x',
        inputSchema: z.object({}),
        execute: async () => '(stopped after 120s — the script did not finish. Narrow the work, or split it in parts.)',
      }),
    }
    const outcome = await new ToolRunner(() => cut).run({ kind: 'tool' as const, tool: 'run_tools', input: {} }, ctx)
    expect(outcome.ok).toBe(false)
    expect(outcome.text).toContain('stopped after 120s')
  })
})
