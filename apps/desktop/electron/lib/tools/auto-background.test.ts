import { tool, type ToolSet } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { SendMessageInput } from '@shared/chat'
import { MemoryTaskStore, RecordingNotifier, ScriptedShellRunner } from '../background/adapters/fakes'
import { ToolRunner } from '../background/adapters/tool-runner'
import { BackgroundTaskService } from '../background/application/task-service'
import { toolsOf } from '../background/tool-registry'

const notifier = new RecordingNotifier<SendMessageInput>()
const service = new BackgroundTaskService<SendMessageInput>({
  runners: [new ScriptedShellRunner(), new ToolRunner(toolsOf)],
  store: new MemoryTaskStore(),
  notifier,
  later: () => {},
})
vi.mock('../background', () => ({ getBackgroundService: () => service }))

import { withAutoBackground } from './auto-background'
import { createBackgroundRunTools } from './background-run'

const input = { sessionId: 's1', text: 'go', providerId: 'p', modelId: 'm', mode: 'chat', options: {} } as unknown as SendMessageInput
const opts = (signal?: AbortSignal) => ({ toolCallId: 'c', messages: [], abortSignal: signal }) as never

function slowTool(ms: number, result: unknown = 'finished') {
  return tool({
    description: 'x',
    inputSchema: z.object({ prompt: z.string().optional() }),
    execute: (_args: unknown, options: { abortSignal?: AbortSignal }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(result), ms)
        options.abortSignal?.addEventListener('abort', () => (clearTimeout(timer), reject(new Error('aborted'))), { once: true })
      }),
  })
}
const run = (set: ToolSet, name: string, args: unknown = {}, signal?: AbortSignal) => (set[name].execute as (a: unknown, o: unknown) => Promise<unknown>)(args, opts(signal))

describe('withAutoBackground', () => {
  it('returns the result as usual when the call ends inside the limit', async () => {
    const set = withAutoBackground({ quick: slowTool(5, 'fast result') }, input, 200)
    expect(await run(set, 'quick')).toBe('fast result')
    expect(service.list('s1').filter((t) => t.label === 'quick')).toHaveLength(0)
  })

  it('moves a call that passes the limit to the background, without interrupting it, and says so', async () => {
    const before = notifier.finishedTasks.length
    const set = withAutoBackground({ render: slowTool(80, { message: 'rendered', mediaUrl: 'orbit-media://v.mp4' }) }, input, 20)
    const text = (await run(set, 'render', { prompt: 'a long clip' })) as string
    expect(text).toMatch(/BACKGROUND \(task id \S+, "render: a long clip"\)/)
    expect(text).toContain('woken up')
    expect(service.list('s1').some((t) => t.kind === 'adopted' && t.state === 'running')).toBe(true)
    await vi.waitFor(() => expect(notifier.finishedTasks.length).toBe(before + 1))
    const told = notifier.finishedTasks.at(-1)!
    expect(told.outcome).toMatchObject({ ok: true })
    expect(told.outcome.text).toContain('rendered')
    expect(told.opener).toBe(input)
  })

  it('records a failure of a detached call and reports it as failed', async () => {
    const before = notifier.finishedTasks.length
    const bad = tool({ description: 'x', inputSchema: z.object({}), execute: async (): Promise<string> => { await new Promise((r) => setTimeout(r, 40)); throw new Error('disk full') } })
    const set = withAutoBackground({ bad }, input, 10)
    await run(set, 'bad')
    await vi.waitFor(() => expect(notifier.finishedTasks.length).toBe(before + 1))
    expect(notifier.finishedTasks.at(-1)!.outcome).toEqual({ ok: false, text: 'disk full' })
  })

  it('cancelling an adopted task stops the call through its signal', async () => {
    const set = withAutoBackground({ forever: slowTool(60_000) }, input, 10)
    await run(set, 'forever')
    const task = service.list('s1').find((t) => t.label === 'forever')!
    expect(service.cancel(task.id)).toBe(true)
    expect(service.list('s1').find((t) => t.id === task.id)?.state).toBe('cancelled')
  })

  it('does not detach when the turn is stopped before the limit', async () => {
    const controller = new AbortController()
    const set = withAutoBackground({ slow: slowTool(1_000) }, input, 500)
    const pending = run(set, 'slow', {}, controller.signal)
    controller.abort()
    await expect(pending).rejects.toThrow('aborted')
  })

  it('tells the tool when its call moves to the background, so it can push its own ceiling out', async () => {
    const before = notifier.finishedTasks.length
    let adopted = false
    const long = tool({
      description: 'x',
      inputSchema: z.object({}),
      execute: (_args: unknown, options: { onAdopted?: (listener: () => void) => void }) =>
        new Promise((resolve) => {
          options.onAdopted?.(() => (adopted = true))
          setTimeout(() => resolve('finished long'), 60)
        }),
    })
    const set = withAutoBackground({ long }, input, 15)
    expect(await run(set, 'long')).toMatch(/BACKGROUND/)
    expect(adopted).toBe(true)
    await vi.waitFor(() => expect(notifier.finishedTasks.length).toBe(before + 1))
  })

  it('titles a run_tools task by the start of its code', async () => {
    const set = withAutoBackground({ run_tools: slowTool(50, 'ok') }, input, 10)
    const text = (await run(set, 'run_tools', { code: 'await tools.read({ filePath: "a.ts" })' })) as string
    expect(text).toContain('"run_tools: await tools.read({ filePath: "a.ts" })"')
    await vi.waitFor(() => expect(service.list('s1').find((t) => t.title.startsWith('run_tools: '))?.state).toBe('done'))
  })

  it('reports a script cut by its own time limit as a failure, not as a finish', async () => {
    const before = notifier.finishedTasks.length
    const cut = tool({
      description: 'x',
      inputSchema: z.object({}),
      execute: async (): Promise<string> => {
        await new Promise((r) => setTimeout(r, 40))
        return '(stopped after 120s — the script did not finish. Narrow the work, or split it in parts.)'
      },
    })
    const set = withAutoBackground({ cut }, input, 10)
    await run(set, 'cut')
    await vi.waitFor(() => expect(notifier.finishedTasks.length).toBe(before + 1))
    expect(notifier.finishedTasks.at(-1)!.outcome.ok).toBe(false)
  })

  it('leaves out the tools tied to the turn, and the whole thing for workers and plans', async () => {
    const tied = withAutoBackground({ question: slowTool(50, 'answered') }, input, 10)
    expect(await run(tied, 'question')).toBe('answered')
    const worker = withAutoBackground({ render: slowTool(50, 'direct') }, { ...input, orchestrationRole: 'worker' }, 10)
    expect(await run(worker, 'render')).toBe('direct')
    const plan = withAutoBackground({ render: slowTool(50, 'direct') }, { ...input, options: { plan: {} } } as never, 10)
    expect(await run(plan, 'render')).toBe('direct')
  })
})

describe('background_run', () => {
  const tools = () => createBackgroundRunTools(input, { sessionId: 's1', directory: '/tmp', extraDirectories: [], abort: new AbortController().signal })
  const call = (name: 'background_run' | 'background_cancel' | 'background_list', args: unknown) => (tools()[name].execute as (a: unknown, o: unknown) => Promise<string>)(args, opts())

  it('starts a shell command and a tool call as tasks, both through the same service', async () => {
    withAutoBackground({ render: slowTool(20, 'ok') }, input, 0) // registers the tools the runner will call
    const shell = await call('background_run', { title: 'Long command', command: 'ok' })
    const viaTool = await call('background_run', { title: 'Render clip', tool: 'render', input: {} })
    expect(shell).toMatch(/task id \S+/)
    expect(viaTool).toMatch(/task id \S+/)
    await vi.waitFor(() => expect(service.list('s1').filter((t) => t.title === 'Long command' || t.title === 'Render clip').every((t) => t.state === 'done')).toBe(true))
  })

  it('refuses tools tied to the turn, and a call with neither command nor tool', async () => {
    expect(await call('background_run', { title: 'Ask', tool: 'question' })).toContain('cannot run in the background')
    expect(await call('background_run', { title: 'Nothing' })).toContain('Give `command`')
  })

  it('cancels by id and lists what runs with its latest output', async () => {
    const started = await call('background_run', { title: 'Hanging job', command: 'hang' })
    const id = /task id (\S+)\)/.exec(started)![1].replace(/[.,]$/, '')
    expect(await call('background_list', {})).toContain('Hanging job')
    expect(await call('background_cancel', { id })).toContain('cancelled')
    expect(await call('background_cancel', { id: 'nope' })).toContain('No background task')
  })
})
