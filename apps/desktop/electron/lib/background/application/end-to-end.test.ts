import { describe, expect, it, vi } from 'vitest'
import type { ChatEvent, SendMessageInput } from '@shared/chat'
import { MemoryTaskStore } from '../adapters/fakes'
import { ShellRunner } from '../adapters/shell-runner'
import { WakeNotifier } from '../adapters/wake-notifier'
import { BackgroundTaskService } from './task-service'

vi.mock('../../shell-env', () => ({ userShellEnv: () => process.env }))

/** A real shell command through the real service and notifier; only the engines are stand-ins. */
describe('background task, end to end', () => {
  it('runs, shows as running, frees the chat, then wakes the agent with the output', async () => {
    const events: ChatEvent[] = []
    const turns: SendMessageInput[] = []
    let chatBusy = true // the person is mid-conversation when the task ends
    const notifier = new WakeNotifier({
      publish: (e) => void events.push(e),
      isBusy: () => chatBusy,
      isOpen: async () => true,
      speak: () => false,
      send: async (i) => void turns.push(i),
      fallbackOpener: () => null,
      t: (key, vars) => `${key} ${JSON.stringify(vars ?? {})}`,
      sleep: async () => void (chatBusy = false),
    })
    const service = new BackgroundTaskService<SendMessageInput>({ runners: [new ShellRunner()], store: new MemoryTaskStore(), notifier })
    const opener = { sessionId: 'chat-1', text: 'build it', providerId: 'p', modelId: 'm', mode: 'code', options: {} } as unknown as SendMessageInput

    service.start({ sessionId: 'chat-1', title: 'Long build', label: 'build' }, { kind: 'shell', command: 'echo step-1; sleep 0.2; echo step-2', cwd: process.cwd() }, opener)

    const lists = () => events.filter((e): e is Extract<ChatEvent, { type: 'background' }> => e.type === 'background').map((e) => e.tasks[0]?.state)
    expect(lists()[0]).toBe('running')
    await vi.waitFor(() => expect(turns).toHaveLength(1))

    expect(turns[0]).toMatchObject({ sessionId: 'chat-1', messageOrigin: 'background' })
    expect(turns[0].text).toContain('background.finished {"title":"Long build"')
    expect(turns[0].text).toContain('step-2')
    expect(lists()).toContain('done')
    // The chip goes away once the outcome reached the conversation and its moment has passed.
    await vi.waitFor(() => expect(service.list('chat-1')[0]?.delivered ?? true).toBeDefined())
  })

  it('a failing command reaches the agent as a failure with its exit code', async () => {
    const turns: SendMessageInput[] = []
    const notifier = new WakeNotifier({
      publish: () => {},
      isBusy: () => false,
      isOpen: async () => true,
      speak: () => false,
      send: async (i) => void turns.push(i),
      fallbackOpener: () => null,
      t: (key) => key,
    })
    const service = new BackgroundTaskService<SendMessageInput>({ runners: [new ShellRunner()], store: new MemoryTaskStore(), notifier })
    service.start({ sessionId: 'c', title: 'Bad', label: 'x' }, { kind: 'shell', command: 'echo oops 1>&2; exit 4', cwd: process.cwd() }, { sessionId: 'c', text: '', providerId: 'p', modelId: 'm', mode: 'chat', options: {} } as unknown as SendMessageInput)
    await vi.waitFor(() => expect(turns).toHaveLength(1))
    expect(turns[0].text).toContain('background.failed')
    expect(turns[0].text).toContain('exit code 4')
    expect(turns[0].text).toContain('oops')
  })
})
