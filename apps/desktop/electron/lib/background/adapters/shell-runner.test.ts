import { describe, expect, it, vi } from 'vitest'
import { describeRunnerContract } from '../contract/runner.contract'
import { ShellRunner } from './shell-runner'

vi.mock('../../shell-env', () => ({ userShellEnv: () => process.env }))

const spec = (command: string) => ({ kind: 'shell' as const, command, cwd: process.cwd() })

describeRunnerContract('shell', () => ({
  runner: new ShellRunner(),
  succeeds: spec('echo hello'),
  fails: spec('exit 3'),
  hangs: spec('sleep 30'),
}))

describe('ShellRunner', () => {
  it('streams stdout and stderr to report and ends with the exit code', async () => {
    const chunks: string[] = []
    const outcome = await new ShellRunner().run(spec('echo out; echo err 1>&2; exit 2'), {
      sessionId: 's',
      signal: new AbortController().signal,
      report: (c) => chunks.push(c),
    })
    expect(chunks.join('')).toContain('out')
    expect(chunks.join('')).toContain('err')
    expect(outcome).toMatchObject({ ok: false })
    expect(outcome.text).toContain('exit code 2')
  })

  it('kills the whole process group on cancel, children included', async () => {
    const controller = new AbortController()
    const chunks: string[] = []
    const pending = new ShellRunner().run(spec('sleep 30 & echo $!; wait'), { sessionId: 's', signal: controller.signal, report: (c) => chunks.push(c) })
    await vi.waitFor(() => expect(chunks.join('').trim()).not.toBe(''))
    const childPid = Number(chunks.join('').trim())
    controller.abort()
    await pending
    await vi.waitFor(() => {
      expect(() => process.kill(childPid, 0)).toThrow()
    })
  })

  it('does not start when it is already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const outcome = await new ShellRunner().run(spec('echo never'), { sessionId: 's', signal: controller.signal, report: () => {} })
    expect(outcome.ok).toBe(false)
  })
})
